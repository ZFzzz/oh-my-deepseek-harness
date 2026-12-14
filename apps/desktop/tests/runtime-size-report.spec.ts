import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { desktopApplicationSizeReport, desktopRuntimeSizeReport } from '../scripts/runtime-size-report.ts'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import type { DesktopRuntimeDescriptor } from '../src/runtime-tree.ts'

it('ranks physical package copies by bytes and accounts for files outside packages', () => {
  const file = (path: string, bytes: number) => ({ path, bytes, sha256: '', executable: false })
  const descriptor: DesktopRuntimeDescriptor = {
    schemaVersion: 1, platform: 'win32', arch: 'x64', sharedPackages: [],
    release: { schemaVersion: 1, version: '1.0.1', nodeVersion: '24.19.0', pnpmVersion: '11.28.5',
      hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION },
    files: [
      file('node_modules/z/package.json', 2),
      file('node_modules/@scope/a/lib/main.js', 4),
      file('node_modules/@scope/a/package.json', 7),
      file('node_modules/z/node_modules/@scope/a/index.js', 2),
      file('node_modules/tool', 3),
      file('package.json', 1),
    ],
  }
  expect(desktopRuntimeSizeReport(descriptor)).toEqual({
    version: '1.0.1', platform: 'win32', arch: 'x64', bytes: 19, files: 6, otherBytes: 4,
    packages: [
      { name: '@scope/a', path: 'node_modules/@scope/a', bytes: 11, files: 2 },
      { name: 'z', path: 'node_modules/z', bytes: 2, files: 1 },
      { name: '@scope/a', path: 'node_modules/z/node_modules/@scope/a', bytes: 2, files: 1 },
    ],
  })
})

it('counts assembled archive, unpacked resources, and offline components separately', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-application-size-'))
  try {
    for (const [name, size] of [
      ['MacOS/app', 9],
      ['Resources/app.asar', 8],
      ['Resources/app.asar.unpacked/native.node', 7],
      ['Resources/runtime/primary-runtime/dependencies/node/bin/node', 6],
      ['Resources/runtime/primary-runtime/runtime.json', 5],
      ['Resources/runtime/chrome-connector/extension/manifest.json', 4],
    ] as const) {
      const path = join(root, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, Buffer.alloc(size))
    }
    expect(await desktopApplicationSizeReport(root, join(root, 'Resources'))).toEqual({
      bytes: 39, areas: [
        { area: 'application and Electron', bytes: 9, files: 1 },
        { area: 'app.asar', bytes: 8, files: 1 },
        { area: 'app.asar.unpacked', bytes: 7, files: 1 },
        { area: 'runtime/node', bytes: 6, files: 1 },
        { area: 'runtime/primary-runtime', bytes: 5, files: 1 },
        { area: 'runtime/chrome-connector', bytes: 4, files: 1 },
      ],
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
