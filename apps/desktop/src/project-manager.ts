/** Desktop profile initialization and native recovery. */

import {
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  closeSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  DESKTOP_HOST_PACKAGE,
  desktopCorePackageOverrides,
  verifyDesktopCorePackageSet,
} from './core-package-set.ts'
import type { DesktopPaths } from './paths.ts'
import type { DesktopRelease } from './release.ts'
import { readDesktopRuntime } from './runtime-tree.ts'
import { pruneHoistedRuntimeShadows, upgradeDesktopConfiguration } from './profile-upgrade.ts'
import { initProfile, readProfileManifest, removeLinkProjections, sanitizeProfile, writeProfileManifest } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES, RETIRED_BUNDLES, type ProfileTemplate } from '@deepseek-ai/dsh-official-bundles'

const PROJECT_NAME = '@deepseek-ai/dsh-desktop-runtime'
const DSH_PACKAGE = '@deepseek-ai/dsh'
const CORE_BUILD_PACKAGE = '@deepseek-ai/dsh-subprocess-local'
const WEB_PROFILE = PROFILE_TEMPLATES.web as ProfileTemplate
const WORKSPACE_SETTINGS = 'nodeLinker: hoisted\nautoInstallPeers: false\n'
/**
 * Version pins that collapse duplicate SDK copies in the hoisted runtime tree onto the newest
 * copy a bundled package already ships. Shared by runtime builds and profile plugin installs.
 */
const RUNTIME_DEPENDENCY_OVERRIDES: Readonly<Record<string, string>> = {
  '@anthropic-ai/sdk': '0.135.0',
  openai: '7.39.0',
  zod: '4.6.7',
}
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, undefined, 2)}\n`, { mode: 0o600 })
}

function workspaceFile(
  overrides: Readonly<Record<string, string>> = {}, crossTarget?: { readonly platform: string; readonly arch: string },
  desktopRuntime = false,
): string {
  const entries = Object.entries({ ...RUNTIME_DEPENDENCY_OVERRIDES, ...overrides }).sort(([left], [right]) => left.localeCompare(right))
  const overrideSection = `overrides:\n${entries.map(([name, spec]) => `  ${JSON.stringify(name)}: ${JSON.stringify(spec)}`).join('\n')}\n`
  // Cross builds resolve optional native dependencies for the payload platform instead of the build host.
  const architectureSection = crossTarget === undefined
    ? ''
    : `supportedArchitectures:\n  os:\n    - ${crossTarget.platform}\n  cpu:\n    - ${crossTarget.arch}\n`
  const coreBuildSpec = overrides[CORE_BUILD_PACKAGE]
  const coreBuildKey = coreBuildSpec === undefined
    ? CORE_BUILD_PACKAGE
    : `${CORE_BUILD_PACKAGE}@${coreBuildSpec.replace('file:./', 'file:')}`
  // Cross builds skip koffi's install script: it only verifies loading the binary on the
  // build host, which cannot load the payload platform's module. The Windows binary ships
  // in the @koromix/koffi-win32-x64 optional package resolved via supportedArchitectures.
  const koffiBuild = crossTarget === undefined ? 'true' : 'false'
  return `packages:\n  - .\n\n${overrideSection}${WORKSPACE_SETTINGS}${desktopRuntime ? 'strictDepBuilds: false\n' : ''}${architectureSection}allowBuilds:\n  node-pty: true\n  koffi: ${koffiBuild}\n  fs-ext: true\n  ${JSON.stringify(coreBuildKey)}: true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n${desktopRuntime ? '  agent-browser: false\n  agent-desktop: false\n' : ''}`
}

function migrateProfileSettings(projectDir: string): void {
  const path = join(projectDir, 'pnpm-workspace.yaml')
  if (!existsSync(path)) return
  const generated = `packages:\n  - .\n\n${WORKSPACE_SETTINGS}`
  const legacy = `${generated}strictDepBuilds: true\nallowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  "${CORE_BUILD_PACKAGE}": true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
  // Only the exact strings this application generated are upgraded; edited settings stay untouched.
  const contents = readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
  if (contents === legacy || contents === generated) {
    writeFileSync(path, workspaceFile())
  }
}

/** Reconcile installation-owned Desktop bundles before user bundles, retaining profile overrides. */
function migrateProfileBundles(projectDir: string): void {
  const manifestPath = join(projectDir, 'package.json')
  if (!existsSync(manifestPath)) return
  const manifest = readProfileManifest('dsh', projectDir)
  const bundles = manifest.dsh?.profile?.bundles
  if (!Array.isArray(bundles) || !bundles.every(bundle => typeof bundle === 'string')) return
  const installationOwned = new Set(WEB_PROFILE.bundles)
  const migrated = [
    ...WEB_PROFILE.bundles,
    ...bundles.filter(bundle => !installationOwned.has(bundle) && !RETIRED_BUNDLES.has(bundle)),
  ]
  if (migrated.length !== bundles.length || migrated.some((bundle, index) => bundle !== bundles[index])) {
    writeProfileManifest(projectDir, {
      ...manifest,
      dsh: { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles: migrated } },
    })
  }
}

/** Initializes the Desktop profile and disables third-party bundles during recovery. */
export class DesktopProjectManager {
  /** This process reset interface settings before its Host started. */
  configurationReset = false
  /**
   * @param paths - Electron-owned package state and reserved desktop profile paths.
   * @param runtime - location of the bundled application runtime.
   */
  constructor(
    readonly paths: DesktopPaths,
    readonly runtime: { readonly dsh: string },
  ) {}

  /**
   * Back up the profile patch and disable third-party bundles without loading application resources.
   * The caller must stop the Host first.
   * @returns Backup path after the locked profile write, or undefined if the patch was absent.
   */
  async disableAllPlugins(): Promise<string | undefined> {
    return this.withLock(() => sanitizeProfile('dsh', this.paths.profile, WEB_PROFILE.bundles))
  }

  /** Whether a Last-Known-Good profile patch snapshot exists for startup recovery. */
  hasLastKnownGoodPatch(): boolean {
    return existsSync(join(this.paths.profile, 'cordis.patch.lkg.yml'))
  }

  /** Save the current profile patch as the Last-Known-Good recovery baseline after a healthy Host boot. */
  async saveLastKnownGoodPatch(): Promise<boolean> {
    return this.withLock(() => {
      const patchPath = join(this.paths.profile, 'cordis.patch.yml')
      if (!existsSync(patchPath)) return false
      const lkgPath = join(this.paths.profile, 'cordis.patch.lkg.yml')
      const tempPath = `${lkgPath}.${process.pid}.tmp`
      copyFileSync(patchPath, tempPath)
      renameSync(tempPath, lkgPath)
      return true
    })
  }

  /**
   * Restore the Last-Known-Good profile patch after a fatal error, backing up the
   * broken patch first. User data (sessions, memory, KB) is never touched.
   */
  async restoreLastKnownGoodPatch(): Promise<{ readonly restored: boolean; readonly backupPath?: string | undefined }> {
    return this.withLock(() => {
      const patchPath = join(this.paths.profile, 'cordis.patch.yml')
      const lkgPath = join(this.paths.profile, 'cordis.patch.lkg.yml')
      if (!existsSync(lkgPath)) return { restored: false }
      let backupPath: string | undefined
      if (existsSync(patchPath)) {
        backupPath = join(this.paths.profile, `cordis.patch.broken-${Date.now()}.yml`)
        copyFileSync(patchPath, backupPath)
      }
      const tempPath = `${patchPath}.${process.pid}.tmp`
      copyFileSync(lkgPath, tempPath)
      renameSync(tempPath, patchPath)
      return { restored: true, ...(backupPath === undefined ? {} : { backupPath }) }
    })
  }

  /**
   * Load application metadata and prepare the external plugin profile without installing packages.
   */
  async applyRelease(): Promise<void> {
    await this.withLock(async () => {
      // Validation only: an unreadable or mismatched runtime descriptor stops preparation before the Host starts.
      const runtime = readDesktopRuntime(this.runtime.dsh)
      createPluginProfile(this.paths.profile)
      migrateProfileSettings(this.paths.profile)
      this.configurationReset = await upgradeDesktopConfiguration(this.paths.profile, runtime.release.version) || this.configurationReset
      pruneHoistedRuntimeShadows(this.paths.profile, runtime.release.version)
      migrateProfileBundles(this.paths.profile)
      removeLinkProjections(this.paths.profile)
    })
  }

  private async withLock<T>(operation: () => T | Promise<T>): Promise<T> {
    mkdirSync(this.paths.profile, { recursive: true, mode: 0o700 })
    const lockPath = join(realpathSync(this.paths.profile), 'lock')
    let descriptor: number
    try {
      descriptor = openSync(lockPath, 'wx', 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const lock = lstatSync(lockPath)
        if (lock.isSymbolicLink() || !lock.isFile()) {
          throw new Error('desktop project: profile lock is not a regular file')
        }
        const owner = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10)
        let active = !Number.isSafeInteger(owner) || owner <= 0
        if (!active) {
          try {
            process.kill(owner, 0)
            active = true
          } catch (signalError) {
            active = (signalError as NodeJS.ErrnoException).code !== 'ESRCH'
          }
        }
        if (active) throw new Error('desktop project: another profile operation is active')
        unlinkSync(lockPath)
        descriptor = openSync(lockPath, 'wx', 0o600)
      } else {
        throw error
      }
    }
    try {
      writeSync(descriptor, `${String(process.pid)}\n`)
      fsyncSync(descriptor)
      return await operation()
    } finally {
      closeSync(descriptor)
      unlinkSync(lockPath)
    }
  }
}

/**
 * Create build-only project metadata for materializing the signed runtime.
 * @param projectDir - disposable staging directory.
 * @param release - runtime version and interpreter identities.
 * @param crossTarget - optional alternative platform and architecture.
 * @param buildOverrides - verified build-only dependency overrides.
 */
export function createRuntimeProjectMetadata(
  projectDir: string, release: DesktopRelease, crossTarget?: { readonly platform: string; readonly arch: string },
  buildOverrides: Readonly<Record<string, string>> = {},
): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const packageSet = verifyDesktopCorePackageSet(projectDir, release.version)
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: desktopCorePackageOverrides(packageSet),
    dsh: { profile: { bundles: [...WEB_PROFILE.bundles] } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(
    join(projectDir, 'pnpm-workspace.yaml'),
    workspaceFile({ ...buildOverrides, ...desktopCorePackageOverrides(packageSet) }, crossTarget, true),
    { mode: 0o600 },
  )
}

/**
 * Create metadata for the unpackaged development project that links the current workspace.
 * @param projectDir - Disposable development profile directory.
 * @param release - Release identity shared by the linked CLI package and Electron shell.
 */
export function createDevelopmentProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: {
      [DSH_PACKAGE]: release.version,
      [DESKTOP_HOST_PACKAGE]: release.version,
    },
    dsh: { profile: { bundles: [...WEB_PROFILE.bundles] } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(join(projectDir, 'pnpm-workspace.yaml'), workspaceFile(), { mode: 0o600 })
}

/** Create the first external plugin profile without running a package manager. */
export function createPluginProfile(projectDir: string): void {
  initProfile(projectDir, WEB_PROFILE.bundles)
}
