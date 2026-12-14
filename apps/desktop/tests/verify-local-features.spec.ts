import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { verifyLocalFeatures } from '../scripts/verify-local-features.ts'
import { agentBrowserCliPackage, materializeAgentBrowserCli } from '../scripts/materialize-agent-browser-cli.ts'

function fixture(): { root: string; feature: string } {
  const root = mkdtempSync(join(tmpdir(), 'desktop-features-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const repository = resolve(import.meta.dirname, '../../..')
  for (const file of globSync(['packages/*/*/package.json', 'vendor/*/package.json'], { cwd: repository })) {
    const source = join(repository, file)
    const { name } = JSON.parse(readFileSync(source, 'utf8')) as { name: string }
    if (name === 'dsh-pet' || name === '@deepseek-ai/dsh-nq-pet') continue
    if (['@deepseek-ai/dsh-nq-startup',
      '@deepseek-ai/dsh-nq-startup-screen', '@deepseek-ai/dsh-nq-boot-animation',
      'dsh-startup-screen', 'dsh-boot-animation'].includes(name)) continue
    const destination = join(root, 'node_modules', name)
    mkdirSync(dirname(destination), { recursive: true })
    symlinkSync(dirname(source), destination, 'dir')
  }
  for (const name of ['agent-browser', 'agent-desktop']) {
    const destination = join(root, 'node_modules', name)
    mkdirSync(dirname(destination), { recursive: true })
    cpSync(realpathSync(join(repository, 'apps/desktop-host/node_modules', name)), destination, { recursive: true, dereference: true })
  }
  materializeAgentBrowserCli(join(repository, 'apps/desktop-host/node_modules'), root, { platform: process.platform, arch: process.arch })
  const feature = join(root, 'node_modules/@deepseek-ai/dsh-nq-web')
  unlinkSync(feature)
  cpSync(join(repository, 'packages/bundle/nq-web'), feature, { recursive: true, filter: path => !path.includes('node_modules') })
  return { root, feature }
}

it('accepts current feature bytes and rejects an old package version', () => {
  const { root, feature } = fixture()
  expect(verifyLocalFeatures(root)).toBeGreaterThan(100)
  const packagePath = agentBrowserCliPackage({ platform: process.platform, arch: process.arch })
  const binaryName = process.platform === 'win32' ? 'agent-browser.exe' : 'agent-browser'
  expect(readFileSync(join(root, 'node_modules', packagePath, 'bin', binaryName)).byteLength).toBeGreaterThan(0)
  const path = join(feature, 'package.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { version: string }
  manifest.version = '0.0.0-old'
  writeFileSync(path, JSON.stringify(manifest))
  expect(() => verifyLocalFeatures(root)).toThrow('stale @deepseek-ai/dsh-nq-web@0.0.0-old')
})

it('launches agent-browser from the flattened runtime and validates desktop native companions', () => {
  const { root } = fixture()
  expect(verifyLocalFeatures(root)).toBeGreaterThan(100)
  const launcher = join(root, 'node_modules', 'agent-browser', 'bin', 'agent-browser.js')
  expect(execFileSync(process.execPath, [launcher, '--version'], { encoding: 'utf8' }).trim()).toBe('agent-browser 0.45.0')
  expect(existsSync(join(root, 'node_modules', 'agent-desktop', 'bin', 'agent-desktop-macos-helper-darwin-arm64'))).toBe(process.platform === 'darwin' && process.arch === 'arm64')
})

it('rejects changed feature bytes and a missing feature file', () => {
  const { root, feature } = fixture()
  const patch = join(feature, 'cordis.patch.yml')
  writeFileSync(patch, '[]')
  expect(() => verifyLocalFeatures(root)).toThrow('stale payload')
  unlinkSync(patch)
  expect(() => verifyLocalFeatures(root)).toThrow('ENOENT')
})

it.each(['@deepseek-ai/dsh-nq-pet', 'dsh-pet'])('rejects retired pet package %s in the main runtime', (name) => {
  const { root } = fixture()
  const repository = resolve(import.meta.dirname, '../../..')
  const source = name === 'dsh-pet' ? join(repository, 'vendor/dsh-pet') : join(repository, 'packages/bundle/nq-pet')
  const destination = join(root, 'node_modules', name)
  mkdirSync(dirname(destination), { recursive: true })
  symlinkSync(source, destination, 'dir')
  expect(() => verifyLocalFeatures(root)).toThrow(`retired pet package present: ${name}`)
})
