/** Locate a suitable installed Python when the payload ships none; probes only, never installs or modifies anything. */

import { execFile } from 'node:child_process'
import { delimiter, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Supported interpreter major.minor versions, newest first. */
export const SYSTEM_PYTHON_VERSIONS = ['3.13', '3.12'] as const

/** Required Office distributions, named as pip installs them. */
export const SYSTEM_PYTHON_DISTRIBUTIONS = ['numpy', 'pandas', 'python-docx', 'python-pptx', 'openpyxl', 'Pillow', 'lxml', 'XlsxWriter'] as const

const MODULES: Readonly<Record<string, string>> = {
  'numpy': 'numpy', 'pandas': 'pandas', 'python-docx': 'docx', 'python-pptx': 'pptx',
  'openpyxl': 'openpyxl', 'Pillow': 'PIL', 'lxml': 'lxml', 'XlsxWriter': 'xlsxwriter',
}

// One probe per candidate reports identity, capability and library availability as JSON.
// -B keeps bytecode writes out of user installations; user site-packages and virtual environments stay honored.
const PROBE_SCRIPT = `import json, struct, sys, sysconfig
from importlib import metadata
libraries = ${JSON.stringify(SYSTEM_PYTHON_DISTRIBUTIONS.map(distribution => ({ distribution, module: MODULES[distribution] })))}
missing = []
distributions = {}
for library in libraries:
    try:
        __import__(library['module'])
    except Exception:
        missing.append(library['distribution'])
    try:
        distributions[library['distribution']] = metadata.version(library['distribution'])
    except Exception:
        pass
print(json.dumps({'executable': sys.executable, 'version': '.'.join(str(part) for part in sys.version_info[:3]),
    'bits': struct.calcsize('P') * 8, 'missing': missing,
    'sitePackages': sysconfig.get_paths()['purelib'], 'distributions': distributions}))`

/** One interpreter command to probe, in resolution order. */
export interface SystemPythonCandidate {
  /** Executable path or launcher name passed to the subprocess. */
  readonly command: string
  /** Arguments preceding the probe script, such as the Windows launcher selector. */
  readonly args: readonly string[]
  /** Where the candidate came from. */
  readonly origin: 'configured' | 'environment' | 'launcher' | 'path' | 'common-directory'
}

/** Interpreter discovery inputs; every field defaults to the current process. */
export interface SystemPythonOptions {
  /** Explicit interpreter path from plugin configuration; tried first. */
  readonly configured?: string
  /** Environment providing PYTHON and PATH; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv
  /** Platform selecting launcher and common-directory candidates; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform
  /** Cancellation forwarded to each probe subprocess. */
  readonly signal?: AbortSignal
}

/** Why one candidate cannot serve the workspace. */
export interface SystemPythonCandidateReport {
  /** Probed command line, including launcher arguments. */
  readonly command: string
  /** Where the candidate came from. */
  readonly origin: SystemPythonCandidate['origin']
  /** Classification of the probe failure. */
  readonly outcome: 'not-found' | 'unusable' | 'unsupported-version' | 'not-64-bit' | 'missing-libraries'
  /** Detected version, bitness, missing distributions, or failure message. */
  readonly detail?: string
}

/** A suitable installed interpreter, or the diagnostics explaining why none qualifies. */
export type SystemPythonResolution =
  | {
    readonly status: 'ready'
    /** Absolute interpreter executable reported by the interpreter itself. */
    readonly python: string
    /** Detected interpreter version. */
    readonly pythonVersion: string
    /** Absolute site-packages directory reported by the interpreter. */
    readonly pythonPackages: string
    /** Detected versions of the required distributions. */
    readonly pythonDistributions: Readonly<Record<string, string>>
  }
  | { readonly status: 'needs-install'; readonly candidates: readonly SystemPythonCandidateReport[] }

/** Installation guidance shown when no suitable interpreter exists. */
export interface SystemPythonGuidance {
  /** Official download page for the required interpreter versions. */
  readonly downloadUrl: string
  /** Ordered user actions; the tool never performs them. */
  readonly steps: readonly string[]
}

function commonPythonCommands(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    const roots = [
      ...(env.LOCALAPPDATA === undefined ? [] : [join(env.LOCALAPPDATA, 'Programs', 'Python')]),
      ...(env.ProgramFiles === undefined ? [] : [env.ProgramFiles]),
      `${env.SystemDrive ?? 'C:'}\\`,
    ]
    return roots.flatMap(root => SYSTEM_PYTHON_VERSIONS.map(version => join(root, `Python${version.replace('.', '')}`, 'python.exe')))
  }
  if (platform === 'darwin') {
    return [
      ...SYSTEM_PYTHON_VERSIONS.map(version => `/Library/Frameworks/Python.framework/Versions/${version}/bin/python${version}`),
      ...['/opt/homebrew/bin', '/usr/local/bin'].flatMap(directory => SYSTEM_PYTHON_VERSIONS.map(version => join(directory, `python${version}`))),
    ]
  }
  return ['/usr/local/bin', '/usr/bin'].flatMap(directory => SYSTEM_PYTHON_VERSIONS.map(version => join(directory, `python${version}`)))
}

/**
 * Enumerate interpreter candidates in resolution order: configured path, PYTHON, the Windows
 * launcher, PATH entries, then common installation directories. Duplicates are tried once.
 * @param options - Discovery inputs; omitted fields default to the current process.
 * @returns Ordered candidates without filesystem or subprocess access.
 */
export function systemPythonCandidates(options: SystemPythonOptions = {}): SystemPythonCandidate[] {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const candidates: SystemPythonCandidate[] = []
  const seen = new Set<string>()
  const add = (command: string, origin: SystemPythonCandidate['origin'], args: readonly string[] = []): void => {
    const key = JSON.stringify([command, args])
    if (command === '' || seen.has(key)) return
    seen.add(key)
    candidates.push({ command, args, origin })
  }
  if (options.configured !== undefined) add(options.configured, 'configured')
  if (env.PYTHON !== undefined && env.PYTHON !== '') add(env.PYTHON, 'environment')
  if (platform === 'win32') add('py', 'launcher', ['-3'])
  const names = platform === 'win32' ? ['python3.exe', 'python.exe'] : ['python3', 'python']
  const separator = platform === 'win32' ? ';' : delimiter
  for (const directory of (env.PATH ?? env.Path ?? '').split(separator)) {
    if (directory !== '') for (const name of names) add(join(directory, name), 'path')
  }
  for (const command of commonPythonCommands(platform, env)) add(command, 'common-directory')
  return candidates
}

/** Validated fields of one probe's JSON output. */
interface ProbeOutput {
  readonly executable: string
  readonly version: string
  readonly bits: number
  readonly missing: readonly string[]
  readonly sitePackages: string
  readonly distributions: Readonly<Record<string, string>>
}

function parseProbe(stdout: string): ProbeOutput | undefined {
  let value: unknown
  try { value = JSON.parse(stdout) } catch {
    // Banners, warnings or crash text make the output non-JSON; the candidate is unusable.
    return undefined
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { executable, version, bits, missing, sitePackages, distributions } = value as Record<string, unknown>
  if (typeof executable !== 'string' || !isAbsolute(executable)
    || typeof version !== 'string' || !/^\d+\.\d+\.\d+/u.test(version)
    || typeof bits !== 'number' || !Number.isInteger(bits)
    || !Array.isArray(missing) || missing.some(name => typeof name !== 'string')
    || typeof sitePackages !== 'string' || sitePackages.length === 0
    || typeof distributions !== 'object' || distributions === null || Array.isArray(distributions)
    || Object.values(distributions).some(detected => typeof detected !== 'string')) {
    return undefined
  }
  return { executable, version, bits, missing: missing as string[], sitePackages, distributions: distributions as Record<string, string> }
}

async function runProbe(candidate: SystemPythonCandidate, signal: AbortSignal | undefined): Promise<string> {
  const { stdout } = await execFileAsync(candidate.command, [...candidate.args, '-B', '-c', PROBE_SCRIPT], { timeout: 60_000, windowsHide: true, signal })
  return stdout
}

type ProbeFailure = { readonly outcome: SystemPythonCandidateReport['outcome']; readonly detail?: string }

async function probeSystemPython(candidate: SystemPythonCandidate, signal: AbortSignal | undefined): Promise<Extract<SystemPythonResolution, { status: 'ready' }> | ProbeFailure> {
  let stdout: string
  try { stdout = await runProbe(candidate, signal) } catch (error) {
    if (signal?.aborted) throw error
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { outcome: 'not-found' }
    return { outcome: 'unusable', detail: error instanceof Error ? error.message : String(error) }
  }
  const probe = parseProbe(stdout)
  if (probe === undefined) return { outcome: 'unusable', detail: 'invalid probe output' }
  if (!SYSTEM_PYTHON_VERSIONS.some(version => probe.version.startsWith(`${version}.`))) return { outcome: 'unsupported-version', detail: probe.version }
  if (probe.bits !== 64) return { outcome: 'not-64-bit', detail: `${String(probe.bits)}-bit` }
  if (probe.missing.length > 0) return { outcome: 'missing-libraries', detail: probe.missing.join(', ') }
  return { status: 'ready', python: probe.executable, pythonVersion: probe.version, pythonPackages: probe.sitePackages, pythonDistributions: probe.distributions }
}

/**
 * Probe candidates in order and return the first suitable interpreter, or per-candidate
 * diagnostics when none qualifies. Nothing is installed, downloaded, or reconfigured.
 * @param options - Discovery inputs; omitted fields default to the current process.
 * @returns The suitable interpreter's own paths and versions, or `needs-install` diagnostics.
 * @throws When the caller's signal aborts a probe.
 */
export async function resolveSystemPython(options: SystemPythonOptions = {}): Promise<SystemPythonResolution> {
  const reports: SystemPythonCandidateReport[] = []
  for (const candidate of systemPythonCandidates(options)) {
    const probe = await probeSystemPython(candidate, options.signal)
    if ('status' in probe) return probe
    reports.push({
      command: [candidate.command, ...candidate.args].join(' '),
      origin: candidate.origin,
      outcome: probe.outcome,
      ...(probe.detail === undefined ? {} : { detail: probe.detail }),
    })
  }
  return { status: 'needs-install', candidates: reports }
}

/**
 * State the interpreter requirement and the user actions that satisfy it.
 * @param platform - Platform whose installation step is described; defaults to the current process.
 * @returns Download location and ordered steps the user performs themselves.
 */
export function systemPythonGuidance(platform: NodeJS.Platform = process.platform): SystemPythonGuidance {
  const installation = platform === 'win32'
    ? 'Install Python 3.13 or 3.12 (64-bit) with the "Windows installer (64-bit)" from the download page.'
    : platform === 'darwin'
      ? 'Install Python 3.13 or 3.12 (64-bit) with the macOS universal2 installer from the download page.'
      : 'Install Python 3.13 or 3.12 (64-bit) from the download page or your distribution packages.'
  return {
    downloadUrl: 'https://www.python.org/downloads/',
    steps: [
      installation,
      `Install the required libraries into that interpreter yourself: <python> -m pip install ${SYSTEM_PYTHON_DISTRIBUTIONS.join(' ')}`,
      'Point the tool at the interpreter: set systemPython in the plugin configuration to its absolute executable path, or set the PYTHON environment variable, then call load_workspace_dependencies again.',
    ],
  }
}
