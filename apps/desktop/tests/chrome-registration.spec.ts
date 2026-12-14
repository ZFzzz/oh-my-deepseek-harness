import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { managedExtensionDirectory, registerChromeConnector, repairChromeConnector } from '../src/chrome-registration.ts'

it.runIf(process.platform === 'darwin')('registers the bundled host in a macOS user directory and repairs old registration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nq-chrome-registration-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const data = join(root, 'Application Support')
  const connector = join(root, 'Nous·Quest.app', 'connector')
  const extension = join(connector, 'extension')
  const host = join(connector, 'nousquest-chrome-host')
  const enabled = join(data, 'nousquest-chrome', 'enabled')
  await mkdir(extension, { recursive: true })
  await writeFile(join(extension, 'manifest.json'), '{"version":"2.1.4"}')
  await expect(registerChromeConnector(data, connector)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(access(enabled)).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(host, '#!/bin/sh\ncat >/dev/null\nexit 0\n', { mode: 0o700 })
  await expect(registerChromeConnector(data, connector)).rejects.toThrow('startup check')
  await expect(access(enabled)).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(host, '#!/bin/sh\ncat >/dev/null\nprintf \'\\013\\000\\000\\000{"ok":true}\'\n')
  const manifests = join(data, 'Google', 'Chrome', 'NativeMessagingHosts')
  const path = join(manifests, 'ai.nousquest.desktop.json')
  await mkdir(manifests, { recursive: true })
  await writeFile(path, '{"path":"/previous/host"}')
  await repairChromeConnector(data, connector)
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ path: '/previous/host' })
  const managed = managedExtensionDirectory(data)
  await expect(registerChromeConnector(data, connector)).resolves.toBe(managed)
  expect(JSON.parse(await readFile(join(managed, 'manifest.json'), 'utf8'))).toEqual({ version: '2.1.4' })
  await expect(access(enabled)).resolves.toBeUndefined()
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
    name: 'ai.nousquest.desktop',
    description: 'nousquest Chrome connector',
    path: host,
    type: 'stdio',
    allowed_origins: ['chrome-extension://cjfldfdnnbiegdoecpknfjjeaclbcemh/'],
  })
  const relocated = join(root, 'Renamed Connector')
  await rename(connector, relocated)
  await writeFile(join(relocated, 'extension', 'manifest.json'), '{"version":"2.1.5"}')
  await expect(repairChromeConnector(data, relocated)).resolves.toBe('2.1.5')
  expect(JSON.parse(await readFile(join(managed, 'manifest.json'), 'utf8'))).toEqual({ version: '2.1.5' })
  expect(JSON.parse(await readFile(path, 'utf8')).path).toBe(join(relocated, 'nousquest-chrome-host'))
})
