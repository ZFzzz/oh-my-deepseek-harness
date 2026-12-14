/** Desktop carriers keep Node.js and pnpm; payloads omit Python and resolve an installed interpreter on demand. */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { preparePrimaryRuntime as preparePayload, smokePrimaryRuntime as smokePayload } from '../../../scripts/primary-runtime/prepare.ts'
import { resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from '../scripts/desktop-build-paths.mjs'
import { preparePrimaryRuntime, smokePrimaryRuntime } from '../scripts/prepare-primary-runtime.ts'

vi.mock('../../../scripts/primary-runtime/prepare.ts', () => ({ preparePrimaryRuntime: vi.fn(), smokePrimaryRuntime: vi.fn() }))
vi.mock('../scripts/desktop-build-paths.mjs', () => ({ resolveDesktopBuildTarget: vi.fn(), resolveDesktopTargetBuildPaths: vi.fn() }))

afterEach(() => { vi.resetAllMocks() })

const buildPaths = { runtime: '/build/runtime', downloads: '/build/downloads' } as ReturnType<typeof resolveDesktopTargetBuildPaths>

it('rejects a Python-only native Desktop payload before executing interpreters', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-python-only-'))
  try {
    await writeFile(join(root, 'runtime.json'), JSON.stringify({
      desktopVersion: '1.0.0', platform: process.platform, arch: process.arch,
      python: '3.12.14', pythonPackages: { numpy: '2.3.5', pandas: '3.0.1' },
    }))
    expect(() => { smokePrimaryRuntime(root) }).toThrow('Desktop payload must declare node and pnpm')
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('rejects a native Desktop payload declaring Python without distribution versions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-stale-python-'))
  try {
    await writeFile(join(root, 'runtime.json'), JSON.stringify({
      desktopVersion: '1.0.0', platform: process.platform, arch: process.arch,
      python: '3.12.14', node: '24.21.0', pnpm: '11.7.0', pythonPackages: {},
    }))
    expect(() => { smokePrimaryRuntime(root) }).toThrow('missing Python distribution versions')
    expect(smokePayload).not.toHaveBeenCalled()
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('accepts a Python-less native Desktop payload with Node.js and pnpm', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-pythonless-'))
  try {
    await writeFile(join(root, 'runtime.json'), JSON.stringify({
      desktopVersion: '1.0.0', platform: process.platform, arch: process.arch,
      node: '24.21.0', pnpm: '11.7.0', pythonPackages: {},
    }))
    expect(() => { smokePrimaryRuntime(root) }).not.toThrow()
    expect(smokePayload).toHaveBeenCalledWith(root, expect.anything())
  } finally { await rm(root, { recursive: true, force: true }) }
})

it.each([['win-x64', true], ['mac-arm64', true], ['mac-x64', true]] as const)(
  'prepares the %s payload with skipPython=%s and defers smoke when requested', async (target, skipPython) => {
    vi.mocked(resolveDesktopBuildTarget).mockReturnValue(target)
    vi.mocked(resolveDesktopTargetBuildPaths).mockReturnValue(buildPaths)
    await preparePrimaryRuntime({ deferSmoke: true })
    expect(preparePayload).toHaveBeenCalledWith(expect.objectContaining({
      target, skipPython, output: buildPaths.runtime, cache: buildPaths.downloads,
    }))
    expect(smokePayload).not.toHaveBeenCalled()
  })

it('runs the shared payload smoke after preparation unless deferred', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-prepared-'))
  try {
    const runtime = join(directory, 'runtime')
    await mkdir(join(runtime, 'primary-runtime'), { recursive: true })
    await writeFile(join(runtime, 'primary-runtime', 'runtime.json'), JSON.stringify({
      desktopVersion: '1.0.0', platform: process.platform, arch: process.arch,
      node: '24.21.0', pnpm: '11.7.0', pythonPackages: {},
    }))
    vi.mocked(resolveDesktopBuildTarget).mockReturnValue('mac-arm64')
    vi.mocked(resolveDesktopTargetBuildPaths).mockReturnValue({ runtime, downloads: join(directory, 'downloads') } as ReturnType<typeof resolveDesktopTargetBuildPaths>)
    await preparePrimaryRuntime()
    expect(smokePayload).toHaveBeenCalledWith(join(runtime, 'primary-runtime'), expect.anything())
  } finally { await rm(directory, { recursive: true, force: true }) }
})
