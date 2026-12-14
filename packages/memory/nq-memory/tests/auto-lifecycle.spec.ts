/** Tests for automatic memory grading, summary recall tracking, configurable 60d+ decay, promotion, and auto-purge. */

import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import { apply as storageJsonApply, Config as storageJsonConfig, inject as storageJsonInject, name as storageJsonName } from '@deepseek-ai/dsh-storage-json'
import { apply as storageDomainApply, Config as storageDomainConfig, inject as storageDomainInject, name as storageDomainName } from '@deepseek-ai/dsh-storage-domain'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import {
  buildExistingMemoryHint,
  classifyExtractedMemory,
  DAY_MS,
  DEFAULT_DECAY_DAYS,
  DEFAULT_DECAY_STEP_DAYS,
  DEFAULT_DEMOTED_SHORT_TTL_DAYS,
  DEFAULT_PURGE_ARCHIVED_DAYS,
  DEFAULT_PURGE_EXPIRED_DAYS,
  isLowSignalExtractionTurn,
  planLifecycleTransition,
  type MemoryLifecyclePolicy,
} from '../src/automation/consolidate.ts'
import { apply as memoryApply, Config as memoryConfig, inject as memoryInject, name as memoryName, NqMemoryRemoteService, recalledIds } from '../src/index.ts'
import type { MemoryRecord } from '../src/types.ts'

const BASE_NOW = 1_800_000_000_000

const DEFAULT_POLICY: MemoryLifecyclePolicy = {
  decayDays: DEFAULT_DECAY_DAYS,
  decayStepDays: DEFAULT_DECAY_STEP_DAYS,
  demotedShortTtlDays: DEFAULT_DEMOTED_SHORT_TTL_DAYS,
  purgeExpiredDays: DEFAULT_PURGE_EXPIRED_DAYS,
  purgeArchivedDays: DEFAULT_PURGE_ARCHIVED_DAYS,
}

function recordOf(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: 'mem_test_1',
    layer: 'long',
    scope: 'owner',
    ownerId: 'local',
    sessionId: 'sess-1',
    sourceChannel: 'web',
    title: 'Use pnpm',
    content: 'Use pnpm instead of npm in this repo.',
    tags: ['project'],
    importance: 3,
    createdAt: BASE_NOW,
    updatedAt: BASE_NOW,
    accessedAt: BASE_NOW,
    lastVerifiedAt: BASE_NOW,
    expiresAt: null,
    status: 'active',
    ...overrides,
  }
}

describe('automatic memory grading', () => {
  it('routes task-state and low-confidence memories to short-term layer with low importance', () => {
    expect(classifyExtractedMemory({ tags: ['task-state', 'debug'], confidence: 0.9 })).toEqual({
      layer: 'short',
      importance: 2,
      tags: ['task-state', 'debug'],
    })
    expect(classifyExtractedMemory({ tags: ['misc'], confidence: 0.5 })).toEqual({
      layer: 'short',
      importance: 2,
      tags: ['task-state', 'misc'],
    })
  })

  it('grades high-confidence preferences/corrections to importance 4-5 and project facts to 3-5', () => {
    expect(classifyExtractedMemory({ tags: ['preference'], confidence: 0.92 })).toEqual({
      layer: 'long',
      importance: 5,
      tags: ['preference'],
    })
    expect(classifyExtractedMemory({ tags: ['project', 'vue'], confidence: 0.72 })).toEqual({
      layer: 'long',
      importance: 4,
      tags: ['project', 'vue'],
    })
    expect(classifyExtractedMemory({ tags: ['custom'], confidence: 0.8, layer: 'long', importance: 3 })).toEqual({
      layer: 'long',
      importance: 3,
      tags: ['project', 'custom'],
    })
  })
})

describe('recalledIds', () => {
  it('tracks both JSON record lines and project-hybrid Markdown summary (mem_xxx) anchors', () => {
    const hybridSnapshot = [
      '## Durable memory',
      '',
      '- {"id":"mem_pinned_1","title":"Reply in Chinese","sourceChannel":"web","layer":"long","content":"Always reply in Chinese."}',
      '',
      '### Consolidated project memory summary',
      '- [project] **Use pnpm** (mem_proj_42): Run pnpm for all installs.',
      '- [ops-lesson] **Vue 2 reactivity** (mem_candidate_abc123): Use $set for new keys.',
    ].join('\n')
    expect(recalledIds(hybridSnapshot)).toEqual(['mem_pinned_1', 'mem_proj_42', 'mem_candidate_abc123'])
  })
})

describe('progressive lifecycle transitions (60d default, configurable)', () => {
  it('protects pinned preferences from decay and purge', () => {
    const oldPinned = recordOf({ pinned: true, importance: 2 })
    expect(planLifecycleTransition(oldPinned, BASE_NOW + 300 * DAY_MS, DEFAULT_POLICY)).toEqual({ action: 'keep' })
  })

  it('auto-promotes frequently recalled short-term memories to long-term', () => {
    const hotShort = recordOf({
      layer: 'short',
      importance: 2,
      useCount: 3,
      expiresAt: BASE_NOW + 10 * DAY_MS,
    })
    expect(planLifecycleTransition(hotShort, BASE_NOW + 2 * DAY_MS, DEFAULT_POLICY)).toEqual({
      action: 'promote',
      nextLayer: 'long',
      nextImportance: 3,
      expiresAt: null,
    })
  })

  it('decays untouched long-term memories step by step after decayDays (60d), then demotes to short, then purges', () => {
    // Before 60 days: keep
    let rec = recordOf({ importance: 3 })
    expect(planLifecycleTransition(rec, BASE_NOW + 59 * DAY_MS, DEFAULT_POLICY)).toEqual({ action: 'keep' })

    // Day 60: 3 -> 2
    const day60 = BASE_NOW + 60 * DAY_MS
    const step1 = planLifecycleTransition(rec, day60, DEFAULT_POLICY)
    expect(step1).toEqual({ action: 'demote', nextLayer: 'long', nextImportance: 2, expiresAt: null })
    rec = { ...rec, importance: 2, updatedAt: day60 }

    // Day 61: cooldown prevents rapid cascade
    expect(planLifecycleTransition(rec, day60 + 1 * DAY_MS, DEFAULT_POLICY)).toEqual({ action: 'keep' })

    // Day 90 (30d after last step): 2 -> 1
    const day90 = day60 + 30 * DAY_MS
    const step2 = planLifecycleTransition(rec, day90, DEFAULT_POLICY)
    expect(step2).toEqual({ action: 'demote', nextLayer: 'long', nextImportance: 1, expiresAt: null })
    rec = { ...rec, importance: 1, updatedAt: day90 }

    // Day 120 (importance 1 -> demote to short with 14d grace TTL)
    const day120 = day90 + 30 * DAY_MS
    const step3 = planLifecycleTransition(rec, day120, DEFAULT_POLICY)
    expect(step3).toEqual({
      action: 'demote',
      nextLayer: 'short',
      nextImportance: 1,
      expiresAt: day120 + DEFAULT_DEMOTED_SHORT_TTL_DAYS * DAY_MS,
    })
    rec = { ...rec, layer: 'short', expiresAt: day120 + DEFAULT_DEMOTED_SHORT_TTL_DAYS * DAY_MS, updatedAt: day120 }

    // Expired -> moves into Trash by default (autoDeleteTrash = false)
    const dayExpired = rec.expiresAt ?? 0
    expect(planLifecycleTransition(rec, dayExpired, DEFAULT_POLICY)).toEqual({ action: 'trash', reason: 'expired' })
    const trashedRec = { ...rec, status: 'trashed' as const, trashedAt: dayExpired, trashReason: 'expired' as const }
    expect(planLifecycleTransition(trashedRec, dayExpired + 30 * DAY_MS, DEFAULT_POLICY)).toEqual({ action: 'keep' })

    // When autoDeleteTrash is enabled -> permanent purge after grace period (and existing trash purges too)
    const autoDeletePolicy: MemoryLifecyclePolicy = { ...DEFAULT_POLICY, autoDeleteTrash: true }
    const dayPurge = (rec.expiresAt ?? 0) + DEFAULT_PURGE_EXPIRED_DAYS * DAY_MS
    expect(planLifecycleTransition(rec, dayPurge, autoDeletePolicy)).toEqual({ action: 'purge', reason: 'expired' })
    expect(planLifecycleTransition(trashedRec, dayPurge, autoDeletePolicy)).toEqual({ action: 'purge', reason: 'expired' })
  })

  it('respects custom configurable decayDays (e.g. 90 days) and resets decay when recalled', () => {
    const custom90: MemoryLifecyclePolicy = { ...DEFAULT_POLICY, decayDays: 90 }
    const rec = recordOf({ importance: 4 })
    expect(planLifecycleTransition(rec, BASE_NOW + 65 * DAY_MS, custom90)).toEqual({ action: 'keep' })
    expect(planLifecycleTransition(rec, BASE_NOW + 90 * DAY_MS, custom90)).toEqual({
      action: 'demote', nextLayer: 'long', nextImportance: 3, expiresAt: null,
    })

    // Fresh recall resets the decay clock
    const recalled = { ...rec, accessedAt: BASE_NOW + 80 * DAY_MS }
    expect(planLifecycleTransition(recalled, BASE_NOW + 120 * DAY_MS, custom90)).toEqual({ action: 'keep' })
  })

  it('moves archived and superseded records to Trash by default, and purges when autoDeleteTrash is true', () => {
    const archived = recordOf({ status: 'archived', updatedAt: BASE_NOW })
    expect(planLifecycleTransition(archived, BASE_NOW + 29 * DAY_MS, DEFAULT_POLICY)).toEqual({ action: 'keep' })
    expect(planLifecycleTransition(archived, BASE_NOW + 30 * DAY_MS, DEFAULT_POLICY)).toEqual({ action: 'trash', reason: 'archived' })

    const superseded = recordOf({ supersededBy: 'mem_newer', updatedAt: BASE_NOW })
    expect(planLifecycleTransition(superseded, BASE_NOW + 30 * DAY_MS, DEFAULT_POLICY)).toEqual({ action: 'trash', reason: 'archived' })

    const autoDeletePolicy: MemoryLifecyclePolicy = { ...DEFAULT_POLICY, autoDeleteTrash: true }
    expect(planLifecycleTransition(archived, BASE_NOW + 30 * DAY_MS, autoDeletePolicy)).toEqual({ action: 'purge', reason: 'archived' })
    expect(planLifecycleTransition(superseded, BASE_NOW + 30 * DAY_MS, autoDeletePolicy)).toEqual({ action: 'purge', reason: 'archived' })
  })
})

describe('extraction noise reduction and deduplication hints', () => {
  it('skips trivial acknowledgement turns with zero tool calls while preserving real short preferences', () => {
    expect(isLowSignalExtractionTurn(['好的'], 0)).toBe(true)
    expect(isLowSignalExtractionTurn(['打包'], 0)).toBe(true)
    expect(isLowSignalExtractionTurn(['ok!'], 0)).toBe(true)
    expect(isLowSignalExtractionTurn(['继续。'], 0)).toBe(true)
    expect(isLowSignalExtractionTurn(['1'], 0)).toBe(true)
    expect(isLowSignalExtractionTurn(['好的'], 1)).toBe(false)
    expect(isLowSignalExtractionTurn(['以后用英文回复'], 0)).toBe(false)
    expect(isLowSignalExtractionTurn(['默认用 pnpm'], 0)).toBe(false)
  })

  it('builds a bounded existing-memory title hint ordered by importance', () => {
    const hint = buildExistingMemoryHint([
      recordOf({ id: 'mem_low', title: 'Low note', importance: 2, tags: ['project'] }),
      recordOf({ id: 'mem_high', title: 'High rule', importance: 5, tags: ['preference'] }),
    ])
    expect(hint.split('\n')).toEqual([
      '- [preference] High rule (mem_high)',
      '- [project] Low note (mem_low)',
    ])
  })
})

describe('project-hybrid previewRecall, pinned-safe eviction, and conflict guard', () => {
  const roots: string[] = []
  const contexts: Context[] = []
  afterEach(async () => {
    while (contexts.length > 0) await contexts.pop()!.fiber.dispose()
    while (roots.length > 0) await rm(roots.pop()!, { recursive: true, force: true })
  })

  async function bootHybrid(extraConfig: Record<string, unknown> = {}) {
    const root = await mkdtemp(join(tmpdir(), 'dsh-nq-memory-hybrid-'))
    roots.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(Storage)
    await ctx.plugin({ name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root })
    await ctx.plugin({ name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig }, { backend: 'json' })
    class StopAdapter extends LlmAdapter {
      override resolveModel(provider: string, model: string) {
        return Promise.resolve({ provider, id: model, name: model })
      }
      async * stream(_request: GenerateOptions): AsyncIterable<StreamChunk> {
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new StopAdapter()))
    await ctx.plugin({ name: memoryName, inject: memoryInject, apply: memoryApply, Config: memoryConfig }, {
      snapshotMode: 'project-hybrid',
      autoExtract: false,
      autoConsolidate: true,
      automationLockPath: join(root, '.automation-owner'),
      ...extraConfig,
    })
    const remote = ctx.get('nqMemoryRemote') as NqMemoryRemoteService | undefined
    const service = remote ?? (ctx.get('remote.nqMemory') as unknown as NqMemoryRemoteService)
    return { ctx, root, remote: service }
  }

  it('previews project-hybrid summary, isolates memory_read by project, and counts active recall without passive inflation', async () => {
    const { ctx, root, remote } = await bootHybrid()
    const projA = join(root, 'proj-a')
    const projB = join(root, 'proj-b')
    const projAKey = createHash('sha256').update(projA).digest('hex')
    const projBKey = createHash('sha256').update(projB).digest('hex')
    await ctx.nqMemory.save({
      id: 'mem_pin', ownerId: 'local', channel: 'web', sessionId: 's1', layer: 'long', pinned: true,
      title: 'Reply in Chinese', content: 'Always reply in concise Chinese.', importance: 5,
    })
    await ctx.nqMemory.save({
      id: 'mem_proj_a', ownerId: 'local', channel: 'web', sessionId: 's1', projectKey: projAKey, layer: 'long',
      title: 'Project A build', content: 'Build Project A with pnpm build.', importance: 4,
    })
    await ctx.nqMemory.save({
      id: 'mem_proj_b', ownerId: 'local', channel: 'web', sessionId: 's2', projectKey: projBKey, layer: 'long',
      title: 'Project B secret', content: 'Only belongs to project B.', importance: 4,
    })
    await remote.consolidateNow({ projectKey: projAKey })

    const preview = await remote.verifyRecall({ projectKey: projAKey, query: '' })
    if (!preview.ok) throw new Error('Expected verifyRecall to succeed')
    expect(preview.text).toContain('Consolidated project memory summary')
    expect(preview.text).toContain('Reply in Chinese')
    expect(preview.text).toContain('Project A build')
    expect(preview.text).not.toContain('Project B secret')
    expect(preview.records.map(r => r.id)).toEqual(expect.arrayContaining(['mem_pin', 'mem_proj_a']))
    expect(preview.records.map(r => r.id)).not.toContain('mem_proj_b')

    const loop = await mountAgentLoopTestHarness(ctx)
    const agentA = await loop.create(SessionId('hybrid-a'), { provider: 'fixture', model: 'fixture' }, { cwd: projA })
    agentA.followup(createUserMessage({ content: [{ type: 'text', text: 'unrelated turn in proj A' }], source: { kind: 'user' } }))
    await agentA.whenIdle()
    // Passive L1 summary exposure in project-hybrid must NOT inflate useCount
    const afterPassive = (await remote.list({})).records.find(r => r.id === 'mem_proj_a')
    expect(afterPassive?.useCount).toBeUndefined()

    // Explicit memory_read MUST enforce project isolation and count active recall
    const denied = await executeModelToolFixture(ctx, {
      agent: agentA, callId: ToolCallId('read-b'), name: 'memory_read',
      arguments: { id: 'mem_proj_b' }, signal: new AbortController().signal,
    })
    expect(JSON.stringify(denied.content)).toContain('No active memory found')

    const allowed = await executeModelToolFixture(ctx, {
      agent: agentA, callId: ToolCallId('read-a'), name: 'memory_read',
      arguments: { id: 'mem_proj_a' }, signal: new AbortController().signal,
    })
    expect(JSON.stringify(allowed.content)).toContain('Build Project A with pnpm build.')
    await vi.waitFor(async () => {
      expect((await remote.list({})).records.find(r => r.id === 'mem_proj_a')?.useCount).toBe(1)
    })
  })

  it('never evicts pinned records when maxRecords is reached and evicts short/low-importance records first', async () => {
    const { ctx } = await bootHybrid({ maxRecords: 2 })
    await ctx.nqMemory.save({
      id: 'mem_pinned_old', ownerId: 'local', channel: 'web', sessionId: 's1', layer: 'long', pinned: true,
      title: 'Pinned oldest', content: 'Must never be evicted.', importance: 2,
    })
    await ctx.nqMemory.save({
      id: 'mem_short_low', ownerId: 'local', channel: 'web', sessionId: 's1', layer: 'short',
      title: 'Short scratch', content: 'Temporary working state.', importance: 1,
    })
    await ctx.nqMemory.save({
      id: 'mem_long_high', ownerId: 'local', channel: 'web', sessionId: 's1', layer: 'long',
      title: 'Important fact', content: 'Core architecture decision.', importance: 5,
    })
    const allIds = (await ctx.nqMemory.listAll('local')).map(r => r.id)
    expect(allIds).toEqual(expect.arrayContaining(['mem_pinned_old', 'mem_long_high']))
    expect(allIds).not.toContain('mem_short_low')
  })

  it('keeps even high-confidence conflict candidates pending instead of silently overwriting durable records during auto-consolidation', async () => {
    const { ctx, remote } = await bootHybrid()
    const projA = createHash('sha256').update('/tmp/proj-conflict').digest('hex')
    await ctx.nqMemory.save({
      id: 'mem_existing', ownerId: 'local', channel: 'web', sessionId: 's1', projectKey: projA, layer: 'long',
      title: 'Frontend framework choice', content: 'Use pnpm for this project.', importance: 4,
    })
    await ctx.nqMemory.enqueueCandidate({
      id: 'cand_high_conflict', ownerId: 'local', channel: 'web', sessionId: 's2', projectKey: projA,
      sourceRevision: 1, sourceSeq: 2, extractor: 'test/model',
      title: 'Frontend framework choice', content: 'Use vitest for this project.',
      tags: ['project'], confidence: 0.95,
    })
    const result = await remote.consolidateNow({ projectKey: projA })
    expect(result.applied).toBe(0)
    const pending = await ctx.nqMemory.listCandidates('local')
    expect(pending.map(c => c.id)).toEqual(['cand_high_conflict'])
    const existing = (await ctx.nqMemory.listAll('local')).find(r => r.id === 'mem_existing')
    expect(existing?.supersededBy).toBeUndefined()
  })

  it('auto-extracts memories cleanly when LLM emits both text-delta and block-end chunks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-nq-memory-dualstream-'))
    roots.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(Storage)
    await ctx.plugin({ name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root })
    await ctx.plugin({ name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig }, { backend: 'json' })
    const extractionPayload = JSON.stringify({
      candidates: [{
        title: 'Prefer pnpm workspace',
        content: 'Always use pnpm instead of npm in this repository.',
        layer: 'long',
        importance: 4,
        tags: ['preference', 'pnpm'],
        confidence: 0.9,
      }],
    })
    class DualStreamAdapter extends LlmAdapter {
      override resolveModel(provider: string, model: string) {
        return Promise.resolve({ provider, id: model, name: model })
      }
      async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
        const promptText = request.messages.flatMap(m => m.content.flatMap(b => b.type === 'text' ? [b.text] : [])).join('\n')
        const reply = promptText.includes('Review this completed conversation')
          ? `Here is the extracted JSON:\n${extractionPayload}`
          : 'Got it, I will use pnpm.'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply.slice(0, 20) }
        yield { type: 'text-delta', index: 0, text: reply.slice(20) }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.effect(() => ctx.llm.registerAdapter(['dual'], new DualStreamAdapter()))
    await ctx.plugin({ name: memoryName, inject: memoryInject, apply: memoryApply, Config: memoryConfig }, {
      snapshotMode: 'project-hybrid',
      autoExtract: true,
      autoConsolidate: true,
      autoExtractIdleMs: 100,
      automationLockPath: join(root, '.automation-owner'),
    })
    const loop = await mountAgentLoopTestHarness(ctx)
    const agent = await loop.create(SessionId('dual-stream-session'), { provider: 'dual', model: 'dual' }, { cwd: join(root, 'repo') })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: '记住以后这个项目一律使用 pnpm 不要用 npm' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    await vi.waitFor(async () => {
      const records = await ctx.nqMemory.listAll('local')
      expect(records.some(r => r.title === 'Prefer pnpm workspace')).toBe(true)
    }, { timeout: 5_000 })
  })

  it('moves forgotten memories into Trash by default, supports restore and emptyTrash, and honors autoDeleteTrash toggle', async () => {
    const { ctx, remote } = await bootHybrid()
    // Save a short-term memory (1-day TTL) and an archived memory
    const savedShort = await ctx.nqMemory.save({
      id: 'mem_short_exp', ownerId: 'local', channel: 'web', sessionId: 's1', layer: 'short',
      title: 'Temp note', content: 'Temporary note that will expire.', ttlDays: 1, importance: 1,
    })
    await ctx.nqMemory.save({
      id: 'mem_arch_old', ownerId: 'local', channel: 'web', sessionId: 's1', layer: 'long',
      title: 'Old archived note', content: 'Archived long ago.', status: 'archived', importance: 2,
    })

    // Sweep 40 days later with default autoDeleteTrash = false -> both enter Trash
    const future = savedShort.updatedAt + 40 * DAY_MS
    const sweep1 = await (ctx.nqMemory as unknown as {
      sweepLifecycle: (ownerId: string, projectKey?: string, now?: number) => Promise<{ trashed: number; purged: number }>
    }).sweepLifecycle('local', undefined, future)
    expect(sweep1.trashed).toBe(2)
    expect(sweep1.purged).toBe(0)

    // Active listing excludes trashed; onlyTrashed returns both; automationStatus reports trashCount = 2
    const activeList = await remote.list({ includeArchived: true })
    expect(activeList.records).toHaveLength(0)
    const trashList = await remote.list({ onlyTrashed: true })
    expect(trashList.records.map(r => r.id).sort()).toEqual(['mem_arch_old', 'mem_short_exp'])
    const status1 = await remote.automationStatus()
    expect(status1.autoDeleteTrash).toBe(false)
    expect(status1.trashCount).toBe(2)

    // Restore one record -> becomes active again with refreshed short-term TTL
    const restored = await remote.restore({ id: 'mem_short_exp' })
    expect(restored.restored).toBe(true)
    expect(restored.record?.status).toBe('active')
    expect((restored.record?.expiresAt ?? 0) > Date.now()).toBe(true)
    expect((await remote.list({ onlyTrashed: true })).records.map(r => r.id)).toEqual(['mem_arch_old'])

    // Empty trash permanently deletes remaining trashed item
    const emptied = await remote.emptyTrash()
    expect(emptied.deleted).toBe(1)
    expect((await remote.automationStatus()).trashCount).toBe(0)

    // Toggle autoDeleteTrash = true -> persists and purges directly on sweep
    const updatedPolicy = await remote.setLifecyclePolicy({ autoDeleteTrash: true })
    expect(updatedPolicy.updated).toBe(true)
    expect(updatedPolicy.autoDeleteTrash).toBe(true)
    expect((await remote.automationStatus()).autoDeleteTrash).toBe(true)

    const sweep2 = await (ctx.nqMemory as unknown as {
      sweepLifecycle: (ownerId: string, projectKey?: string, now?: number) => Promise<{ trashed: number; purged: number }>
    }).sweepLifecycle('local', undefined, Date.now() + 60 * DAY_MS)
    expect(sweep2.trashed).toBe(0)
    expect(sweep2.purged).toBe(1)
  })
})
