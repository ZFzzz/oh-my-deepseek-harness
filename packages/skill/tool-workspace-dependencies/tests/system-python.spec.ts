/** Installed-Python discovery: candidate order, probe classification, and guidance, without real interpreters. */

import * as childProcess from 'node:child_process'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveSystemPython, systemPythonCandidates, systemPythonGuidance, SYSTEM_PYTHON_DISTRIBUTIONS } from '../src/system-python.ts'

const probe = vi.hoisted(() => vi.fn())

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof childProcess>()
  const { promisify } = await import('node:util')
  return { ...actual, execFile: Object.assign(vi.fn(), { [promisify.custom]: probe }) }
})

beforeEach(() => {
  probe.mockReset()
  probe.mockRejectedValue(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
})
afterEach(() => { vi.resetAllMocks() })

function probeOutput(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    executable: '/usr/bin/python3.12', version: '3.12.14', bits: 64, missing: [],
    sitePackages: '/usr/lib/python3.12/site-packages', distributions: { numpy: '2.3.5' },
    ...overrides,
  })
}

const windowsEnv = {
  PYTHON: 'C:\\custom\\python.exe',
  PATH: 'C:\\bin;C:\\tools',
  LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
  ProgramFiles: 'C:\\Program Files',
  SystemDrive: 'C:',
}

it('orders Windows candidates from configuration through the launcher, PATH and common directories', () => {
  const candidates = systemPythonCandidates({ configured: 'C:\\explicit\\python.exe', env: windowsEnv, platform: 'win32' })
  expect(candidates.map(({ command, origin, args }) => [command, origin, args])).toEqual([
    ['C:\\explicit\\python.exe', 'configured', []],
    ['C:\\custom\\python.exe', 'environment', []],
    ['py', 'launcher', ['-3']],
    [join('C:\\bin', 'python3.exe'), 'path', []],
    [join('C:\\bin', 'python.exe'), 'path', []],
    [join('C:\\tools', 'python3.exe'), 'path', []],
    [join('C:\\tools', 'python.exe'), 'path', []],
    ...[join(windowsEnv.LOCALAPPDATA, 'Programs', 'Python'), windowsEnv.ProgramFiles, 'C:\\'].flatMap(root =>
      ['313', '312'].map(suffix => [join(root, `Python${suffix}`, 'python.exe'), 'common-directory', []])),
  ])
})

it('orders macOS candidates through PATH, frameworks and Homebrew directories', () => {
  const candidates = systemPythonCandidates({ env: { PATH: '/custom/bin' }, platform: 'darwin' })
  expect(candidates.map(({ command, origin }) => [command, origin])).toEqual([
    [join('/custom/bin', 'python3'), 'path'],
    [join('/custom/bin', 'python'), 'path'],
    ['/Library/Frameworks/Python.framework/Versions/3.13/bin/python3.13', 'common-directory'],
    ['/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12', 'common-directory'],
    ...['/opt/homebrew/bin', '/usr/local/bin'].flatMap(directory =>
      ['3.13', '3.12'].map(version => [join(directory, `python${version}`), 'common-directory'])),
  ])
})

it('orders Linux candidates through PATH and system directories', () => {
  const candidates = systemPythonCandidates({ env: {}, platform: 'linux' })
  expect(candidates.map(({ command, origin }) => [command, origin])).toEqual([
    ...['/usr/local/bin', '/usr/bin'].flatMap(directory =>
      ['3.13', '3.12'].map(version => [join(directory, `python${version}`), 'common-directory'])),
  ])
})

it('tries duplicate commands once, skips empty entries, and reads the Windows Path spelling', () => {
  const candidates = systemPythonCandidates({
    configured: join('/bin', 'python3'),
    env: { PYTHON: '', Path: `/bin${delimiter}${delimiter}/usr/bin` },
    platform: 'linux',
  })
  expect(candidates.slice(0, 3).map(({ command, origin }) => [command, origin])).toEqual([
    [join('/bin', 'python3'), 'configured'],
    [join('/bin', 'python'), 'path'],
    [join('/usr/bin', 'python3'), 'path'],
  ])
  expect(candidates.filter(candidate => candidate.command === join('/bin', 'python3'))).toHaveLength(1)
})

it('defaults discovery inputs to the current process', () => {
  const candidates = systemPythonCandidates()
  expect(candidates.length).toBeGreaterThan(0)
  for (const candidate of candidates) expect(candidate.command).not.toBe('')
})

it('returns the first suitable interpreter with its own reported paths and versions', async () => {
  probe.mockResolvedValueOnce({ stdout: probeOutput(), stderr: '' })
  const controller = new AbortController()
  const resolution = await resolveSystemPython({ configured: '/explicit/python3.12', env: {}, platform: 'linux', signal: controller.signal })
  expect(resolution).toEqual({
    status: 'ready', python: '/usr/bin/python3.12', pythonVersion: '3.12.14',
    pythonPackages: '/usr/lib/python3.12/site-packages', pythonDistributions: { numpy: '2.3.5' },
  })
  expect(probe).toHaveBeenCalledTimes(1)
  const [command, args, options] = probe.mock.calls[0] as [string, string[], { timeout: number; windowsHide: boolean; signal: AbortSignal }]
  expect(command).toBe('/explicit/python3.12')
  expect(args.slice(0, 2)).toEqual(['-B', '-c'])
  expect(args[2]).toContain('import json, struct, sys, sysconfig')
  expect(options).toMatchObject({ timeout: 60_000, windowsHide: true, signal: controller.signal })
})

it('reports every rejected candidate before a later suitable one', async () => {
  probe
    .mockRejectedValueOnce(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
    .mockResolvedValueOnce({ stdout: probeOutput({ version: '3.11.9' }), stderr: '' })
    .mockResolvedValueOnce({ stdout: probeOutput({ bits: 32 }), stderr: '' })
    .mockResolvedValueOnce({ stdout: probeOutput({ missing: ['python-docx', 'Pillow'] }), stderr: '' })
    .mockResolvedValueOnce({ stdout: probeOutput({ version: '3.13.7' }), stderr: '' })
  const resolution = await resolveSystemPython({ env: { PATH: '/a:/b:/c:/d:/e' }, platform: 'linux' })
  expect(resolution.status).toBe('ready')
  expect(probe).toHaveBeenCalledTimes(5)
})

it('returns needs-install diagnostics when no candidate qualifies', async () => {
  probe
    .mockRejectedValueOnce(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
    .mockResolvedValueOnce({ stdout: probeOutput({ version: '3.11.9' }), stderr: '' })
    .mockResolvedValueOnce({ stdout: probeOutput({ bits: 32 }), stderr: '' })
    .mockResolvedValueOnce({ stdout: probeOutput({ missing: ['python-docx', 'Pillow'] }), stderr: '' })
    .mockRejectedValueOnce(new Error('permission denied'))
    .mockResolvedValueOnce({ stdout: 'not json', stderr: '' })
  const resolution = await resolveSystemPython({ env: { PATH: '/a:/b:/c' }, platform: 'linux' })
  expect(resolution.status).toBe('needs-install')
  if (resolution.status !== 'needs-install') return
  expect(resolution.candidates.slice(0, 6)).toEqual([
    { command: join('/a', 'python3'), origin: 'path', outcome: 'not-found' },
    { command: join('/a', 'python'), origin: 'path', outcome: 'unsupported-version', detail: '3.11.9' },
    { command: join('/b', 'python3'), origin: 'path', outcome: 'not-64-bit', detail: '32-bit' },
    { command: join('/b', 'python'), origin: 'path', outcome: 'missing-libraries', detail: 'python-docx, Pillow' },
    { command: join('/c', 'python3'), origin: 'path', outcome: 'unusable', detail: 'permission denied' },
    { command: join('/c', 'python'), origin: 'path', outcome: 'unusable', detail: 'invalid probe output' },
  ])
  // Remaining PATH and common-directory candidates fall through to the default ENOENT rejection.
  expect(resolution.candidates.slice(6).every(candidate => candidate.outcome === 'not-found')).toBe(true)
  expect(resolution.candidates.length).toBe(10)
})

it('includes launcher arguments in reported command lines', async () => {
  const resolution = await resolveSystemPython({ env: {}, platform: 'win32' })
  expect(resolution.status).toBe('needs-install')
  if (resolution.status !== 'needs-install') return
  expect(resolution.candidates[0]).toEqual({ command: 'py -3', origin: 'launcher', outcome: 'not-found' })
})

it('reports non-Error probe failures as text', async () => {
  probe.mockRejectedValueOnce('launcher crashed')
  const resolution = await resolveSystemPython({ configured: '/broken/python', env: {}, platform: 'linux' })
  expect(resolution.status).toBe('needs-install')
  if (resolution.status !== 'needs-install') return
  expect(resolution.candidates[0]).toMatchObject({ outcome: 'unusable', detail: 'launcher crashed' })
})

it.each([
  ['a non-object', '42'],
  ['an array', '[]'],
  ['a relative executable', probeOutput({ executable: 'python3.12' })],
  ['a malformed version', probeOutput({ version: '3.12' })],
  ['a fractional bitness', probeOutput({ bits: 64.5 })],
  ['a non-array missing list', probeOutput({ missing: 'numpy' })],
  ['a non-string missing entry', probeOutput({ missing: [3] })],
  ['an empty site-packages path', probeOutput({ sitePackages: '' })],
  ['a null distribution map', probeOutput({ distributions: null })],
  ['an array distribution map', probeOutput({ distributions: [] })],
  ['a non-string distribution version', probeOutput({ distributions: { numpy: 2 } })],
])('rejects probe output with %s', async (_name, stdout) => {
  probe.mockResolvedValueOnce({ stdout, stderr: '' })
  const resolution = await resolveSystemPython({ configured: '/odd/python', env: {}, platform: 'linux' })
  expect(resolution.status).toBe('needs-install')
  if (resolution.status !== 'needs-install') return
  expect(resolution.candidates[0]).toMatchObject({ outcome: 'unusable', detail: 'invalid probe output' })
})

it('propagates caller cancellation instead of reporting needs-install', async () => {
  const controller = new AbortController()
  controller.abort()
  probe.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted'), { code: 'ABORT_ERR' }))
  await expect(resolveSystemPython({ configured: '/slow/python', env: {}, platform: 'linux', signal: controller.signal }))
    .rejects.toThrow('aborted')
})

it.each([
  ['win32', 'Windows installer (64-bit)'],
  ['darwin', 'macOS universal2 installer'],
  ['linux', 'distribution packages'],
] as const)('guides %s users to install, populate and configure the interpreter', (platform, installation) => {
  const guidance = systemPythonGuidance(platform)
  expect(guidance.downloadUrl).toBe('https://www.python.org/downloads/')
  expect(guidance.steps[0]).toContain(installation)
  expect(guidance.steps[1]).toContain(`-m pip install ${SYSTEM_PYTHON_DISTRIBUTIONS.join(' ')}`)
  expect(guidance.steps[2]).toContain('systemPython')
  expect(guidance.steps[2]).toContain('PYTHON')
})

it('defaults guidance to the current platform', () => {
  expect(systemPythonGuidance().steps).toHaveLength(3)
})
