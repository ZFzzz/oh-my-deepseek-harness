/** Reject missing or stale required payloads and ensure retired pet packages are absent before sealing a Desktop runtime. */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { agentBrowserCliPackage } from './materialize-agent-browser-cli.ts'

const FEATURES = [
  ['packages/bundle/nq-web', ['cordis.patch.yml', 'presets']],
  ['packages/bundle/nq-peer-chat', ['cordis.patch.yml', 'lib/index.js', 'lib/client.js']],
  ['packages/bundle/nq-kb', ['cordis.patch.yml', 'lib/index.js', 'lib/client.js']],
  ['packages/bundle/web-app', ['cordis.patch.yml']],
  ['packages/plan/spec-mode', ['skills/grill-me']],
  ['packages/experimental/browser-use-agent-browser', ['lib/index.js', 'README.md']],
  ['packages/experimental/computer-use-agent-desktop', ['lib/index.js', 'README.md']],
  ['packages/bundle/nq-purge', ['cordis.patch.yml']],
  ['packages/bundle/nq-context', ['cordis.patch.yml']],
  ['packages/bundle/nq-notify-me', ['cordis.patch.yml']],
  ['packages/bundle/nq-rewind', ['cordis.patch.yml']],
  ['packages/bundle/nq-plan-note', ['cordis.patch.yml']],
  ['packages/bundle/nq-deep-ptc', ['cordis.patch.yml']],
  ['packages/util/official-bundles', ['lib/index.js']],
  ['packages/preset/agent-preset', ['skills']],
  ['packages/skill/skill-office', ['assets', 'lib/index.js']],
  ['packages/client/ui-chat', ['lib/client.js']],
  ['packages/client/ui-subagent', ['lib/client.js']],
  ['packages/client/ui-settings-subagent', ['lib/client.js']],
  ['packages/subagent/tool-subagent', ['lib/index.js']],
  ['packages/web/tool-web', ['lib/index.js']],
  ['packages/client/ui-settings-web-search', ['lib/client.js']],
  ['packages/client/ui-settings-agent-loop', ['lib/client.js']],
  ['packages/client/ui-plugin-manager', ['lib/client.js']],
  ['packages/client/ui-skill-store', ['lib/client.js']],
  ['packages/client/ui-sidebar-terminal', ['lib/client.js', 'lib/client.terminal.js']],
  ['packages/client/ui-primitives', ['lib/index.js']],
  ['packages/shell/tool-bash', ['lib/index.js']],
  ['packages/llm/llm-pi-ai', ['lib/index.js']],
  ['vendor/dsh-purge-community', ['lib', 'presets/unrestricted', 'skills']],
  ['vendor/dsh-context', ['lib', 'cordis.patch.yml']],
  ['vendor/dsh-notify-me', ['lib', 'cordis.patch.yml']],
  ['vendor/dsh-rewind-plugin', ['lib', 'cordis.patch.yml']],
  ['vendor/dsh-plan-note', ['lib', 'cordis.patch.yml']],
  ['vendor/dsh-deep-ptc-mode', ['lib', 'cordis.patch.yml']],
] as const

/**
 * Compare required feature bytes with this checkout's freshly built artifacts.
 * @param runtimeRoot - Materialized runtime with flattened node_modules.
 * @param repositoryRoot - Checkout used to build the local installer.
 * @returns Number of feature files checked; throws on a missing file, version mismatch or stale bytes.
 */
export function verifyLocalFeatures(
  runtimeRoot: string,
  repositoryRoot = resolve(import.meta.dirname, '../../..'),
  target: { platform: NodeJS.Platform; arch: string } = { platform: process.platform, arch: process.arch },
): number {
  for (const name of ['@deepseek-ai/dsh-nq-pet', 'dsh-pet']) {
    if (existsSync(join(runtimeRoot, 'node_modules', name))) {
      throw new Error(`desktop features: retired pet package present: ${name}`)
    }
  }
  for (const name of ['@deepseek-ai/dsh-nq-startup', '@deepseek-ai/dsh-nq-startup-screen', '@deepseek-ai/dsh-nq-boot-animation', 'dsh-startup-screen', 'dsh-boot-animation']) {
    if (existsSync(join(runtimeRoot, 'node_modules', name))) {
      throw new Error(`desktop features: retired startup animation package present: ${name}`)
    }
  }
  let checked = 0
  for (const [directory, entries] of FEATURES) {
    const source = join(repositoryRoot, directory)
    const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as { name: string; version: string }
    const destination = join(runtimeRoot, 'node_modules', manifest.name)
    const installed = JSON.parse(readFileSync(join(destination, 'package.json'), 'utf8')) as { version: string }
    if (installed.version !== manifest.version) throw new Error(`desktop features: stale ${manifest.name}@${installed.version}; expected ${manifest.version}`)
    const compare = (path: string): void => {
      if (statSync(join(source, path)).isDirectory()) {
        for (const entry of readdirSync(join(source, path))) compare(join(path, entry))
        return
      }
      // Source maps, caches, build metadata and VCS dotfiles are intentionally excluded from releases.
      if (path.endsWith('.map') || path.endsWith('.tsbuildinfo') || /\.d\.[cm]?ts$/u.test(path)
          || path.endsWith('.gitignore') || path.endsWith('.pyc') || path.split('/').includes('__pycache__')) return
      if (!readFileSync(join(source, path)).equals(readFileSync(join(destination, path)))) {
        throw new Error(`desktop features: stale payload ${manifest.name}/${path}`)
      }
      checked++
    }
    for (const entry of entries) compare(entry)
  }
  const cliName = agentBrowserCliPackage(target)
  const browserRoot = join(runtimeRoot, 'node_modules', 'agent-browser')
  const browserManifest = JSON.parse(readFileSync(join(browserRoot, 'package.json'), 'utf8')) as { version: string; license?: string }
  if (browserManifest.version !== '0.45.0') throw new Error(`desktop features: agent-browser version ${browserManifest.version}; expected 0.45.0`)
  if (browserManifest.license !== 'Apache-2.0') throw new Error(`desktop features: agent-browser license ${String(browserManifest.license)}; expected Apache-2.0`)
  const browserRequire = createRequire(join(browserRoot, 'package.json'))
  const browserPackage = browserRequire.resolve(`${cliName}/package.json`)
  const browserBinary = join(browserPackage, '..', 'bin', target.platform === 'win32' ? 'agent-browser.exe' : 'agent-browser')
  const browserBinaryMode = statSync(browserBinary).mode
  if (target.platform !== 'win32' && (browserBinaryMode & 0o111) === 0) {
    throw new Error(`desktop features: agent-browser CLI is not executable for ${target.platform}-${target.arch}`)
  }
  checked++

  const desktopSuffix = target.platform === 'darwin'
    ? `darwin-${target.arch}`
    : target.platform === 'win32'
      ? 'win32-x64.exe'
      : target.platform === 'linux'
        ? `linux-${target.arch}`
        : undefined
  if (desktopSuffix === undefined) throw new Error(`desktop features: no agent-desktop native CLI for ${target.platform}-${target.arch}`)
  const desktopRoot = join(runtimeRoot, 'node_modules', 'agent-desktop')
  const desktopManifest = JSON.parse(readFileSync(join(desktopRoot, 'package.json'), 'utf8')) as { version: string; license?: string }
  if (desktopManifest.version !== '1.4.0') throw new Error(`desktop features: agent-desktop version ${desktopManifest.version}; expected 1.4.0`)
  if (desktopManifest.license !== 'Apache-2.0') throw new Error(`desktop features: agent-desktop license ${String(desktopManifest.license)}; expected Apache-2.0`)
  const desktopBinaries = [
    `agent-desktop-${desktopSuffix}`,
    ...(target.platform === 'darwin' ? [`agent-desktop-macos-helper-darwin-${target.arch}`] : []),
    ...(target.platform === 'linux' ? [`agent-desktop-linux-clipboard-owner-linux-${target.arch}`] : []),
  ]
  for (const name of desktopBinaries) {
    const desktopBinary = join(desktopRoot, 'bin', name)
    const binaryMode = statSync(desktopBinary).mode
    if (target.platform !== 'win32' && (binaryMode & 0o111) === 0) {
      throw new Error(`desktop features: agent-desktop ${name} is not executable for ${target.platform}-${target.arch}`)
    }
    const expectedHash = readFileSync(`${desktopBinary}.sha256`, 'utf8').trim()
    const actualHash = createHash('sha256').update(readFileSync(desktopBinary)).digest('hex')
    if (expectedHash !== actualHash) throw new Error(`desktop features: agent-desktop checksum mismatch for ${name}`)
  }
  checked += desktopBinaries.length
  return checked
}
