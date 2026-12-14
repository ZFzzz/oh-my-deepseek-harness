import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import { rankRecords, recallContext, renderMemoryContext, scoreRecord, terms } from '../src/search.ts'
import { memoryDomainSpec, memoryRecordSchema } from '../src/storage.ts'
import { apply as memoryApply, Config, inject as memoryInject, name as memoryName, NqMemoryRemoteService } from '../src/index.ts'
import { containsSensitiveMaterial } from '../src/sensitive.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { MemoryImportRequest, MemoryRecord, MemoryView } from '../src/types.ts'
import Storage from '@deepseek-ai/dsh-storage'
import {
  apply as storageDomainApply,
  Config as storageDomainConfig,
  inject as storageDomainInject,
  name as storageDomainName,
} from '@deepseek-ai/dsh-storage-domain'
import {
  apply as storageJsonApply,
  Config as storageJsonConfig,
  inject as storageJsonInject,
  name as storageJsonName,
} from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'

function record(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.parse('2026-01-01T00:00:00.000Z')
  return {
    id: 'mem_one',
    layer: 'short',
    scope: 'owner',
    ownerId: 'local',
    sessionId: 'session_one',
    sourceChannel: 'web',
    title: 'Kline chart project',
    content: 'The user prefers deterministic tests for the Kline chart.',
    tags: ['kline', 'testing'],
    importance: 3,
    createdAt: now,
    updatedAt: now,
    accessedAt: now,
    expiresAt: now + 86_400_000,
    status: 'active',
    ...overrides,
  }
}

describe('NQ memory retrieval', () => {
  it('tokenizes latin words and individual Han characters', () => {
    expect(terms('Kline-chart 测试')).toEqual(['kline-chart', '测', '试'])
  })

  it('ranks tag/title matches above an ordinary content match', () => {
    const now = Date.now()
    const tagged = record({ id: 'tagged', updatedAt: now, expiresAt: now + 86_400_000 })
    const content = record({ id: 'content', title: 'Other', tags: [], content: 'Something about kline charts.', updatedAt: now, expiresAt: now + 86_400_000 })
    const ranked = rankRecords([content, tagged], { query: 'kline testing', limit: 2 }, now)
    expect(ranked[0]?.record.id).toBe('tagged')
    expect(scoreRecord(tagged, 'kline testing', now)).toBeGreaterThan(scoreRecord(content, 'kline testing', now))
  })

  it('matches a compound project name and its explicitly tagged Chinese alias', () => {
    const now = Date.now()
    const chart = record({ id: 'chart', title: 'Kline-Chart', content: 'Use deterministic fixtures.', tags: ['蜡烛图'], expiresAt: null })
    const unrelated = record({ id: 'unrelated', title: '部署规范', content: '使用内网镜像。', tags: [], expiresAt: null })
    for (const query of ['kline 相关规范', '蜡烛图怎么验证']) {
      expect(rankRecords([unrelated, chart], { query, limit: 1 }, now)[0]?.record.id).toBe('chart')
    }
  })

  it('hides expired and archived records from ranking and prompt context', () => {
    const now = Date.now()
    const records = [
      record({ id: 'expired', expiresAt: now - 1 }),
      record({ id: 'archived', status: 'archived' }),
      record({ id: 'live', title: 'Live fact', content: 'Use pnpm 11.', updatedAt: now, expiresAt: now + 86_400_000 }),
    ]
    expect(rankRecords(records, { query: '', limit: 10 }, now).map(match => match.record.id)).toEqual(['live'])
    expect(renderMemoryContext(records, { ownerId: 'local' }, 10, 2_000)).toContain('Live fact')
    expect(renderMemoryContext(records, { ownerId: 'other' }, 10, 2_000)).toBe('')
  })

  it('ranks archived records only when includeArchived is set, and never expired ones', () => {
    const now = Date.now()
    const records = [
      record({ id: 'archived', status: 'archived', title: 'Archived fact', updatedAt: now, expiresAt: null }),
      record({ id: 'expired', title: 'Expired fact', expiresAt: now - 1 }),
      record({ id: 'live', title: 'Live fact', updatedAt: now, expiresAt: now + 86_400_000 }),
    ]
    expect(rankRecords(records, { limit: 10 }, now).map(match => match.record.id)).toEqual(['live'])
    expect(rankRecords(records, { limit: 10, includeArchived: true }, now).map(match => match.record.id))
      .toEqual(['archived', 'live'])
  })

  it('bounds prompt snapshots by record count and character budget', () => {
    const now = Date.now()
    const records = Array.from({ length: 4 }, (_, index) => record({
      id: `mem_${index}`,
      title: `Fact ${index}`,
      content: `Stable fact ${index} with enough text to consume a small budget.`,
      layer: index < 2 ? 'long' : 'short',
      tags: [],
      expiresAt: index < 2 ? null : now + 86_400_000,
      updatedAt: now - index,
    }))
    expect(renderMemoryContext(records, { ownerId: 'local' }, 2, 10_000).split('\n')).toHaveLength(6)
    const bounded = renderMemoryContext(records, { ownerId: 'local' }, 5, 180)
    expect(bounded).toContain('Fact 0')
    expect(bounded).not.toContain('Fact 2')
  })

  it('keeps the always-recalled excerpt stable across unrelated questions', () => {
    const now = Date.now()
    const preference = record({ pinned: true, layer: 'long', expiresAt: null,
      content: `${'离线镜像 '.repeat(180)}${'预发测试 '.repeat(180)}` })
    expect(recallContext([preference], '离线镜像', 2, 500, now))
      .toBe(recallContext([preference], '预发测试', 2, 500, now))
  })

  it('renders byte-identical text for the same record set regardless of insertion order', () => {
    const now = Date.now()
    const records = [
      record({ id: 'b', title: 'Beta', content: 'Second fact.', importance: 4, createdAt: now - 10, expiresAt: null }),
      record({ id: 'a', title: 'Alpha', content: 'First fact.', importance: 4, createdAt: now - 20, expiresAt: null }),
      record({ id: 'c', title: 'Gamma', content: 'Third fact.', importance: 2, createdAt: now - 30, expiresAt: null }),
    ]
    const forward = renderMemoryContext(records, { ownerId: 'local' }, 10, 10_000)
    const reversed = renderMemoryContext([...records].reverse(), { ownerId: 'local' }, 10, 10_000)
    expect(forward).toBe(reversed)
    expect(forward.indexOf('Alpha')).toBeLessThan(forward.indexOf('Beta'))
  })

  it('detects obvious credentials before durable persistence', () => {
    for (const text of [
      'api_key: very-secret-value',
      '密码：不可保存的值',
      'Authorization: Bearer abcdefgh12345678',
      '-----BEGIN PRIVATE KEY-----',
    ]) {
      expect(containsSensitiveMaterial(text)).toBe(true)
    }
    expect(containsSensitiveMaterial('Uses the public API endpoint only')).toBe(false)
  })

  it('validates the durable schema and exposes bounded defaults', () => {
    expect(memoryDomainSpec.name).toBe('nq_memory')
    expect(memoryRecordSchema.safeParse(record()).success).toBe(true)
    expect(memoryRecordSchema.safeParse({ ...record(), content: '' }).success).toBe(false)
    expect(Config({})).toMatchObject({
      defaultOwner: 'local',
      shortTermTtlDays: 14,
      maxRecords: 5_000,
      contextRecords: 12,
      contextMaxChars: 6_000,
    })
  })
})

describe('NQ memory composition', () => {
  const contexts: Context[] = []
  const roots: string[] = []

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  })

  async function harness(existingRoot?: string, config: Parameters<typeof memoryApply>[1] = {}, realLoop = false) {
    const root = existingRoot ?? await mkdtemp(join(tmpdir(), 'dsh-nq-memory-'))
    if (!roots.includes(root)) roots.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    if (realLoop) await mountAgentLoopTestDependencies(ctx)
    else {
      await ctx.plugin(LlmRuntime)
      await ctx.plugin(SystemPrompt)
      await ctx.plugin(ToolRuntime)
      await ctx.plugin(NativeToolExecutor)
    }
    await ctx.plugin(Storage)
    await ctx.plugin({ name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root })
    await ctx.plugin({
      name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig,
    }, { backend: 'json' })
    await ctx.plugin({ name: memoryName, inject: memoryInject, apply: memoryApply, Config }, {
      ...config, automationLockPath: config.automationLockPath ?? join(root, '.automation-owner'),
    })
    const agent = { id: 'memory-session', session: { header: {} } } as Agent
    return { ctx, agent, root }
  }

  it('keeps extracted candidates pending, confirms through the durable writer, and tombstones forgotten sources', async () => {
    const { ctx } = await harness()
    const identity = { ownerId: 'local', channel: 'agent', sessionId: 'source-session', projectKey: createHash('sha256').update('/project').digest('hex') }
    const candidate = {
      ...identity, id: 'candidate-one', sourceRevision: 2, sourceSeq: 18, extractor: 'test-model',
      title: 'Preferred test runner', content: 'Use the fast unit-test profile.', tags: ['testing'], confidence: 0.9,
    }
    expect(await ctx.nqMemory.enqueueCandidate(candidate)).toBe(true)
    expect((await ctx.nqMemory.listCandidates('local')).map(row => row.id)).toEqual(['candidate-one'])
    const confirmed = await ctx.nqMemory.decideCandidate('local', 'candidate-one', 'confirm')
    expect(confirmed).toMatchObject({
      id: `mem_candidate_${createHash('sha256').update('local').update('\0').update('candidate-one').digest('hex').slice(0, 40)}`,
      content: candidate.content,
      sourceChannel: 'agent',
      projectKey: identity.projectKey,
    })
    expect(await ctx.nqMemory.decideCandidate('local', 'candidate-one', 'confirm')).toBeUndefined()
    expect(await ctx.nqMemory.listCandidates('local')).toEqual([])
    await ctx.nqMemory.forgetSource('local', identity.sessionId)
    expect(await ctx.nqMemory.enqueueCandidate({ ...candidate, id: 'later-revision', sourceRevision: 3 })).toBe(false)
    expect(await ctx.nqMemory.search({ ownerId: 'local', query: candidate.content, limit: 10 })).toEqual([])
  })

  it('refuses to confirm a queued candidate after the same fact was forgotten', async () => {
    const { ctx } = await harness()
    const identity = { ownerId: 'local', channel: 'agent', sessionId: 'queue-then-forget' }
    const title = 'Deploy window'
    const content = 'Ship after 22:00 local time.'
    const saved = await ctx.nqMemory.save({ ...identity, layer: 'long', title, content })
    const candidate = {
      ...identity, id: 'queued-before-forget', sourceRevision: 1, sourceSeq: 4, extractor: 'test-model',
      title, content, tags: ['ops'], confidence: 0.8,
    }
    expect(await ctx.nqMemory.enqueueCandidate(candidate)).toBe(true)
    expect(await ctx.nqMemory.forget('local', saved.id)).toBe(true)
    expect(await ctx.nqMemory.decideCandidate('local', candidate.id, 'confirm')).toBeUndefined()
    expect((await ctx.nqMemory.listCandidates('local')).map(row => row.status)).toEqual(['pending'])
    expect(await ctx.nqMemory.search({ ownerId: 'local', query: content, limit: 10 })).toEqual([])
  })

  it('keeps a forgotten fact from returning as a candidate after restart', async () => {
    const first = await harness()
    const identity = { ownerId: 'local', channel: 'web', sessionId: 'forgotten-source' }
    const saved = await first.ctx.nqMemory.save({ ...identity, layer: 'long', title: 'Private correction', content: 'Keep this fact deleted.' })
    expect(await first.ctx.nqMemory.forget('local', saved.id)).toBe(true)
    contexts.splice(contexts.indexOf(first.ctx), 1)
    await first.ctx.fiber.dispose()

    const restored = await harness(first.root)
    expect(await restored.ctx.nqMemory.enqueueCandidate({
      ...identity, id: 'same-fact-again', sourceRevision: 4, sourceSeq: 29, extractor: 'test-model',
      title: saved.title, content: saved.content, tags: [], confidence: 0.99,
    })).toBe(false)
    expect(await restored.ctx.nqMemory.search({ ownerId: 'local', query: 'deleted', limit: 10 })).toEqual([])
  })

  it('lets only the automation-lock owner read and mutate candidates while other hosts keep ordinary memory access', async () => {
    const first = await harness()
    const lockPath = join(first.root, '.shared-automation-owner')
    contexts.splice(contexts.indexOf(first.ctx), 1)
    await first.ctx.fiber.dispose()
    const owner = await harness(undefined, { automationLockPath: lockPath })
    const otherHost = await harness(undefined, { automationLockPath: lockPath })
    const candidate = {
      ownerId: 'local', channel: 'agent', sessionId: 'host-shared-source', id: 'host-shared-candidate',
      sourceRevision: 1, sourceSeq: 4, extractor: 'test-model', title: 'Shared fact', content: 'Retain ordinary reads.',
      tags: [], confidence: 0.8,
    }
    expect(await owner.ctx.nqMemory.enqueueCandidate(candidate)).toBe(true)
    expect(await otherHost.ctx.nqMemory.listCandidates('local')).toEqual([])
    expect(await otherHost.ctx.nqMemory.decideCandidate('local', candidate.id, 'confirm')).toBeUndefined()
    expect(await otherHost.ctx.nqMemory.automationStatus('local', 12000, true)).toMatchObject({ available: false, paused: true })
    expect((await otherHost.ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 'ordinary-host', layer: 'long', title: 'Still available', content: 'Ordinary memory writes continue.',
    })).title).toBe('Still available')
  })

  it('persists owner pause state and daily reserved-token usage status across restart', async () => {
    const first = await harness()
    expect(await first.ctx.nqMemory.automationStatus('local', 12000, true)).toMatchObject({
      available: true, enabled: true, paused: false, usedToday: 0, dailyBudget: 12000,
    })
    expect(await first.ctx.nqMemory.setAutomationPaused('local', true)).toBe(true)
    expect((await first.ctx.nqMemory.automationStatus('local', 12000, true)).paused).toBe(true)
    contexts.splice(contexts.indexOf(first.ctx), 1)
    await first.ctx.fiber.dispose()

    const restored = await harness(first.root)
    expect((await restored.ctx.nqMemory.automationStatus('local', 12000, true)).paused).toBe(true)
    expect(await restored.ctx.nqMemory.setAutomationPaused('local', false)).toBe(true)
    expect((await restored.ctx.nqMemory.automationStatus('local', 12000, false))).toMatchObject({ enabled: false, paused: false })
    const reserve = (restored.ctx.nqMemory as unknown as {
      reserveExtractionBudget(ownerId: string, tokenEstimate: number, dailyLimit: number): Promise<boolean>
    }).reserveExtractionBudget.bind(restored.ctx.nqMemory)
    expect(await reserve('local', 500_000, 12_000)).toBe(true)
    expect(await reserve('local', 500_000, 0)).toBe(true)
    expect((await restored.ctx.nqMemory.automationStatus('local', 12000, true)).usedToday).toBe(1_000_000)
  })

  it('extracts a root-session suggestion in the background and leaves it pending for review', async () => {
    const { ctx } = await harness(undefined, { autoExtractIdleMs: 100 }, true)
    const loop = await mountAgentLoopTestHarness(ctx)
    const extract = JSON.stringify({ candidates: [{
      title: 'Reply language', content: 'The user prefers concise Chinese replies.', tags: ['preference', 'language'], confidence: 0.94,
    }] })
    const purposes: Array<string | undefined> = []
    const statuses: string[] = []
    class ExtractionAdapter extends LlmAdapter {
      override resolveModel(provider: string, model: string) { return Promise.resolve({ provider, id: model, name: model }) }
      async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
        purposes.push(request.purpose)
        const text = (request.purpose as string | undefined) === 'memory-extraction' ? extract : '收到。'
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new ExtractionAdapter()))
    const agent = await loop.create(SessionId('auto-extraction'), { provider: 'fixture', model: 'fixture' })
    ctx.on('agent/status', ({ agent: subject, status }) => { if (subject === agent) statuses.push(status) })
    agent.model.select({ provider: 'fixture', model: 'fixture' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Please remember I prefer concise Chinese replies.' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    await vi.waitFor(async () => expect(await ctx.nqMemory.listCandidates('local'), `observed model purposes: ${String(purposes)}, statuses: ${String(statuses)}`).toHaveLength(1), { timeout: 8_000 })
    const [candidate] = await ctx.nqMemory.listCandidates('local')
    expect(candidate).toMatchObject({
      sessionId: 'auto-extraction', channel: 'agent', sourceSeq: expect.any(Number),
      extractor: 'fixture/fixture', status: 'pending', title: 'Reply language',
    })
    expect(await ctx.nqMemory.search({ ownerId: 'local', query: 'concise Chinese', limit: 10 })).toEqual([])
    expect(await ctx.nqMemory.decideCandidate('local', candidate!.id, 'confirm')).toMatchObject({
      content: 'The user prefers concise Chinese replies.',
    })
  }, 12_000)

  it('sends current project facts and pinned preferences in the model request after context refresh', async () => {
    const { ctx, root } = await harness(undefined, { snapshotMode: 'project' }, true)
    const loop = await mountAgentLoopTestHarness(ctx)
    const requests: GenerateOptions[] = []
    const readCallId = ToolCallId('expand-remembered-build')
    let expandOnNextRequest = false
    class CaptureAdapter extends LlmAdapter {
      override resolveModel(provider: string, model: string) {
        return Promise.resolve({ provider, id: model, name: model })
      }
      async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
        requests.push(request)
        if (expandOnNextRequest) {
          expandOnNextRequest = false
          const name = 'memory_read'
          const arguments_ = '{"id":"long-build"}'
          yield { type: 'block-start', index: 0, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index: 0, id: readCallId, name, argumentsDelta: arguments_ }
          yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: readCallId, name, arguments: arguments_ } }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new CaptureAdapter()))
    const options = { provider: 'fixture', model: 'fixture' }
    const writer = await loop.create(SessionId('writer'), options, { cwd: root })
    const same = await loop.create(SessionId('same-project'), options, { cwd: root })
    const other = await loop.create(SessionId('other-project'), options, { cwd: join(root, 'other') })
    const save = (args: object) => executeModelToolFixture(ctx, {
      agent: writer, callId: ToolCallId('remember'), name: 'memory_write', arguments: args, signal: new AbortController().signal,
    })
    expect((await save({ id: 'test-fact', layer: 'long', title: '缓存构建约定', content: '编译时使用离线镜像' })).isError).toBe(false)
    expect((await save({ id: 'language-pref', layer: 'long', title: '回复语言', content: '默认使用简体中文', pinned: true })).isError).toBe(false)
    async function send(agent: Agent, text: string) {
      const requestCount = requests.length
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      await agent.whenIdle()
      expect(requests.length).toBe(requestCount + 1)
      const current = requests.at(-1)?.messages.findLast(message => message.source?.kind === 'runtime-context')
      return JSON.stringify(current?.content)
    }
    const remote = remoteOf(ctx)
    const projectKey = createHash('sha256').update(root).digest('hex')
    expect((await remote.list({})).records.find(item => item.id === 'test-fact')?.accessedAt)
      .toBe((await remote.list({})).records.find(item => item.id === 'test-fact')?.createdAt)
    const matching = await send(same, '缓存构建怎么做？')
    expect(matching).toContain('编译时使用离线镜像')
    expect(matching).toContain('默认使用简体中文')
    await vi.waitFor(async () => {
      const fact = (await remote.list({})).records.find(item => item.id === 'test-fact')
      expect(fact?.accessedAt).toBeGreaterThan(fact?.createdAt ?? Infinity)
    })
    const replayed = ctx.sessions.create(SessionId('memory-replay'), { seed: [...same.session.snapshotEvents()] })
    const restored = replayed.deriveMessages().findLast(message => message.source?.kind === 'runtime-context')
    expect(JSON.stringify(restored?.content)).toBe(matching)
    expect(await remote.setProjectPaused({ projectKey, paused: true })).toEqual({ updated: true })
    expect((await remote.list({ query: 'not present' })).pausedProjectKeys).toEqual([projectKey])
    expect(await send(same, '缓存构建怎么做？')).not.toContain('编译时使用离线镜像')
    expect(await send(other, '你好')).toContain('默认使用简体中文')
    expect((await save({ layer: 'long', title: '不应保存', content: '暂停中的记忆' })).isError).toBe(true)
    expect(await remote.setProjectPaused({ projectKey, paused: false })).toEqual({ updated: true })
    expect(await send(same, '缓存构建怎么做？')).toContain('编译时使用离线镜像')
    const detail = `${'预备说明。'.repeat(520)}流程使用 proxy_cache_key，镜像审批编号为 BUILD-1729。${'后续说明。'.repeat(200)}`
    expect((await save({ id: 'long-build', layer: 'long', title: '构建排障', content: detail })).isError).toBe(false)
    const preview = await send(same, '怎么配置 proxy_cache_key？')
    expect(preview).toContain('memory_read')
    expect(preview).toContain('long-build')
    expect(preview).toContain('BUILD-1729')
    expect(preview).not.toContain(detail)
    const fetchMemory = (agent: Agent, id: string) => executeModelToolFixture(ctx, {
      agent, callId: ToolCallId(`read-${agent.id}-${id}`), name: 'memory_read', arguments: { id }, signal: new AbortController().signal,
    })
    expandOnNextRequest = true
    same.followup(createUserMessage({
      content: [{ type: 'text', text: '展开 proxy_cache_key 的构建步骤' }], source: { kind: 'user' },
    }))
    await same.whenIdle()
    const recorded = same.session.snapshotEvents()
    const result = recorded.find(event => event.type === 'tool/result' && event.data.message.toolCallId === readCallId)
    expect(result?.type).toBe('tool/result')
    if (result?.type !== 'tool/result') throw new Error('Expected a recorded memory_read result')
    expect(result.data.message.isError).toBe(false)
    const original = [{
      type: 'text', text: JSON.stringify({ id: 'long-build', title: '构建排障', content: detail, source_session_id: writer.id }),
    }]
    expect(result.data.message.content).toEqual(original)
    const restoredRead = ctx.sessions.create(SessionId('memory-read-replay'), { seed: [...recorded] })
    expect(restoredRead.deriveMessages()).toContainEqual(expect.objectContaining({ role: 'tool', content: original }))
    const shared = await fetchMemory(other, 'language-pref')
    expect(shared.content).toEqual([{
      type: 'text', text: JSON.stringify({ id: 'language-pref', title: '回复语言', content: '默认使用简体中文' }),
    }])
    const denied = await fetchMemory(other, 'long-build')
    expect(denied.content).toEqual((await fetchMemory(other, 'missing-id')).content)
    const crossProject = await send(other, '缓存构建怎么做？')
    expect(crossProject).not.toContain('编译时使用离线镜像')
    expect(crossProject).toContain('默认使用简体中文')
    expect(await send(same, '今天天气怎么样')).not.toContain('编译时使用离线镜像')
    expect((await save({ id: 'test-fact', layer: 'long', title: '缓存构建约定', content: '编译时使用内网镜像' })).isError).toBe(false)
    const corrected = await send(same, '缓存构建怎么做？')
    expect(corrected).toContain('编译时使用内网镜像')
    expect(corrected).not.toContain('编译时使用离线镜像')
    expect((await save({ id: 'test-fact', layer: 'long', title: '缓存构建约定', content: '编译时使用内网镜像', status: 'archived' })).isError).toBe(false)
    expect(await send(same, '缓存构建怎么做？')).not.toContain('编译时使用内网镜像')
    expect((await fetchMemory(same, 'test-fact')).content).toEqual(denied.content)
  })

  it('keeps paused projects independently of records and owner partitions across restart', async () => {
    const { ctx, root } = await harness()
    const projectKey = createHash('sha256').update(root).digest('hex')
    const identity = { ownerId: 'local', sessionId: 'writer', channel: 'web', projectKey }
    const remote = remoteOf(ctx)
    expect(await remote.setProjectPaused({ projectKey, paused: true })).toEqual({ updated: false })
    const { id } = await ctx.nqMemory.save({ ...identity, layer: 'long', title: 'Build', content: 'Run the local checks' })
    expect(await ctx.nqMemory.setProjectPaused('another-owner', { projectKey, paused: true })).toBe(false)
    expect(await remote.setProjectPaused({ projectKey, paused: true })).toEqual({ updated: true })
    expect(await ctx.nqMemory.forget(identity.ownerId, id)).toBe(true)
    contexts.splice(contexts.indexOf(ctx), 1)
    await ctx.fiber.dispose()

    const restored = await harness(root)
    const restoredRemote = remoteOf(restored.ctx)
    expect(await restoredRemote.list({})).toEqual({ records: [], pausedProjectKeys: [projectKey] })
    expect(restored.ctx.nqMemory.listPausedProjects('another-owner')).toEqual([])
    expect(await restoredRemote.setProjectPaused({ projectKey, paused: false })).toEqual({ updated: true })
    expect(await restoredRemote.list({})).toEqual({ records: [] })
  })

  it('finds a Chinese phrase beyond the first catalog page with archive and layer filters', async () => {
    const { ctx } = await harness()
    const remote = remoteOf(ctx)
    for (const i of Array.from({ length: 52 }, (_, i) => i)) {
      await remote.save({ id: `row-${i}`, title: `Release ${i}`, content: 'Notes', layer: 'long', recallScope: 'manual' })
    }
    await remote.save({ id: 'archived-build', title: '离线构建流程', content: '使用内网镜像验证', layer: 'long', status: 'archived', recallScope: 'manual' })
    const first = await remote.list({})
    expect(first.records).toHaveLength(50)
    expect(first.nextOffset).toBe(50)
    const rest = await remote.list({ offset: first.nextOffset! })
    expect(rest.records).toHaveLength(2)
    expect(rest.nextOffset).toBeUndefined()
    expect(rest.records.every(item => first.records.every(previous => item.id !== previous.id))).toBe(true)
    expect((await remote.list({ query: '离线构建' })).records).toEqual([])
    expect((await remote.list({ query: '离线构建', includeArchived: true, layers: ['long'] })).records.map(record => record.id)).toEqual(['archived-build'])
  })

  it('writes and forgets through real tools, then injects persisted records on reload', async () => {
    const signal = new AbortController().signal
    const first = await harness()
    const save = await executeModelToolFixture(first.ctx, {
      agent: first.agent,
      callId: ToolCallId('memory-save'),
      name: 'memory_write',
      arguments: {
        layer: 'long',
        title: 'Workspace preference',
        content: 'Use focused tests before broader typecheck.',
        tags: ['workspace', 'testing'],
        importance: 4,
      },
      signal,
    })
    expect(save.isError).toBe(false)
    expect(save.value).toMatchObject({ saved: { layer: 'long', scope: 'owner', status: 'active', expiresAt: null } })

    const rejectedSecret = await executeModelToolFixture(first.ctx, {
      agent: first.agent,
      callId: ToolCallId('memory-secret'),
      name: 'memory_write',
      arguments: {
        layer: 'long',
        title: 'Deployment credential',
        content: 'api_key: very-secret-value',
      },
      signal,
    })
    expect(rejectedSecret.isError).toBe(true)

    const injected = await first.ctx.systemPrompt.assemble({ agent: first.agent, scope: first.agent })
    const memoryContext = injected.contexts.find(context => context.name === 'nq:durable-memory')
    expect(memoryContext?.text).toContain('Workspace preference')

    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)

    const reopened = await harness(first.root)
    const found = await executeModelToolFixture(reopened.ctx, {
      agent: reopened.agent,
      callId: ToolCallId('memory-search'),
      name: 'memory_search',
      arguments: { query: 'workspace testing', limit: 5 },
      signal,
    })
    expect(found.isError).toBe(false)
    expect(JSON.stringify(found.content)).toContain('Use focused tests before broader typecheck.')
    expect(found.value).not.toBeNull()
    expect(found.value).not.toBeUndefined()
    const id = (found.value as unknown as { matches: readonly { id: string }[] }).matches[0]?.id
    expect(id).toMatch(/^mem_/)

    const reloadedContext = await reopened.ctx.systemPrompt.assemble({ agent: reopened.agent, scope: reopened.agent })
    expect(reloadedContext.contexts.find(context => context.name === 'nq:durable-memory')?.text).toContain('Workspace preference')

    const forget = await executeModelToolFixture(reopened.ctx, {
      agent: reopened.agent,
      callId: ToolCallId('memory-forget'),
      name: 'memory_forget',
      arguments: { id },
      signal,
    })
    expect(forget.isError).toBe(false)
    expect(forget.value).toEqual({ removed: true })

    const clearedContext = await reopened.ctx.systemPrompt.assemble({ agent: reopened.agent, scope: reopened.agent })
    expect(clearedContext.contexts.find(context => context.name === 'nq:durable-memory')?.text).toBe('')
  })

  async function memoryText(ctx: Context, agent: Agent): Promise<string> {
    const assembled = await ctx.systemPrompt.assemble({ agent, scope: agent })
    return assembled.contexts.find(context => context.name === 'nq:durable-memory')?.text ?? ''
  }

  async function write(ctx: Context, agent: Agent, title: string): Promise<void> {
    const saved = await executeModelToolFixture(ctx, {
      agent,
      callId: ToolCallId(`memory-save-${title}`),
      name: 'memory_write',
      arguments: { layer: 'long', title, content: `${title} content for the stable prefix check.`, tags: [] },
      signal: new AbortController().signal,
    })
    expect(saved.isError).toBe(false)
  }

  it('freezes the session snapshot so mid-session writes keep the prefix stable', async () => {
    const { ctx, agent } = await harness()
    expect(await memoryText(ctx, agent)).toBe('')
    await write(ctx, agent, 'Frozen prefix fact')
    expect(await memoryText(ctx, agent)).toBe('')

    const refreshed = await executeModelToolFixture(ctx, {
      agent,
      callId: ToolCallId('memory-refresh'),
      name: 'memory_refresh',
      arguments: {},
      signal: new AbortController().signal,
    })
    expect(refreshed.isError).toBe(false)
    expect(refreshed.value).toEqual({ refreshed: true })
    expect(await memoryText(ctx, agent)).toContain('Frozen prefix fact')
  })

  it('drops the frozen snapshot when a record is forgotten', async () => {
    const { ctx, agent } = await harness()
    await write(ctx, agent, 'Correction target')
    await executeModelToolFixture(ctx, {
      agent,
      callId: ToolCallId('memory-refresh-before-forget'),
      name: 'memory_refresh',
      arguments: {},
      signal: new AbortController().signal,
    })
    expect(await memoryText(ctx, agent)).toContain('Correction target')
    const found = await ctx.nqMemory.search({ ownerId: 'local', query: 'Correction target', limit: 1 })
    const id = found[0]?.record.id
    expect(id).toBeDefined()
    expect(await ctx.nqMemory.forget('local', id!)).toBe(true)
    expect(await memoryText(ctx, agent)).toBe('')
  })

  it('re-renders every turn when snapshotMode is turn', async () => {
    const { ctx, agent } = await harness(undefined, { snapshotMode: 'turn' })
    expect(await memoryText(ctx, agent)).toBe('')
    await write(ctx, agent, 'Immediate fact')
    expect(await memoryText(ctx, agent)).toContain('Immediate fact')
  })

  function remoteOf(ctx: Context): NqMemoryRemoteService {
    const remote = ctx.get('nqMemoryRemote') as NqMemoryRemoteService | undefined
    if (remote === undefined) throw new Error('nqMemoryRemote service is not registered')
    return remote
  }

  it('lists, saves, and forgets through the owner-scoped Remote', async () => {
    const { ctx } = await harness()
    const remote = remoteOf(ctx)
    const saved = await remote.save({ layer: 'long', title: '远程偏好', content: '回答用中文', recallScope: 'manual' })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.record.ownerId).toBe('local')
    expect(saved.record.sessionId).toBe('memory-center')

    const listed = await remote.list({ query: '中文' })
    expect(listed.records.map(record => record.id)).toEqual([saved.record.id])

    const archived = await remote.save({ id: saved.record.id, layer: 'long', title: '远程偏好', content: '回答用中文', status: 'archived', recallScope: 'manual' })
    expect(archived.ok).toBe(true)
    expect((await remote.list({})).records).toEqual([])
    const withArchived = await remote.list({ includeArchived: true })
    expect(withArchived.records.map(record => record.id)).toEqual([saved.record.id])
    expect(withArchived.records[0]?.status).toBe('archived')

    const rejected = await remote.save({ layer: 'long', title: '凭据', content: 'api_key: very-secret-value', recallScope: 'manual' })
    expect(rejected).toEqual({ ok: false, code: 'sensitive-content' })

    expect(await remote.forget({ id: saved.record.id })).toEqual({ removed: true })
    expect(await remote.forget({ id: saved.record.id })).toEqual({ removed: false })
    expect((await remote.list({ includeArchived: true })).records).toEqual([])
  })

  it('exports a complete envelope and a live-only selection', async () => {
    const { ctx } = await harness()
    const remote = remoteOf(ctx)
    // Stamp creation times in the past so one short-term record is already
    // expired at export time while the long-term records stay live.
    const base = Date.now() - 10 * 86_400_000
    const clock = vi.spyOn(Date, 'now')
    clock.mockReturnValue(base)
    const expired = await ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 's-export', layer: 'short', title: '过期的事实', content: '已过期', ttlDays: 1,
    })
    clock.mockReturnValue(base + 86_400_000)
    const live = await ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 's-export', layer: 'long', title: '在用的事实', content: '保留',
    })
    clock.mockReturnValue(base + 2 * 86_400_000)
    const archived = await ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 's-export', layer: 'long', title: '归档的事实', content: '已归档', status: 'archived',
    })
    clock.mockRestore()

    const full = await remote.export({})
    expect(full.format).toBe('nq-memory-export')
    expect(full.version).toBe(1)
    expect(full.ownerId).toBe('local')
    expect(full.exportedAt).toBeGreaterThan(0)
    expect(full.records.map(record => record.id)).toEqual([expired.id, live.id, archived.id])
    expect(full.records.map(record => record.status)).toEqual(['active', 'active', 'archived'])

    const liveOnly = await remote.export({ includeArchived: false })
    expect(liveOnly.records.map(record => record.id)).toEqual([live.id])
  })

  it('imports a backup with dedup, sensitive rejection, and per-record outcomes', async () => {
    const { ctx } = await harness()
    const remote = remoteOf(ctx)
    const existing = await ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 's-existing', layer: 'long', title: '已有事实', content: '已存在的内容',
    })
    const fresh: MemoryView = {
      id: 'mem_imported', layer: 'long', scope: 'owner', ownerId: 'other-deployment', sessionId: 's-foreign',
      sourceChannel: 'cli', title: '导入的事实', content: '来自备份的内容', tags: ['备份'], importance: 4,
      createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, accessedAt: 1_700_000_000_000,
      expiresAt: null, status: 'active',
    }
    const request: MemoryImportRequest = {
      records: [
        fresh,
        { ...fresh, id: 'mem_duplicate_body', title: '已有事实', content: '已存在的内容' },
        { ...fresh, id: existing.id, title: '另一个标题', content: '另一个内容' },
        { ...fresh, id: 'mem_sensitive', title: '凭据', content: '密码：不可保存的值' },
        { ...fresh, id: 'mem_invalid', content: '' },
        { ...fresh, id: 'mem_batch_duplicate' },
      ],
    }
    const result = await remote.import(request)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.imported).toBe(1)
    expect(result.duplicates).toBe(3)
    expect(result.rejected).toBe(2)
    expect(result.outcomes).toEqual([
      { index: 0, status: 'imported', id: 'mem_imported' },
      { index: 1, status: 'duplicate' },
      { index: 2, status: 'duplicate' },
      { index: 3, status: 'sensitive' },
      { index: 4, status: 'invalid' },
      { index: 5, status: 'duplicate' },
    ])

    const adopted = (await remote.list({ query: '备份' })).records[0]
    expect(adopted?.ownerId).toBe('local')
    expect(adopted?.sessionId).toBe('s-foreign')
    expect(adopted?.sourceChannel).toBe('cli')
    expect(adopted?.createdAt).toBe(1_700_000_000_000)

    const again = await remote.import({ records: [fresh] })
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.imported).toBe(0)
    expect(again.duplicates).toBe(1)

    const oversized = await remote.import({ records: Array.from({ length: 1_001 }, () => fresh) })
    expect(oversized).toEqual({ ok: false, code: 'invalid-input' })
  })

  it('round-trips an export into another deployment owner partition', async () => {
    const source = await harness(undefined, { defaultOwner: 'alice' })
    await source.ctx.nqMemory.save({
      ownerId: 'alice', channel: 'web', sessionId: 's-alice', layer: 'long', title: 'Alice 的偏好', content: '中文回答',
    })
    const envelope = await remoteOf(source.ctx).export({})

    const target = await harness(undefined, { defaultOwner: 'bob' })
    const result = await remoteOf(target.ctx).import({ records: envelope.records })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.imported).toBe(1)
    const listed = await remoteOf(target.ctx).list({})
    expect(listed.records).toHaveLength(1)
    expect(listed.records[0]?.ownerId).toBe('bob')
    expect(listed.records[0]?.title).toBe('Alice 的偏好')
    expect((await remoteOf(source.ctx).list({})).records).toHaveLength(1)
  })
})
