/**
 * NQ daily heartbeat: seeds one bounded daily inspection reminder over the
 * Host Schedule service and watches for schedule deliveries that stay
 * unacknowledged past a grace window. The task is created only when no stored
 * task carries the configured title, so restarts never duplicate it; deleting
 * the task re-seeds it on the next host start. With seeding disabled, the
 * plugin removes the unmodified inspection shipped by the desktop profile.
 * Delivery creates a fresh Session per
 * occurrence through the Schedule `new` target, so each inspection runs beside
 * the human's chats.
 *
 * Arming a `new` target needs the Host Session controller. The Web surface
 * activates that controller after Schedule, so seeding waits for it instead of
 * failing activation; CLI/SDK hosts and tests already provide it and seed at
 * once. A host that never provides a controller leaves seeding inert while the
 * failure watchdog keeps running.
 *
 * The failure watchdog is independent of `enabled`: it periodically scans the
 * Schedule catalog for active tasks whose next occurrence is overdue past the
 * grace window without an execution in flight or a delivery floor still in the
 * future, and reports them as one aggregated host-log warning plus at most one
 * notification-gateway POST per scan. A per-task cooldown bounds repetition;
 * a task that recovers and later fails again alerts immediately.
 * @module @deepseek-ai/dsh-nq-heartbeat
 */

import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ScheduleCatalogEntry } from '@deepseek-ai/dsh-schedule'
import type {} from '@deepseek-ai/dsh-api-session-controller'

/** Plugin name registered with the Loader. */
export const name = 'nq-heartbeat'

/** The Host Schedule service owns persistence and delivery. */
export const inject = ['schedule']

/** Default task title; also the idempotency marker across host restarts. */
export const DEFAULT_TITLE = 'nousquest 每日巡检'

/** Default bounded daily inspection instruction. */
export const DEFAULT_PROMPT = [
  '这是 nousquest 的每日巡检，请执行有界只读检查并输出简明报告：',
  '1. 任务：列出后台任务与最近失败项；',
  '2. 项目：只读检查工作区 git 状态，摘要未提交改动；',
  '3. 记忆：检索短期记忆，总结待办与到期事项；',
  '4. 金融：仅当已配置数据源时汇总自选清单变化，否则跳过并说明。',
  '全程只使用只读工具；任何写入或外部操作需另行获得批准。报告控制在 300 字以内，未知信息明确标注。',
].join('\n')

/** Title of the aggregated schedule-failure alert note. */
export const FAILURE_ALERT_TITLE = 'nousquest 日程投递告警'

/** Gateway request timeout, matching the dsh-notify-me upstream bound. */
const GATEWAY_TIMEOUT_MS = 15_000

/** Notification-gateway delivery settings, mirroring the dsh-notify-me convention. */
export interface FailureAlertGatewayConfig {
  /** Gateway URL receiving one JSON `{title, body, type}` POST per alert; empty keeps alerts host-log only. */
  target?: string
  /** Path of a mode-0600 JSON file holding `{user, password}` or `{authorization}`; empty posts unauthenticated. */
  credentialsFile?: string
  /** Extra request headers; an explicit `authorization` header wins over the credentials file. */
  headers?: Record<string, string>
}

/** Bounded schedule-failure watchdog settings. */
export interface FailureAlertsConfig {
  /** Run the watchdog; false disables failure alerts without touching daily seeding. */
  enabled?: boolean
  /** Catalog scan period in milliseconds; at least 1000. */
  scanIntervalMs?: number
  /** How long an occurrence may stay unacknowledged before it counts as failed. */
  graceMs?: number
  /** Minimum spacing between repeated alerts for one persistently failing task. */
  cooldownMs?: number
  /** Largest number of tasks listed in one alert; the rest are counted. */
  maxTasksPerAlert?: number
  /** Optional gateway push; the host-log warning is always written. */
  gateway?: FailureAlertGatewayConfig
}

/** Validated plugin configuration. */
export interface Config {
  /** Seed the daily task; false retires the shipped default inspection. */
  enabled?: boolean
  /** Task title and idempotency marker; renaming it seeds a second task. */
  title?: string
  /** Local wall-clock time, HH:mm or HH:mm:ss. */
  time?: string
  /** Explicit IANA zone or UTC offset spelling accepted by Schedule. */
  timeZone?: string
  /** Instruction delivered at each occurrence. */
  prompt?: string
  /** Agent preset of each created inspection Session; omission uses the default. */
  agentPreset?: string
  /** Project directory of each created inspection Session; omission uses the Host directory. */
  cwd?: string
  /** Schedule-failure watchdog; defaults keep it on with host-log-only alerts. */
  failureAlerts?: FailureAlertsConfig
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  title: z.string().default(DEFAULT_TITLE),
  time: z.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/).default('09:00'),
  timeZone: z.string().default('Asia/Shanghai'),
  prompt: z.string().default(DEFAULT_PROMPT),
  agentPreset: z.string(),
  cwd: z.string(),
  failureAlerts: z.object({
    enabled: z.boolean().default(true),
    scanIntervalMs: z.number().min(1000).default(60_000),
    graceMs: z.number().min(0).default(300_000),
    cooldownMs: z.number().min(0).default(21_600_000),
    maxTasksPerAlert: z.number().min(1).max(50).default(5),
    gateway: z.object({
      target: z.string().default(''),
      credentialsFile: z.string().default(''),
      headers: z.dict(z.string()).default({}),
    }).default({}),
  }).default({}),
}).default({})

/**
 * Normalize HH:mm to the HH:mm:ss spelling the Schedule domain requires.
 * @param value - Validated local wall-clock time.
 * @returns Time with a seconds field.
 */
function clockTime(value: string): string {
  return value.split(':').length === 2 ? `${value}:00` : value
}

/**
 * Whether one catalog entry is a delivery failure the watchdog should report:
 * active, overdue past the grace window, no execution in flight, and no
 * minimum delivery interval still in the future.
 * @param entry - Catalog entry sampled from the Schedule service.
 * @param now - Scan wall-clock time in milliseconds.
 * @param graceMs - Unacknowledged window before an occurrence counts as failed.
 * @returns True when the task is overdue without a legitimate wait.
 */
function isOverdue(entry: ScheduleCatalogEntry, now: number, graceMs: number): boolean {
  if (entry.status !== 'active' || entry.executionActive === true) return false
  const due = Date.parse(entry.scheduledAt)
  /* v8 ignore next -- storage validates canonical UTC instants */
  if (!Number.isFinite(due)) return false
  if (due > now - graceMs) return false
  if (entry.deliveryFloorEndsAt === undefined) return true
  const floor = Date.parse(entry.deliveryFloorEndsAt)
  /* v8 ignore next -- the catalog emits canonical UTC instants */
  if (!Number.isFinite(floor)) return true
  return floor <= now
}

/**
 * Render the bounded Chinese alert body listing the freshest failing tasks.
 * @param fresh - Overdue tasks not inside their alert cooldown, catalog order.
 * @param maxTasks - Largest number of tasks listed before the overflow count.
 * @returns One aggregated body shared by the host log and the gateway note.
 */
function renderAlertBody(fresh: readonly ScheduleCatalogEntry[], maxTasks: number): string {
  const shown = fresh.slice(0, maxTasks)
  const lines = shown.map(task => `「${task.title}」(${task.id}) 计划于 ${task.scheduledAt}`)
  if (fresh.length > shown.length) lines.push(`……仅列出前 ${shown.length} 个，共 ${fresh.length} 个任务`)
  return `${fresh.length} 个日程任务超时未确认投递：\n${lines.join('\n')}\n请在日程面板检查任务状态与投递历史。`
}

/**
 * Turn parsed credentials-file contents into an `Authorization` value,
 * following the dsh-notify-me gateway convention.
 * @param parsed - Parsed JSON of the mode-0600 credentials file.
 * @returns The header value, or null when the file carries no usable credential.
 */
function authorizationFrom(parsed: unknown): string | null {
  if (parsed === null || typeof parsed !== 'object') return null
  const record = parsed as Record<string, unknown>
  const user = typeof record.user === 'string' ? record.user : ''
  const password = typeof record.password === 'string' ? record.password : ''
  if (user.length > 0 || password.length > 0) {
    // Half a pair is a broken file, not an anonymous credential.
    if (user.length === 0 || password.length === 0) return null
    return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`
  }
  const raw = typeof record.authorization === 'string' ? record.authorization.trim() : ''
  if (raw.length === 0) return null
  // A value naming its own scheme passes through; a bare token is a bearer token.
  return /\s/.test(raw) ? raw : `Bearer ${raw}`
}

/** Cached credentials-file reader; a rotated secret recovers on the next 401/403. */
interface CredentialReader {
  /** Whether a credentials file was configured at all. */
  readonly configured: boolean
  /** Drop the cached credential so the next `get()` re-reads the file. */
  invalidate(): void
  /** Resolve the Authorization value, or null when absent or unreadable. */
  get(): Promise<string | null>
}

/**
 * Read gateway credentials, caching a successful read until the gateway
 * rejects them. Only the error code is logged, never a message that could
 * quote credential material.
 * @param file - Path of the mode-0600 JSON credentials file; empty for none.
 * @param logger - Host logger receiving at most one diagnostic per failure streak.
 * @returns The reader used by the gateway delivery.
 */
function createCredentialReader(file: string, logger: Context['logger']): CredentialReader {
  let cached: string | null = null
  let reported = false
  return {
    configured: file.length > 0,
    invalidate() { cached = null },
    async get() {
      if (cached !== null) return cached
      /* v8 ignore next -- callers only read a configured file */
      if (file.length === 0) return null
      try {
        const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
        const authorization = authorizationFrom(parsed)
        if (authorization === null) throw new Error('no usable credential')
        cached = authorization
        reported = false
        return cached
      } catch (error) {
        if (!reported) {
          reported = true
          const code = typeof (error as { code?: unknown }).code === 'string' && /^[A-Z0-9_]{1,32}$/.test((error as { code: string }).code)
            ? (error as { code: string }).code
            : 'unreadable'
          logger.warn(`nq-heartbeat: gateway credentials unavailable (${file}): ${code}`)
        }
        return null
      }
    },
  }
}

/** One aggregated note pushed to the notification gateway. */
interface AlertNote {
  /** Note title shown by the receiving surface. */
  title: string
  /** Aggregated Chinese failure body. */
  body: string
  /** dsh-notify-me note type; warnings interrupt like approval alerts. */
  type: 'warning'
}

/**
 * One gateway POST attempt; configured headers win over the credentials file.
 * @param target - Gateway URL.
 * @param headers - Configured extra headers.
 * @param authorization - Credential header value, or null for none.
 * @param note - Aggregated alert note.
 * @returns Outcome with the HTTP status; a network failure throws to the caller.
 */
async function postNote(
  target: string, headers: Record<string, string>, authorization: string | null, note: AlertNote,
): Promise<{ ok: boolean; status: number }> {
  const merged: Record<string, string> = { 'content-type': 'application/json' }
  for (const [key, value] of Object.entries(headers)) {
    if (value.length > 0) merged[key] = value
  }
  const hasAuthorization = Object.keys(merged).some(key => key.toLowerCase() === 'authorization')
  if (!hasAuthorization && authorization !== null) merged.authorization = authorization
  const response = await fetch(target, {
    method: 'POST',
    headers: merged,
    body: JSON.stringify(note),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    // Following a redirect would replay the body and Authorization elsewhere.
    redirect: 'error',
  })
  const outcome = { ok: response.ok, status: response.status }
  await response.body?.cancel()
  return outcome
}

/**
 * Deliver one aggregated alert, re-reading credentials once on a 401/403.
 * Every failure is log-only; the watchdog never throws into the host.
 * @param ctx - Host context owning the logger.
 * @param target - Non-empty trimmed gateway URL.
 * @param headers - Configured extra headers.
 * @param reader - Credentials reader for the configured file.
 * @param note - Aggregated alert note.
 */
async function deliverGatewayAlert(
  ctx: Context, target: string, headers: Record<string, string>, reader: CredentialReader, note: AlertNote,
): Promise<void> {
  let authorization: string | null = null
  if (reader.configured) {
    authorization = await reader.get()
    // A configured but unreadable file is a real fault; the reader already logged it.
    if (authorization === null) return
  }
  const attempt = async (value: string | null): Promise<{ ok: boolean; status: number; detail: string }> => {
    try {
      return { ...await postNote(target, headers, value, note), detail: '' }
    } catch (error) {
      return { ok: false, status: 0, detail: String(error) }
    }
  }
  let result = await attempt(authorization)
  if (reader.configured && (result.status === 401 || result.status === 403)) {
    reader.invalidate()
    const retry = await reader.get()
    if (retry !== null) result = await attempt(retry)
  }
  if (!result.ok) {
    ctx.logger.warn(`nq-heartbeat: failure alert gateway delivery failed (status ${result.status})${result.detail.length > 0 ? `: ${result.detail}` : ''}`)
  }
}

/**
 * Start the bounded schedule-failure watchdog: one unref'd interval scanning
 * the catalog, one aggregated warning and at most one gateway POST per scan,
 * and a per-task cooldown that resets when the task recovers.
 * @param ctx - Host context composing the Schedule service.
 * @param alerts - Validated watchdog settings.
 */
function startFailureWatchdog(ctx: Context, alerts: FailureAlertsConfig): void {
  const scanIntervalMs = alerts.scanIntervalMs ?? 60_000
  const graceMs = alerts.graceMs ?? 300_000
  const cooldownMs = alerts.cooldownMs ?? 21_600_000
  const maxTasksPerAlert = alerts.maxTasksPerAlert ?? 5
  const gateway = alerts.gateway ?? {}
  const target = (gateway.target ?? '').trim()
  const reader = createCredentialReader((gateway.credentialsFile ?? '').trim(), ctx.logger)
  const gatewayEnabled = target.length > 0
  const alertedAt = new Map<ScheduleCatalogEntry['id'], number>()
  let scanning = false
  let stopped = false
  const scan = async (): Promise<void> => {
    if (scanning || stopped) return
    scanning = true
    try {
      const now = Date.now()
      const catalog = await ctx.schedule.catalog()
      if (stopped) return
      const overdue = catalog.filter(entry => isOverdue(entry, now, graceMs))
      const overdueIds = new Set(overdue.map(entry => entry.id))
      for (const [id, at] of alertedAt) {
        // Recovery re-arms the alert; a persistent failure re-alerts after the cooldown.
        if (!overdueIds.has(id) || now - at >= cooldownMs) alertedAt.delete(id)
      }
      const fresh = overdue.filter(entry => !alertedAt.has(entry.id))
      if (fresh.length === 0) return
      for (const entry of fresh) alertedAt.set(entry.id, now)
      const body = renderAlertBody(fresh, maxTasksPerAlert)
      ctx.logger.warn(`nq-heartbeat: ${body}`)
      if (gatewayEnabled) await deliverGatewayAlert(ctx, target, gateway.headers ?? {}, reader, { title: FAILURE_ALERT_TITLE, body, type: 'warning' })
    } catch (error) {
      ctx.logger.warn(`nq-heartbeat: failure-alert scan failed: ${String(error)}`)
    } finally {
      scanning = false
    }
  }
  ctx.effect(() => {
    const timer = setInterval(() => { void scan() }, scanIntervalMs)
    timer.unref()
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, 'nq-heartbeat: failure-alert watchdog')
}

/**
 * Seed an enabled daily inspection or remove the retired desktop default.
 * The failure watchdog starts independently of the seeding switch.
 * @param ctx - Host context composing the Schedule service.
 * @param config - Validated heartbeat configuration.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const alerts = config.failureAlerts ?? {}
  if (alerts.enabled !== false) startFailureWatchdog(ctx, alerts)
  if (config.enabled === false) {
    for (const task of await ctx.schedule.catalog()) {
      if (task.kind !== 'daily' || task.time !== '09:00:00.000' || task.timeZone !== 'Asia/Shanghai'
        || task.target.kind !== 'new' || Object.keys(task.target.create).length !== 0
        || task.involvedSessionIds.length !== 0) continue
      const matchesDefault = task.title === DEFAULT_TITLE && task.prompt === DEFAULT_PROMPT
      const matchesLegacy = task.title === 'Nous·Quest 每日巡检'
        && task.prompt === DEFAULT_PROMPT.replace('nousquest', 'Nous·Quest')
      if (!matchesDefault && !matchesLegacy) continue
      const result = await ctx.schedule.edit({ id: task.id, action: 'delete', expectedUpdatedAt: task.updatedAt ?? null })
      if ('deleted' in result) ctx.logger.info('nq-heartbeat: removed retired default inspection %s', task.id)
    }
    return
  }
  const title = (config.title ?? DEFAULT_TITLE).trim()
  const prompt = (config.prompt ?? DEFAULT_PROMPT).trim()
  if (title.length === 0 || title.length > 120) throw new Error('nq-heartbeat: title must be 1 through 120 characters after trimming')
  if (prompt.length === 0) throw new Error('nq-heartbeat: prompt must be non-empty after trimming')
  const seed = async (): Promise<void> => {
    const existing = await ctx.schedule.catalog()
    if (existing.some(task => task.title === title)) return
    await ctx.schedule.create({
      title,
      prompt,
      timing: { kind: 'daily', daily: { time: clockTime(config.time ?? '09:00'), time_zone: config.timeZone ?? 'Asia/Shanghai' } },
      target: {
        kind: 'new',
        create: {
          ...(config.cwd === undefined ? {} : { cwd: config.cwd }),
          ...(config.agentPreset === undefined ? {} : { agentPreset: config.agentPreset }),
        },
      },
    })
    ctx.logger.info(`nq-heartbeat: seeded daily inspection "${title}" at ${config.time ?? '09:00'} ${config.timeZone ?? 'Asia/Shanghai'}`)
  }
  // A `new` target arms only when the Host can create Sessions. Seed at once
  // when the controller is already present; otherwise wait for the Web
  // activation provider rather than failing the whole entry.
  if (ctx.get('sessionController') !== undefined) {
    await seed()
    return
  }
  ctx.inject(['sessionController'], (ready) => {
    ready.effect(() => {
      // One-shot durable seed; there is no state to unwind if the controller unloads.
      void seed().catch((error: unknown) => {
        ctx.logger.warn(`nq-heartbeat: deferred daily inspection seeding failed: ${String(error)}`)
      })
      return () => {}
    })
  })
}
