/** Model-facing query for a bundled Python, Node.js, and pnpm payload, with installed-Python discovery when the payload ships no Python. */

import { cp, lstat, mkdir, mkdtemp, readFile, readlink, rename, rm, stat, symlink } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { resolveSystemPython, systemPythonGuidance, SYSTEM_PYTHON_DISTRIBUTIONS, SYSTEM_PYTHON_VERSIONS, type SystemPythonResolution } from './system-python.ts'

/** Cordis plugin identity. */
export const name = 'tool-workspace-dependencies'
/** Registry the tool registers into. */
export const inject = ['tools']

/** Payload location and optional installation directory. */
export interface Config {
  /** Payload directory carrying `runtime.json` and `dependencies/`. */
  readonly source: string
  /**
   * Installation directory under the Harness home. When set, the payload is copied there on the
   * first call (the Desktop behavior); when omitted, the payload is used in place without copying,
   * which suits read-only carriers such as container image layers.
   */
  readonly root?: string
  /**
   * Absolute path of an installed Python interpreter, tried first when the payload ships no
   * Python. Ignored while the payload bundles its own interpreter.
   */
  readonly systemPython?: string
}

/** Require a named payload source before the Loader activates the tool. */
export const Config: z<Config> = z.object({
  source: z.string().min(1).required(),
  root: z.string().min(1),
  systemPython: z.string().min(1),
})

/** Canonical build metadata, independent of user-installed packages; legacy files are normalized on read. */
export interface PrimaryRuntimeManifest {
  readonly desktopVersion: string
  readonly platform: string
  readonly arch: string
  /** Locked payload identity; absent only in installations made before payload hashing. */
  readonly payloadDigest?: string
  /** Bundled Python interpreter version; absent when the payload ships no Python. */
  readonly python?: string
  /** Absent when the payload ships no Node.js. */
  readonly node?: string
  /** Bundled pnpm version; requires a bundled Node.js executable. */
  readonly pnpm?: string
  /** All recorded Python distribution versions; empty when the payload ships no Python or for legacy files without a distribution map. */
  readonly pythonPackages: Readonly<Record<string, string>>
}

/** Absolute entry points and recorded versions; pnpm runs through the returned Node executable. */
export interface WorkspaceDependencies {
  /** Bundled interpreter; absent when the payload ships no Python. */
  readonly python?: string
  readonly node?: string
  readonly pnpm?: string
  /** Bundled site-packages directory; absent when the payload ships no Python. */
  readonly pythonPackages?: string
  readonly nodePackages?: string
  /** Locked distribution versions; excludes packages users add to the installed environment. */
  readonly pythonDistributions: Readonly<Record<string, string>>
}

const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/u
const PLATFORMS = ['win32', 'darwin', 'linux']

function isVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDistributionMap(value: unknown): value is Readonly<Record<string, string>> {
  return isRecord(value) && Object.entries(value).every(([name, version]) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name)
    && typeof version === 'string' && /^\d[\w.!+-]*$/u.test(version))
}

/**
 * Validate payload JSON and normalize legacy component fields to top-level versions.
 * @param value - Untrusted decoded runtime.json contents.
 * @returns Canonical metadata with one Python distribution map and no components field; a Python-less payload normalizes to an empty map.
 * @throws For malformed or mixed formats, duplicate distribution names, or inconsistent legacy metadata.
 */
export function parsePrimaryRuntime(value: unknown): PrimaryRuntimeManifest {
  if (!isRecord(value)) throw new Error('primary runtime: invalid metadata')
  const legacy = value.components !== undefined
  const versions = legacy ? value.components : value
  if (!isRecord(versions) || (legacy && ['python', 'node', 'pnpm'].some(key => value[key] !== undefined))) {
    throw new Error('primary runtime: invalid metadata')
  }
  const { desktopVersion, platform, arch, payloadDigest } = value
  const { python, node, pnpm } = versions
  const pythonPackages = value.pythonPackages === undefined && (legacy || python === undefined) ? {} : value.pythonPackages
  if (typeof desktopVersion !== 'string' || desktopVersion.length === 0
    || typeof platform !== 'string' || !PLATFORMS.includes(platform)
    || typeof arch !== 'string' || !['x64', 'arm64'].includes(arch)
    || ((legacy || python !== undefined) && !isVersion(python))
    || (node !== undefined && !isVersion(node))
    || (pnpm !== undefined && (!isVersion(pnpm) || node === undefined))
    || (payloadDigest !== undefined && (typeof payloadDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(payloadDigest)))
    || !isDistributionMap(pythonPackages)) {
    throw new Error('primary runtime: invalid metadata')
  }
  const entries = Object.entries(pythonPackages)
  if (python === undefined && entries.length > 0) throw new Error('primary runtime: invalid metadata')
  const distributions = new Map(entries.map(([name, version]) => [name.toLowerCase().replace(/[-_.]+/gu, '-'), version]))
  if (distributions.size !== entries.length) throw new Error('primary runtime: invalid metadata')
  // Only the old on-disk format duplicates these versions. New manifests use the distribution map alone.
  if (legacy) {
    for (const name of ['numpy', 'pandas'] as const) {
      if (!isVersion(versions[name])) throw new Error('primary runtime: invalid metadata')
      const version = distributions.get(name)
      if (version !== undefined && version !== versions[name]) {
        throw new Error(`primary runtime: conflicting ${name} distribution version`)
      }
    }
  }
  return {
    desktopVersion, platform, arch,
    ...(payloadDigest === undefined ? {} : { payloadDigest }),
    ...(python === undefined ? {} : { python }),
    ...(node === undefined ? {} : { node }),
    ...(pnpm === undefined ? {} : { pnpm }),
    pythonPackages,
  }
}

/**
 * Read and normalize build metadata without rewriting the source file.
 * @param root - Installed or bundled primary runtime directory.
 * @returns Validated top-level versions and target identifiers, including for legacy components manifests.
 */
export async function readPrimaryRuntime(root: string): Promise<PrimaryRuntimeManifest> {
  const value: unknown = JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8'))
  return parsePrimaryRuntime(value)
}

/**
 * Identify POSIX interpreter aliases that can survive payload relocation.
 * @param root - Payload directory.
 * @param manifest - Validated payload metadata.
 * @returns Relative alias paths mapped to their sibling interpreter filename; regular command files are omitted.
 * @throws When an interpreter alias does not point directly to the versioned regular file.
 */
export async function primaryRuntimePythonAliases(root: string, manifest: PrimaryRuntimeManifest): Promise<ReadonlyMap<string, string>> {
  const aliases = new Map<string, string>()
  if (manifest.platform === 'win32' || manifest.python === undefined) return aliases
  const interpreter = `python${manifest.python.split('.').slice(0, 2).join('.')}`
  for (const name of ['python', 'python3']) {
    const path = `dependencies/python/bin/${name}`
    let entry
    try { entry = await lstat(join(root, path)) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    if (!entry.isSymbolicLink()) continue
    if (await readlink(join(root, path)) !== interpreter
      || !(await lstat(join(root, 'dependencies/python/bin', interpreter))).isFile()) {
      throw new Error(`primary runtime: invalid Python alias ${path}`)
    }
    aliases.set(path, interpreter)
  }
  return aliases
}

/**
 * Copy a payload, retaining only validated Python interpreter aliases as relative links.
 * @param source - Payload directory; all other links are materialized.
 * @param destination - Empty destination owned by the caller.
 * @param manifest - Validated source metadata.
 * @returns Resolves after every copied file and interpreter alias is available independently of the source.
 */
export async function copyPrimaryRuntime(source: string, destination: string, manifest: PrimaryRuntimeManifest): Promise<void> {
  const aliases = await primaryRuntimePythonAliases(source, manifest)
  const excluded = new Set([...aliases.keys()].map(path => join(source, path)))
  await cp(source, destination, { recursive: true, dereference: true, filter: path => !excluded.has(path) })
  for (const [path, target] of aliases) await symlink(target, join(destination, path))
}

/**
 * Resolve platform-specific interpreter and library locations without changing the environment.
 * @param root - Absolute payload or installation directory.
 * @param manifest - Validated runtime metadata.
 * @returns Absolute paths for explicit script execution and recorded bundled Python versions.
 */
export function workspaceDependencyPaths(root: string, manifest: PrimaryRuntimeManifest): WorkspaceDependencies {
  const dependencies = join(root, 'dependencies')
  const windows = manifest.platform === 'win32'
  const node = manifest.node === undefined ? {} : {
    node: join(dependencies, 'node', 'bin', windows ? 'node.exe' : 'node'),
    nodePackages: join(dependencies, 'node', 'node_modules'),
  }
  const pnpm = manifest.pnpm === undefined ? {} : { pnpm: join(dependencies, 'pnpm', 'bin', 'pnpm.mjs') }
  const python = manifest.python === undefined ? {} : {
    python: join(dependencies, 'python', ...(windows ? ['python.exe'] : ['bin', 'python3'])),
  }
  const pythonPackages = manifest.python === undefined ? {} : {
    pythonPackages: join(dependencies, 'python', ...(windows ? ['Lib'] : ['lib', `python${manifest.python.split('.').slice(0, 2).join('.')}`]), 'site-packages'),
  }
  return {
    ...python,
    ...node,
    ...pnpm,
    ...pythonPackages,
    pythonDistributions: manifest.pythonPackages,
  }
}

async function validatePayloadEntries(paths: WorkspaceDependencies): Promise<void> {
  for (const [path, kind] of [
    [paths.python, 'file'], [paths.node, 'file'], [paths.pnpm, 'file'],
    [paths.pythonPackages, 'directory'], [paths.nodePackages, 'directory'],
  ] as const) {
    if (path === undefined) continue
    const entry = await stat(path)
    if (!(kind === 'file' ? entry.isFile() : entry.isDirectory())) {
      throw new Error(`primary runtime: expected ${kind} at ${path}`)
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    if ((await lstat(path)).isSymbolicLink()) throw new Error(`primary runtime: installation path is a filesystem link: ${path}`)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function compatibleManifest(source: string): Promise<PrimaryRuntimeManifest> {
  const manifest = await readPrimaryRuntime(source)
  if (manifest.platform !== process.platform || manifest.arch !== process.arch) throw new Error('primary runtime: incompatible platform or architecture')
  return manifest
}

/**
 * Use a payload where it lies: validate its metadata and entries, copying nothing.
 * @param source - Payload directory, typically a read-only carrier.
 * @returns Paths into the payload itself.
 */
export async function resolvePrimaryRuntime(source: string): Promise<WorkspaceDependencies> {
  const manifest = await compatibleManifest(source)
  await primaryRuntimePythonAliases(source, manifest)
  const paths = workspaceDependencyPaths(source, manifest)
  await validatePayloadEntries(paths)
  return paths
}

/**
 * Install the application-owned payload locally, retaining a complete previous tree on copy failure.
 * @param source - Payload carried by the current installation.
 * @param root - Fixed primary runtime directory under the Harness home.
 * @returns Paths into the installed payload; no PATH or package-manager configuration is changed.
 */
export async function installPrimaryRuntime(source: string, root: string): Promise<WorkspaceDependencies> {
  const manifest = await compatibleManifest(source)
  await mkdir(dirname(root), { recursive: true })
  const previous = `${root}.previous`
  const previousExists = await exists(previous)
  const rootExists = await exists(root)
  if (!rootExists && previousExists) await rename(previous, root)
  if (await exists(join(root, 'runtime.json')) && JSON.stringify(await readPrimaryRuntime(root)) === JSON.stringify(manifest)) {
    await primaryRuntimePythonAliases(root, manifest)
    const paths = workspaceDependencyPaths(root, manifest)
    await validatePayloadEntries(paths)
    return paths
  }
  const staging = await mkdtemp(join(dirname(root), '.primary-runtime-'))
  try {
    await copyPrimaryRuntime(source, staging, manifest)
    const paths = workspaceDependencyPaths(staging, manifest)
    await validatePayloadEntries(paths)
    await rm(previous, { recursive: true, force: true })
    const replacing = await exists(root)
    if (replacing) await rename(root, previous)
    try { await rename(staging, root) } catch (error) {
      if (replacing) await rename(previous, root)
      throw error
    }
    await rm(previous, { recursive: true, force: true })
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  return workspaceDependencyPaths(root, manifest)
}

/** Shared output properties for payload-provided Node.js and pnpm entries. */
const nodeProperties = {
  node: { type: 'string', description: 'Absent when the payload ships no Node.js.' },
  pnpm: { type: 'string', description: 'Absent when the payload ships no pnpm.' },
  nodePackages: { type: 'string', description: 'Absent when the payload ships no Node.js.' },
} as const

/** Shared output properties for a resolved Python interpreter and its libraries. */
const pythonProperties = {
  python: { type: 'string', required: true, description: 'Absolute interpreter executable.' },
  pythonPackages: { type: 'string', required: true, description: 'Absolute site-packages directory.' },
  pythonDistributions: { type: 'object', additionalProperties: true, required: true, description: 'Distribution names and versions; bundled payloads report runtime.json, installed interpreters report detected versions.' },
} as const

/**
 * Register the read-only path query; the first invocation prepares (or merely validates) the payload.
 * A payload without Python resolves an installed interpreter once and reuses it; failed discovery
 * re-probes on every call and returns structured installation guidance instead of paths.
 * @param ctx - Tool registry owner.
 * @param config - Payload location, optional installation directory, and optional installed interpreter.
 */
export function apply(ctx: Context, config: Config): void {
  if (!isAbsolute(config.source) || (config.root !== undefined && !isAbsolute(config.root))
    || (config.systemPython !== undefined && !isAbsolute(config.systemPython))) {
    throw new Error('workspace dependencies: source, root, and systemPython must be absolute paths')
  }
  let preparation: Promise<WorkspaceDependencies> | undefined
  let systemPreparation: Promise<SystemPythonResolution> | undefined
  ctx.effect(() => async () => {
    // Tool execution reports preparation failures; disposal only waits for filesystem and probe work to settle.
    await Promise.all([preparation?.catch(() => undefined), systemPreparation?.catch(() => undefined)])
  })
  ctx.tools.register(defineTool({
    name: 'load_workspace_dependencies',
    description: 'Get absolute paths to the workspace Python and library directories, plus Python distribution versions. The payload may bundle Python; otherwise a suitable installed Python (3.12 or 3.13, 64-bit, with numpy, pandas, python-docx, python-pptx, openpyxl, Pillow, lxml, and XlsxWriter) is located and marked with pythonSource "system", or status "needs-install" reports what is missing and how to install and configure it. Node.js and pnpm paths are included when the payload provides them. Use these libraries for Office files unless the user or workspace instructions select another environment. When Node.js and pnpm paths are returned, run pnpm with that Node executable and pnpm script path. This does not change PATH or package-manager settings and never installs anything.',
    parameters: {},
    output: {
      schema: {
        oneOf: [
          {
            type: 'object', additionalProperties: false,
            properties: { ...pythonProperties, ...nodeProperties },
          },
          {
            type: 'object', additionalProperties: false,
            properties: {
              ...pythonProperties, ...nodeProperties,
              pythonSource: { type: 'string', const: 'system', required: true, description: 'The interpreter is installed on this machine, not bundled with the payload.' },
              pythonVersion: { type: 'string', required: true, description: 'Detected interpreter version.' },
            },
          },
          {
            type: 'object', additionalProperties: false,
            properties: {
              status: { type: 'string', const: 'needs-install', required: true, description: 'No suitable Python is available; follow the guidance and call again.' },
              pythonRequirement: {
                type: 'object', additionalProperties: false, required: true,
                properties: {
                  versions: { type: 'array', items: { type: 'string' }, required: true, description: 'Supported interpreter major.minor versions.' },
                  bits: { type: 'integer', const: 64, required: true },
                  libraries: { type: 'array', items: { type: 'string' }, required: true, description: 'Required distributions, named as pip installs them.' },
                },
              },
              candidates: {
                type: 'array', required: true, description: 'Every probed interpreter command and why it does not qualify.',
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    command: { type: 'string', required: true },
                    origin: { type: 'string', enum: ['configured', 'environment', 'launcher', 'path', 'common-directory'], required: true },
                    outcome: { type: 'string', enum: ['not-found', 'unusable', 'unsupported-version', 'not-64-bit', 'missing-libraries'], required: true },
                    detail: { type: 'string', description: 'Detected version, bitness, missing distributions, or failure message.' },
                  },
                },
              },
              guidance: {
                type: 'object', additionalProperties: false, required: true,
                properties: {
                  downloadUrl: { type: 'string', required: true },
                  steps: { type: 'array', items: { type: 'string' }, required: true, description: 'Ordered user actions; the tool never performs them.' },
                },
              },
              ...nodeProperties,
            },
          },
        ],
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, undefined, 2) }],
    },
    execute: async (_args, exec) => {
      preparation ??= (config.root === undefined ? resolvePrimaryRuntime(config.source) : installPrimaryRuntime(config.source, config.root))
        .catch((error: unknown) => {
          preparation = undefined
          throw error
        })
      const paths = await preparation
      if (paths.python !== undefined) {
        // workspaceDependencyPaths derives the interpreter and site-packages entries together.
        // oxlint-disable-next-line typescript/no-non-null-assertion -- Python and its package directory are derived together.
        return { ...paths, python: paths.python, pythonPackages: paths.pythonPackages! }
      }
      systemPreparation ??= resolveSystemPython({
        ...(config.systemPython === undefined ? {} : { configured: config.systemPython }), signal: exec.signal,
      })
        .then((resolution) => {
          // A suitable interpreter is reused for the plugin lifetime; unmet requirements re-probe on the next call.
          if (resolution.status !== 'ready') systemPreparation = undefined
          return resolution
        })
        .catch((error: unknown) => {
          systemPreparation = undefined
          throw error
        })
      const resolution = await systemPreparation
      const node = {
        ...(paths.node === undefined ? {} : { node: paths.node, nodePackages: paths.nodePackages }),
        ...(paths.pnpm === undefined ? {} : { pnpm: paths.pnpm }),
      }
      if (resolution.status === 'ready') {
        return {
          python: resolution.python, ...node,
          pythonPackages: resolution.pythonPackages,
          pythonDistributions: resolution.pythonDistributions,
          pythonSource: 'system' as const, pythonVersion: resolution.pythonVersion,
        }
      }
      const guidance = systemPythonGuidance()
      return {
        status: 'needs-install' as const,
        pythonRequirement: { versions: [...SYSTEM_PYTHON_VERSIONS], bits: 64 as const, libraries: [...SYSTEM_PYTHON_DISTRIBUTIONS] },
        candidates: [...resolution.candidates],
        guidance: { downloadUrl: guidance.downloadUrl, steps: [...guidance.steps] },
        ...node,
      }
    },
    presentCall: () => ({ card: 'generic', title: 'Load workspace dependencies', kind: 'read' }),
  }))
}
