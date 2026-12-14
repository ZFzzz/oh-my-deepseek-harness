import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { resolveDesktopPaths } from '../src/paths.ts'
import { DesktopProjectManager, createDevelopmentProjectMetadata, createRuntimeProjectMetadata } from '../src/project-manager.ts'
import { DESKTOP_PACKAGES_DIR, DESKTOP_PACKAGE_SET_FILE, type DesktopCorePackageRecord } from '../src/core-package-set.ts'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import type { DesktopRelease } from '../src/release.ts'
import { readProfilePlugins } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { runtimeFixture } from './runtime-fixture.ts'

const roots: string[] = []
const GENERATED_WORKSPACE_SETTINGS = 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n'
const PINNED_WORKSPACE_SETTINGS = 'packages:\n  - .\n\noverrides:\n  "@anthropic-ai/sdk": "0.135.0"\n  "openai": "7.39.0"\n  "zod": "4.6.7"\nnodeLinker: hoisted\nautoInstallPeers: false\nallowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  "@deepseek-ai/dsh-subprocess-local": true\n  \'@google/genai\': false\n  protobufjs: false\n  node-addon-require-builtin: false\n'
function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-desktop-test-'))
  roots.push(root)
  return root
}
function seedPlugin(manager: DesktopProjectManager): void {
  const path = join(manager.paths.profile, 'package.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
    dependencies: Record<string, string>
    dsh: { profile: { bundles: string[] } }
  }
  manifest.dependencies.plugin = '1.0.0'
  manifest.dsh.profile.bundles.push('plugin')
  writeFileSync(path, JSON.stringify(manifest))
  const directory = join(manager.paths.profile, 'node_modules/plugin')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'plugin', version: '1.0.0', dsh: { bundle: { patch: 'bundle.yml' } } }))
  writeFileSync(join(directory, 'bundle.yml'), '[]\n')
}
function plugins(manager: DesktopProjectManager) {
  return readProfilePlugins({ binName: 'dsh', profileDir: manager.paths.profile,
    installAnchor: join(manager.runtime.dsh, 'node_modules/@deepseek-ai/dsh/package.json') }).dependencies
    .map(({ name, version, enabled }) => ({ name, version, enabled }))
}
function setup(): { root: string; manager: DesktopProjectManager } {
  const root = temporaryRoot()
  const dsh = join(root, 'resources', 'dsh')
  runtimeFixture(dsh)
  return { root, manager: new DesktopProjectManager(resolveDesktopPaths(join(root, '.dsh')), { dsh }) }
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('desktop external plugin profile', () => {
  it('preserves existing Lulu artwork when the runtime no longer ships bundled pets', async () => {
    const { root, manager } = setup()
    const pet = join(root, '.dsh', 'dsh-pet', 'pet')
    mkdirSync(join(pet, 'lulu-animation'), { recursive: true })
    writeFileSync(join(pet, 'lulu-animation', '旧待机.webm'), 'old artwork')
    writeFileSync(join(pet, 'lulu-config.json'), JSON.stringify({
      pets: [{ id: 'lulu', display: 'web', size: 320, outfit: 'knit' }],
      animations: { idle: ['旧待机'] },
    }))
    await manager.applyRelease()
    expect(existsSync(join(pet, 'lulu-animation'))).toBe(true)
    expect(readFileSync(join(pet, 'lulu-animation', '旧待机.webm'), 'utf8')).toBe('old artwork')
    expect(JSON.parse(readFileSync(join(pet, 'lulu-config.json'), 'utf8'))).toMatchObject({
      pets: [{ id: 'lulu', display: 'web', size: 320, outfit: 'knit' }], animations: { idle: ['旧待机'] },
    })
    expect(existsSync(join(manager.paths.profile, 'desktop-pet-assets.json'))).toBe(false)
  })

  it('retires startup animation and in-app pet bundles', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    const path = join(manager.paths.profile, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dsh.profile.bundles = [
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@deepseek-ai/dsh-nq-web',
      '@deepseek-ai/dsh-nq-startup',
      '@deepseek-ai/dsh-nq-startup-screen',
      '@deepseek-ai/dsh-nq-boot-animation',
      '@deepseek-ai/dsh-nq-pet',
      'user-bundle',
    ]
    writeFileSync(path, JSON.stringify(manifest))

    await manager.applyRelease()

    expect((JSON.parse(readFileSync(path, 'utf8')) as typeof manifest).dsh.profile.bundles)
      .toEqual([...PROFILE_TEMPLATES.web!.bundles, 'user-bundle'])
    expect(PROFILE_TEMPLATES.web!.bundles).not.toContain('@deepseek-ai/dsh-nq-pet')
  })

  it('preserves pet preferences and a pet installed in the user profile', async () => {
    const { root, manager } = setup()
    const preferences = join(root, '.dsh', 'dsh-pet', 'main-config.jsonc')
    mkdirSync(dirname(preferences), { recursive: true })
    writeFileSync(preferences, '{"enabled":false}\n')
    await manager.applyRelease()
    expect(readFileSync(preferences, 'utf8')).toBe('{"enabled":false}\n')
    const path = join(manager.paths.profile, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dependencies['@deepseek-ai/dsh-nq-pet'] = 'file:./pet-plugin'
    manifest.dsh.profile.bundles.push('@deepseek-ai/dsh-nq-pet')
    writeFileSync(path, JSON.stringify(manifest))
    await manager.applyRelease()
    expect((JSON.parse(readFileSync(path, 'utf8')) as typeof manifest).dsh.profile.bundles)
      .not.toContain('@deepseek-ai/dsh-nq-pet')
  })

  it.each([
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'],
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nq-web'],
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nq-web', '@deepseek-ai/dsh-nq-startup'],
  ])('adds current product bundles to an older profile %j without replacing user state', async (...bundles) => {
    const { root, manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    const profile = manager.paths.profile
    const path = join(profile, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as { dsh: { profile: { bundles: string[] } } }
    manifest.dsh.profile.bundles = [...bundles, '@deepseek-ai/dsh-nq-free-model', '@deepseek-ai/dsh-nq-cost-meter', 'plugin']
    writeFileSync(path, JSON.stringify(manifest))
    const retained = [
      [join(profile, 'cordis.patch.yml'), '- id: dsh-pet\n  disabled: true\n'],
      [join(root, '.dsh', '.credentials.yaml'), 'private credentials fixture\n'],
      [join(root, '.dsh', 'sessions', 'history.jsonl'), 'session fixture\n'],
      [join(profile, 'pnpm-lock.yaml'), 'lockfile fixture\n'],
      [join(profile, 'node_modules/plugin/index.js'), 'user plugin fixture\n'],
    ] as const
    for (const [file, contents] of retained) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, contents)
    }

    await manager.applyRelease()

    expect((JSON.parse(readFileSync(path, 'utf8')) as typeof manifest).dsh.profile.bundles)
      .toEqual([...PROFILE_TEMPLATES.web!.bundles, 'plugin'])
    expect(retained.map(([file]) => readFileSync(file, 'utf8'))).toEqual(retained.map(([, contents]) => contents))
    const after = readFileSync(path, 'utf8')
    await manager.applyRelease()
    expect(readFileSync(path, 'utf8')).toBe(after)
  })

  it('preserves installed packages, profile state, and the lockfile when preparing a launch', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    const profile = manager.paths.profile
    const name = '@deepseek-ai/dsh-web-app'
    const path = join(profile, 'node_modules', name)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
    const manifestPath = join(profile, 'package.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { dependencies: Record<string, string> }
    manifest.dependencies[name] = '1.0.0'
    writeFileSync(manifestPath, JSON.stringify(manifest))
    writeFileSync(join(profile, 'desktop-runtime-state.json'), JSON.stringify({ links: [] }))
    writeFileSync(join(profile, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
    const files = [
      'package.json',
      'pnpm-workspace.yaml',
      'desktop-runtime-state.json',
      'pnpm-lock.yaml',
      `node_modules/${name}/package.json`,
      'node_modules/plugin/package.json',
      'node_modules/plugin/bundle.yml',
    ]
    const before = files.map(file => readFileSync(join(profile, file), 'utf8'))

    await expect(manager.applyRelease()).resolves.toBeUndefined()

    expect(files.map(file => readFileSync(join(profile, file), 'utf8'))).toEqual(before)
    expect(lstatSync(path).isDirectory()).toBe(true)
    expect(lstatSync(join(profile, 'node_modules/plugin')).isDirectory()).toBe(true)
  })
  it('reuses plugin files without scanning manifests and can disable them', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    const manifest = join(manager.paths.profile, 'node_modules/plugin/package.json')
    writeFileSync(manifest, '{broken')
    await expect(manager.applyRelease()).resolves.toBeUndefined()
    await manager.disableAllPlugins()
    await expect(manager.applyRelease()).resolves.toBeUndefined()
    expect(readFileSync(manifest, 'utf8')).toBe('{broken')
  })

  it('disables every third-party bundle without reading a broken plugin patch declaration', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    const patch = join(manager.paths.profile, 'node_modules/plugin/bundle.yml')
    unlinkSync(patch)
    await manager.disableAllPlugins()
    expect((JSON.parse(readFileSync(join(manager.paths.profile, 'package.json'), 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }).dsh.profile.bundles).not.toContain('plugin')
    expect(existsSync(join(manager.paths.profile, 'node_modules/plugin/package.json'))).toBe(true)
    await expect(manager.applyRelease()).resolves.toBeUndefined()
  })

  it('disables plugins before runtime initialization and backs up the patch while preserving package files', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    const patch = join(manager.paths.profile, 'cordis.patch.yml')
    writeFileSync(patch, ': broken')
    const uninitialized = new DesktopProjectManager(manager.paths, { ...manager.runtime, dsh: 'missing-runtime' })
    const backupPath = await uninitialized.disableAllPlugins()
    expect(existsSync(patch)).toBe(false)
    const backups = readdirSync(manager.paths.profile).filter(name => name.startsWith('cordis.patch.yml.bak-'))
    expect(backups).toHaveLength(1)
    expect(backupPath).toBe(join(manager.paths.profile, backups[0]!))
    expect(readFileSync(join(manager.paths.profile, backups[0]!), 'utf8')).toBe(': broken')
    expect(existsSync(join(manager.paths.profile, 'node_modules/plugin/package.json'))).toBe(true)
    const manifest = JSON.parse(readFileSync(join(manager.paths.profile, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dependencies.plugin).toBe('1.0.0')
    expect(manifest.dsh.profile.bundles).not.toContain('plugin')
    expect(manifest.dsh.profile.bundles).toContain('@deepseek-ai/dsh-web-app')
    await manager.applyRelease()
    expect(readFileSync(patch, 'utf8')).toContain('[]')
  })

  it('needs no runtime or package manifest when no plugins have been installed', async () => {
    const { manager } = setup()
    await expect(manager.disableAllPlugins()).resolves.toBeUndefined()
    expect(existsSync(join(manager.paths.profile, 'package.json'))).toBe(false)
    expect(existsSync(manager.paths.lock)).toBe(false)
  })

  it('reports invalid profile JSON without replacing it', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    const path = join(manager.paths.profile, 'package.json')
    writeFileSync(path, '{broken')
    await expect(manager.disableAllPlugins()).rejects.toThrow()
    expect(readFileSync(path, 'utf8')).toBe('{broken')
    expect(existsSync(manager.paths.lock)).toBe(false)
  })

  it('upgrades generated profile settings to the runtime dependency overrides on first launch', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    expect(readFileSync(join(manager.paths.profile, 'pnpm-workspace.yaml'), 'utf8')).toBe(PINNED_WORKSPACE_SETTINGS)
    await manager.applyRelease()
    expect(readFileSync(join(manager.paths.profile, 'pnpm-workspace.yaml'), 'utf8')).toBe(PINNED_WORKSPACE_SETTINGS)
  })

  it('upgrades an existing generated Web profile to the runtime dependency overrides', async () => {
    const { manager } = setup()
    mkdirSync(manager.paths.profile, { recursive: true })
    writeFileSync(join(manager.paths.profile, 'pnpm-workspace.yaml'), GENERATED_WORKSPACE_SETTINGS)
    await manager.applyRelease()
    expect(readFileSync(join(manager.paths.profile, 'pnpm-workspace.yaml'), 'utf8')).toBe(PINNED_WORKSPACE_SETTINGS)
  })

  it('opens a linked profile and migrates only the generated pnpm defaults', async () => {
    const { root, manager } = setup()
    const target = join(root, 'linked-profile')
    mkdirSync(target)
    mkdirSync(join(manager.paths.profile, '..'), { recursive: true })
    symlinkSync(target, manager.paths.profile, process.platform === 'win32' ? 'junction' : 'dir')
    await manager.applyRelease()
    const path = join(target, 'pnpm-workspace.yaml')
    const defaults = readFileSync(path, 'utf8')
    expect(defaults).toBe(PINNED_WORKSPACE_SETTINGS)
    writeFileSync(path, `${GENERATED_WORKSPACE_SETTINGS}strictDepBuilds: true\nallowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  "@deepseek-ai/dsh-subprocess-local": true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`)
    await manager.applyRelease()
    expect(readFileSync(path, 'utf8')).toBe(defaults)
    const custom = `${defaults}# user edit\n`
    writeFileSync(path, custom)
    await manager.applyRelease()
    expect(readFileSync(path, 'utf8')).toBe(custom)
  })

  it('reports damaged application metadata as a reinstall failure', async () => {
    const { manager } = setup()
    writeFileSync(join(manager.runtime.dsh, 'desktop-runtime.json'), '{broken')
    await expect(manager.applyRelease()).rejects.toThrow()
  })

  it('preserves unknown files when initializing a profile', async () => {
    const { manager } = setup()
    mkdirSync(manager.paths.profile, { recursive: true })
    writeFileSync(join(manager.paths.profile, '.DS_Store'), 'metadata')
    writeFileSync(join(manager.paths.profile, 'user-file'), 'retain')
    await expect(manager.applyRelease()).resolves.toBeUndefined()
    expect(readFileSync(join(manager.paths.profile, '.DS_Store'), 'utf8')).toBe('metadata')
    expect(readFileSync(join(manager.paths.profile, 'user-file'), 'utf8')).toBe('retain')
    expect(readFileSync(join(manager.paths.profile, 'cordis.patch.yml'), 'utf8')).toContain('[]')
    expect(existsSync(join(manager.paths.profile, 'desktop-runtime-state.json'))).toBe(false)
  })

  it('initializes and restarts offline without executing pnpm', async () => {
    const { manager } = setup()
    await expect(manager.applyRelease()).resolves.toBeUndefined()
    await expect(manager.applyRelease()).resolves.toBeUndefined()
    expect(plugins(manager)).toEqual([])
    expect(JSON.parse(readFileSync(join(manager.paths.profile, 'package.json'), 'utf8'))).toMatchObject({ dependencies: {} })
  })

  it.skipIf(process.platform !== 'win32')('reuses the profile when the launch path changes only Windows letter casing', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    const relaunched = new DesktopProjectManager(manager.paths, { ...manager.runtime, dsh: manager.runtime.dsh.toUpperCase() })
    await expect(relaunched.applyRelease()).resolves.toBeUndefined()
  })

  it.each(['changed', 'same-size', 'extra', 'missing'])('starts and reuses a profile without checking %s runtime bytes', async (operation) => {
    const { manager } = setup()
    if (operation === 'changed') writeFileSync(join(manager.runtime.dsh, 'package.json'), '{}')
    if (operation === 'same-size') writeFileSync(join(manager.runtime.dsh, 'package.json'), '{"type":"Module"}\n')
    if (operation === 'extra') writeFileSync(join(manager.runtime.dsh, 'extra'), '')
    if (operation === 'missing') unlinkSync(join(manager.runtime.dsh, 'package.json'))
    await expect(manager.applyRelease()).resolves.toBeUndefined()
    const relaunched = new DesktopProjectManager(manager.paths, manager.runtime)
    await expect(relaunched.applyRelease()).resolves.toBeUndefined()
    expect(existsSync(manager.paths.profile)).toBe(true)
  })

  it('keeps plugin files and patches through a compatible release and application relocation', async () => {
    const { root, manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    writeFileSync(join(manager.paths.profile, 'cordis.patch.yml'), '[]\n')
    const nextRoot = join(root, 'relocated', 'dsh')
    runtimeFixture(nextRoot, '1.1.0')
    const next = new DesktopProjectManager(manager.paths, { ...manager.runtime, dsh: nextRoot })
    await expect(next.applyRelease()).resolves.toBeUndefined()
    expect(plugins(next)).toEqual(plugins(manager))
    expect(readFileSync(join(manager.paths.profile, 'cordis.patch.yml'), 'utf8')).toBe('[]\n')
    expect(readFileSync(join(manager.paths.profile, 'node_modules/plugin/bundle.yml'), 'utf8')).toBe('[]\n')
  })

  it('preserves plugin files without running pnpm when bundled Node changes', async () => {
    const { root, manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    const dsh = join(root, 'new-node')
    runtimeFixture(dsh, '1.1.0', '24.18.0')
    const next = new DesktopProjectManager(manager.paths, { ...manager.runtime, dsh })
    await next.applyRelease()
    expect(plugins(next)).toEqual([{ name: 'plugin', version: '1.0.0', enabled: true }])
  })

  it('allows peer version mismatches to reach Host startup and remain available for recovery', async () => {
    const { root, manager } = setup()
    await manager.applyRelease()
    seedPlugin(manager)
    const dsh = join(root, 'next-major')
    runtimeFixture(dsh, '2.0.0')
    const next = new DesktopProjectManager(manager.paths, { ...manager.runtime, dsh })
    await expect(next.applyRelease()).resolves.toBeUndefined()
    await next.disableAllPlugins()
    expect(plugins(next)).toEqual([{ name: 'plugin', version: '1.0.0', enabled: false }])
  })
})

describe.each(['applyRelease', 'disableAllPlugins'] as const)('desktop profile lock during %s', (operation) => {
  it('preserves a live owner lock and leaves the profile untouched', async () => {
    const { manager } = setup()
    mkdirSync(manager.paths.profile, { recursive: true })
    const owner = `${String(process.pid)}\n`
    writeFileSync(manager.paths.lock, owner)
    await expect(manager[operation]()).rejects.toThrow('another profile operation is active')
    expect(readFileSync(manager.paths.lock, 'utf8')).toBe(owner)
    expect(readdirSync(manager.paths.profile)).toEqual(['lock'])
  })

  it('reclaims a stale owner lock and releases it after the operation', async () => {
    const { manager } = setup()
    mkdirSync(manager.paths.profile, { recursive: true })
    writeFileSync(manager.paths.lock, `${String(process.pid)}\n`)
    const probe = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('process absent'), { code: 'ESRCH' })
    })
    try {
      await expect(manager[operation]()).resolves.toBeUndefined()
      expect(probe).toHaveBeenCalledExactlyOnceWith(process.pid, 0)
      expect(existsSync(manager.paths.lock)).toBe(false)
    } finally {
      probe.mockRestore()
    }
  })

  it.each(['invalid', '0', '-1', '9007199254740992'])('preserves a lock with invalid owner %s', async (owner) => {
    const { manager } = setup()
    mkdirSync(manager.paths.profile, { recursive: true })
    writeFileSync(manager.paths.lock, owner)
    await expect(manager[operation]()).rejects.toThrow('another profile operation is active')
    expect(readFileSync(manager.paths.lock, 'utf8')).toBe(owner)
  })

  it('rejects a directory at the lock path', async () => {
    const { manager } = setup()
    mkdirSync(manager.paths.lock, { recursive: true })
    await expect(manager[operation]()).rejects.toThrow('profile lock is not a regular file')
    expect(lstatSync(manager.paths.lock).isDirectory()).toBe(true)
  })

  it('rejects a linked lock without touching its target', async () => {
    const { root, manager } = setup()
    mkdirSync(manager.paths.profile, { recursive: true })
    const target = join(root, 'lock-target')
    mkdirSync(target)
    writeFileSync(join(target, 'sentinel'), 'retain')
    symlinkSync(target, manager.paths.lock, process.platform === 'win32' ? 'junction' : 'dir')
    try {
      await expect(manager[operation]()).rejects.toThrow('profile lock is not a regular file')
      expect(lstatSync(manager.paths.lock).isSymbolicLink()).toBe(true)
      expect(readFileSync(join(target, 'sentinel'), 'utf8')).toBe('retain')
    } finally {
      unlinkSync(manager.paths.lock)
    }
  })
})

describe('desktop link-backend projections', () => {
  it('removes .dsh-module-fallback projections when preparing a launch', async () => {
    const { manager } = setup()
    await manager.applyRelease()
    const profile = manager.paths.profile
    const target = join(profile, 'node_modules', 'my-bundle', 'node_modules', 'bridge')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'package.json'), JSON.stringify({ name: 'bridge', version: '1.0.0' }))
    const owned = join(profile, '.dsh-module-fallback', 'node_modules', 'bridge')
    mkdirSync(dirname(owned), { recursive: true })
    symlinkSync(target, owned, process.platform === 'win32' ? 'junction' : 'dir')
    symlinkSync(owned, join(profile, 'node_modules', 'bridge'), process.platform === 'win32' ? 'junction' : 'dir')

    await manager.applyRelease()

    expect(existsSync(join(profile, '.dsh-module-fallback'))).toBe(false)
    expect(lstatSync(join(profile, 'node_modules', 'bridge'), { throwIfNoEntry: false })).toBeUndefined()
    expect(existsSync(join(target, 'package.json'))).toBe(true)
  })
})

describe('desktop runtime project metadata', () => {
  const release: DesktopRelease = {
    schemaVersion: 1,
    version: '1.2.3',
    hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
    nodeVersion: '24.17.0',
    pnpmVersion: '11.7.0',
  }
  function packageSetProject(): string {
    const root = temporaryRoot()
    const packageDir = join(root, DESKTOP_PACKAGES_DIR)
    mkdirSync(packageDir)
    const packages: DesktopCorePackageRecord[] = []
    for (const [name, file] of [
      ['@deepseek-ai/dsh', 'dsh.tgz'],
      ['@deepseek-ai/dsh-base', 'dsh-base.tgz'],
      ['@deepseek-ai/dsh-desktop-host', 'dsh-desktop-host.tgz'],
      ['@deepseek-ai/dsh-subprocess-local', 'dsh-subprocess-local.tgz'],
    ] as const) {
      const body = Buffer.from(name)
      writeFileSync(join(packageDir, file), body)
      packages.push({
        name,
        version: release.version,
        file,
        bytes: body.byteLength,
        integrity: `sha512-${createHash('sha512').update(body).digest('base64')}`,
      })
    }
    writeFileSync(join(root, DESKTOP_PACKAGE_SET_FILE), `${JSON.stringify({ schemaVersion: 1, packages })}\n`)
    return root
  }

  it('pins shared SDK versions beside the core tarball overrides', () => {
    const root = packageSetProject()
    createRuntimeProjectMetadata(root, release)
    const settings = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
    expect(settings).toContain('  "@anthropic-ai/sdk": "0.135.0"\n')
    expect(settings).toContain('  "openai": "7.39.0"\n')
    expect(settings).toContain('  "zod": "4.6.7"\n')
    expect(settings).toContain('  "@deepseek-ai/dsh": "file:./desktop-packages/dsh.tgz"\n')
    expect(settings).toContain('  "@deepseek-ai/dsh-subprocess-local@file:desktop-packages/dsh-subprocess-local.tgz": true\n')
    expect(settings).toContain('strictDepBuilds: false\n')
    expect(settings).toContain('  agent-browser: false\n  agent-desktop: false\n')
    expect(settings).toContain('  koffi: true\n')
    expect(settings).not.toContain('dangerouslyAllowAllBuilds: true')
    expect(settings).not.toContain('supportedArchitectures:')
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(manifest.dependencies['@deepseek-ai/dsh']).toBe('file:./desktop-packages/dsh.tgz')
    expect(manifest.dependencies.zod).toBeUndefined()
  })

  it('keeps the version pins when resolving native dependencies for a cross target', () => {
    const root = packageSetProject()
    createRuntimeProjectMetadata(root, release, { platform: 'win32', arch: 'x64' })
    const settings = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
    expect(settings).toContain('  "zod": "4.6.7"\n')
    expect(settings).toContain('supportedArchitectures:\n  os:\n    - win32\n  cpu:\n    - x64\n')
    expect(settings).toContain('  agent-browser: false\n  agent-desktop: false\n')
    expect(settings).toContain('  koffi: false\n')
  })

  it('writes the version pins into the development profile settings', () => {
    const root = temporaryRoot()
    const project = join(root, 'dev-project')
    createDevelopmentProjectMetadata(project, release)
    expect(readFileSync(join(project, 'pnpm-workspace.yaml'), 'utf8')).toBe(PINNED_WORKSPACE_SETTINGS)
  })
})
