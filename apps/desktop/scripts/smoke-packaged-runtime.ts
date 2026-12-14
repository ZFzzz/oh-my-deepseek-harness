/** Validate the assembled application, including native Office conversion outside ASAR. */
import { execFileSync } from 'node:child_process'
import { access, readFile, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { readAsar } from 'app-builder-lib/out/asar/asar.js'
import { resolveDesktopBuildVersion } from './desktop-build-version.mjs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'
import { verifyRuntimeArchive } from './verify-runtime-archive.ts'
import { desktopApplicationSizeReport } from './runtime-size-report.ts'
import { checkChromeConnector } from '../src/chrome-registration.ts'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const windows = target === 'win-x64'
const artifacts = desktopArtifactOutput(paths, { unsigned: values.unsigned, skipNotarization: values['skip-notarization'] }).directory
const application = windows ? join(artifacts, 'win-unpacked')
  : join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', 'Nous·Quest.app', 'Contents')
const resources = join(application, windows ? 'resources' : 'Resources')
const executable = windows ? join(application, 'NousQuest.exe') : join(application, 'MacOS', 'Nous·Quest')
const archive = join(resources, 'app.asar')
const { version: productVersion } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const expectedVersion = resolveDesktopBuildVersion(process.env, productVersion)
const assembled = await readAsar(archive)
const { version } = JSON.parse((await assembled.readFile('package.json')).toString('utf8'))
if (version !== expectedVersion) throw new Error(`desktop package: ASAR version ${version}, expected ${expectedVersion}`)
if (!windows) {
  const plist = join(application, 'Info.plist')
  const bundleVersion = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', plist], { encoding: 'utf8' }).trim()
  if (bundleVersion !== expectedVersion) throw new Error(`desktop package: Info.plist version ${bundleVersion}, expected ${expectedVersion}`)
}
const connector = join(resources, 'runtime', 'chrome-connector')
await access(join(connector, 'extension', 'manifest.json'))
const connectorHost = join(connector, windows ? 'nousquest-chrome-host.exe' : 'nousquest-chrome-host')
await access(connectorHost, windows ? constants.F_OK : constants.X_OK)
const resolvedTarget = resolveDesktopPackageTarget(target)
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version, resolvedTarget)
if (windows && !values.unsigned) await verifyWindowsCode(application)
if (resolvedTarget.platform !== process.platform || resolvedTarget.arch !== process.arch) {
  await verifyRuntimeArchive(archive, descriptor)
  console.log('desktop package: cross-compiled archive bytes and feature inventory verified')
  console.log('desktop package: cross-compiled payload; runtime smoke requires a matching host, skipping')
}
else {
  await checkChromeConnector(connectorHost)
  await smokePreparedRuntime(join(resources, 'app.asar', 'dsh'), executable, join(resources, 'runtime'), descriptor)
}
const sizePath = join(artifacts, 'application-size-report.json')
const size = await desktopApplicationSizeReport(application, resources)
await writeFile(sizePath, `${JSON.stringify({ target, version, ...size }, null, 2)}\n`)
console.log(`desktop package: ${size.bytes} application file bytes; see ${sizePath}`)
