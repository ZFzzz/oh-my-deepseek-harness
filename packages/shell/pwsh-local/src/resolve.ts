/**
 * PowerShell executable resolution, dependency-free so non-package consumers
 * (the repository's coverage-gate probe in `vitest.config.ts`) can share the
 * ONE resolution definition with the executor and its suites — a probe that
 * resolved differently from the code under test could exempt a file whose
 * suites actually run.
 *
 * @module @deepseek-ai/dsh-pwsh-local/resolve
 */

import { spawnSync } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'

/** Windows shell dialect selected for command execution. */
export type WindowsShellKind = 'pwsh' | 'git-bash' | 'cmd'

/** Resolved Windows shell executable and its command dialect. */
export interface ResolvedWindowsShell {
  readonly kind: WindowsShellKind
  readonly path: string
}

/** Optional probe hook for testing executable usability without real spawns. */
export type ShellSpawnProbe = (kind: WindowsShellKind, executablePath: string) => boolean

/**
 * Well-known Windows PowerShell install locations plus PATH entries, newest
 * first. Explicitly parameterized (env) so resolution is a pure function of
 * its inputs on every platform.
 * @param env - the environment to probe; defaults to the process environment.
 * @returns candidate `pwsh` executable paths in resolution order.
 */
export function candidatePwshPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const programFiles = env.ProgramFiles ?? 'C:\\Program Files'
  const systemRoot = env.SystemRoot ?? 'C:\\Windows'
  const candidates = [
    join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
  ]
  // Microsoft Store installs (and any user-added location) live on PATH;
  // entries may carry surrounding quotes from `setx`-style definitions.
  for (const entry of (env.PATH ?? '').split(';')) {
    const trimmed = entry.trim().replace(/^"|"$/g, '')
    if (trimmed.length === 0) continue
    candidates.push(join(trimmed, 'pwsh.exe'))
  }
  // Windows PowerShell 5.1 remains the last-resort fallback on legacy hosts.
  candidates.push(join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'))
  return candidates
}

/**
 * Whether a candidate can be spawned. lstat opens the entry itself instead of
 * following reparse points, so it sees the Store app execution alias where
 * stat hits the target's ACL (EACCES); Node reports that alias as a symlink
 * on current releases and as a plain file on older ones, and CreateProcess
 * resolves either shape. A real directory never matches.
 */
function candidateExists(candidate: string): boolean {
  try {
    const stat = lstatSync(candidate)
    return stat.isFile() || stat.isSymbolicLink()
  } catch {
    // ENOENT (the candidate vanished between listing and probing) is the only
    // expected failure; any other error names an unspawnable path, so false
    // is the safe answer for it too.
    return false
  }
}

/**
 * Resolve the pwsh executable this executor spawns.
 * @param configured - an explicit `pwshPath` config value, trusted as-is.
 * @param env - the environment to probe on Windows; defaults to the process environment.
 * @param platform - the platform to resolve for; defaults to the process platform.
 * @returns the first existing well-known location on Windows (PowerShell 7
 *   install, a PATH entry such as the Microsoft Store install, then Windows
 *   PowerShell 5.1), else `pwsh` for PATH resolution.
 */
export function resolvePwshPath(
  configured?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (configured !== undefined && configured.length > 0) return configured
  if (platform === 'win32') {
    for (const candidate of candidatePwshPaths(env)) {
      if (candidateExists(candidate)) return candidate
    }
  }
  return 'pwsh'
}

/** Well-known Git Bash locations on Windows, excluding the WSL System32 stub unless nothing else exists. */
export function candidateGitBashPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const programFiles = env.ProgramFiles ?? 'C:\\Program Files'
  const programFilesX86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const localAppData = env.LOCALAPPDATA ?? env.LocalAppData
  const seen = new Set<string>()
  const ordered: string[] = []
  const add = (candidate: string): void => {
    const key = candidate.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      ordered.push(candidate)
    }
  }
  add(join(programFiles, 'Git', 'bin', 'bash.exe'))
  add(join(programFiles, 'Git', 'usr', 'bin', 'bash.exe'))
  add(join(programFilesX86, 'Git', 'bin', 'bash.exe'))
  add(join(programFilesX86, 'Git', 'usr', 'bin', 'bash.exe'))
  if (localAppData) {
    add(join(localAppData, 'Programs', 'Git', 'bin', 'bash.exe'))
    add(join(localAppData, 'Programs', 'Git', 'usr', 'bin', 'bash.exe'))
  }
  for (const entry of (env.PATH ?? '').split(';')) {
    const trimmed = entry.trim().replace(/^"|"$/g, '')
    if (trimmed.length === 0) continue
    // Skip Windows System32/WindowsApps WSL stubs which frequently fail when WSL is unconfigured.
    if (/\\system32$/iu.test(trimmed) || /\\windowsapps$/iu.test(trimmed)) continue
    add(join(trimmed, 'bash.exe'))
  }
  return ordered
}

/** Resolve the Windows Command Prompt (`cmd.exe`) executable. */
export function resolveCmdPath(env: NodeJS.ProcessEnv = process.env): string {
  const comspec = env.ComSpec ?? env.COMSPEC
  if (comspec && candidateExists(comspec)) return comspec
  const systemRoot = env.SystemRoot ?? 'C:\\Windows'
  const fallback = join(systemRoot, 'System32', 'cmd.exe')
  return candidateExists(fallback) ? fallback : 'cmd.exe'
}

/** Infer shell dialect from an explicitly configured executable path. */
function inferShellKind(executablePath: string): WindowsShellKind {
  const name = (executablePath.split(/[\\/]/u).pop() ?? '').toLowerCase()
  if (name === 'bash.exe' || name === 'bash' || name === 'sh.exe' || name === 'sh') return 'git-bash'
  if (name === 'cmd.exe' || name === 'cmd') return 'cmd'
  return 'pwsh'
}

/** Verify an executable can actually spawn (not blocked by corporate AppLocker/GPO EPERM). */
function defaultSpawnProbe(kind: WindowsShellKind, executablePath: string): boolean {
  const args = kind === 'pwsh'
    ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'exit 0']
    : kind === 'git-bash'
      ? ['-c', 'exit 0']
      : ['/d', '/s', '/c', 'exit 0']
  try {
    const res = spawnSync(executablePath, args, {
      timeout: 5_000,
      stdio: 'ignore',
      windowsHide: true,
    })
    return res.error === undefined && res.status === 0
  } catch {
    return false
  }
}

/**
 * Resolve the best actually-runnable Windows shell with automatic corporate-desktop fallback:
 *   PowerShell (pwsh 7 / Windows PowerShell 5.1) -> Git Bash (bash.exe) -> Command Prompt (cmd.exe).
 * On non-Windows hosts or when `configured` is explicitly set, returns directly without spawning.
 */
export function resolveWindowsShell(
  configured?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  probe: ShellSpawnProbe = defaultSpawnProbe,
): ResolvedWindowsShell {
  if (configured !== undefined && configured.length > 0) {
    return { kind: inferShellKind(configured), path: configured }
  }
  if (platform !== 'win32') {
    return { kind: 'pwsh', path: resolvePwshPath(configured, env, platform) }
  }
  for (const candidate of candidatePwshPaths(env)) {
    if (candidateExists(candidate) && probe('pwsh', candidate)) {
      return { kind: 'pwsh', path: candidate }
    }
  }
  for (const candidate of candidateGitBashPaths(env)) {
    if (candidateExists(candidate) && probe('git-bash', candidate)) {
      return { kind: 'git-bash', path: candidate }
    }
  }
  const cmdPath = resolveCmdPath(env)
  return { kind: 'cmd', path: cmdPath }
}
