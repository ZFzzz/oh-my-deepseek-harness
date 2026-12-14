import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { registerSelfConfig } from '../src/self-config.ts'

describe('nq_self_config 5-layer safety net', () => {
  const contexts: Context[] = []
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
    await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
  })

  async function setup(opts: {
    approvalOutcome?: 'allowed-once' | 'rejected'
    failOnEntry?: string
    failHealthAfterDisable?: string
  } = {}) {
    const snapDir = await mkdtemp(join(tmpdir(), 'nq-self-cfg-'))
    dirs.push(snapDir)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)

    const pluginStates = new Map<string, boolean>([
      ['nq-memory', true],
      ['ui-memory-center', true],
      ['nq-kb', true],
      ['nq-peer-chat', true],
      ['ui-code-review', true],
      ['nq-docs', true],
      ['nq-rea', false],
    ])
    const memoryState = {
      paused: false,
      decayDays: 60,
      purgeArchivedDays: 30,
      pausedProjects: new Set<string>(),
    }
    const kbState = {
      embeddingEnabled: false,
      collections: [
        { id: 'kb_1', name: 'Specs', rootPath: '/tmp/specs', scope: 'global' as 'global' | 'project', projectPath: null, autoWatch: true, enabled: true },
      ],
    }

    let healthBroken = false
    const approvalCalls: Array<{ toolName: string; reason: string }> = []

    const provide = (name: string, value: unknown) => {
      ctx.effect(() => (ctx.reflect as unknown as { provide(k: string, v: unknown): () => void }).provide(name, value))
    }

    provide('pluginManager', {
      async listPlugins() {
        if (healthBroken) throw new Error('simulated post-write host failure')
        return [...pluginStates.entries()].map(([id, enabled]) => ({ id, enabled }))
      },
      async setPluginEnabled(id: string, enabled: boolean) {
        if (opts.failOnEntry === id && !enabled) {
          return { application: 'failed', error: { code: 'operation-error', message: 'simulated failure' } }
        }
        pluginStates.set(id, enabled)
        if (opts.failHealthAfterDisable === id && !enabled) {
          healthBroken = true
        } else if (opts.failHealthAfterDisable === id && enabled) {
          healthBroken = false
        }
        return { application: 'applied' }
      },
    })

    provide('nqMemory', {
      async automationStatus() {
        if (healthBroken) throw new Error('simulated memory failure')
        return {
          available: true,
          enabled: true,
          paused: memoryState.paused,
          usedToday: 0,
          dailyBudget: 120_000,
          autoConsolidate: true,
          decayDays: memoryState.decayDays,
          purgeArchivedDays: memoryState.purgeArchivedDays,
        }
      },
      async setAutomationPaused(_ownerId: string, paused: boolean) {
        memoryState.paused = paused
        return true
      },
      async setLifecyclePolicy(_ownerId: string, policy: { decayDays?: number; purgeArchivedDays?: number }) {
        if (policy.decayDays !== undefined) memoryState.decayDays = policy.decayDays
        if (policy.purgeArchivedDays !== undefined) memoryState.purgeArchivedDays = policy.purgeArchivedDays
        return true
      },
      listPausedProjects() {
        return [...memoryState.pausedProjects]
      },
      async setProjectPaused(_ownerId: string, req: { projectKey: string; paused: boolean }) {
        if (req.paused) memoryState.pausedProjects.add(req.projectKey)
        else memoryState.pausedProjects.delete(req.projectKey)
        return true
      },
      async listProjectKeys() { return [] },
      async consolidateProject() { return { applied: 0 } },
    })

    provide('nqKb', {
      async getState() {
        return {
          collections: kbState.collections,
          embedding: { enabled: kbState.embeddingEnabled, baseUrl: 'https://emb.local/v1', model: 'bge-m3', hasApiKey: true, apiKeyPreview: 'sk-***' },
        }
      },
      async saveEmbeddingConfig(input: { enabled: boolean }) {
        kbState.embeddingEnabled = input.enabled
        return { enabled: kbState.embeddingEnabled }
      },
      async addCollection(input: { rootPath: string; name?: string; scope?: 'global' | 'project'; autoWatch?: boolean }) {
        const created = {
          id: `kb_${kbState.collections.length + 1}`,
          name: input.name ?? 'NewDir',
          rootPath: input.rootPath,
          scope: input.scope ?? 'global',
          projectPath: null,
          autoWatch: input.autoWatch !== false,
          enabled: true,
        }
        kbState.collections.push(created)
        return created
      },
      async updateCollection(id: string, patch: { enabled?: boolean; autoWatch?: boolean; name?: string }) {
        const col = kbState.collections.find(c => c.id === id)
        if (!col) return null
        if (patch.enabled !== undefined) col.enabled = patch.enabled
        if (patch.autoWatch !== undefined) col.autoWatch = patch.autoWatch
        if (patch.name !== undefined) col.name = patch.name
        return col
      },
      async removeCollection(id: string) {
        const idx = kbState.collections.findIndex(c => c.id === id)
        if (idx < 0) return false
        kbState.collections.splice(idx, 1)
        return true
      },
      async reembedAllCollections() { return { collections: kbState.collections.length } },
    })

    provide('nqPeerChatLan', {
      getSelfInfo: () => ({ ip: '10.0.0.5', port: 49999, directCode: 'NQ-12345-ABCDE', address: '10.0.0.5:49999', peersCount: 1 }),
    })

    provide('approval', {
      async request(req: { toolName: string; reason: string }) {
        approvalCalls.push({ toolName: req.toolName, reason: req.reason })
        return opts.approvalOutcome ?? 'allowed-once'
      },
    })

    let store!: ReturnType<typeof registerSelfConfig>
    await ctx.plugin({
      name: 'nq-self-config-test',
      apply(subCtx) {
        store = registerSelfConfig(subCtx, { snapshotDir: snapDir })
      },
    })
    const tool = ctx.tools.get('nq_self_config')!
    const call = async (args: Record<string, unknown>) => {
      const raw = await tool.execute(args as never, {
        agent: { session: { header: { cwd: '/tmp/workspace' } } } as never,
        callId: 'call-1' as never,
        signal: new AbortController().signal,
      } as never)
      return JSON.parse(String(raw)) as Record<string, unknown>
    }

    return { ctx, store, call, pluginStates, memoryState, kbState, approvalCalls }
  }

  it('reads status without approval and masks secrets', async () => {
    const { call, approvalCalls } = await setup()
    const res = await call({ action: 'status' })
    expect(approvalCalls).toHaveLength(0)
    expect(JSON.stringify(res)).not.toContain('sk-***')
    expect((res['peerChatLan'] as { directCode: string }).directCode).toBe('NQ-12345-ABCDE')
    expect((res['modules'] as Array<{ key: string }>).some(m => m.key === 'peer-chat')).toBe(true)
    expect((res['modules'] as Array<{ key: string }>).some(m => m.key === 'ui-chat')).toBe(false)
  })

  it('rejects non-whitelisted core modules and respects user approval rejection', async () => {
    const { call, pluginStates } = await setup({ approvalOutcome: 'rejected' })
    await expect(call({ action: 'set_module', module: 'ui-chat', enabled: false })).rejects.toThrow(/must be one of|核心基座模块受保护/u)
    await expect(call({ action: 'set_module', module: 'peer-chat', enabled: false })).rejects.toThrow('用户拒绝了本次配置修改')
    expect(pluginStates.get('nq-peer-chat')).toBe(true)
  })

  it('saves pre-write snapshot, applies module/memory/kb toggles, and rolls back cleanly', async () => {
    const { call, pluginStates, memoryState, kbState } = await setup()

    // 1. Disable peer-chat
    const disableRes = await call({ action: 'set_module', module: 'peer-chat', enabled: false })
    expect(disableRes['ok']).toBe(true)
    expect(pluginStates.get('nq-peer-chat')).toBe(false)
    const firstSnapId = String(disableRes['snapshotId'])

    // 2. Pause memory auto-extract + enable KB embedding
    expect((await call({ action: 'set_memory', memoryOp: 'set_auto_extract', autoExtractEnabled: false }))['ok']).toBe(true)
    expect(memoryState.paused).toBe(true)
    expect((await call({ action: 'set_kb', kbOp: 'set_embedding_enabled', enabled: true }))['ok']).toBe(true)
    expect(kbState.embeddingEnabled).toBe(true)

    // 3. Roll back to the snapshot captured before step 1 -> everything restores!
    const rollbackRes = await call({ action: 'rollback', snapshotId: firstSnapId })
    expect(rollbackRes['ok']).toBe(true)
    expect(pluginStates.get('nq-peer-chat')).toBe(true)
    expect(memoryState.paused).toBe(false)
    expect(kbState.embeddingEnabled).toBe(false)
  })

  it('automatically rolls back immediately when a plugin toggle fails or breaks health check', async () => {
    const { call, pluginStates } = await setup({ failHealthAfterDisable: 'nq-peer-chat' })
    const res = await call({ action: 'set_module', module: 'peer-chat', enabled: false })
    expect(res['ok']).toBe(false)
    expect(res['rolledBack']).toBe(true)
    // Health failure triggered automatic instant restoration back to enabled=true!
    expect(pluginStates.get('nq-peer-chat')).toBe(true)
  })
})
