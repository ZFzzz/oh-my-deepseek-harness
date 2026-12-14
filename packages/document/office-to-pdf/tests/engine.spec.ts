/** Engine resolution order, install guidance, managed redirects, and system-soffice conversion. */
import { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire, type ModuleHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createSystemConverter, defaultManagedEngineDirectory, installManagedEngineResolution,
  OFFICIAL_LIBREOFFICE_INSTALLER_URL, officeEngineInstallMessage, resolveOfficeEngine,
  systemSofficeProfileArgument, type OfficeEngineInstallGuidance, type SofficeSpawn,
} from '../src/engine.ts'
import { OfficeToPdfError } from '../src/errors.ts'

const roots: string[] = []
const hooks: ModuleHooks[] = []
afterEach(async () => {
  for (const hook of hooks.splice(0)) hook.deregister()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function temporary(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

/** Injectable host facts over an explicit file set and kit manifest map. */
function host(files: string[], manifests: Record<string, string> = {}) {
  const present = new Set(files)
  return {
    fileExists: (path: string) => present.has(path),
    resolveKitPackage: (name: string) => manifests[name],
  }
}

const engineName = '@deepseek-ai/libreoffice-kit-darwin-arm64'
const bundledManifest = `/kit/node_modules/${engineName}/package.json`

it('resolves the bundled kit engine first', () => {
  const resolution = resolveOfficeEngine({
    platform: 'darwin', arch: 'arm64', managedDirectory: '/managed', env: {},
    ...host([join(dirname(bundledManifest), 'prebuilds.json')], { [`${engineName}/package.json`]: bundledManifest }),
  })
  expect(resolution).toEqual({ kind: 'kit', source: 'bundled' })
})

it('falls through an incomplete bundled install to a complete managed engine', () => {
  const packageRoot = `/managed/node_modules/${engineName}`
  const resolution = resolveOfficeEngine({
    platform: 'darwin', arch: 'arm64', managedDirectory: '/managed', env: {},
    ...host([join(packageRoot, 'package.json'), join(packageRoot, 'prebuilds.json')],
      { [`${engineName}/package.json`]: bundledManifest }),
  })
  expect(resolution).toEqual({
    kind: 'kit', source: 'managed', packageName: engineName, packageRoot,
    nodeModulesDirectory: '/managed/node_modules',
  })
})

it('falls through an incomplete managed install to system soffice on PATH', () => {
  const resolution = resolveOfficeEngine({
    platform: 'darwin', arch: 'arm64', managedDirectory: '/managed',
    env: { PATH: `/opt/bin${process.platform === 'win32' ? ';' : ':'}/usr/bin` },
    ...host(['/managed/node_modules/' + engineName + '/package.json', '/opt/bin/soffice']),
  })
  expect(resolution).toEqual({ kind: 'system', executable: '/opt/bin/soffice' })
})

it('finds system soffice in standard Windows installation directories', () => {
  const programFiles = 'C:\\Program Files'
  const executable = join(programFiles, 'LibreOffice', 'program', 'soffice.exe')
  const resolution = resolveOfficeEngine({
    platform: 'win32', arch: 'x64', managedDirectory: '/managed',
    env: { PATH: '', ProgramFiles: programFiles },
    ...host([executable]),
  })
  expect(resolution).toEqual({ kind: 'system', executable })
})

it('finds system soffice in the macOS Applications directory', () => {
  const executable = '/Applications/LibreOffice.app/Contents/MacOS/soffice'
  const resolution = resolveOfficeEngine({
    platform: 'darwin', arch: 'arm64', managedDirectory: '/managed', env: { PATH: '' },
    ...host([executable]),
  })
  expect(resolution).toEqual({ kind: 'system', executable })
})

it('prefers PATH entries over standard installation directories', () => {
  const resolution = resolveOfficeEngine({
    platform: 'linux', arch: 'x64', managedDirectory: '/managed', env: { PATH: '/custom/bin' },
    ...host(['/custom/bin/soffice', '/usr/bin/soffice']),
  })
  expect(resolution).toEqual({ kind: 'system', executable: '/custom/bin/soffice' })
})

it('prefers the Linux glibc engine and falls back to WASM', () => {
  const glibc = '@deepseek-ai/libreoffice-kit-linux-x64-glibc'
  const wasm = '@deepseek-ai/libreoffice-kit-wasm'
  const glibcManifest = `/kit/node_modules/${glibc}/package.json`
  const wasmManifest = `/kit/node_modules/${wasm}/package.json`
  expect(resolveOfficeEngine({
    platform: 'linux', arch: 'x64', managedDirectory: '/managed', env: {},
    ...host([join(dirname(glibcManifest), 'prebuilds.json'), join(dirname(wasmManifest), 'prebuilds.json')],
      { [`${glibc}/package.json`]: glibcManifest, [`${wasm}/package.json`]: wasmManifest }),
  })).toEqual({ kind: 'kit', source: 'bundled' })
  expect(resolveOfficeEngine({
    platform: 'linux', arch: 'x64', managedDirectory: '/managed', env: {},
    ...host([join(dirname(wasmManifest), 'prebuilds.json')], { [`${wasm}/package.json`]: wasmManifest }),
  })).toEqual({ kind: 'kit', source: 'bundled' })
})

it('uses the WASM candidate on unsupported hosts', () => {
  const wasmManifest = '/kit/node_modules/@deepseek-ai/libreoffice-kit-wasm/package.json'
  expect(resolveOfficeEngine({
    platform: 'freebsd', arch: 'x64', managedDirectory: '/managed', env: {},
    ...host([join(dirname(wasmManifest), 'prebuilds.json')],
      { '@deepseek-ai/libreoffice-kit-wasm/package.json': wasmManifest }),
  })).toEqual({ kind: 'kit', source: 'bundled' })
})

it('returns structured install guidance naming the declared engine version and registry', async () => {
  const root = await temporary('dsh-office-guidance-')
  const kitManifest = join(root, 'package.json')
  const winEngine = '@deepseek-ai/libreoffice-kit-win32-x64'
  await writeFile(kitManifest, JSON.stringify({ optionalDependencies: { [winEngine]: '0.1.5' } }))
  const resolution = resolveOfficeEngine({
    platform: 'win32', arch: 'x64', managedDirectory: '/managed', env: {},
    ...host([kitManifest], { '@deepseek-ai/libreoffice-kit/package.json': kitManifest }),
  })
  expect(resolution.kind).toBe('needs-install')
  if (resolution.kind !== 'needs-install') throw new Error('unreachable')
  expect(resolution.guidance).toEqual({
    enginePackage: winEngine,
    engineVersion: '0.1.5',
    tarballUrl: `https://registry.npmjs.org/${winEngine}/-/libreoffice-kit-win32-x64-0.1.5.tgz`,
    registryMetadataUrl: `https://registry.npmjs.org/${winEngine}`,
    managedNodeModulesDirectory: '/managed/node_modules',
    officialInstallerUrl: OFFICIAL_LIBREOFFICE_INSTALLER_URL,
  } satisfies OfficeEngineInstallGuidance)
  const message = officeEngineInstallMessage(resolution.guidance)
  expect(message).toContain(resolution.guidance.tarballUrl!)
  expect(message).toContain('dist.integrity')
  expect(message).toContain(join('/managed/node_modules', winEngine))
  expect(message).toContain(OFFICIAL_LIBREOFFICE_INSTALLER_URL)
})

it('honors the npm registry override and tolerates a missing kit manifest', async () => {
  const resolution = resolveOfficeEngine({
    platform: 'win32', arch: 'x64', managedDirectory: '/managed',
    env: { npm_config_registry: 'https://registry.example.com/' },
    ...host([]),
  })
  expect(resolution.kind).toBe('needs-install')
  if (resolution.kind !== 'needs-install') throw new Error('unreachable')
  expect(resolution.guidance.enginePackage).toBe('@deepseek-ai/libreoffice-kit-win32-x64')
  expect(resolution.guidance.engineVersion).toBeUndefined()
  expect(resolution.guidance.tarballUrl).toBeUndefined()
  expect(resolution.guidance.registryMetadataUrl)
    .toBe('https://registry.example.com/@deepseek-ai/libreoffice-kit-win32-x64')
  expect(officeEngineInstallMessage(resolution.guidance)).toContain('declared by the installed @deepseek-ai/libreoffice-kit manifest')
})

it('defaults the managed engine directory to the harness home', () => {
  expect(defaultManagedEngineDirectory()).toBe(dshHomePath('office-engine'))
})

it('builds the isolated-profile argument as a file URL', () => {
  expect(systemSofficeProfileArgument('/tmp/profile dir'))
    .toBe(`-env:UserInstallation=${pathToFileURL('/tmp/profile dir').href}`)
})

it('redirects engine package requests to the managed copy until deregistered', async () => {
  const root = await temporary('dsh-office-managed-')
  const packageRoot = join(root, 'engine')
  await mkdir(packageRoot, { recursive: true })
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ name: 'fake-engine', marker: 'managed' }))
  await writeFile(join(packageRoot, 'data.json'), JSON.stringify({ marker: 'subpath' }))
  const require = createRequire(join(root, 'anchor.js'))
  const hook = installManagedEngineResolution('fake-engine', packageRoot)
  hooks.push(hook)
  expect(require('fake-engine/package.json')).toEqual({ name: 'fake-engine', marker: 'managed' })
  expect(require('fake-engine/data.json')).toEqual({ marker: 'subpath' })
  expect(import.meta.resolve('fake-engine/package.json')).toBe(pathToFileURL(join(packageRoot, 'package.json')).href)
  expect(() => require('fake-engine/../outside.json')).toThrow('escapes its package')
  expect(require('node:fs')).toHaveProperty('readFileSync')
  hook.deregister()
  hooks.length = 0
  for (const path of Object.keys(require.cache)) {
    if (path.startsWith(packageRoot)) Reflect.deleteProperty(require.cache, path)
  }
  expect(() => require('fake-engine/package.json')).toThrow()
})

/** One fake soffice child with controllable stderr, exit, and kill behavior. */
function fakeSoffice() {
  const children: { child: ChildProcess; stderr: EventEmitter; kill: ReturnType<typeof vi.fn>; args: readonly string[] }[] = []
  const spawnImplementation: SofficeSpawn = (_executable, args) => {
    const child = new ChildProcess()
    const stderr = new EventEmitter()
    Object.defineProperty(child, 'stderr', { value: stderr, configurable: true })
    const kill = vi.fn((_signal?: NodeJS.Signals | number) => true)
    child.kill = kill
    children.push({ child, stderr, kill, args })
    return child
  }
  return { children, spawnImplementation }
}

const pdf = Buffer.from('%PDF-1.7\nsystem\n%%EOF\n')

async function conversionFixture() {
  const root = await temporary('dsh-office-system-')
  const inputPath = join(root, 'source.docx')
  const outputPath = join(root, 'converted.pdf')
  await writeFile(inputPath, new Uint8Array([80, 75, 3, 4]))
  return { root, inputPath, outputPath }
}

it('converts through system soffice with an isolated profile and cleans it up', async () => {
  const { inputPath, outputPath } = await conversionFixture()
  const { children, spawnImplementation } = fakeSoffice()
  const converter = createSystemConverter('/usr/bin/soffice', { timeoutMs: 5000 }, spawnImplementation)
  const operation = converter.render({ inputPath, outputPath }, new AbortController().signal)
  await vi.waitFor(() => { expect(children).toHaveLength(1) })
  const { child, args } = children[0]!
  expect(args.slice(0, 3)).toEqual(['--headless', '--norestore', '--invisible'])
  const profileArgument = args[3]!
  expect(profileArgument).toMatch(/^-env:UserInstallation=file:\/\//u)
  const profileDirectory = new URL(profileArgument.slice('-env:UserInstallation='.length))
  expect(args.slice(4)).toEqual(['--convert-to', 'pdf', '--outdir', dirname(inputPath), inputPath])
  await writeFile(join(dirname(inputPath), 'source.pdf'), pdf)
  child.emit('close', 0)
  await expect(operation).resolves.toEqual({ backend: 'native', missingFonts: [] })
  expect(await readFile(outputPath)).toEqual(pdf)
  expect(existsSync(profileDirectory)).toBe(false)
  await converter.dispose()
})

it('reports a nonzero soffice exit with capped stderr as a typed failure', async () => {
  const { inputPath, outputPath } = await conversionFixture()
  const { children, spawnImplementation } = fakeSoffice()
  const converter = createSystemConverter('/usr/bin/soffice', { timeoutMs: 5000 }, spawnImplementation)
  const operation = converter.render({ inputPath, outputPath }, new AbortController().signal)
  await vi.waitFor(() => { expect(children).toHaveLength(1) })
  children[0]!.stderr.emit('data', Buffer.from('fatal: cannot open document'))
  children[0]!.child.emit('close', 1)
  const failure = await operation.catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(OfficeToPdfError)
  expect((failure as OfficeToPdfError).code).toBe('failed')
  expect((failure as OfficeToPdfError).message).toContain('fatal: cannot open document')
  await converter.dispose()
})

it('reports a spawn error as unavailable', async () => {
  const { inputPath, outputPath } = await conversionFixture()
  const { children, spawnImplementation } = fakeSoffice()
  const converter = createSystemConverter('/usr/bin/soffice', { timeoutMs: 5000 }, spawnImplementation)
  const operation = converter.render({ inputPath, outputPath }, new AbortController().signal)
  await vi.waitFor(() => { expect(children).toHaveLength(1) })
  children[0]!.child.emit('error', new Error('ENOENT'))
  const failure = await operation.catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(OfficeToPdfError)
  expect((failure as OfficeToPdfError).code).toBe('unavailable')
  await converter.dispose()
})

it('reports missing soffice output as invalid-output', async () => {
  const { inputPath, outputPath } = await conversionFixture()
  const { children, spawnImplementation } = fakeSoffice()
  const converter = createSystemConverter('/usr/bin/soffice', { timeoutMs: 5000 }, spawnImplementation)
  const operation = converter.render({ inputPath, outputPath }, new AbortController().signal)
  await vi.waitFor(() => { expect(children).toHaveLength(1) })
  children[0]!.child.emit('close', 0)
  const failure = await operation.catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(OfficeToPdfError)
  expect((failure as OfficeToPdfError).code).toBe('invalid-output')
  await converter.dispose()
})

it('kills soffice at the deadline and reports a timeout', async () => {
  const { inputPath, outputPath } = await conversionFixture()
  const { children, spawnImplementation } = fakeSoffice()
  const converter = createSystemConverter('/usr/bin/soffice', { timeoutMs: 20 }, spawnImplementation)
  const operation = converter.render({ inputPath, outputPath }, new AbortController().signal)
  await vi.waitFor(() => { expect(children).toHaveLength(1) })
  const { child, kill } = children[0]!
  await vi.waitFor(() => { expect(kill).toHaveBeenCalledWith('SIGKILL') })
  child.emit('close', null)
  const failure = await operation.catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(OfficeToPdfError)
  expect((failure as OfficeToPdfError).code).toBe('timeout')
  await converter.dispose()
})

it('kills soffice on cancellation and rejects with the abort reason', async () => {
  const { inputPath, outputPath } = await conversionFixture()
  const { children, spawnImplementation } = fakeSoffice()
  const converter = createSystemConverter('/usr/bin/soffice', { timeoutMs: 5000 }, spawnImplementation)
  const controller = new AbortController()
  const operation = converter.render({ inputPath, outputPath }, controller.signal)
  await vi.waitFor(() => { expect(children).toHaveLength(1) })
  const reason = new Error('cancelled by caller')
  controller.abort(reason)
  expect(children[0]!.kill).toHaveBeenCalledWith('SIGKILL')
  children[0]!.child.emit('close', null)
  await expect(operation).rejects.toBe(reason)
  await converter.dispose()
})

it('refuses conversions after disposal and joins active work', async () => {
  const { inputPath, outputPath } = await conversionFixture()
  const { children, spawnImplementation } = fakeSoffice()
  const converter = createSystemConverter('/usr/bin/soffice', { timeoutMs: 5000 }, spawnImplementation)
  const operation = converter.render({ inputPath, outputPath }, new AbortController().signal)
  await vi.waitFor(() => { expect(children).toHaveLength(1) })
  const disposal = converter.dispose()
  expect(children[0]!.kill).toHaveBeenCalledWith('SIGKILL')
  children[0]!.child.emit('close', null)
  await expect(operation).rejects.toThrow()
  await disposal
  const failure = await converter.render({ inputPath, outputPath }, new AbortController().signal).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(OfficeToPdfError)
  expect((failure as OfficeToPdfError).code).toBe('unavailable')
})
