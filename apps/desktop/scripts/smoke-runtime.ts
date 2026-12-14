/** Boot the materialized target runtime without access to a user's Harness profile. */

import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { readPrimaryRuntime, workspaceDependencyPaths } from '../../../packages/skill/tool-workspace-dependencies/src/index.ts'
import { resolveSystemPython } from '../../../packages/skill/tool-workspace-dependencies/src/system-python.ts'
import { DesktopHostProcess } from '../src/host-process.ts'
import { createPluginProfile, DesktopProjectManager } from '../src/project-manager.ts'
import { resolveDesktopPaths } from '../src/paths.ts'
import { loadOptionalPatches, readProfileManifest } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { DESKTOP_RUNTIME_FILE, type DesktopRuntimeDescriptor } from '../src/runtime-tree.ts'

/**
 * Check CLI package operations, Host startup, its frontend, external plugins, and Office-to-PDF conversion or engine install guidance.
 * @param root - Materialized dsh resources.
 * @param node - Prepared target Electron executable.
 * @param runtime - Verified resource descriptor.
 * @param environment - Credential-scrubbed build environment and private native cache.
 * @param resourcesRuntime - Bundled interpreters outside the application archive.
 * @returns Resolves after checks and teardown; rejects on a check or teardown failure.
 */
export async function smokeDesktopRuntime(
  root: string, node: string, runtime: DesktopRuntimeDescriptor, environment: NodeJS.ProcessEnv, resourcesRuntime: string,
): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-smoke-'))
  const profile = join(home, 'profiles', 'desktop')
  const hostEnvironment = {
    ...Object.fromEntries(Object.entries(environment).filter(([name]) => !/^(?:npm|pnpm|corepack)_/iu.test(name))),
    DSH_HOME: home, HOME: home, USERPROFILE: home,
    XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_STATE_HOME: home,
    APPDATA: home, LOCALAPPDATA: home,
    npm_config_userconfig: join(home, 'npmrc'), npm_config_globalconfig: join(home, 'npmrc'),
    npm_config_store_dir: join(home, 'store'), npm_config_enable_global_virtual_store: 'false',
  }
  const host = new DesktopHostProcess(node, root, profile, undefined, hostEnvironment,
    undefined, join(resourcesRuntime, 'primary-runtime'),
    { pnpm: join(resourcesRuntime, 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'), nodeBin: join(resourcesRuntime, 'bin') })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    writeFileSync(join(home, 'npmrc'), '')
    createPluginProfile(profile)
    const legacy = readProfileManifest('desktop smoke', profile)
    writeFileSync(join(profile, 'package.json'), JSON.stringify({ ...legacy, dsh: { profile: { bundles: [
      '@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nq-web',
      '@deepseek-ai/dsh-nq-startup',
    ] } } }))
    writeFileSync(join(profile, 'cordis.patch.yml'), '- id: dsh-pet\n  disabled: true\n- id: llm-deepseek\n  config: {}\n- id: llm-pi-ai\n  config: {}\n')
    const legacyStartup = '{"enabled":true}\n'
    writeFileSync(join(home, 'dsh-startup.json'), legacyStartup)
    const legacyClip = '{"enabled":true,"selected":"custom"}\n'
    mkdirSync(join(home, 'boot-animation'), { recursive: true })
    writeFileSync(join(home, 'boot-animation/selection.json'), legacyClip)
    // This supervisor runs in plain Node, which cannot read inside an ASAR.
    // The descriptor was verified before this smoke.
    const upgradeRuntime = join(home, 'upgrade-runtime')
    mkdirSync(upgradeRuntime)
    writeFileSync(join(upgradeRuntime, DESKTOP_RUNTIME_FILE), JSON.stringify(runtime))
    const manager = new DesktopProjectManager(resolveDesktopPaths(home), { dsh: upgradeRuntime })
    await manager.applyRelease()
    const upgraded = readProfileManifest('desktop smoke', profile)
    if (!manager.configurationReset
      || JSON.stringify(upgraded.dsh?.profile?.bundles) !== JSON.stringify(PROFILE_TEMPLATES.web?.bundles)
      || JSON.stringify(loadOptionalPatches('desktop smoke', join(profile, 'cordis.patch.yml'))) !== JSON.stringify([{ id: 'dsh-pet', disabled: true }, { id: 'llm-pi-ai', config: {} }])
      || readFileSync(join(home, 'dsh-startup.json'), 'utf8') !== legacyStartup
      || readFileSync(join(home, 'boot-animation/selection.json'), 'utf8') !== legacyClip) {
      throw new Error('desktop runtime: legacy profile upgrade did not restore current bundles and preserve user settings')
    }
    console.log('desktop runtime: legacy profile upgrade and configuration backup passed')
    const pluginName = 'desktop-runtime-smoke-plugin'
    const plugin = join(home, pluginName)
    mkdirSync(plugin, { recursive: true })
    const installedName = 'desktop-installed-smoke-plugin'
    const installedPlugin = join(home, installedName)
    mkdirSync(installedPlugin)
    writeFileSync(join(installedPlugin, 'package.json'), JSON.stringify({
      name: installedName, version: '1.0.0', type: 'module', exports: './index.js', dsh: { bundle: { patch: './bundle.yml' } },
    }))
    writeFileSync(join(installedPlugin, 'index.js'), `
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-installed',
    handler(_request, response) { response.end('installed plugin ready') } }))
}
`)
    writeFileSync(join(installedPlugin, 'bundle.yml'), `- insert:\n    - id: ${installedName}\n      name: ${installedName}\n      inject: [webServer]\n`)
    appendFileSync(join(profile, 'pnpm-workspace.yaml'), 'offline: true\nupdateNotifier: false\n')
    const cli = join(root, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
    const runCli = (args: string[]) => promisify(execFile)(node,
      ['--expose-internals', cli, 'plugin', '--profile', 'desktop', ...args],
      { cwd: home, env: { ...hostEnvironment, ELECTRON_RUN_AS_NODE: '1' }, timeout: 120_000, windowsHide: true })
    await runCli(['add', `file:${installedPlugin}`, '--offline', '--ignore-scripts'])
    const installedEntry = join(profile, 'node_modules', installedName, 'index.js')
    if (readFileSync(installedEntry, 'utf8') !== readFileSync(join(installedPlugin, 'index.js'), 'utf8')) {
      throw new Error('desktop runtime: CLI did not install the local plugin')
    }
    await runCli(['remove', installedName])
    if (existsSync(installedEntry)) throw new Error('desktop runtime: CLI did not remove the local plugin')
    console.log('desktop runtime: CLI offline plugin installation and removal passed')
    const primary = join(resourcesRuntime, 'primary-runtime')
    const dependencies = workspaceDependencyPaths(primary, await readPrimaryRuntime(primary))
    // Desktop payloads ship no Python; a suitable installed interpreter authors the same inputs.
    let python = dependencies.python
    let pythonFlags = ['-I', '-B']
    if (python === undefined) {
      const resolution = await resolveSystemPython({ env: hostEnvironment })
      if (resolution.status === 'ready') {
        python = resolution.python
        pythonFlags = ['-B']
      }
    }
    const inputs: { extension: string; bytes: string }[] = []
    if (python !== undefined) {
      await promisify(execFile)(python, [...pythonFlags,
        fileURLToPath(new URL('../tests/fixtures/office-conversion-inputs.py', import.meta.url)), home],
      { env: environment, timeout: 120_000, windowsHide: true })
      inputs.push(...['docx', 'xlsx', 'pptx'].map(extension => ({ extension,
        bytes: readFileSync(join(home, `input.${extension}`)).toString('base64') })))
    } else {
      // Without any interpreter the static DOCX fixture still exercises conversion or its install guidance.
      const docx = readFileSync(fileURLToPath(
        new URL('../../../packages/bundle/web-app/tests/fixtures/document-conversion.docx', import.meta.url)))
      writeFileSync(join(home, 'input.docx'), docx)
      inputs.push({ extension: 'docx', bytes: docx.toString('base64') })
    }
    const cordis = runtime.sharedPackages.find(entry => entry.name === '@deepseek-ai/cordis')
    if (cordis === undefined) throw new Error('desktop runtime: missing shared Cordis package')
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({
      name: pluginName, version: '1.0.0', type: 'module', exports: './index.js',
      peerDependencies: { '@deepseek-ai/cordis': cordis.version }, dsh: { bundle: { patch: './bundle.yml' } },
    }))
    writeFileSync(join(plugin, 'index.js'), `
import { Context } from '@deepseek-ai/cordis'
import { inspect, promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
export function apply(ctx) {
  if (!(ctx instanceof Context)) throw new Error('desktop runtime: external plugin loaded another Cordis instance')
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke',
    handler(_request, response) { response.end('plugin route ready') } }))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-features',
    async handler(_request, response) {
      try {
        const preset = await ctx.agentPresets.resolve('unrestricted')
        if (preset.broken !== undefined) throw new Error(preset.broken)
        for (const id of [undefined, 'unrestricted']) {
          const lease = await ctx.agentPresets.acquireScope(id)
          try {
            for (const name of ['diagram-design', 'nousquest-help']) {
              const skill = await ctx.skills.get(name, { scope: lease.key })
              if (!skill?.content) throw new Error(name + ' is not registered in preset ' + (id ?? 'default'))
            }
          } finally { await lease[Symbol.asyncDispose]() }
        }
        response.end('unrestricted preset and bundled skills ready')
      } catch (error) {
        response.statusCode = 500
        response.end(inspect(error, { depth: 5 }))
      }
    } }))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-install',
    async handler(_request, response) {
      try {
        response.end(JSON.stringify(await ctx.pluginManager.installBundle(${JSON.stringify(installedPlugin)})))
      } catch (error) {
        response.statusCode = 500
        response.end(inspect(error, { depth: 5 }))
      }
    } }))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-office-cli',
    async handler(_request, response) {
      try {
        const skill = await ctx.skills.get('office-export-pdf')
        const json = skill?.content.match(/\\n(\\{\\n[\\s\\S]+)$/u)?.[1]
        if (json === undefined) throw new Error('Office skill did not supply an engine resolution')
        const resolution = JSON.parse(json)
        const input = ${JSON.stringify(join(home, 'input.docx'))}
        if (resolution.libreofficeKit !== undefined) {
          const { node, cli } = resolution.libreofficeKit
          const options = { cwd: ${JSON.stringify(home)}, env: { ...process.env, PATH: '', ...resolution.env }, timeout: 120_000 }
          const capabilities = await promisify(execFile)(node, [cli, 'capabilities'], options)
          const output = ${JSON.stringify(join(home, 'cli.pdf'))}
          await promisify(execFile)(node, [cli, 'convert', '--input', input, '--output', output], options)
          response.end(JSON.stringify({ capabilities: JSON.parse(capabilities.stdout), pdf: (await readFile(output)).toString('base64') }))
        } else if (resolution.systemLibreOffice !== undefined) {
          const profileDirectory = await mkdtemp(${JSON.stringify(join(home, 'soffice-profile-'))})
          const outdir = ${JSON.stringify(join(home, 'cli-system'))}
          await mkdir(outdir)
          try {
            await promisify(execFile)(resolution.systemLibreOffice.soffice,
              ['--headless', '--norestore', '--invisible', '-env:UserInstallation=' + pathToFileURL(profileDirectory).href,
                '--convert-to', 'pdf', '--outdir', outdir, input],
              { cwd: ${JSON.stringify(home)}, timeout: 120_000 })
            response.end(JSON.stringify({ systemSoffice: true, pdf: (await readFile(join(outdir, 'input.pdf'))).toString('base64') }))
          } finally { await rm(profileDirectory, { recursive: true, force: true }) }
        } else if (resolution.officeEngine !== undefined) {
          response.end(JSON.stringify({ officeEngine: resolution.officeEngine }))
        } else {
          throw new Error('Office skill supplied an unrecognized engine resolution')
        }
      } catch (error) {
        response.statusCode = 500
        response.end(inspect(error, { depth: 5 }))
      }
    } }))
  for (const input of ${JSON.stringify(inputs)}) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-office/' + input.extension,
      async handler(_request, response) {
        try {
          const bytes = Buffer.from(input.bytes, 'base64')
          const result = await ctx.officeToPdf.convert({ extension: input.extension, priority: 'foreground',
            source: { key: 'desktop-smoke-' + input.extension, version: 'fixture', bytes: bytes.length,
              async read() { return { bytes, version: 'fixture' } } } })
          response.end(Buffer.from(result.pdf))
        } catch (error) {
          response.statusCode = 500
          response.end(inspect(error, { depth: 5 }))
        }
      } }))
  }
}
`)
    writeFileSync(join(plugin, 'bundle.yml'), '- insert:\n    - id: desktop-runtime-smoke-plugin\n      name: desktop-runtime-smoke-plugin\n      inject: [webServer, officeToPdf, skills, pluginManager, agentPresets]\n')
    cpSync(plugin, join(profile, 'node_modules', pluginName), { recursive: true })
    const manifest = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dependencies = { ...manifest.dependencies, [pluginName]: `file:${plugin}` }
    manifest.dsh.profile.bundles.push(pluginName)
    writeFileSync(join(profile, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(profile, 'cordis.patch.yml'), '- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
    const ready = await Promise.race([host.start(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new Error('desktop runtime: Host readiness exceeded 120 seconds')) }, 120_000)
    })])
    clearTimeout(timer)
    const login = await fetch(ready.url, { redirect: 'manual' })
    const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const response = await fetch(new URL('/', ready.url), { headers: { cookie } })
    if (response.status !== 200 || !(await response.text()).includes('<html')) {
      throw new Error('desktop runtime: packaged frontend smoke failed')
    }
    for (const route of ['/dsh-startup/config', '/dsh-boot-animation/videos.json', '/dsh-pet-7340/config']) {
      const retired = await fetch(new URL(route, ready.url), {
        headers: { cookie }, signal: AbortSignal.timeout(30_000),
      })
      if (retired.ok && retired.headers.get('content-type')?.includes('application/json')) {
        throw new Error(`desktop runtime: excluded feature route still active: ${route}`)
      }
    }
    console.log('desktop runtime: retired startup animation routes absent')
    const pluginResponse = await fetch(new URL('/desktop-smoke', ready.url), { headers: { cookie } })
    if (await pluginResponse.text() !== 'plugin route ready') throw new Error('desktop runtime: plugin HTTP route failed')
    const installation = await fetch(new URL('/desktop-smoke-install', ready.url), {
      headers: { cookie }, signal: AbortSignal.timeout(120_000),
    })
    const installationResult = await installation.text()
    const installed = await fetch(new URL('/desktop-smoke-installed', ready.url), { headers: { cookie } })
    if (!installation.ok || !installed.ok || await installed.text() !== 'installed plugin ready') {
      throw new Error(`desktop runtime: bundled pnpm plugin installation failed: ${installationResult}`)
    }
    const cliResponse = await fetch(new URL('/desktop-smoke-office-cli', ready.url), {
      headers: { cookie }, signal: AbortSignal.timeout(120_000),
    })
    if (!cliResponse.ok) throw new Error(`desktop runtime: skill CLI failed: ${await cliResponse.text()}`)
    const cliResult = await cliResponse.json() as {
      capabilities?: { runtime: { cliPath: string } }
      pdf?: string
      systemSoffice?: boolean
      officeEngine?: {
        enginePackage: string
        registryMetadataUrl: string
        managedNodeModulesDirectory: string
        officialInstallerUrl: string
      }
    }
    // Desktop installers ship no engine; the skill then reports a system soffice or structured install guidance.
    const guidance = cliResult.officeEngine
    const engineAvailable = guidance === undefined
    if (guidance !== undefined) {
      if (!guidance.enginePackage.startsWith('@deepseek-ai/libreoffice-kit-')
        || !guidance.registryMetadataUrl.startsWith('https://')
        || guidance.managedNodeModulesDirectory === ''
        || guidance.officialInstallerUrl !== 'https://www.libreoffice.org/download/download-libreoffice/') {
        throw new Error('desktop runtime: office engine install guidance is incomplete')
      }
      console.log('desktop runtime: office engine install guidance passed')
    } else {
      if (cliResult.pdf === undefined || Buffer.from(cliResult.pdf, 'base64').subarray(0, 5).toString() !== '%PDF-') {
        throw new Error('desktop runtime: skill CLI did not return a PDF')
      }
      if (cliResult.systemSoffice !== true && !cliResult.capabilities?.runtime.cliPath.endsWith('cli.js')) {
        throw new Error('desktop runtime: skill CLI did not return capabilities and a PDF')
      }
      console.log(`desktop runtime: skill CLI conversion passed (${cliResult.systemSoffice === true ? 'system soffice' : 'bundled kit'})`)
    }
    for (const { extension } of inputs) {
      const converted = await fetch(new URL(`/desktop-smoke-office/${extension}`, ready.url), {
        headers: { cookie }, signal: AbortSignal.timeout(120_000),
      })
      if (!converted.ok) {
        const failure = await converted.text()
        if (engineAvailable || !failure.includes('engine-needs-install')) {
          throw new Error(`desktop runtime: ${extension} conversion failed: ${failure}`)
        }
        continue
      }
      const pdf = Buffer.from(await converted.arrayBuffer())
      if (!/^%PDF-\d\.\d/u.test(pdf.subarray(0, 8).toString())
        || !pdf.subarray(-1024).toString().trimEnd().endsWith('%%EOF')) {
        throw new Error(`desktop runtime: invalid ${extension} PDF output`)
      }
    }
    console.log(`desktop runtime: ${inputs.map(input => input.extension.toUpperCase()).join(', ')} to PDF ${engineAvailable ? 'conversion' : 'install guidance'} passed`)
    const features = await fetch(new URL('/desktop-smoke-features', ready.url), {
      headers: { cookie }, signal: AbortSignal.timeout(30_000),
    })
    if (!features.ok) throw new Error(`desktop runtime: required feature activation failed: ${await features.text()}`)
    console.log('desktop runtime: unrestricted preset and diagram skill activation passed')
  } finally {
    clearTimeout(timer)
    try { await host.stop() } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    }
  }
}
