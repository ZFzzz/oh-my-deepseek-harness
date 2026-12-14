/** nq-heartbeat seeds one daily inspection task over real Schedule storage and watches for overdue deliveries. */
import { Buffer } from 'node:buffer'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as realSetTimeout } from 'node:timers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import * as NqHeartbeat from '../src/index.ts'
import { DEFAULT_PROMPT, DEFAULT_TITLE, FAILURE_ALERT_TITLE } from '../src/index.ts'
import { createAfterScheduleRecord, ScheduleId } from '../../schedule/src/domain.ts'
import type { ScheduleCatalogEntry } from '../../schedule/src/types.ts'
import type { ScheduleTask } from '../../schedule/src/storage.ts'
import { agentFor, boundTask, harness, seededTask, seedTasks } from '../../schedule/tests/harness.ts'
import { MemoryMediaPool } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const NOW = '2026-11-12T00:00:00.000Z'
const tests: Awaited<ReturnType<typeof harness>>[] = []
const roots: string[] = []
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)) })
afterEach(async () => {
  await Promise.all(tests.splice(0).map(test => test.ctx.fiber.dispose()))
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function setup(pool?: MemoryMediaPool) {
  const test = await harness(pool === undefined ? {} : { pool })
  tests.push(test)
  return test
}

describe('nq-heartbeat', () => {
  it('seeds one daily inspection task with a fresh-Session target', async () => {
    const test = await setup()
    await test.ctx.plugin(NqHeartbeat, {})
    const catalog = await test.service.catalog()
    expect(catalog).toHaveLength(1)
    const task = catalog[0]!
    expect(task.title).toBe(DEFAULT_TITLE)
    expect(task.kind).toBe('daily')
    if (task.kind !== 'daily') throw new Error('expected a daily record')
    expect(task.time).toBe('09:00:00.000')
    expect(task.timeZone).toBe('Asia/Shanghai')
    expect(task.prompt).toBe(DEFAULT_PROMPT)
    expect(task.target).toEqual({ kind: 'new', create: {} })
    expect(task.status).toBe('active')
  })

  it('does not duplicate the task when the host restarts over the same storage', async () => {
    const pool = new MemoryMediaPool()
    const first = await setup(pool)
    await first.ctx.plugin(NqHeartbeat, {})
    expect(await first.service.catalog()).toHaveLength(1)
    await first.ctx.fiber.dispose()
    tests.length = 0
    const second = await setup(pool)
    await second.ctx.plugin(NqHeartbeat, {})
    expect(await second.service.catalog()).toHaveLength(1)
  })

  it('re-seeds after the person deletes the task', async () => {
    const test = await setup()
    await test.ctx.plugin(NqHeartbeat, {})
    const [task] = await test.service.catalog()
    await test.service.edit({ id: task!.id, action: 'delete' })
    expect(await test.service.catalog()).toHaveLength(0)
    await test.ctx.plugin(NqHeartbeat, {})
    expect(await test.service.catalog()).toHaveLength(1)
  })

  it('stays inert when disabled', async () => {
    const test = await setup()
    await test.ctx.plugin(NqHeartbeat, { enabled: false })
    expect(await test.service.catalog()).toHaveLength(0)
  })

  it.each([
    [DEFAULT_TITLE, DEFAULT_PROMPT],
    ['Nous·Quest 每日巡检', DEFAULT_PROMPT.replace('nousquest', 'Nous·Quest')],
  ])('retires the shipped inspection %s across restarts and preserves edited tasks', async (title, prompt) => {
    const pool = new MemoryMediaPool()
    const first = await setup(pool)
    const rule = {
      title,
      timing: { kind: 'daily', daily: { time: '09:00:00', time_zone: 'Asia/Shanghai' } },
      target: { kind: 'new', create: {} },
    } as const
    const stock = await first.service.create({ ...rule, prompt })
    const custom = await first.service.create({ ...rule, prompt: 'Review my project.' })
    const rescheduled = await first.service.create({
      ...rule, prompt, timing: { kind: 'daily', daily: { time: '10:00:00', time_zone: 'Asia/Shanghai' } },
    })
    await first.ctx.fiber.dispose()
    tests.length = 0

    const second = await setup(pool)
    await second.ctx.plugin(NqHeartbeat, { enabled: false })
    expect((await second.service.catalog()).map(task => task.id)).not.toContain(stock.id)
    expect((await second.service.catalog()).map(task => task.id).sort()).toEqual([custom.id, rescheduled.id].sort())
    await second.ctx.fiber.dispose()
    tests.length = 0

    const third = await setup(pool)
    await third.ctx.plugin(NqHeartbeat, { enabled: false })
    expect((await third.service.catalog()).map(task => task.id).sort()).toEqual([custom.id, rescheduled.id].sort())
  })

  it('passes the configured preset, directory, title, and time through', async () => {
    const test = await setup()
    await test.ctx.plugin(NqHeartbeat, {
      title: 'Custom inspection',
      time: '07:30',
      timeZone: 'UTC',
      prompt: 'Check the service.',
      agentPreset: 'nq-standard',
      cwd: '/tmp/project',
    })
    const [task] = await test.service.catalog()
    expect(task!.title).toBe('Custom inspection')
    if (task!.kind !== 'daily') throw new Error('expected a daily record')
    expect(task!.time).toBe('07:30:00.000')
    expect(task!.timeZone).toBe('UTC')
    expect(task!.prompt).toBe('Check the service.')
    expect(task!.target).toEqual({ kind: 'new', create: { cwd: '/tmp/project', agentPreset: 'nq-standard' } })
  })

  it('rejects a malformed wall-clock time at config validation', async () => {
    const test = await setup()
    await expect(test.ctx.plugin(NqHeartbeat, { time: '9am' })).rejects.toThrow()
    expect(await test.service.catalog()).toHaveLength(0)
  })

  it('keeps a renamed task untouched and seeds the configured title beside it', async () => {
    const test = await setup()
    await test.ctx.plugin(NqHeartbeat, {})
    const [task] = await test.service.catalog()
    await test.service.edit({ id: task!.id, action: 'update', patch: { title: 'Renamed by the person' } })
    await test.ctx.plugin(NqHeartbeat, {})
    const catalog = await test.service.catalog()
    expect(catalog).toHaveLength(2)
    expect(catalog.map(entry => entry.title).sort()).toEqual([DEFAULT_TITLE, 'Renamed by the person'].sort())
  })

  it('stays inert when the host cannot create Sessions', async () => {
    const test = await harness({ sessionController: false })
    tests.push(test)
    await test.ctx.plugin(NqHeartbeat, {})
    expect(await test.service.catalog()).toHaveLength(0)
  })

  it('seeds once the Web Session controller arrives after activation', async () => {
    const test = await harness({ sessionController: false })
    tests.push(test)
    await test.ctx.plugin(NqHeartbeat, {})
    expect(await test.service.catalog()).toHaveLength(0)
    test.ctx.provide('sessionController', { resolveAgent: test.resolve, create: test.createSession } as never)
    await vi.waitFor(async () => {
      expect(await test.service.catalog()).toHaveLength(1)
    })
    const [task] = await test.service.catalog()
    expect(task!.title).toBe(DEFAULT_TITLE)
    expect(task!.target).toEqual({ kind: 'new', create: {} })
  })

})

/** Write one mode-0600 credentials file into a fresh temporary root. */
async function credentialsFile(contents: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'nq-heartbeat-alerts-'))
  roots.push(root)
  const path = join(root, 'credentials.json')
  await writeFile(path, contents, { mode: 0o600 })
  return path
}

/** Yield real event-loop turns so fs I/O started inside fake-timer callbacks completes. */
async function settleIo() {
  for (let turn = 0; turn < 20; turn++) await new Promise<void>(resolve => realSetTimeout(resolve, 2))
}

/** One stored task whose occurrence is already a minute overdue at the test clock. */
function overdueTask(id: string, title: string, fields: Partial<ScheduleTask> = {}): ScheduleTask {
  const record = createAfterScheduleRecord(ScheduleId(id), `${title}指令`, 60, Date.now() - 120_000, title)
  return boundTask(SessionId('target-session'), record, fields)
}

/** Mount the watchdog over seeded tasks with seeding disabled unless a case overrides it. */
async function watchdog(options: { tasks?: ScheduleTask[]; alerts?: NqHeartbeat.FailureAlertsConfig; config?: NqHeartbeat.Config } = {}) {
  const test = await harness({
    beforeService: async (_ctx, facility) => {
      if (options.tasks !== undefined) await seedTasks(facility, options.tasks)
    },
  })
  tests.push(test)
  const warn = vi.spyOn(test.ctx.logger, 'warn').mockImplementation(() => {})
  await test.ctx.plugin(NqHeartbeat, {
    enabled: false,
    failureAlerts: { scanIntervalMs: 1000, graceMs: 0, cooldownMs: 60_000, ...options.alerts },
    ...options.config,
  })
  const alerts = () => warn.mock.calls.map(([message]) => String(message)).filter(message => message.startsWith('nq-heartbeat:'))
  return Object.assign(test, { warn, alerts })
}

describe('nq-heartbeat failure alerts', () => {
  it('alerts once for an overdue unacknowledged task and stays quiet inside the cooldown', async () => {
    const test = await watchdog({ tasks: [overdueTask('late-one', '迟到的提醒')] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(1)
    expect(test.alerts()[0]).toContain('迟到的提醒')
    expect(test.alerts()[0]).toContain('late-one')
    expect(test.alerts()[0]).toContain('超时未确认投递')
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.alerts()).toHaveLength(1)
  })

  it('keeps alerts host-log only when no gateway target is configured', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({ tasks: [overdueTask('late-one', '迟到的提醒')] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('pushes one aggregated gateway note with the configured headers', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('ok', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook', headers: { 'x-token': 'abc', 'x-empty': '' } } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('https://gateway.example/hook')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'x-token': 'abc' })
    expect(JSON.parse(String(init.body))).toEqual({
      title: FAILURE_ALERT_TITLE,
      body: test.alerts()[0]!.slice('nq-heartbeat: '.length),
      type: 'warning',
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sends Basic credentials and re-reads the rotated file once on a 403', async () => {
    const path = await credentialsFile(JSON.stringify({ user: 'u', password: 'p' }))
    const fetchMock = vi.fn()
      .mockImplementationOnce(async () => {
        await writeFile(path, JSON.stringify({ user: 'u', password: 'p2' }))
        return { ok: false, status: 403, body: null }
      })
      .mockImplementationOnce(async () => ({ ok: true, status: 200, body: null }))
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook', credentialsFile: path } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).toMatchObject({
      authorization: `Basic ${Buffer.from('u:p', 'utf8').toString('base64')}`,
    })
    expect((fetchMock.mock.calls[1]![1] as RequestInit).headers).toMatchObject({
      authorization: `Basic ${Buffer.from('u:p2', 'utf8').toString('base64')}`,
    })
    expect(test.alerts()).toHaveLength(1)
  })

  it('prefixes a bare token, reuses the cached credential, and re-alerts after the cooldown', async () => {
    const path = await credentialsFile(JSON.stringify({ authorization: 'tok' }))
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200, body: null }))
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { cooldownMs: 3000, gateway: { target: 'https://gateway.example/hook', credentialsFile: path } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' })
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.alerts()).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((fetchMock.mock.calls[1]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' })
  })

  it('passes an authorization value naming its own scheme through', async () => {
    const path = await credentialsFile(JSON.stringify({ authorization: 'Custom scheme-value' }))
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200, body: null }))
    vi.stubGlobal('fetch', fetchMock)
    await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook', credentialsFile: path } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ authorization: 'Custom scheme-value' })
  })

  it('lets an explicit authorization header win over the credentials file', async () => {
    const path = await credentialsFile(JSON.stringify({ user: 'u', password: 'p' }))
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200, body: null }))
    vi.stubGlobal('fetch', fetchMock)
    await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook', credentialsFile: path, headers: { authorization: 'Custom explicit' } } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ authorization: 'Custom explicit' })
  })

  it('does not alert for paused or future tasks', async () => {
    const future = boundTask(SessionId('target-session'), createAfterScheduleRecord(ScheduleId('future-one'), '未来指令', 60, Date.now(), '未来的提醒'))
    const test = await watchdog({ tasks: [overdueTask('paused-one', '已暂停', { status: 'paused' }), future] })
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.alerts()).toHaveLength(0)
  })

  it('stays inert when failure alerts are disabled', async () => {
    const test = await watchdog({ tasks: [overdueTask('late-one', '迟到的提醒')], alerts: { enabled: false } })
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.alerts()).toHaveLength(0)
  })

  it('still seeds the daily task when failure alerts are disabled', async () => {
    const test = await setup()
    await test.ctx.plugin(NqHeartbeat, { failureAlerts: { enabled: false } })
    const catalog = await test.service.catalog()
    expect(catalog).toHaveLength(1)
    expect(catalog[0]!.title).toBe(DEFAULT_TITLE)
  })

  it('truncates the task list at maxTasksPerAlert and counts the rest', async () => {
    const test = await watchdog({
      tasks: [overdueTask('late-a', '提醒甲'), overdueTask('late-b', '提醒乙'), overdueTask('late-c', '提醒丙')],
      alerts: { maxTasksPerAlert: 2 },
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(1)
    expect(test.alerts()[0]).toContain('late-a')
    expect(test.alerts()[0]).toContain('late-b')
    expect(test.alerts()[0]).not.toContain('late-c')
    expect(test.alerts()[0]).toContain('共 3 个任务')
  })

  it('re-alerts inside the cooldown once the task recovers and fails again', async () => {
    const test = await watchdog({ tasks: [overdueTask('late-one', '迟到的提醒')] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(1)
    await test.service.edit({ id: ScheduleId('late-one'), action: 'update', patch: { active: false } })
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(1)
    await test.service.edit({ id: ScheduleId('late-one'), action: 'update', patch: { active: true, timing: { kind: 'after', after_seconds: 1 } } })
    await vi.advanceTimersByTimeAsync(2500)
    expect(test.alerts()).toHaveLength(2)
  })

  it('skips a task whose delivery execution is still in flight', async () => {
    const record = {
      id: ScheduleId('every-one'), kind: 'every' as const, title: '周期提醒', prompt: '周期指令', everySeconds: 60,
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
    }
    const test = await watchdog({ tasks: [seededTask(record, { kind: 'session', sessionId: SessionId('target-session') })] })
    const agent = agentFor(test.ctx, 'target-session')
    let release!: () => void
    const idle = new Promise<void>((resolve) => { release = resolve })
    agent.whenIdle = () => idle
    test.resolve.mockResolvedValue({ agent })
    // A failed delivery waits for the next drive request; the edit supplies it.
    await test.service.edit({ id: ScheduleId('every-one'), action: 'update', patch: { title: '周期提醒' } })
    await vi.advanceTimersByTimeAsync(0)
    expect((await test.service.catalog())[0]!.executionActive).toBe(true)
    await vi.advanceTimersByTimeAsync(61_000)
    expect(test.alerts()).toHaveLength(0)
    release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(0)
  })

  it('skips a task still inside its minimum delivery interval', async () => {
    const record = {
      id: ScheduleId('floor-one'), kind: 'every' as const, title: '间隔提醒', prompt: '间隔指令', everySeconds: 60,
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
    }
    const lastDelivery = {
      scheduledAt: new Date(Date.now() - 50_000).toISOString(),
      deliveredAt: new Date(Date.now() - 5_000).toISOString(),
      messageId: MessageId('message-1'),
      targetSessionId: SessionId('target-session'),
    }
    const test = await watchdog({
      tasks: [seededTask(record, { kind: 'session', sessionId: SessionId('target-session') }, {
        lastDelivery,
        deliveryHistory: { records: [lastDelivery], earlierRecordsUnavailable: false, earlierRecordsPruned: false },
      })],
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(55_000)
    expect(test.alerts()).toHaveLength(1)
    expect(test.alerts()[0]).toContain('floor-one')
  })

  it('contains a gateway network failure as one log line', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => { throw new Error('boom') })
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook' } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(2)
    expect(test.alerts()[1]).toContain('gateway delivery failed')
    expect(test.alerts()[1]).toContain('boom')
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(2)
  })

  it('reports a refused gateway status without retrying', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: false, status: 500, body: null }))
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook' } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(test.alerts()[1]).toContain('status 500')
  })

  it('reports an unreadable credentials file once and never posts without it', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { cooldownMs: 0, gateway: { target: 'https://gateway.example/hook', credentialsFile: join(tmpdir(), 'nq-heartbeat-missing-credentials.json') } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect(test.alerts().filter(message => message.includes('超时未确认投递'))).toHaveLength(1)
    expect(test.alerts().filter(message => message.includes('credentials unavailable'))).toHaveLength(1)
    expect(test.alerts()[1]).toContain('ENOENT')
    expect(fetchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect(test.alerts().filter(message => message.includes('超时未确认投递'))).toHaveLength(2)
    expect(test.alerts().filter(message => message.includes('credentials unavailable'))).toHaveLength(1)
  })

  it('treats a broken credentials file as unreadable without quoting its contents', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const halfPair = await credentialsFile(JSON.stringify({ user: 'u' }))
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook', credentialsFile: halfPair } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect(test.alerts()[1]).toContain('unreadable')
    expect(test.alerts()[1]).not.toContain('"u"')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('gives up when the credentials file disappears during the retry', async () => {
    const path = await credentialsFile(JSON.stringify({ authorization: 'tok' }))
    const fetchMock = vi.fn().mockImplementationOnce(async () => {
      await rm(path, { force: true })
      return { ok: false, status: 401, body: null }
    })
    vi.stubGlobal('fetch', fetchMock)
    const test = await watchdog({
      tasks: [overdueTask('late-one', '迟到的提醒')],
      alerts: { gateway: { target: 'https://gateway.example/hook', credentialsFile: path } },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await settleIo()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(test.alerts().some(message => message.includes('credentials unavailable'))).toBe(true)
    expect(test.alerts().some(message => message.includes('status 401'))).toBe(true)
  })

  it('contains a catalog failure and keeps scanning', async () => {
    const test = await watchdog({ tasks: [overdueTask('late-one', '迟到的提醒')] })
    vi.spyOn(test.service, 'catalog').mockRejectedValueOnce(new Error('catalog down'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(1)
    expect(test.alerts()[0]).toContain('failure-alert scan failed')
    expect(test.alerts()[0]).toContain('catalog down')
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(2)
    expect(test.alerts()[1]).toContain('超时未确认投递')
  })

  it('never overlaps two scans when the catalog is slow', async () => {
    const test = await watchdog({ tasks: [overdueTask('late-one', '迟到的提醒')] })
    const real = test.service.catalog.bind(test.service)
    let release!: (entries: ScheduleCatalogEntry[]) => void
    const pending = new Promise<ScheduleCatalogEntry[]>((resolve) => { release = resolve })
    vi.spyOn(test.service, 'catalog').mockImplementationOnce(() => pending)
    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(0)
    release(await real())
    await vi.advanceTimersByTimeAsync(0)
    expect(test.alerts()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.alerts()).toHaveLength(1)
  })

  it('drops an in-flight scan when the host disposes', async () => {
    const test = await watchdog({ tasks: [overdueTask('late-one', '迟到的提醒')] })
    const real = test.service.catalog.bind(test.service)
    let release!: (entries: ScheduleCatalogEntry[]) => void
    const pending = new Promise<ScheduleCatalogEntry[]>((resolve) => { release = resolve })
    vi.spyOn(test.service, 'catalog').mockImplementationOnce(() => pending)
    await vi.advanceTimersByTimeAsync(1000)
    const entries = await real()
    tests.splice(tests.indexOf(test), 1)
    await test.ctx.fiber.dispose()
    release(entries)
    await vi.advanceTimersByTimeAsync(0)
    expect(test.alerts()).toHaveLength(0)
  })

  it('falls back to the bounded defaults when apply receives a sparse config', async () => {
    const test = await harness({
      beforeService: async (_ctx, facility) => { await seedTasks(facility, [overdueTask('late-one', '迟到的提醒')]) },
    })
    tests.push(test)
    const warn = vi.spyOn(test.ctx.logger, 'warn').mockImplementation(() => {})
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await NqHeartbeat.apply(test.ctx, { enabled: false })
    await vi.advanceTimersByTimeAsync(300_000)
    const alerts = warn.mock.calls.map(([message]) => String(message)).filter(message => message.startsWith('nq-heartbeat:'))
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toContain('超时未确认投递')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
