/** Copy the selected agent-browser optional native package into the sealed runtime's flat module tree. */
import { cpSync, readFileSync, realpathSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/** Platform-specific package that contains agent-browser's native launcher. */
export function agentBrowserCliPackage(target: { platform: NodeJS.Platform; arch: string }): string {
  if (target.platform === 'darwin') return `@agent-browser/cli-darwin-${target.arch}`
  if (target.platform === 'win32') return '@agent-browser/cli-win32-x64-msvc'
  if (target.platform === 'linux') return `@agent-browser/cli-linux-${target.arch}-gnu`
  throw new Error(`desktop runtime: no agent-browser CLI for ${target.platform}-${target.arch}`)
}

/**
 * Materialize pnpm's optional native dependency beside the flattened JS package.
 * @param installedModules - production node_modules tree before flattening.
 * @param runtimeRoot - sealed runtime root receiving node_modules.
 * @param target - Electron platform and architecture.
 * @returns the package name copied into the runtime.
 */
export function materializeAgentBrowserCli(
  installedModules: string,
  runtimeRoot: string,
  target: { platform: NodeJS.Platform; arch: string },
): string {
  const packageName = agentBrowserCliPackage(target)
  const browserRoot = realpathSync(join(installedModules, 'agent-browser'))
  const browserRequire = createRequire(join(browserRoot, 'package.json'))
  const sourceManifest = browserRequire.resolve(`${packageName}/package.json`)
  const sourceRoot = dirname(sourceManifest)
  const version = (JSON.parse(readFileSync(sourceManifest, 'utf8')) as { version?: unknown }).version
  if (version !== '0.45.0') throw new Error(`desktop runtime: ${packageName}@${String(version)}; expected 0.45.0`)
  const destination = join(runtimeRoot, 'node_modules', packageName)
  mkdirSync(dirname(destination), { recursive: true })
  cpSync(sourceRoot, destination, { recursive: true, dereference: true })
  return packageName
}
