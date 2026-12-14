import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { officeEngineOnDemand, officePackageDirectories, onDemandOfficeEngineExclusion, selectOfficeEngine } from './libreoffice-packages.mjs'

it.each([
  ['darwin', 'arm64', 'darwin-arm64'], ['darwin', 'x64', 'darwin-x64'],
  ['win32', 'arm64', 'win32-arm64'], ['win32', 'x64', 'win32-x64'],
  ['linux', 'x64', 'wasm'], ['linux', 'arm64', 'wasm'],
  ['darwin', 'other', 'wasm'], ['freebsd', 'x64', 'wasm'],
])('selects the declared engine for %s/%s', (platform, arch, expected) => {
  const optionalDependencies = Object.fromEntries(
    ['darwin-arm64', 'darwin-x64', 'win32-arm64', 'win32-x64', 'wasm']
      .map(engine => [`@deepseek-ai/libreoffice-kit-${engine}`, '0.0.1']),
  )
  expect(selectOfficeEngine({ optionalDependencies }, { platform, arch })).toBe(expected)
})

it('selects a declared Linux native target without an OS-specific policy change', () => {
  expect(selectOfficeEngine({ optionalDependencies: { '@deepseek-ai/libreoffice-kit-linux-x64': '1' } },
    { platform: 'linux', arch: 'x64' })).toBe('linux-x64')
})

it('uses WASM when no native targets are declared', () => {
  expect(selectOfficeEngine({}, { platform: 'darwin', arch: 'x64' })).toBe('wasm')
})

it.each([
  ['win32', true], ['darwin', true], ['linux', false],
])('marks %s distributions as engine-on-demand', (platform, expected) => {
  expect(officeEngineOnDemand({ platform })).toBe(expected)
})

it.each([
  ['node_modules/@deepseek-ai/libreoffice-kit-win32-x64', true],
  ['node_modules/@deepseek-ai/libreoffice-kit-win32-x64/prebuilds.json', true],
  ['node_modules/@deepseek-ai/libreoffice-kit-wasm/lib/engine.wasm', true],
  ['node_modules/foo/node_modules/@deepseek-ai/libreoffice-kit-darwin-arm64', true],
  ['node_modules\\@deepseek-ai\\libreoffice-kit-win32-x64\\program', true],
  ['node_modules/@deepseek-ai/libreoffice-kit', false],
  ['node_modules/@deepseek-ai/libreoffice-kit/lib/cli.js', false],
  ['node_modules/@deepseek-ai/other-package', false],
  ['node_modules/tar', false],
])('excludes engine package entries but keeps the wrapper for %s', (path, excluded) => {
  expect(onDemandOfficeEngineExclusion(path) !== undefined).toBe(excluded)
})

const temporaryDirectories: string[] = []
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

async function fixture() {
  const staging = await mkdtemp(join(tmpdir(), 'dsh-office-on-demand-'))
  temporaryDirectories.push(staging)
  async function packageAt(name: string, fields: Record<string, unknown> = {}) {
    const directory = join(staging, 'node_modules', name)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...fields }))
    return directory
  }
  return { staging, packageAt }
}

it('omits a missing engine from an on-demand closure while keeping the wrapper', async () => {
  const { staging, packageAt } = await fixture()
  await packageAt('@deepseek-ai/libreoffice-kit', {
    optionalDependencies: { '@deepseek-ai/libreoffice-kit-win32-x64': '0.1.5' },
  })
  const packages = await officePackageDirectories(staging, { platform: 'win32', arch: 'x64' }, { engineOnDemand: true })
  expect(packages).toEqual([join(staging, 'node_modules', '@deepseek-ai', 'libreoffice-kit')])
})

it('still includes a staged engine in an on-demand closure', async () => {
  const { staging, packageAt } = await fixture()
  await packageAt('@deepseek-ai/libreoffice-kit', {
    optionalDependencies: { '@deepseek-ai/libreoffice-kit-win32-x64': '0.1.5' },
  })
  await packageAt('@deepseek-ai/libreoffice-kit-win32-x64')
  const packages = await officePackageDirectories(staging, { platform: 'win32', arch: 'x64' }, { engineOnDemand: true })
  expect(packages).toEqual([
    join(staging, 'node_modules', '@deepseek-ai', 'libreoffice-kit'),
    join(staging, 'node_modules', '@deepseek-ai', 'libreoffice-kit-win32-x64'),
  ])
})

it('keeps rejecting a missing engine without the on-demand option', async () => {
  const { staging, packageAt } = await fixture()
  await packageAt('@deepseek-ai/libreoffice-kit', {
    optionalDependencies: { '@deepseek-ai/libreoffice-kit-win32-x64': '0.1.5' },
  })
  await expect(officePackageDirectories(staging, { platform: 'win32', arch: 'x64' }))
    .rejects.toThrow('Office engine @deepseek-ai/libreoffice-kit-win32-x64 required for win32/x64 is missing.')
  await expect(officePackageDirectories(staging, { platform: 'win32', arch: 'x64' }, { engineOnDemand: false }))
    .rejects.toThrow('Office engine @deepseek-ai/libreoffice-kit-win32-x64 required for win32/x64 is missing.')
})

it('still rejects missing required dependencies in an on-demand closure', async () => {
  const { staging, packageAt } = await fixture()
  await packageAt('@deepseek-ai/libreoffice-kit', { dependencies: { 'dsh-missing-office-fixture': '1' } })
  await expect(officePackageDirectories(staging, { platform: 'win32', arch: 'x64' }, { engineOnDemand: true }))
    .rejects.toThrow('dsh-missing-office-fixture required by @deepseek-ai/libreoffice-kit is missing')
})
