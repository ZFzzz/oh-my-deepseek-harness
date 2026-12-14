import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { candidateGitBashPaths, resolveWindowsShell } from '../src/resolve.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('Windows corporate-desktop shell fallback', () => {
  it('falls back to Git Bash when PowerShell exists but spawn is blocked (EPERM), then to cmd.exe', () => {
    const root = mkdtempSync(join(tmpdir(), 'nq-win-shell-'))
    dirs.push(root)
    const pf = join(root, 'ProgramFiles')
    const sys = join(root, 'Windows')
    const pwsh = join(pf, 'PowerShell', '7', 'pwsh.exe')
    const ps51 = join(sys, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const gitBash = join(pf, 'Git', 'bin', 'bash.exe')
    const cmd = join(sys, 'System32', 'cmd.exe')
    for (const file of [pwsh, ps51, gitBash, cmd]) {
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, 'stub')
    }
    const env = { ProgramFiles: pf, SystemRoot: sys, ComSpec: cmd, PATH: '' }

    // 1. PowerShell works -> uses PowerShell
    expect(resolveWindowsShell(undefined, env, 'win32', (kind) => kind === 'pwsh')).toEqual({
      kind: 'pwsh',
      path: pwsh,
    })

    // 2. PowerShell blocked by GPO/AppLocker -> falls back to Git Bash
    expect(resolveWindowsShell(undefined, env, 'win32', (kind) => kind === 'git-bash')).toEqual({
      kind: 'git-bash',
      path: gitBash,
    })

    // 3. Both PowerShell and Git Bash unavailable -> falls back to cmd.exe
    expect(resolveWindowsShell(undefined, env, 'win32', () => false)).toEqual({
      kind: 'cmd',
      path: cmd,
    })
  })

  it('infers dialect from explicitly configured executable without probing', () => {
    expect(resolveWindowsShell('C:\\Program Files\\Git\\bin\\bash.exe', {}, 'win32', () => false)).toEqual({
      kind: 'git-bash',
      path: 'C:\\Program Files\\Git\\bin\\bash.exe',
    })
    expect(resolveWindowsShell('C:\\Windows\\System32\\cmd.exe', {}, 'win32', () => false)).toEqual({
      kind: 'cmd',
      path: 'C:\\Windows\\System32\\cmd.exe',
    })
  })

  it('skips WSL System32 and WindowsApps bash stubs in PATH', () => {
    const paths = candidateGitBashPaths({
      ProgramFiles: 'C:\\Program Files',
      PATH: 'C:\\Windows\\System32;C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps;D:\\Tools\\Git\\bin',
    })
    expect(paths.some(p => /system32/iu.test(p))).toBe(false)
    expect(paths.some(p => /windowsapps/iu.test(p))).toBe(false)
    expect(paths.some(p => p.includes('Tools'))).toBe(true)
  })
})
