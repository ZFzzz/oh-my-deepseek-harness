/** Materialize the complete production runtime before publishing Desktop resources. */

import { resolveMacOSSignatureCacheDirectory } from './macos-signature-cache-directory.mjs'
import { packagingStep } from './packaging-step.mjs'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, relative, resolve } from 'node:path'
import { load } from 'js-yaml'
import { z } from 'zod'
import { desktopNodeEnvironment } from '../src/node-environment.ts'
import { createRuntimeProjectMetadata } from '../src/project-manager.ts'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import { parseDesktopRelease, type DesktopRelease } from '../src/release.ts'
import {
  DESKTOP_HOST_PACKAGE,
  DESKTOP_HOST_RUNTIME_FILES,
  DESKTOP_PACKAGES_DIR,
  DESKTOP_PACKAGE_SET_FILE,
  readDesktopCorePackageSet,
  verifyDesktopCoreLockfile,
} from '../src/core-package-set.ts'
import { smokePrimaryRuntime } from './prepare-primary-runtime.ts'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { prepareRuntimeManifests } from './prepare-runtime-manifests.ts'
import { prepareRuntimePatches, verifyRuntimePatches } from './prepare-runtime-patches.ts'
import { writeDesktopRuntime, writeDesktopRuntimeAsync, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import {
  resolveDesktopAppId,
  resolveMacOSSigningEnvironment,
  resolveNpmRegistry,
} from './desktop-release-environment.mjs'
import {
  signMacOSRuntime,
} from './macos-runtime.ts'
import { desktopTargetPlatform, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { desktopRuntimeFileExclusion } from './runtime-file-policy.ts'
import { desktopRuntimeSizeReport } from './runtime-size-report.ts'
import { officeEngineOnDemand, onDemandOfficeEngineExclusion, selectOfficeEngine } from '../../../scripts/libreoffice-packages.mjs'
import { verifyLocalFeatures } from './verify-local-features.ts'
import { materializeAgentBrowserCli } from './materialize-agent-browser-cli.ts'
import { verifyIgnoredRuntimeBuilds } from './runtime-build-policy.ts'

const APP_ROOT = resolve(import.meta.dirname, '..')
const BUILD_PATHS = resolveDesktopTargetBuildPaths()
const DSH_OUTPUT_ROOT = BUILD_PATHS.dsh
const BUILD_ROOT = mkdtempSync(join(tmpdir(), 'dsh-desktop-runtime-'))
const STORE_ROOT = BUILD_PATHS.pnpmStore
const RUNTIME_ROOT = BUILD_PATHS.runtime
const PNPM_BUILD_STATE = BUILD_PATHS.dshPnpm
// Keep pnpm's metadata cache between packaging runs. The install state and
// generated user config remain temporary, while registry metadata can be
// reused safely for the same target and lockfile.
const PNPM_CACHE_ROOT = join(BUILD_PATHS.root, 'pnpm-cache')
const PACKAGE_SET_ROOT = BUILD_PATHS.packageSet
const BUILD_TARGET = desktopTargetPlatform(resolveDesktopBuildTarget())
// A target is cross-compiled whenever either its OS or CPU differs from the
// build host. This matters on Apple Silicon when preparing the macOS x64
// payload: pnpm must resolve x64 optional native packages such as LibreOffice.
const CROSS_COMPILE = BUILD_TARGET.platform !== process.platform || BUILD_TARGET.arch !== process.arch
const NODE = join(BUILD_PATHS.electron, BUILD_TARGET.platform === 'win32' ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron')
// Build-time pnpm uses the host Node runtime. Electron-as-Node can stall while pnpm verifies lockfiles.
const HOST_NODE = process.execPath
const PNPM = join(RUNTIME_ROOT, 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs')

function manifestVersion(path: string, subject: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string') throw new Error(`desktop runtime: ${subject} has no version`)
  return manifest.version
}

function desktopRelease(): DesktopRelease {
  const version = manifestVersion(join(APP_ROOT, 'package.json'), 'desktop package')
  const dshVersion = manifestVersion(resolve(APP_ROOT, '..', '..', 'package.json'), 'root dsh package')
  if (version !== dshVersion) {
    throw new Error(`desktop runtime: Electron ${version} must bind the same version of @deepseek-ai/dsh, found ${dshVersion}`)
  }
  const runtime = JSON.parse(readFileSync(join(RUNTIME_ROOT, 'versions.json'), 'utf8')) as Record<string, unknown>
  return parseDesktopRelease({
    schemaVersion: 1,
    version,
    hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
    nodeVersion: runtime.node,
    pnpmVersion: runtime.pnpm,
  })
}

function stageDependencyOverrides(): Readonly<Record<string, string>> {
  const archive = process.env.DSH_DESKTOP_SHEETJS_ARCHIVE
  if (archive === undefined) return {}
  const repository = resolve(APP_ROOT, '..', '..')
  const manifest = z.object({ dependencies: z.object({ xlsx: z.string().url() }) })
    .parse(JSON.parse(readFileSync(join(repository, 'packages/document/nq-docs/package.json'), 'utf8')))
  const lock = z.object({ packages: z.record(z.string(), z.unknown()) })
    .parse(load(readFileSync(join(repository, 'pnpm-lock.yaml'), 'utf8')))
  const dependency = z.object({ resolution: z.object({ tarball: z.literal(manifest.dependencies.xlsx), integrity: z.string() }) })
    .parse(lock.packages[`xlsx@${manifest.dependencies.xlsx}`])
  const body = readFileSync(archive)
  const integrity = `sha512-${createHash('sha512').update(body).digest('base64')}`
  if (integrity !== dependency.resolution.integrity) {
    throw new Error('desktop runtime: DSH_DESKTOP_SHEETJS_ARCHIVE does not match the workspace lockfile integrity')
  }
  const filename = 'sheetjs-cache.tgz'
  writeFileSync(join(BUILD_ROOT, filename), body, { flag: 'wx', mode: 0o600 })
  return { xlsx: `file:./${filename}` }
}

function runPnpm(args: readonly string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const [command, ...commandArgs] = args
    if (command === undefined) throw new Error('desktop runtime: pnpm command is required')
    const registry = resolveNpmRegistry(process.env)
    const config = join(PNPM_BUILD_STATE, 'config')
    const userConfig = join(config, 'npmrc')
    mkdirSync(config, { recursive: true })
    writeFileSync(userConfig, '')
    const child = spawn(HOST_NODE, [
      '--expose-internals',
      PNPM,
      `--config.registry=${registry}`,
      `--config.store-dir=${STORE_ROOT}`,
      '--config.verify-store-integrity=true',
      // The runtime tree carries SheetJS xlsx as a pinned CDN tarball (the
      // npm-published xlsx is stale); integrity verification stays on, and the
      // exact URL is frozen in the lockfile this install replays.
      '--config.block-exotic-subdeps=false',
      '--config.package-import-method=copy',
      '--config.enable-global-virtual-store=false',
      `--config.userconfig=${userConfig}`,
      command,
      ...commandArgs,
    ], {
      cwd: BUILD_ROOT,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => (
          name !== 'NODE_OPTIONS' && name !== 'NODE_PATH' && !/^DSH_DESKTOP_/u.test(name) && !/^(?:npm|pnpm|corepack)_/iu.test(name)
        ))),
        NPM_CONFIG_REGISTRY: registry,
        NPM_CONFIG_STORE_DIR: STORE_ROOT,
        NPM_CONFIG_USERCONFIG: userConfig,
        ...desktopNodeEnvironment(HOST_NODE, join(RUNTIME_ROOT, 'bin'), {}),
        PATH: `${join(RUNTIME_ROOT, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
        XDG_CACHE_HOME: PNPM_CACHE_ROOT,
        XDG_CONFIG_HOME: config,
        XDG_STATE_HOME: join(PNPM_BUILD_STATE, 'state'),
      },
      stdio: 'inherit',
    })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`desktop runtime: pnpm exited with ${String(code ?? signal)}`))
    })
  })
}

async function main(): Promise<void> {
  const sizeReport = join(BUILD_PATHS.root, 'dsh-size-report.json')
  try {
    console.log(`desktop runtime: pnpm store ${STORE_ROOT}`)
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:reset', async () => {
      rmSync(DSH_OUTPUT_ROOT, { recursive: true, force: true })
      rmSync(sizeReport, { force: true })
      rmSync(PNPM_BUILD_STATE, { recursive: true, force: true })
      mkdirSync(STORE_ROOT, { recursive: true })
      mkdirSync(PNPM_CACHE_ROOT, { recursive: true })
    })
    const release = desktopRelease()
    const patches = await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:stage-packages', async () => {
      copyFileSync(join(PACKAGE_SET_ROOT, DESKTOP_PACKAGE_SET_FILE), join(BUILD_ROOT, DESKTOP_PACKAGE_SET_FILE))
      cpSync(join(PACKAGE_SET_ROOT, DESKTOP_PACKAGES_DIR), join(BUILD_ROOT, DESKTOP_PACKAGES_DIR), { recursive: true })
      createRuntimeProjectMetadata(BUILD_ROOT, release, CROSS_COMPILE ? BUILD_TARGET : undefined, stageDependencyOverrides())
      return prepareRuntimePatches(BUILD_ROOT, resolve(APP_ROOT, '..', '..'))
    })
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:lockfile', () => runPnpm(['install', '--lockfile-only']))
    verifyRuntimePatches(BUILD_ROOT, patches)
    const lockfile = readFileSync(join(BUILD_ROOT, 'pnpm-lock.yaml'), 'utf8')
    console.log(`desktop runtime: lockfile sha256 ${createHash('sha256').update(lockfile).digest('hex')}`)
    verifyDesktopCoreLockfile(
      lockfile,
      readDesktopCorePackageSet(BUILD_ROOT, release.version),
    )
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:install', () => runPnpm(['install', '--prod', '--frozen-lockfile', '--trust-lockfile']))
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:verify-build-policy', async () => {
      const modulesManifest = load(readFileSync(join(BUILD_ROOT, 'node_modules', '.modules.yaml'), 'utf8'))
      const ignoredBuilds = verifyIgnoredRuntimeBuilds(modulesManifest)
      console.log(`desktop runtime: approved ignored build scripts ${ignoredBuilds.join(', ')}`)
    })
    const packageSet = readDesktopCorePackageSet(BUILD_ROOT, release.version)
    const targetName = resolveDesktopBuildTarget()
    const target = desktopTargetPlatform(targetName)
    const modules = join(BUILD_ROOT, 'node_modules')
    const officeManifest = JSON.parse(readFileSync(join(modules, '@deepseek-ai/libreoffice-kit/package.json'), 'utf8'))
    const officeEngine = selectOfficeEngine(officeManifest, target)
    // Desktop installers ship the kit wrapper without any engine; runtime resolution downloads or locates one.
    const engineOnDemand = officeEngineOnDemand(target)
    mkdirSync(DSH_OUTPUT_ROOT, { recursive: true })
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:materialize-modules', async () => {
      cpSync(modules, join(DSH_OUTPUT_ROOT, 'node_modules'), {
        recursive: true, dereference: true,
        filter: (source) => {
          const path = relative(modules, source)
          const exclusion = desktopRuntimeFileExclusion(path, target, officeEngine)
            ?? (engineOnDemand ? onDemandOfficeEngineExclusion(path) : undefined)
          return exclusion === undefined
        },
      })
      // The agent-browser platform package is a sibling in pnpm's virtual store,
      // not a child of the JS package. Materialize it outside `.pnpm`, which the
      // sealed runtime intentionally excludes.
      materializeAgentBrowserCli(modules, DSH_OUTPUT_ROOT, target)
      // Materialize the optional Rust N-API accelerator (`nq-native`) when a
      // prebuilt binary exists for this target platform/arch; targets without
      // a local binary seamlessly fall back to pure TypeScript.
      const nativeFilename = `nq-native.${target.platform}-${target.arch}.node`
      const nativeSource = join(resolve(APP_ROOT, '..', '..'), 'packages/native/nq-native/native', nativeFilename)
      if (existsSync(nativeSource)) {
        const nativeDestDir = join(DSH_OUTPUT_ROOT, 'node_modules', '@nousquest', 'nq-native')
        mkdirSync(join(nativeDestDir, 'native'), { recursive: true })
        copyFileSync(nativeSource, join(nativeDestDir, 'native', nativeFilename))
        writeFileSync(join(nativeDestDir, 'package.json'), `${JSON.stringify({
          name: '@nousquest/nq-native',
          private: true,
          version: release.version,
        }, undefined, 2)}\n`)
        console.log(`desktop runtime: materialized Rust accelerator ${nativeFilename}`)
      }
    })
    writeFileSync(join(DSH_OUTPUT_ROOT, 'package.json'), `${JSON.stringify({
      name: '@deepseek-ai/dsh-desktop-runtime', private: true, version: release.version, type: 'module',
      dependencies: Object.fromEntries(packageSet.packages.map(entry => [entry.name, entry.version])),
    }, undefined, 2)}\n`)
    for (const file of DESKTOP_HOST_RUNTIME_FILES) {
      if (!existsSync(join(DSH_OUTPUT_ROOT, 'node_modules', DESKTOP_HOST_PACKAGE, file))) {
        throw new Error(`desktop runtime: missing private Host file ${file}`)
      }
    }
    if (!engineOnDemand && !existsSync(join(DSH_OUTPUT_ROOT, 'node_modules', '@deepseek-ai', `libreoffice-kit-${officeEngine}`, 'prebuilds.json'))) {
      throw new Error(`desktop runtime: missing required LibreOffice engine ${officeEngine}`)
    }
    if (process.platform === 'darwin' && process.env.DSH_DESKTOP_UNSIGNED !== '1') {
      const cacheDirectory = resolveMacOSSignatureCacheDirectory(process.env, BUILD_PATHS.root)
      await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'sign:dsh-native', () => signMacOSRuntime(DSH_OUTPUT_ROOT, resolveDesktopAppId(process.env), resolveMacOSSigningEnvironment(process.env), target.arch, cacheDirectory))
      await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'sign:primary-native', () => signMacOSRuntime(join(RUNTIME_ROOT, 'primary-runtime'), resolveDesktopAppId(process.env), resolveMacOSSigningEnvironment(process.env), target.arch, cacheDirectory, 'primary'))
    }
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:features', async () => {
      console.log(`desktop features: verified ${verifyLocalFeatures(DSH_OUTPUT_ROOT, undefined, BUILD_TARGET)} current feature files`)
    })
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:manifests', () => prepareRuntimeManifests(DSH_OUTPUT_ROOT))
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:primary-smoke', async () => smokePrimaryRuntime(join(RUNTIME_ROOT, 'primary-runtime')))
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:write-descriptor', async () => {
      const writeRuntime = target.platform === 'win32' ? writeDesktopRuntimeAsync : writeDesktopRuntime
      return writeRuntime(DSH_OUTPUT_ROOT, release, packageSet.packages.map(entry => entry.name), target)
    })
    const descriptor = await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:verify-before-smoke', () => verifyDesktopRuntime(DSH_OUTPUT_ROOT, release.version, target))
    if (!process.argv.includes('--defer-runtime-smoke') && !CROSS_COMPILE) {
      await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:smoke', () => smokePreparedRuntime(DSH_OUTPUT_ROOT, NODE, RUNTIME_ROOT, descriptor))
      await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:verify-after-smoke', () => verifyDesktopRuntime(DSH_OUTPUT_ROOT, release.version, target))
    }
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:size-report', async () => {
      const report = desktopRuntimeSizeReport(descriptor)
      writeFileSync(sizeReport, `${JSON.stringify(report, null, 2)}\n`)
      console.log(`desktop runtime: ${report.bytes} uncompressed bytes across ${report.files} files; see ${sizeReport}`)
    })
  } catch (error) {
    rmSync(DSH_OUTPUT_ROOT, { recursive: true, force: true })
    rmSync(sizeReport, { force: true })
    throw error
  } finally {
    let cleaned = false
    const cleanup = (): void => {
      try { rmSync(BUILD_ROOT, { recursive: true, force: true }) }
      finally { rmSync(PNPM_BUILD_STATE, { recursive: true, force: true }) }
      cleaned = true
    }
    try { await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'runtime:cleanup', async () => cleanup()) }
    finally { if (!cleaned) cleanup() }
  }
}

await main()
