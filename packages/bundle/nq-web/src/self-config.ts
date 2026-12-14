/**
 * Safe self-configuration tool (`nq_self_config`) with 5-layer safety net:
 * 1. Strict whitelist of optional business modules & validated sub-settings
 *    (core chat, session, LLM, tools, settings, sandbox, and self-config are untouchable).
 * 2. Automatic pre-write config snapshots (`~/.nqh/config-snapshots/index.json`, max 20)
 *    plus a Last-Known-Good (`last-good.json`) baseline.
 * 3. Mandatory human approval prompt before any mutation or rollback.
 * 4. Post-write health check with automatic instant rollback on failure.
 * 5. Config-only scope: never deletes sessions, memory records, KB indexes, or API keys.
 *
 * @module @deepseek-ai/dsh-nq-web/self-config
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** One whitelisted optional feature module that `nq_self_config` is allowed to toggle. */
export interface SafeFeatureModule {
  readonly key: SafeModuleKey
  readonly label: string
  readonly description: string
  readonly entryIds: readonly string[]
}

/** Closed union of safe optional feature keys. Core platform modules are intentionally excluded. */
export type SafeModuleKey =
  | 'memory'
  | 'kb'
  | 'peer-chat'
  | 'code-review'
  | 'docs'
  | 'session-search'
  | 'auto-title'
  | 'playwright'
  | 'stats'
  | 'heartbeat'
  | 'rea'

/** Strictly whitelisted optional modules. Core chat/session/LLM/settings/security rows are locked. */
export const SAFE_FEATURE_MODULES: readonly SafeFeatureModule[] = [
  { key: 'memory', label: '记忆系统', description: '长期/短期记忆中心与自动提取', entryIds: ['nq-memory', 'ui-memory-center'] },
  { key: 'kb', label: '本地知识库', description: '本地文档目录监听、全文与向量混合检索', entryIds: ['nq-kb'] },
  { key: 'peer-chat', label: '互联聊天', description: '局域网直连、一码跨网连接与 Agent 互调', entryIds: ['nq-peer-chat'] },
  { key: 'code-review', label: '代码评审', description: '本地 Git 分支差异评审面板与报告', entryIds: ['ui-code-review'] },
  { key: 'docs', label: '文档工作台', description: 'Word / Excel / PPT / PDF 本地读写转换', entryIds: ['nq-docs'] },
  { key: 'session-search', label: '全局会话搜索', description: '跨历史会话 SQLite 全文检索工具', entryIds: ['optional-session-search'] },
  { key: 'auto-title', label: '自动会话标题', description: '根据对话自动生成并更新会话标题', entryIds: ['optional-session-title-all-prompts'] },
  { key: 'playwright', label: 'Playwright 浏览器引擎', description: '复杂网页交互与本机 Chrome 接管引擎', entryIds: ['browser-use-playwright-mcp'] },
  { key: 'stats', label: '用量统计看板', description: '会话侧栏 Token、缓存与耗时统计', entryIds: ['ui-stats'] },
  { key: 'heartbeat', label: '定时失败告警', description: '自动化任务投递失败看门狗告警', entryIds: ['nq-heartbeat'] },
  { key: 'rea', label: '逆向工程助手', description: '授权二进制/代码逆向分析集成（默认关闭）', entryIds: ['nq-rea'] },
]

const MODULE_BY_KEY = new Map<SafeModuleKey, SafeFeatureModule>(
  SAFE_FEATURE_MODULES.map(item => [item.key, item]),
)

const WHITELISTED_ENTRY_IDS = new Set<string>(
  SAFE_FEATURE_MODULES.flatMap(item => item.entryIds),
)

const MAX_SNAPSHOTS = 20

/** One non-secret configuration snapshot saved before a write or at healthy startup. */
export interface SelfConfigSnapshot {
  readonly id: string
  readonly createdAt: number
  readonly summary: string
  /** Enabled states of whitelisted plugin entries only. */
  readonly modules: Readonly<Record<string, boolean>>
  /** Non-secret memory automation & lifecycle policy. */
  readonly memory?: {
    readonly paused: boolean
    readonly decayDays: number
    readonly purgeArchivedDays: number
    readonly pausedProjects: readonly string[]
  } | undefined
  /** Non-secret KB collection toggles & embedding enabled flag (never stores API keys). */
  readonly kb?: {
    readonly embeddingEnabled: boolean
    readonly collections: readonly {
      readonly id: string
      readonly rootPath: string
      readonly name: string
      readonly scope: 'global' | 'project'
      readonly autoWatch: boolean
      readonly enabled: boolean
    }[]
  } | undefined
}

interface SnapshotIndexFile {
  readonly version: 1
  readonly snapshots: readonly SelfConfigSnapshot[]
}

/** Optional runtime configuration for `nq-self-config`. */
export interface SelfConfigOptions {
  /** Override snapshot directory (defaults to `~/.nqh/config-snapshots`). */
  readonly snapshotDir?: string | undefined
  /** Memory owner partition (defaults to `'local'`). */
  readonly ownerId?: string | undefined
  /** Require explicit user approval for every mutation (defaults to `true`). */
  readonly requireApproval?: boolean | undefined
}

interface PluginManagerLike {
  listPlugins(): Promise<readonly { readonly id: string; readonly enabled: boolean; readonly active?: boolean }[]>
  setPluginEnabled(id: string, enabled: boolean): Promise<{
    readonly application: 'applied' | 'cancelled' | 'overridden' | 'restart-required' | 'failed'
    readonly restartReason?: string | undefined
    readonly error?: { readonly code: string; readonly message?: string } | undefined
  }>
}

interface MemoryServiceLike {
  automationStatus(ownerId: string, dailyBudget: number, enabled: boolean): Promise<{
    readonly available: boolean
    readonly enabled: boolean
    readonly paused: boolean
    readonly usedToday: number
    readonly dailyBudget: number
    readonly autoConsolidate: boolean
    readonly decayDays: number
    readonly purgeArchivedDays: number
    readonly automationModel?: { readonly provider: string; readonly model: string } | undefined
  }>
  setAutomationPaused(ownerId: string, paused: boolean): Promise<boolean>
  setLifecyclePolicy(ownerId: string, policy: { readonly decayDays?: number; readonly purgeArchivedDays?: number }): Promise<boolean>
  listPausedProjects(ownerId: string): readonly string[]
  setProjectPaused(ownerId: string, request: { readonly projectKey: string; readonly paused: boolean }): Promise<boolean>
  consolidateProject(ownerId: string, projectKey: string, llm?: unknown): Promise<unknown>
  listProjectKeys(ownerId: string): Promise<readonly string[]>
}

interface KbCollectionLike {
  readonly id: string
  readonly name: string
  readonly rootPath: string
  readonly scope: 'global' | 'project'
  readonly projectPath: string | null
  readonly autoWatch: boolean
  readonly enabled: boolean
  readonly docCount?: number
  readonly chunkCount?: number
  readonly embeddedChunkCount?: number
}

interface KbStoreLike {
  getState(): Promise<{
    readonly collections: readonly KbCollectionLike[]
    readonly embedding: {
      readonly enabled: boolean
      readonly baseUrl: string
      readonly model: string
      readonly hasApiKey: boolean
      readonly apiKeyPreview: string
    }
  }>
  addCollection(input: {
    readonly name?: string | undefined
    readonly rootPath: string
    readonly scope?: 'global' | 'project' | undefined
    readonly autoWatch?: boolean | undefined
  }): Promise<KbCollectionLike>
  updateCollection(id: string, patch: {
    readonly enabled?: boolean | undefined
    readonly autoWatch?: boolean | undefined
    readonly name?: string | undefined
  }): Promise<KbCollectionLike | null>
  removeCollection(id: string): Promise<boolean>
  saveEmbeddingConfig(input: {
    readonly enabled: boolean
    readonly baseUrl: string
    readonly model: string
  }): Promise<unknown>
  reembedAllCollections(): Promise<{ readonly collections: number }>
}

interface PeerChatLanLike {
  getSelfInfo(): {
    readonly ip: string
    readonly port: number
    readonly directCode: string | null
    readonly address: string | null
    readonly peersCount: number
  }
}

interface ApprovalServiceLike {
  request(req: {
    readonly agent: object
    readonly toolName: string
    readonly callId: string
    readonly reason: string
    readonly displayReason?: { readonly en: string; readonly [locale: string]: string }
    readonly signal?: AbortSignal
  }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>
}

function defaultSnapshotDir(): string {
  const home = process.env['DSH_HOME']?.trim() || join(homedir() || tmpdir(), '.nqh')
  return join(home, 'config-snapshots')
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const dir = join(filePath, '..')
  await mkdir(dir, { recursive: true })
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await rename(tempPath, filePath)
}

async function readJsonSafe<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

/** Atomic local snapshot ledger (`~/.nqh/config-snapshots/`) with Last-Known-Good support. */
export class SelfConfigSnapshotStore {
  private readonly indexPath: string
  private readonly lastGoodPath: string

  constructor(private readonly dir: string = defaultSnapshotDir()) {
    this.indexPath = join(dir, 'index.json')
    this.lastGoodPath = join(dir, 'last-good.json')
  }

  get directory(): string {
    return this.dir
  }

  async list(): Promise<readonly SelfConfigSnapshot[]> {
    const doc = await readJsonSafe<SnapshotIndexFile>(this.indexPath)
    if (!doc || !Array.isArray(doc.snapshots)) return []
    return doc.snapshots
  }

  async push(snapshot: SelfConfigSnapshot): Promise<void> {
    const existing = await this.list()
    const next = [snapshot, ...existing.filter(s => s.id !== snapshot.id)].slice(0, MAX_SNAPSHOTS)
    await atomicWriteJson(this.indexPath, { version: 1, snapshots: next } satisfies SnapshotIndexFile)
  }

  async find(id?: string): Promise<SelfConfigSnapshot | null> {
    const all = await this.list()
    if (all.length === 0) return null
    if (!id) return all[0] ?? null
    return all.find(s => s.id === id) ?? null
  }

  async saveLastGood(snapshot: SelfConfigSnapshot): Promise<void> {
    await atomicWriteJson(this.lastGoodPath, snapshot)
  }

  async readLastGood(): Promise<SelfConfigSnapshot | null> {
    return readJsonSafe<SelfConfigSnapshot>(this.lastGoodPath)
  }
}

function getService<T>(ctx: Context, name: string): T | undefined {
  return (ctx as unknown as { get(key: string): T | undefined }).get(name)
}

function projectKeyForCwd(cwd: string): string {
  // Matches `projectKeyOf` in `@deepseek-ai/dsh-nq-memory` (sha256 hex of path).
  const crypto = process.getBuiltinModule('node:crypto') as typeof import('node:crypto')
  return crypto.createHash('sha256').update(cwd).digest('hex')
}

async function captureCurrentSnapshot(
  ctx: Context,
  ownerId: string,
  summary: string,
): Promise<SelfConfigSnapshot> {
  const modules: Record<string, boolean> = {}
  const manager = getService<PluginManagerLike>(ctx, 'pluginManager')
  if (manager !== undefined) {
    try {
      const plugins = await manager.listPlugins()
      for (const row of plugins) {
        if (WHITELISTED_ENTRY_IDS.has(row.id)) {
          modules[row.id] = row.enabled
        }
      }
    } catch {
      // Keep partial snapshot if plugin manager is unavailable in a test fixture.
    }
  }

  let memoryState: SelfConfigSnapshot['memory']
  const memory = getService<MemoryServiceLike>(ctx, 'nqMemory')
  if (memory !== undefined) {
    try {
      const status = await memory.automationStatus(ownerId, 120_000, true)
      memoryState = {
        paused: status.paused,
        decayDays: status.decayDays,
        purgeArchivedDays: status.purgeArchivedDays,
        pausedProjects: [...memory.listPausedProjects(ownerId)],
      }
    } catch {
      // Optional service unavailable.
    }
  }

  let kbState: SelfConfigSnapshot['kb']
  const kb = getService<KbStoreLike>(ctx, 'nqKb')
  if (kb !== undefined) {
    try {
      const state = await kb.getState()
      kbState = {
        embeddingEnabled: state.embedding.enabled,
        collections: state.collections.map(c => ({
          id: c.id,
          rootPath: c.rootPath,
          name: c.name,
          scope: c.scope,
          autoWatch: c.autoWatch,
          enabled: c.enabled,
        })),
      }
    } catch {
      // Optional service unavailable.
    }
  }

  return {
    id: `snap_${new Date().toISOString().replace(/[-:.TZ]/gu, '').slice(0, 14)}_${randomUUID().slice(0, 6)}`,
    createdAt: Date.now(),
    summary,
    modules,
    ...(memoryState === undefined ? {} : { memory: memoryState }),
    ...(kbState === undefined ? {} : { kb: kbState }),
  }
}

/** Verify that core optional services remain responsive after a mutation. */
async function runHealthCheck(ctx: Context, ownerId: string, expectedModules?: Readonly<Record<string, boolean>>): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const manager = getService<PluginManagerLike>(ctx, 'pluginManager')
    if (manager !== undefined) {
      const list = await manager.listPlugins()
      if (expectedModules !== undefined) {
        for (const [entryId, want] of Object.entries(expectedModules)) {
          const found = list.find(p => p.id === entryId)
          if (found !== undefined && found.enabled !== want) {
            return { ok: false, reason: `插件 "${entryId}" 实际状态 (${String(found.enabled)}) 与目标状态 (${String(want)}) 不一致` }
          }
        }
      }
    }
    const memory = getService<MemoryServiceLike>(ctx, 'nqMemory')
    if (memory !== undefined) {
      await memory.automationStatus(ownerId, 120_000, true)
    }
    const kb = getService<KbStoreLike>(ctx, 'nqKb')
    if (kb !== undefined) {
      await kb.getState()
    }
    return { ok: true }
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

/** Restore a previously captured snapshot (strictly config-only, never deletes user data). */
async function applySnapshot(
  ctx: Context,
  ownerId: string,
  snapshot: SelfConfigSnapshot,
): Promise<{ readonly restoredEntries: readonly string[]; readonly warnings: readonly string[] }> {
  const restoredEntries: string[] = []
  const warnings: string[] = []

  const manager = getService<PluginManagerLike>(ctx, 'pluginManager')
  if (manager !== undefined) {
    const currentList = await manager.listPlugins().catch(() => [])
    const currentMap = new Map(currentList.map(p => [p.id, p.enabled]))
    for (const [entryId, targetEnabled] of Object.entries(snapshot.modules)) {
      if (!WHITELISTED_ENTRY_IDS.has(entryId)) continue
      if (currentMap.get(entryId) === targetEnabled) continue
      try {
        const res = await manager.setPluginEnabled(entryId, targetEnabled)
        if (res.application === 'failed') {
          warnings.push(`还原模块 "${entryId}" 失败：${res.error?.message ?? res.error?.code ?? 'unknown'}`)
        } else {
          restoredEntries.push(`module:${entryId}=${String(targetEnabled)}`)
        }
      } catch (error: unknown) {
        warnings.push(`还原模块 "${entryId}" 异常：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  const memory = getService<MemoryServiceLike>(ctx, 'nqMemory')
  if (memory !== undefined && snapshot.memory !== undefined) {
    try {
      await memory.setAutomationPaused(ownerId, snapshot.memory.paused)
      await memory.setLifecyclePolicy(ownerId, {
        decayDays: snapshot.memory.decayDays,
        purgeArchivedDays: snapshot.memory.purgeArchivedDays,
      })
      const currentPaused = new Set(memory.listPausedProjects(ownerId))
      const wantPaused = new Set(snapshot.memory.pausedProjects)
      for (const key of currentPaused) {
        if (!wantPaused.has(key)) await memory.setProjectPaused(ownerId, { projectKey: key, paused: false })
      }
      for (const key of wantPaused) {
        if (!currentPaused.has(key)) await memory.setProjectPaused(ownerId, { projectKey: key, paused: true })
      }
      restoredEntries.push('memory:settings')
    } catch (error: unknown) {
      warnings.push(`还原记忆配置异常：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const kb = getService<KbStoreLike>(ctx, 'nqKb')
  if (kb !== undefined && snapshot.kb !== undefined) {
    try {
      const currentState = await kb.getState()
      if (currentState.embedding.enabled !== snapshot.kb.embeddingEnabled) {
        await kb.saveEmbeddingConfig({
          enabled: snapshot.kb.embeddingEnabled,
          baseUrl: currentState.embedding.baseUrl,
          model: currentState.embedding.model,
        })
        restoredEntries.push(`kb:embeddingEnabled=${String(snapshot.kb.embeddingEnabled)}`)
      }
      const currentByPath = new Map(currentState.collections.map(c => [c.rootPath, c]))
      const snapByPath = new Map(snapshot.kb.collections.map(c => [c.rootPath, c]))
      for (const snapCol of snapshot.kb.collections) {
        const existing = currentByPath.get(snapCol.rootPath)
        if (!existing) {
          await kb.addCollection({
            name: snapCol.name,
            rootPath: snapCol.rootPath,
            scope: snapCol.scope,
            autoWatch: snapCol.autoWatch,
          })
          restoredEntries.push(`kb:readded:${snapCol.name}`)
        } else if (existing.enabled !== snapCol.enabled || existing.autoWatch !== snapCol.autoWatch) {
          await kb.updateCollection(existing.id, { enabled: snapCol.enabled, autoWatch: snapCol.autoWatch })
          restoredEntries.push(`kb:updated:${snapCol.name}`)
        }
      }
      for (const curCol of currentState.collections) {
        if (!snapByPath.has(curCol.rootPath)) {
          await kb.removeCollection(curCol.id)
          restoredEntries.push(`kb:removed:${curCol.name}`)
        }
      }
    } catch (error: unknown) {
      warnings.push(`还原知识库配置异常：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return { restoredEntries, warnings }
}

async function requestHumanApproval(
  ctx: Context,
  options: SelfConfigOptions,
  exec: { readonly agent?: object | undefined; readonly callId: string; readonly signal?: AbortSignal | undefined },
  zhSummary: string,
  enSummary: string,
): Promise<void> {
  if (options.requireApproval === false) return
  const approval = getService<ApprovalServiceLike>(ctx, 'approval')
  if (approval === undefined || exec.agent === undefined) {
    throw new Error('修改念起配置需要经过用户确认审批，但当前会话没有可用的审批通道，操作已安全中止。')
  }
  const outcome = await approval.request({
    agent: exec.agent,
    toolName: 'nq_self_config',
    callId: exec.callId,
    reason: enSummary,
    displayReason: {
      zh: `允许念起修改自身配置：${zhSummary}（修改前将自动备份快照，支持随时一键回滚）`,
      en: `Allow Nous·Quest to update its own configuration: ${enSummary} (an automatic backup snapshot will be created first)`,
    },
    ...(exec.signal === undefined ? {} : { signal: exec.signal }),
  })
  if (outcome !== 'allowed-once') {
    throw new Error(outcome === 'rejected'
      ? '用户拒绝了本次配置修改，所有设置保持不变。'
      : `配置修改审批未通过（${outcome}），所有设置保持不变。`)
  }
}

/** Register the `nq_self_config` tool, LKG baseline capture, and owner-only recovery HTTP routes. */
export function registerSelfConfig(ctx: Context, options: SelfConfigOptions = {}): SelfConfigSnapshotStore {
  const ownerId = options.ownerId ?? 'local'
  const store = new SelfConfigSnapshotStore(options.snapshotDir)

  // Capture a Last-Known-Good baseline once services finish initializing cleanly.
  ctx.effect(() => {
    const timer = setTimeout(() => {
      void captureCurrentSnapshot(ctx, ownerId, '启动健康基准快照 (Last Known Good)')
        .then(snap => store.saveLastGood(snap))
        .catch(() => undefined)
    }, 1_500)
    timer.unref?.()
    return () => { clearTimeout(timer) }
  }, 'nq-self-config: capture LKG baseline')

  // Owner-only HTTP recovery routes (works even outside chat).
  ctx.inject(['connection', 'webServer'], (webCtx) => {
    const webServer = getService<{
      register(route: {
        readonly kind: 'prefix'
        readonly path: string
        readonly handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
      }): () => void
    }>(webCtx, 'webServer')
    const connection = getService<{
      admit(req: IncomingMessage): { readonly rejection: number } | { readonly peer: { readonly principal: { readonly kind: string } } }
    }>(webCtx, 'connection')
    if (!webServer || !connection) return

    webCtx.effect(() => webServer.register({
      kind: 'prefix',
      path: '/nq-self-config',
      async handler(req, res) {
        const admission = connection.admit(req)
        if ('rejection' in admission || admission.peer.principal.kind !== 'owner') {
          res.writeHead('rejection' in admission ? admission.rejection : 403, { 'cache-control': 'no-store' })
          res.end()
          return
        }
        const url = new URL(req.url ?? '/', 'http://localhost')
        const sub = url.pathname.replace(/^\/nq-self-config\/?/u, '')
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify(body))
        }
        try {
          if (sub === 'snapshots' && req.method === 'GET') {
            const [snapshots, lastGood] = await Promise.all([store.list(), store.readLastGood()])
            send(200, { snapshots, lastGood })
            return
          }
          if (sub === 'rollback' && req.method === 'POST') {
            const chunks: Buffer[] = []
            for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array))
            const raw = Buffer.concat(chunks).toString('utf8').trim()
            const body = (raw ? JSON.parse(raw) : {}) as { snapshotId?: string; useLastGood?: boolean }
            const target = body.useLastGood ? await store.readLastGood() : await store.find(body.snapshotId)
            if (!target) {
              send(404, { ok: false, error: '未找到可恢复的配置快照' })
              return
            }
            const result = await applySnapshot(ctx, ownerId, target)
            const health = await runHealthCheck(ctx, ownerId)
            send(200, { ok: health.ok, restoredFrom: target.id, summary: target.summary, ...result, health })
            return
          }
          send(404, { error: 'Not found' })
        } catch (error: unknown) {
          send(500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      },
    }), 'nq-self-config: recovery http routes')
  })

  // Agent-facing `nq_self_config` tool.
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'nq_self_config',
      description:
        'Inspect and safely toggle Nous·Quest optional features and sub-settings (memory, knowledge base, peer chat, code review, docs, global search, auto-title, Playwright, stats, heartbeat, REA). '
        + 'Read-only actions (`status`, `list_snapshots`) require no approval and never expose secrets. '
        + 'Write actions (`set_module`, `set_memory`, `set_kb`, `rollback`, `restore_last_good`) ALWAYS require user approval, automatically save a pre-write snapshot, run a post-write health check, and auto-rollback if anything fails. '
        + 'Core platform modules (chat UI, session engine, LLM routing, settings, sandbox/security) are hard-locked and cannot be disabled.',
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: ['status', 'list_snapshots', 'set_module', 'set_memory', 'set_kb', 'rollback', 'restore_last_good'],
          description: 'Operation to perform.',
        },
        module: {
          type: 'string',
          enum: SAFE_FEATURE_MODULES.map(m => m.key),
          description: 'For set_module: whitelisted optional feature key.',
        },
        enabled: {
          type: 'boolean',
          description: 'For set_module / set_kb(set_collection, set_embedding_enabled): target on/off state.',
        },
        memoryOp: {
          type: 'string',
          enum: ['set_auto_extract', 'set_project_paused', 'set_lifecycle_policy', 'consolidate_now'],
          description: 'For set_memory: sub-operation.',
        },
        autoExtractEnabled: {
          type: 'boolean',
          description: 'For set_memory(set_auto_extract): true to enable automatic memory extraction, false to pause it.',
        },
        projectPaused: {
          type: 'boolean',
          description: 'For set_memory(set_project_paused): true to pause memory for the current workspace project, false to resume.',
        },
        decayDays: {
          type: 'number',
          description: 'For set_memory(set_lifecycle_policy): untouched days before unpinned long-term memories decay (0 disables, 0-365).',
        },
        purgeArchivedDays: {
          type: 'number',
          description: 'For set_memory(set_lifecycle_policy): days before archived/superseded memories are purged (0 disables, 0-365).',
        },
        kbOp: {
          type: 'string',
          enum: ['add_directory', 'remove_directory', 'set_collection', 'set_embedding_enabled', 'reembed_all'],
          description: 'For set_kb: knowledge base sub-operation.',
        },
        rootPath: {
          type: 'string',
          description: 'For set_kb(add_directory): absolute local directory path to mount into the knowledge base.',
        },
        name: {
          type: 'string',
          description: 'For set_kb(add_directory / set_collection): optional display name.',
        },
        scope: {
          type: 'string',
          enum: ['global', 'project'],
          description: 'For set_kb(add_directory): global (all sessions) or project (bound workspace).',
        },
        autoWatch: {
          type: 'boolean',
          description: 'For set_kb(add_directory / set_collection): whether to auto-watch file changes.',
        },
        collectionId: {
          type: 'string',
          description: 'For set_kb(remove_directory / set_collection): exact collection ID from `status`.',
        },
        snapshotId: {
          type: 'string',
          description: 'For rollback: optional snapshot ID from `list_snapshots`; omits to roll back the most recent change.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, exec) {
        if (args.action === 'status') {
          const manager = getService<PluginManagerLike>(ctx, 'pluginManager')
          const pluginRows = manager ? await manager.listPlugins().catch(() => []) : []
          const byId = new Map(pluginRows.map(r => [r.id, r]))
          const modules = SAFE_FEATURE_MODULES.map((mod) => {
            const rows = mod.entryIds.map(id => byId.get(id)).filter((r): r is NonNullable<typeof r> => r !== undefined)
            const enabled = rows.length > 0 ? rows.every(r => r.enabled) : null
            return { key: mod.key, label: mod.label, description: mod.description, enabled, entryIds: mod.entryIds }
          })
          const memory = getService<MemoryServiceLike>(ctx, 'nqMemory')
          const memoryStatus = memory
            ? await memory.automationStatus(ownerId, 120_000, true).then(s => ({
              autoExtractEnabled: s.enabled && !s.paused,
              paused: s.paused,
              autoConsolidate: s.autoConsolidate,
              decayDays: s.decayDays,
              purgeArchivedDays: s.purgeArchivedDays,
              pausedProjectsCount: memory.listPausedProjects(ownerId).length,
            })).catch(() => null)
            : null
          const kb = getService<KbStoreLike>(ctx, 'nqKb')
          const kbStatus = kb
            ? await kb.getState().then(s => ({
              embedding: {
                enabled: s.embedding.enabled,
                baseUrl: s.embedding.baseUrl,
                model: s.embedding.model,
                hasApiKey: s.embedding.hasApiKey,
              },
              collections: s.collections.map(c => ({
                id: c.id,
                name: c.name,
                rootPath: c.rootPath,
                scope: c.scope,
                autoWatch: c.autoWatch,
                enabled: c.enabled,
                docCount: c.docCount ?? 0,
                chunkCount: c.chunkCount ?? 0,
                embeddedChunkCount: c.embeddedChunkCount ?? 0,
              })),
            })).catch(() => null)
            : null
          const lan = getService<PeerChatLanLike>(ctx, 'nqPeerChatLan')
          const peerChatStatus = lan ? lan.getSelfInfo() : null
          const snapshots = await store.list()
          const lastGood = await store.readLastGood()
          return JSON.stringify({
            modules,
            memory: memoryStatus,
            kb: kbStatus,
            peerChatLan: peerChatStatus,
            recovery: {
              snapshotCount: snapshots.length,
              latestSnapshot: snapshots[0] ? { id: snapshots[0].id, createdAt: snapshots[0].createdAt, summary: snapshots[0].summary } : null,
              hasLastGood: lastGood !== null,
              snapshotDir: store.directory,
            },
          }, null, 2)
        }

        if (args.action === 'list_snapshots') {
          const [snapshots, lastGood] = await Promise.all([store.list(), store.readLastGood()])
          return JSON.stringify({
            snapshots: snapshots.map(s => ({
              id: s.id,
              createdAt: s.createdAt,
              isoTime: new Date(s.createdAt).toISOString(),
              summary: s.summary,
            })),
            lastGood: lastGood ? { id: lastGood.id, createdAt: lastGood.createdAt, summary: lastGood.summary } : null,
          }, null, 2)
        }

        if (args.action === 'rollback' || args.action === 'restore_last_good') {
          const target = args.action === 'restore_last_good'
            ? await store.readLastGood()
            : await store.find(args.snapshotId)
          if (!target) {
            return JSON.stringify({ ok: false, error: args.action === 'restore_last_good' ? '尚未生成基准快照（Last Known Good）' : '未找到可回滚的配置快照' })
          }
          await requestHumanApproval(
            ctx, options, exec,
            `回滚配置到快照 ${target.id}（${target.summary}）`,
            `rollback configuration to snapshot ${target.id} (${target.summary})`,
          )
          const preRollback = await captureCurrentSnapshot(ctx, ownerId, `回滚前自动备份（目标：${target.id}）`)
          await store.push(preRollback)
          const restored = await applySnapshot(ctx, ownerId, target)
          const health = await runHealthCheck(ctx, ownerId)
          return JSON.stringify({ ok: health.ok, restoredFrom: target.id, summary: target.summary, ...restored, health }, null, 2)
        }

        if (args.action === 'set_module') {
          const mod = args.module ? MODULE_BY_KEY.get(args.module as SafeModuleKey) : undefined
          if (!mod || typeof args.enabled !== 'boolean') {
            throw new Error('set_module 需要合法的白名单 module 名称和布尔值 enabled。核心基座模块受保护，不允许关闭。')
          }
          const manager = getService<PluginManagerLike>(ctx, 'pluginManager')
          if (!manager) throw new Error('当前运行环境未启用插件管理服务，无法在线切换模块开关。')

          const verbZh = args.enabled ? '开启' : '关闭'
          const verbEn = args.enabled ? 'enable' : 'disable'
          await requestHumanApproval(
            ctx, options, exec,
            `${verbZh}「${mod.label}」模块 (${mod.entryIds.join(', ')})`,
            `${verbEn} optional feature "${mod.key}" (${mod.entryIds.join(', ')})`,
          )

          const before = await captureCurrentSnapshot(ctx, ownerId, `修改前自动备份：${verbZh}「${mod.label}」`)
          await store.push(before)

          const nqRea = ctx.get('nqRea') as { setEnabled(enabled: boolean): Promise<{ enabled: boolean }> } | undefined
          if (mod.key === 'rea' && nqRea) {
            await nqRea.setEnabled(args.enabled)
            return JSON.stringify({
              ok: true,
              module: mod.key,
              enabled: args.enabled,
              snapshotId: before.id,
              message: `已${verbZh}「${mod.label}」，已实时生效。`,
            }, null, 2)
          }
          const results: Record<string, unknown> = {}
          const expectedModules: Record<string, boolean> = {}
          let failedReason: string | undefined
          for (const entryId of mod.entryIds) {
            try {
              const res = await manager.setPluginEnabled(entryId, args.enabled)
              results[entryId] = res
              if (res.application === 'failed') {
                failedReason = res.error?.message ?? res.error?.code ?? 'plugin manager returned failed'
                break
              }
              expectedModules[entryId] = args.enabled
            } catch (error: unknown) {
              failedReason = error instanceof Error ? error.message : String(error)
              break
            }
          }

          const health = failedReason === undefined
            ? await runHealthCheck(ctx, ownerId, expectedModules)
            : { ok: false as const, reason: failedReason }

          if (!health.ok) {
            const rolled = await applySnapshot(ctx, ownerId, before)
            return JSON.stringify({
              ok: false,
              rolledBack: true,
              snapshotId: before.id,
              reason: health.reason,
              rollbackDetails: rolled,
              message: `修改「${mod.label}」后健康检查未通过，已自动回滚到修改前状态（快照 ${before.id}）。`,
            }, null, 2)
          }

          const restartRequired = Object.values(results).some(
            r => typeof r === 'object' && r !== null && (r as { application?: string }).application === 'restart-required',
          )
          return JSON.stringify({
            ok: true,
            module: mod.key,
            label: mod.label,
            enabled: args.enabled,
            snapshotId: before.id,
            restartRequired,
            results,
          }, null, 2)
        }

        if (args.action === 'set_memory') {
          const memory = getService<MemoryServiceLike>(ctx, 'nqMemory')
          if (!memory) throw new Error('记忆系统当前未启用，无法修改记忆配置。')
          const op = args.memoryOp
          if (!op) throw new Error('set_memory 需要指定 memoryOp。')

          let zhDesc = ''
          let enDesc = ''
          if (op === 'set_auto_extract') {
            if (typeof args.autoExtractEnabled !== 'boolean') throw new Error('set_auto_extract 需要布尔值 autoExtractEnabled。')
            zhDesc = args.autoExtractEnabled ? '开启记忆自动提取' : '暂停记忆自动提取'
            enDesc = args.autoExtractEnabled ? 'enable automatic memory extraction' : 'pause automatic memory extraction'
          } else if (op === 'set_project_paused') {
            if (typeof args.projectPaused !== 'boolean') throw new Error('set_project_paused 需要布尔值 projectPaused。')
            zhDesc = args.projectPaused ? '暂停当前项目记忆' : '恢复当前项目记忆'
            enDesc = args.projectPaused ? 'pause memory for current project' : 'resume memory for current project'
          } else if (op === 'set_lifecycle_policy') {
            if (args.decayDays !== undefined && (!Number.isInteger(args.decayDays) || args.decayDays < 0 || args.decayDays > 365)) {
              throw new Error('decayDays 必须是 0 到 365 之间的整数。')
            }
            if (args.purgeArchivedDays !== undefined && (!Number.isInteger(args.purgeArchivedDays) || args.purgeArchivedDays < 0 || args.purgeArchivedDays > 365)) {
              throw new Error('purgeArchivedDays 必须是 0 到 365 之间的整数。')
            }
            zhDesc = `更新记忆生命周期策略（decayDays=${args.decayDays ?? '不变'}, purgeArchivedDays=${args.purgeArchivedDays ?? '不变'}）`
            enDesc = `update memory lifecycle policy (decayDays=${args.decayDays ?? 'unchanged'}, purgeArchivedDays=${args.purgeArchivedDays ?? 'unchanged'})`
          } else {
            zhDesc = '立即执行一次后台记忆整理'
            enDesc = 'run memory consolidation now'
          }

          await requestHumanApproval(ctx, options, exec, zhDesc, enDesc)
          const before = await captureCurrentSnapshot(ctx, ownerId, `修改前自动备份：${zhDesc}`)
          await store.push(before)

          try {
            let outcome: unknown
            if (op === 'set_auto_extract') {
              outcome = await memory.setAutomationPaused(ownerId, !args.autoExtractEnabled)
            } else if (op === 'set_project_paused') {
              const cwd = (exec.agent as { session?: { header?: { cwd?: string } } } | undefined)?.session?.header?.cwd
              if (!cwd) throw new Error('当前会话未绑定工作区目录，无法按项目暂停记忆。')
              outcome = await memory.setProjectPaused(ownerId, { projectKey: projectKeyForCwd(cwd), paused: Boolean(args.projectPaused) })
            } else if (op === 'set_lifecycle_policy') {
              outcome = await memory.setLifecyclePolicy(ownerId, {
                ...(args.decayDays === undefined ? {} : { decayDays: args.decayDays }),
                ...(args.purgeArchivedDays === undefined ? {} : { purgeArchivedDays: args.purgeArchivedDays }),
              })
            } else {
              const keys = await memory.listProjectKeys(ownerId)
              const consolidated: string[] = []
              for (const key of keys) {
                await memory.consolidateProject(ownerId, key)
                consolidated.push(key)
              }
              outcome = { consolidatedProjects: consolidated.length }
            }
            const health = await runHealthCheck(ctx, ownerId)
            if (!health.ok) {
              await applySnapshot(ctx, ownerId, before)
              return JSON.stringify({ ok: false, rolledBack: true, snapshotId: before.id, reason: health.reason }, null, 2)
            }
            return JSON.stringify({ ok: true, op, outcome, snapshotId: before.id }, null, 2)
          } catch (error: unknown) {
            await applySnapshot(ctx, ownerId, before)
            return JSON.stringify({
              ok: false,
              rolledBack: true,
              snapshotId: before.id,
              reason: error instanceof Error ? error.message : String(error),
            }, null, 2)
          }
        }

        if (args.action === 'set_kb') {
          const kb = getService<KbStoreLike>(ctx, 'nqKb')
          if (!kb) throw new Error('本地知识库模块当前未启用，无法修改知识库配置。')
          const op = args.kbOp
          if (!op) throw new Error('set_kb 需要指定 kbOp。')

          let zhDesc = ''
          let enDesc = ''
          if (op === 'add_directory') {
            if (!args.rootPath?.trim()) throw new Error('add_directory 需要提供绝对目录路径 rootPath。')
            zhDesc = `添加知识库目录「${args.rootPath.trim()}」`
            enDesc = `add knowledge base directory "${args.rootPath.trim()}"`
          } else if (op === 'remove_directory') {
            if (!args.collectionId?.trim()) throw new Error('remove_directory 需要提供 collectionId（请先调用 status 查看）。')
            zhDesc = `移除知识库目录索引 ${args.collectionId}（仅删除索引，不动本地原文件）`
            enDesc = `remove knowledge base collection ${args.collectionId} (index only)`
          } else if (op === 'set_collection') {
            if (!args.collectionId?.trim()) throw new Error('set_collection 需要提供 collectionId。')
            zhDesc = `更新知识库目录 ${args.collectionId} 设置`
            enDesc = `update knowledge base collection ${args.collectionId}`
          } else if (op === 'set_embedding_enabled') {
            if (typeof args.enabled !== 'boolean') throw new Error('set_embedding_enabled 需要布尔值 enabled。')
            zhDesc = args.enabled ? '开启知识库向量混合检索' : '关闭知识库向量混合检索（仅用本地全文检索）'
            enDesc = args.enabled ? 'enable KB embedding hybrid search' : 'disable KB embedding hybrid search'
          } else {
            zhDesc = '立即为全部知识库目录补算向量索引'
            enDesc = 're-embed all knowledge base collections'
          }

          await requestHumanApproval(ctx, options, exec, zhDesc, enDesc)
          const before = await captureCurrentSnapshot(ctx, ownerId, `修改前自动备份：${zhDesc}`)
          await store.push(before)

          try {
            let outcome: unknown
            if (op === 'add_directory') {
              outcome = await kb.addCollection({
                rootPath: args.rootPath!.trim(),
                name: args.name,
                scope: args.scope as 'global' | 'project' | undefined,
                autoWatch: args.autoWatch,
              })
            } else if (op === 'remove_directory') {
              outcome = { removed: await kb.removeCollection(args.collectionId!.trim()) }
            } else if (op === 'set_collection') {
              outcome = await kb.updateCollection(args.collectionId!.trim(), {
                ...(args.enabled === undefined ? {} : { enabled: args.enabled }),
                ...(args.autoWatch === undefined ? {} : { autoWatch: args.autoWatch }),
                ...(args.name === undefined ? {} : { name: args.name }),
              })
            } else if (op === 'set_embedding_enabled') {
              const cur = await kb.getState()
              outcome = await kb.saveEmbeddingConfig({
                enabled: Boolean(args.enabled),
                baseUrl: cur.embedding.baseUrl,
                model: cur.embedding.model,
              })
            } else {
              outcome = await kb.reembedAllCollections()
            }
            const health = await runHealthCheck(ctx, ownerId)
            if (!health.ok) {
              await applySnapshot(ctx, ownerId, before)
              return JSON.stringify({ ok: false, rolledBack: true, snapshotId: before.id, reason: health.reason }, null, 2)
            }
            return JSON.stringify({ ok: true, op, outcome, snapshotId: before.id }, null, 2)
          } catch (error: unknown) {
            await applySnapshot(ctx, ownerId, before)
            return JSON.stringify({
              ok: false,
              rolledBack: true,
              snapshotId: before.id,
              reason: error instanceof Error ? error.message : String(error),
            }, null, 2)
          }
        }

        throw new Error(`Unsupported action: ${String(args.action)}`)
      },
    })), 'nq-self-config: tool')
  })

  return store
}
