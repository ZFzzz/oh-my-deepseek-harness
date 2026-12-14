import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { isNewerVersion, monitorConnection, nativeFailure } from './extension/connection.js'

test('distinguishes Chrome registration, start, policy, and process errors', () => {
  assert.equal(nativeFailure('Specified native messaging host not found.'), 'native-missing')
  assert.equal(nativeFailure('Failed to start native messaging host.'), 'native-start-failed')
  assert.equal(nativeFailure('Access to the specified native messaging host is forbidden.'), 'native-forbidden')
  assert.equal(nativeFailure('Native host has exited.'), 'native-disconnected')
  assert.equal(nativeFailure('unrecognized'), 'native-unavailable')
})

test('connection status follows desktop shutdown and restart', async () => {
  const responses = [
    { ok: true, value: { ready: true } },
    { ok: false, error: 'desktop-unavailable' },
    { ok: true, value: { ready: true } },
  ]
  const statuses = []
  let next
  let delay
  let cancelled = false
  const stop = monitorConnection({
    probe: async () => responses.shift(),
    report: status => statuses.push(status),
    schedule: (callback, milliseconds) => { next = callback; delay = milliseconds; return 1 },
    cancel: () => { cancelled = true },
  })
  await Promise.resolve()
  assert.deepEqual(statuses, ['connected'])
  assert.equal(delay, 10_000)
  await next()
  assert.deepEqual(statuses, ['connected', 'desktop-unavailable'])
  assert.equal(delay, 2_000)
  await next()
  assert.deepEqual(statuses, ['connected', 'desktop-unavailable', 'connected'])
  stop()
  assert.equal(cancelled, true)
  await next()
  assert.deepEqual(statuses, ['connected', 'desktop-unavailable', 'connected'])
})

test('closing the panel ignores an outstanding status response', async () => {
  let finish
  let reported = false
  let scheduled = false
  const stop = monitorConnection({
    probe: () => new Promise(resolve => { finish = resolve }),
    report: () => { reported = true },
    schedule: () => { scheduled = true },
  })
  stop()
  finish({ ok: true, value: { ready: true } })
  await Promise.resolve()
  assert.equal(reported, false)
  assert.equal(scheduled, false)
})

test('compares dotted extension versions accurately', () => {
  assert.equal(isNewerVersion('2.1.5', '2.1.4'), true)
  assert.equal(isNewerVersion('2.2.0', '2.1.9'), true)
  assert.equal(isNewerVersion('2.1.4.1', '2.1.4'), true)
  assert.equal(isNewerVersion('2.1.4', '2.1.4'), false)
  assert.equal(isNewerVersion('2.1.3', '2.1.4'), false)
  assert.equal(isNewerVersion(undefined, '2.1.4'), false)
  assert.equal(isNewerVersion('abc', '2.1.4'), false)
})

test('monitorConnection notifies onVersionUpdate only when desktop reports a newer extension', async () => {
  const responses = [
    { ok: true, value: { ready: true, extensionVersion: '2.1.4' } },
    { ok: true, value: { ready: true, extensionVersion: '2.1.3' } },
    { ok: true, value: { ready: true, extensionVersion: '2.1.5' } },
  ]
  const updates = []
  let next
  const stop = monitorConnection({
    probe: async () => responses.shift(),
    report: () => {},
    currentVersion: '2.1.4',
    onVersionUpdate: version => updates.push(version),
    schedule: callback => { next = callback; return 1 },
    cancel: () => {},
  })
  await Promise.resolve()
  assert.deepEqual(updates, [])
  await next()
  assert.deepEqual(updates, [])
  await next()
  assert.deepEqual(updates, ['2.1.5'])
  stop()
})
