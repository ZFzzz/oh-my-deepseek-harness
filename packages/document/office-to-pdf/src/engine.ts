/** On-demand LibreOffice engine resolution shared by conversion and Office skills. */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { createRequire, registerHooks, type ModuleHooks } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, extname, join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { Converter, RenderResult } from '@deepseek-ai/libreoffice-kit'
import { OfficeToPdfError } from './errors.ts'

/** npm scope and name prefix shared by the published engine packages. */
const ENGINE_PREFIX = '@deepseek-ai/libreoffice-kit'

/** Official LibreOffice installer download page offered when no kit engine is available. */
export const OFFICIAL_LIBREOFFICE_INSTALLER_URL = 'https://www.libreoffice.org/download/download-libreoffice/'

/** Converter surface the provider owns; kit and system-soffice adapters both satisfy it. */
export type OfficeConverter = Pick<Converter, 'render' | 'dispose'>

/** Download and placement instructions for the missing engine of one target. */
export interface OfficeEngineInstallGuidance {
  /** Published engine package matching the runtime platform and CPU. */
  readonly enginePackage: string
  /** Version declared by the installed kit manifest; undefined when the kit declares none. */
  readonly engineVersion: string | undefined
  /** npm tarball URL for the declared version; undefined without a declared version. */
  readonly tarballUrl: string | undefined
  /** Registry metadata URL whose `dist.integrity` (SHA-512) and `dist.shasum` verify the tarball. */
  readonly registryMetadataUrl: string
  /** node_modules directory that must contain the extracted engine package. */
  readonly managedNodeModulesDirectory: string
  /** Official LibreOffice installer page; the installed soffice runs with an isolated profile. */
  readonly officialInstallerUrl: string
}

/** One resolved engine source, in resolution order: bundled kit, managed kit, system soffice, guidance. */
export type OfficeEngineResolution =
  | { readonly kind: 'kit'; readonly source: 'bundled' }
  | {
    readonly kind: 'kit'
    readonly source: 'managed'
    /** Engine package name the kit resolver requests. */
    readonly packageName: string
    /** Extracted engine package root containing package.json and prebuilds.json. */
    readonly packageRoot: string
    /** node_modules directory to expose through NODE_PATH for standalone CLI processes. */
    readonly nodeModulesDirectory: string
  }
  | { readonly kind: 'system'; readonly executable: string }
  | { readonly kind: 'needs-install'; readonly guidance: OfficeEngineInstallGuidance }

/** Injectable host facts for engine resolution; omission reads the current process. */
export interface OfficeEngineResolutionOptions {
  /** Runtime operating system; defaults to process.platform. */
  platform?: NodeJS.Platform
  /** Runtime CPU; defaults to process.arch. */
  arch?: string
  /** Environment supplying PATH and npm registry overrides; defaults to process.env. */
  env?: Record<string, string | undefined>
  /** Managed installation root holding node_modules; defaults to the harness-home office-engine directory. */
  managedDirectory?: string
  /** Regular-file probe; defaults to existsSync. */
  fileExists?: (path: string) => boolean
  /** Package manifest resolver returning an absolute package.json path, or undefined when absent. */
  resolveKitPackage?: (name: string) => string | undefined
}

/**
 * Resolve the default managed engine root under the harness home.
 * @returns absolute `<harness home>/office-engine` directory; its node_modules child holds downloaded engines.
 */
export function defaultManagedEngineDirectory(): string {
  return dshHomePath('office-engine')
}

/**
 * Published engine package suffixes the kit accepts for one host, in preference order.
 * @param platform - Runtime operating system.
 * @param arch - Runtime CPU.
 * @returns candidate suffixes; macOS and Windows require their native package, Linux falls back to WASM.
 */
function engineCandidates(platform: string, arch: string): string[] {
  if ((platform === 'darwin' || platform === 'win32') && (arch === 'x64' || arch === 'arm64')) return [`${platform}-${arch}`]
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) return [`linux-${arch}-glibc`, 'wasm']
  return ['wasm']
}

/**
 * Resolve one engine without starting, downloading, or building anything.
 * Order: bundled kit engine, downloaded managed engine, system soffice, structured install guidance.
 * An installed package without prebuilds.json counts as absent so an incomplete download falls through.
 * @param options - injectable host facts; omission reads the current process and harness home.
 * @returns the resolved engine source; never throws for a missing engine.
 */
export function resolveOfficeEngine(options: OfficeEngineResolutionOptions = {}): OfficeEngineResolution {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const env = options.env ?? process.env
  const fileExists = options.fileExists ?? existsSync
  const managedDirectory = options.managedDirectory ?? defaultManagedEngineDirectory()
  const resolveKitPackage = options.resolveKitPackage ?? defaultKitPackageResolver()
  const candidates = engineCandidates(platform, arch).map(suffix => `${ENGINE_PREFIX}-${suffix}`)
  for (const name of candidates) {
    const manifest = resolveKitPackage(`${name}/package.json`)
    if (manifest !== undefined && fileExists(join(dirname(manifest), 'prebuilds.json'))) return { kind: 'kit', source: 'bundled' }
  }
  const nodeModulesDirectory = join(managedDirectory, 'node_modules')
  for (const name of candidates) {
    const packageRoot = join(nodeModulesDirectory, name)
    if (fileExists(join(packageRoot, 'package.json')) && fileExists(join(packageRoot, 'prebuilds.json'))) {
      return { kind: 'kit', source: 'managed', packageName: name, packageRoot, nodeModulesDirectory }
    }
  }
  const executable = findSystemSoffice(platform, env, fileExists)
  if (executable !== undefined) return { kind: 'system', executable }
  return { kind: 'needs-install', guidance: installGuidance(candidates, env, nodeModulesDirectory, resolveKitPackage, fileExists) }
}

/**
 * Build a resolver that locates engine packages exactly where the installed kit resolves them.
 * @returns manifest resolver relative to the installed kit wrapper; undefined when a package is absent.
 */
function defaultKitPackageResolver(): (name: string) => string | undefined {
  const kitManifest = fileURLToPath(import.meta.resolve(`${ENGINE_PREFIX}/package.json`))
  const require = createRequire(kitManifest)
  return (name) => {
    // An absent engine package is a resolution miss, not a failure.
    try { return require.resolve(name) } catch { return undefined }
  }
}

/**
 * Locate an installed system soffice on PATH and in standard installation directories.
 * @param platform - Runtime operating system.
 * @param env - Environment supplying PATH and Windows program-directory variables.
 * @param fileExists - Regular-file probe.
 * @returns absolute soffice executable path, or undefined when no installation is found.
 */
function findSystemSoffice(
  platform: NodeJS.Platform, env: Record<string, string | undefined>, fileExists: (path: string) => boolean,
): string | undefined {
  const name = platform === 'win32' ? 'soffice.exe' : 'soffice'
  const pathValue = env.PATH ?? env.Path ?? ''
  const directories = pathValue.split(delimiter).filter(part => part !== '')
  if (platform === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA === undefined ? undefined : join(env.LOCALAPPDATA, 'Programs')]) {
      if (root !== undefined) directories.push(join(root, 'LibreOffice', 'program'))
    }
  } else if (platform === 'darwin') {
    directories.push('/Applications/LibreOffice.app/Contents/MacOS', join(homedir(), 'Applications', 'LibreOffice.app', 'Contents', 'MacOS'))
  } else {
    directories.push('/usr/bin', '/usr/local/bin', '/snap/bin')
  }
  for (const directory of directories) {
    const candidate = join(directory, name)
    if (fileExists(candidate)) return candidate
  }
  return undefined
}

/**
 * Describe how to obtain the missing engine for one target.
 * @param candidates - Engine package names in preference order.
 * @param env - Environment supplying npm registry overrides.
 * @param nodeModulesDirectory - Managed node_modules directory receiving the extracted package.
 * @param resolveKitPackage - Kit manifest resolver used to read the declared engine version.
 * @param fileExists - Regular-file probe for the kit manifest.
 * @returns structured download, verification, and placement instructions.
 */
function installGuidance(
  candidates: string[], env: Record<string, string | undefined>, nodeModulesDirectory: string,
  resolveKitPackage: (name: string) => string | undefined, fileExists: (path: string) => boolean,
): OfficeEngineInstallGuidance {
  const kitManifest = resolveKitPackage(`${ENGINE_PREFIX}/package.json`)
  const declared: { optionalDependencies?: Record<string, string> } = kitManifest !== undefined && fileExists(kitManifest)
    ? JSON.parse(readFileSync(kitManifest, 'utf8')) as { optionalDependencies?: Record<string, string> }
    : {}
  // oxlint-disable-next-line typescript/no-non-null-assertion -- The fixed candidate list always contains a default engine package.
  const enginePackage = candidates.find(name => declared.optionalDependencies?.[name] !== undefined) ?? candidates[0]!
  const engineVersion = declared.optionalDependencies?.[enginePackage]
  const registry = (env.npm_config_registry ?? env.NPM_CONFIG_REGISTRY ?? 'https://registry.npmjs.org').replace(/\/+$/u, '')
  return {
    enginePackage,
    engineVersion,
    tarballUrl: engineVersion === undefined ? undefined
      : `${registry}/${enginePackage}/-/${enginePackage.split('/').at(-1)}-${engineVersion}.tgz`,
    registryMetadataUrl: `${registry}/${enginePackage}`,
    managedNodeModulesDirectory: nodeModulesDirectory,
    officialInstallerUrl: OFFICIAL_LIBREOFFICE_INSTALLER_URL,
  }
}

/**
 * Render actionable install instructions for a conversion failure message.
 * @param guidance - Structured guidance from a needs-install resolution.
 * @returns message naming the download, its verification, the placement directory, and the installer alternative.
 */
export function officeEngineInstallMessage(guidance: OfficeEngineInstallGuidance): string {
  const download = guidance.tarballUrl === undefined
    ? `Download ${guidance.enginePackage} at the version declared by the installed @deepseek-ai/libreoffice-kit manifest.`
    : `Download ${guidance.tarballUrl} and verify its SHA-512 against dist.integrity from ${guidance.registryMetadataUrl}.`
  return `No LibreOffice engine is available. Either: (1) ${download} `
    + `Extract the tarball's package/ contents into ${join(guidance.managedNodeModulesDirectory, guidance.enginePackage)} and retry. `
    + `(2) Install LibreOffice from ${guidance.officialInstallerUrl}; it is invoked with an isolated user profile.`
}

/**
 * Build the mandatory isolated-profile argument for a system soffice invocation.
 * A private profile prevents collisions with the user's running LibreOffice and other conversions.
 * @param profileDirectory - Fresh private directory owned by one invocation.
 * @returns the `-env:UserInstallation` command-line argument.
 */
export function systemSofficeProfileArgument(profileDirectory: string): string {
  return `-env:UserInstallation=${pathToFileURL(profileDirectory).href}`
}

/**
 * Redirect kit engine-package resolution to a downloaded managed package for this thread.
 * Only install when the engine is absent from the kit's own resolution path; the hook
 * short-circuits every request naming the engine package, including `require.resolve`
 * from the kit wrapper. Deregister through the returned hooks when the owner unloads.
 * @param packageName - Engine package name the kit resolver requests.
 * @param packageRoot - Extracted engine package root containing package.json and prebuilds.json.
 * @returns installed synchronous module hooks for the calling thread.
 */
export function installManagedEngineResolution(packageName: string, packageRoot: string): ModuleHooks {
  const base = pathToFileURL(packageRoot + sep).href
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier !== packageName && !specifier.startsWith(`${packageName}/`)) return nextResolve(specifier, context)
      const suffix = specifier === packageName ? 'package.json' : specifier.slice(packageName.length + 1)
      if (suffix.split('/').includes('..')) throw new Error(`Managed Office engine request escapes its package: ${specifier}`)
      return { url: new URL(suffix, base).href, shortCircuit: true }
    },
  })
}

/** Child-process factory for system soffice conversions; the default spawns the real executable. */
export type SofficeSpawn = (executable: string, args: readonly string[], options: SpawnOptions) => ChildProcess

/** System-soffice conversion limits shared with the kit converter options. */
export interface SystemConverterOptions {
  /** Conversion deadline in milliseconds, including process startup. */
  timeoutMs: number
}

/**
 * Convert through an installed system soffice with one isolated profile per conversion.
 * The system engine does not report missing fonts; results carry an empty list.
 * @param executable - Absolute soffice path from a system resolution.
 * @param options - Conversion deadline.
 * @param spawnImplementation - Child-process factory; injectable for tests.
 * @returns converter whose disposal aborts and joins active conversions.
 */
export function createSystemConverter(
  executable: string, options: SystemConverterOptions, spawnImplementation: SofficeSpawn = spawn,
): OfficeConverter {
  const lifetime = new AbortController()
  const active = new Set<Promise<RenderResult>>()

  /** Run one soffice process to exit, honoring the deadline and cancellation. */
  function run(args: string[], signal: AbortSignal): Promise<void> {
    return new Promise((resolvePromise, reject) => {
      const child = spawnImplementation(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
      let stderr = ''
      let timedOut = false
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, options.timeoutMs)
      const abort = (): void => { child.kill('SIGKILL') }
      signal.addEventListener('abort', abort, { once: true })
      child.stderr?.on('data', (chunk: Buffer) => { if (stderr.length < 8192) stderr += chunk.toString('utf8') })
      const settle = (failure?: Error): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        if (failure !== undefined) reject(failure)
        else resolvePromise()
      }
      child.once('error', cause => settle(new OfficeToPdfError('unavailable', 'System LibreOffice could not be started.', { cause })))
      child.once('close', (code) => {
        if (signal.aborted) settle(signal.reason instanceof Error ? signal.reason : new Error('The conversion was cancelled.'))
        else if (timedOut) settle(new OfficeToPdfError('timeout', 'System LibreOffice exceeded the conversion deadline.'))
        else if (code !== 0) settle(new OfficeToPdfError('failed', `System LibreOffice exited with code ${code}: ${stderr.trim()}`))
        else settle()
      })
    })
  }

  async function convert(request: { inputPath: string; outputPath: string }, signal: AbortSignal): Promise<RenderResult> {
    signal.throwIfAborted()
    const profile = await mkdtemp(join(tmpdir(), 'dsh-office-profile-'))
    try {
      await run(['--headless', '--norestore', '--invisible', systemSofficeProfileArgument(profile),
        '--convert-to', 'pdf', '--outdir', dirname(request.inputPath), request.inputPath], signal)
      const produced = join(dirname(request.inputPath), `${basename(request.inputPath, extname(request.inputPath))}.pdf`)
      if (!existsSync(produced)) throw new OfficeToPdfError('invalid-output', 'System LibreOffice produced no PDF.')
      await rename(produced, request.outputPath)
      return { backend: 'native', missingFonts: [] }
    } finally {
      await rm(profile, { recursive: true, force: true })
    }
  }

  return {
    async render(request, signal) {
      if (lifetime.signal.aborted) throw new OfficeToPdfError('unavailable', 'The system LibreOffice converter is disposed.')
      const combined = signal === undefined ? lifetime.signal : AbortSignal.any([signal, lifetime.signal])
      const operation = convert(request, combined)
      active.add(operation)
      try { return await operation } finally { active.delete(operation) }
    },
    async dispose() {
      lifetime.abort()
      await Promise.allSettled([...active])
    },
  }
}
