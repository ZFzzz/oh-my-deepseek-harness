/** Build the local Nous·Quest release set under one product version. */

import { createHash } from 'node:crypto'
import {
  copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopTargetBuildPaths } from '../../apps/desktop/scripts/desktop-build-paths.mjs'
import { pnpmCommand, runConcurrent } from './process.ts'

const root = resolve(import.meta.dirname, '../..')
const targets = ['mac-arm64', 'mac-x64', 'win-x64'] as const
const chrome = join(root, 'apps/chrome-extension')
const chromeManifest = join(chrome, 'extension/manifest.json')

function productVersion(): string {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(version)) {
    throw new Error('Nous·Quest packaging requires a stable product version in package.json')
  }
  return version
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { resume: { type: 'boolean', default: false } } })
  if (process.platform !== 'darwin') throw new Error('Build the complete Nous·Quest set on macOS')
  const releases = resolve(root, '../desktop-releases')
  const lock = join(root, 'apps/desktop/.desktop-build/nousquest-release.lock')
  mkdirSync(dirname(lock), { recursive: true })
  try {
    mkdirSync(lock)
  } catch (error) {
    if (existsSync(lock)) throw new Error(`Another Nous·Quest packaging run holds ${lock}`, { cause: error })
    throw error
  }
  let staging: string | undefined
  try {
    const current = productVersion()
    const [major, minor, patch] = current.split('.')
    // oxlint-disable-next-line typescript/no-non-null-assertion -- productVersion validates all three release version components.
    const version = values.resume ? current : `${major}.${minor}.${BigInt(patch!) + 1n}`
    const releaseName = `nousquest-${version}`
    const output = join(releases, releaseName)
    if (existsSync(output)) throw new Error(`Release already exists at ${output}`)
    const [pnpm, ...prefix] = pnpmCommand()
    const runPnpm = (...args: string[]) => runConcurrent(pnpm, [...prefix, ...args], { cwd: root })
    if (values.resume) await runPnpm('install', '--lockfile-only')
    else await runPnpm('run', 'release:dsh', version, '--no-commit')
    const manifest = JSON.parse(readFileSync(chromeManifest, 'utf8'))
    manifest.version = version
    writeFileSync(chromeManifest, `${JSON.stringify(manifest, null, 2)}\n`)

    mkdirSync(releases, { recursive: true })
    staging = mkdtempSync(join(releases, `.${releaseName}-`))
    const files: string[] = []
    for (const [platform, arch] of [['macos', 'mac-universal'], ['windows', 'win-x64']] as const) {
      const file = `nousquest-chrome-${version}-${arch}.zip`
      await runConcurrent('sh', [join(chrome, `package-${platform}.sh`), join(staging, file)], { cwd: root })
      files.push(file)
    }
    for (const target of targets) {
      const [platform, arch] = target.split('-')
      await runPnpm('run', `package:desktop:${platform}:${arch}:unsigned`)
      const file = `${releaseName}-${target}-unsigned.${platform === 'mac' ? 'dmg' : 'exe'}`
      copyFileSync(join(desktopTargetBuildPaths(target, process.env).unsignedArtifacts, file), join(staging, file))
      files.push(file)
    }
    const checksums = []
    for (const file of files.sort()) {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(join(staging, file))) hash.update(chunk)
      checksums.push(`${hash.digest('hex')}  ${file}`)
    }
    writeFileSync(join(staging, 'SHA256SUMS'), `${checksums.join('\n')}\n`)
    renameSync(staging, output)
    staging = undefined
    console.log(`Nous·Quest ${version} | ${output}`)
  } finally {
    if (staging !== undefined) rmSync(staging, { recursive: true, force: true })
    rmSync(lock, { recursive: true })
  }
}

await main()
