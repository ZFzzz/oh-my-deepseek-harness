/** Exercise Chrome's Native Messaging transport against the real Go connector on macOS. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { registerChromeConnector } from '../../desktop/src/chrome-registration.ts'
import { startChromeBridge } from '../../desktop/src/chrome-bridge.ts'

assert.equal(process.platform, 'darwin')
const root = await realpath(await mkdtemp(join(tmpdir(), 'nq-chrome-native-')))
const appData = join(root, 'home', 'Library', 'Application Support')
const connector = join(root, 'Nous·Quest.app', 'Contents', 'Resources', 'runtime', 'chrome-connector')
const profile = join(root, 'profile')
const native = 'ai.nousquest.desktop'
let bridge
let context
try {
  const directory = join(import.meta.dirname, '../../chrome-extension')
  await mkdir(connector, { recursive: true })
  await cp(join(directory, 'extension'), join(connector, 'extension'), { recursive: true })
  execFileSync('go', ['build', '-trimpath', '-o', join(connector, 'nousquest-chrome-host'), 'main.go'], {
    cwd: join(directory, 'native'), env: { ...process.env, CGO_ENABLED: '0' },
  })
  const extension = await registerChromeConnector(appData, connector)
  const chromiumHosts = join(profile, 'NativeMessagingHosts')
  await mkdir(chromiumHosts, { recursive: true })
  await copyFile(join(appData, 'Google', 'Chrome', 'NativeMessagingHosts', native + '.json'), join(chromiumHosts, native + '.json'))
  let ready = false
  bridge = await startChromeBridge({
    directory: join(appData, 'nousquest-chrome'),
    host: () => ready ? { url: 'http://127.0.0.1:1/', cookie: 'fixture' } : undefined,
    chooseDirectory: async () => undefined, chooseSource: async () => undefined,
  })
  assert.ok(bridge)
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', env: { ...process.env, HOME: join(root, 'home') },
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 8_000 })
  const status = () => worker.evaluate(host => chrome.runtime.sendNativeMessage(host, { op: 'status' }), native)
  assert.equal((await status()).value?.ready, false)
  ready = true
  assert.equal((await status()).value?.ready, true)
  await bridge()
  bridge = undefined
  assert.deepEqual(await status(), { ok: false, error: 'desktop-unavailable' })
  console.log('macOS Chromium launched the native connector and reached the desktop bridge')
} finally {
  await context?.close()
  await bridge?.()
  await rm(root, { recursive: true, force: true })
}
