import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { agentBrowserCliPackage, materializeAgentBrowserCli } from '../scripts/materialize-agent-browser-cli.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

it.each([
  { platform: 'darwin', arch: 'arm64' },
  { platform: 'darwin', arch: 'x64' },
  { platform: 'win32', arch: 'x64' },
  { platform: 'win32', arch: 'arm64' },
] as const)('copies a real flat native package for $platform-$arch and retains its executable/license', ({ platform, arch }) => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-browser-cli-'))
  roots.push(root)
  const modules = join(root, 'installed', 'node_modules')
  const browser = join(modules, 'agent-browser')
  mkdirSync(join(root, 'installed'), { recursive: true })
  writeFileSync(join(root, 'installed', 'package.json'), '{}')
  mkdirSync(browser, { recursive: true })
  writeFileSync(join(browser, 'package.json'), JSON.stringify({ name: 'agent-browser', version: '0.45.0' }))
  const packageName = agentBrowserCliPackage({ platform, arch })
  const source = join(browser, 'node_modules', packageName)
  const binaryName = platform === 'win32' ? 'agent-browser.exe' : 'agent-browser'
  const binary = join(source, 'bin', binaryName)
  mkdirSync(join(source, 'bin'), { recursive: true })
  writeFileSync(join(source, 'package.json'), JSON.stringify({ name: packageName, version: '0.45.0' }))
  writeFileSync(join(source, 'LICENSE'), 'Apache-2.0')
  writeFileSync(binary, `native ${platform}-${arch}`, { mode: platform === 'win32' ? 0o644 : 0o755 })

  const runtime = join(root, 'runtime')
  expect(materializeAgentBrowserCli(modules, runtime, { platform, arch })).toBe(packageName)
  const copied = join(runtime, 'node_modules', packageName)
  const copiedBinary = join(copied, 'bin', binaryName)
  expect(existsSync(copiedBinary)).toBe(true)
  expect(readFileSync(copiedBinary, 'utf8')).toBe(`native ${platform}-${arch}`)
  expect(readFileSync(join(copied, 'LICENSE'), 'utf8')).toBe('Apache-2.0')
  if (platform !== 'win32') expect(statSync(copiedBinary).mode & 0o111).toBeGreaterThan(0)
})
