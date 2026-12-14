/**
 * Durable lifecycle of one memory record beyond the R1-R10 batches: the
 * provenance/verification/version fields, schema migration of older records,
 * candidate confirmation for duplicates and conflicts, deletion tombstones,
 * per-recall use counting, and reconciliation after a Session is deleted.
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import {
  apply as storageDomainApply, Config as storageDomainConfig,
  inject as storageDomainInject, name as storageDomainName,
} from '@deepseek-ai/dsh-storage-domain'
import {
  apply as storageJsonApply, Config as storageJsonConfig,
  inject as storageJsonInject, name as storageJsonName,
} from '@deepseek-ai/dsh-storage-json'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { apply as memoryApply, Config, inject as memoryInject, name as memoryName, NqMemoryRemoteService } from '../src/index.ts'

const PROJECT = createHash('sha256').update('/project').digest('hex')

describe('durable memory lifecycle', () => {
  const contexts: Context[] = []
  const roots: string[] = []

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  })

  /** Compose real storage and memory; Session persistence stays optional. */
  async function boot(existingRoot?: string, options: { readonly sessions?: boolean } = {}) {
    const root = existingRoot ?? await mkdtemp(join(tmpdir(), 'dsh-nq-memory-life-'))
    if (!roots.includes(root)) roots.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolExecutor)
    await ctx.plugin(Storage)
    await ctx.plugin({ name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root })
    await ctx.plugin({
      name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig,
    }, { backend: 'json' })
    if (options.sessions === true) {
      await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
    }
    await ctx.plugin({ name: memoryName, inject: memoryInject, apply: memoryApply, Config }, {
      automationLockPath: join(root, '.automation-owner'),
    })
    return { ctx, root }
  }

  function remoteOf(ctx: Context): NqMemoryRemoteService {
    const remote = ctx.get('nqMemoryRemote') as NqMemoryRemoteService | undefined
    if (remote === undefined) throw new Error('nqMemoryRemote service is not registered')
    return remote
  }

  const identity = { ownerId: 'local', channel: 'web', sessionId: 'writer', projectKey: PROJECT }

  it('persists provenance, verification time, content version, and use count across restart', async () => {
    const first = await boot()
    const saved = await first.ctx.nqMemory.save({
      ...identity, layer: 'long', title: 'Build command', content: 'Run pnpm run build before releasing.',
      extractor: 'fixture/extractor', confidence: 0.82, sourceRevision: 7, sourceSeqFrom: 0, sourceSeqTo: 7,
    })
    expect(saved).toMatchObject({
      extractor: 'fixture/extractor', confidence: 0.82, sourceRevision: 7, sourceSeqFrom: 0, sourceSeqTo: 7,
      contentVersion: 1, sessionId: 'writer', projectKey: PROJECT,
    })
    expect(saved.lastVerifiedAt).toBeGreaterThan(0)
    expect(saved.useCount).toBeUndefined()

    const rewritten = await first.ctx.nqMemory.save({
      ...identity, id: saved.id, layer: 'long', title: 'Build command', content: 'Run pnpm run build --filter before releasing.',
    })
    expect(rewritten.contentVersion).toBe(2)
    expect(rewritten.extractor).toBe('fixture/extractor')
    expect(rewritten.confidence).toBe(0.82)
    const reverified = await first.ctx.nqMemory.save({
      ...identity, id: saved.id, layer: 'long', title: 'Build command', content: 'Run pnpm run build --filter before releasing.',
    })
    expect(reverified.contentVersion).toBe(2)

    contexts.splice(contexts.indexOf(first.ctx), 1)
    await first.ctx.fiber.dispose()

    const restored = await boot(first.root)
    const [reloaded] = await restored.ctx.nqMemory.listAll('local')
    expect(reloaded).toMatchObject({
      id: saved.id, contentVersion: 2, confidence: 0.82, extractor: 'fixture/extractor',
      sourceRevision: 7, sourceSeqFrom: 0, sourceSeqTo: 7, sessionId: 'writer', projectKey: PROJECT,
      content: 'Run pnpm run build --filter before releasing.',
    })
    expect(reloaded?.lastVerifiedAt).toBeGreaterThanOrEqual(saved.lastVerifiedAt ?? 0)
  })

  it('reads a version 1 record after the schema gained optional fields, then upgrades it in place', async () => {
    const first = await boot()
    const legacy = {
      id: 'mem_legacy', layer: 'long', scope: 'owner', ownerId: 'local', projectKey: PROJECT,
      sessionId: 'legacy-writer', sourceChannel: 'cli', title: 'Legacy fact',
      content: 'Recorded before provenance existed.', tags: ['project'], importance: 4,
      createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, accessedAt: 1_700_000_000_000,
      expiresAt: null, status: 'active',
    }
    const recordsDir = join(first.root, 'nq_memory', 'records')
    await mkdir(recordsDir, { recursive: true })
    await writeFile(join(recordsDir, 'mem_legacy.json'), `${JSON.stringify({ version: 1, record: legacy }, null, 2)}\n`)

    const reopened = await boot(first.root)
    expect(await reopened.ctx.nqMemory.search({ ownerId: 'local', query: 'legacy fact', limit: 5 }))
      .toMatchObject([{ record: { id: 'mem_legacy', title: 'Legacy fact' } }])
    const [stored] = await reopened.ctx.nqMemory.listAll('local')
    expect(stored).toMatchObject({ id: 'mem_legacy', content: 'Recorded before provenance existed.' })
    expect(stored?.contentVersion).toBeUndefined()

    await reopened.ctx.nqMemory.save({
      ownerId: 'local', channel: 'cli', sessionId: 'legacy-writer', id: 'mem_legacy',
      layer: 'long', title: 'Legacy fact', content: 'Recorded before provenance existed.',
    })
    const document = JSON.parse(await readFile(join(recordsDir, 'mem_legacy.json'), 'utf8')) as {
      version: number
      record: { contentVersion?: number; lastVerifiedAt?: number }
    }
    expect(document.version).toBe(2)
    expect(document.record.contentVersion).toBe(2)
    expect(document.record.lastVerifiedAt).toBeGreaterThan(1_700_000_000_000)
  })

  it('confirms a duplicate candidate without storing a second record', async () => {
    const { ctx } = await boot()
    const stored = await ctx.nqMemory.save({
      ...identity, layer: 'long', title: 'Test runner', content: 'Use the fast unit-test profile.',
    })
    const candidate = {
      ...identity, id: 'candidate-duplicate', sourceRevision: 2, sourceSeq: 9, extractor: 'fixture/model',
      title: 'Test runner', content: 'use the fast unit-test profile', tags: ['testing'], confidence: 0.7,
    }
    expect(await ctx.nqMemory.enqueueCandidate(candidate)).toBe(true)
    expect(await ctx.nqMemory.listCandidates('local')).toMatchObject([
      { id: 'candidate-duplicate', relation: 'duplicate', relatedRecordId: stored.id },
    ])
    const verifiedBefore = (await ctx.nqMemory.listAll('local'))[0]?.lastVerifiedAt
    const decided = await ctx.nqMemory.decideCandidate('local', candidate.id, 'confirm')
    expect(decided?.id).toBe(stored.id)
    const all = await ctx.nqMemory.listAll('local')
    expect(all).toHaveLength(1)
    expect(all[0]?.contentVersion).toBe(1)
    expect(all[0]?.lastVerifiedAt).toBeGreaterThanOrEqual(verifiedBefore ?? 0)
    expect(await ctx.nqMemory.listCandidates('local')).toEqual([])
  })

  it('confirms a conflicting candidate by replacing the stored record and keeping both', async () => {
    const { ctx } = await boot()
    const stored = await ctx.nqMemory.save({
      ...identity, layer: 'long', title: 'Test runner', content: 'Use the fast unit-test profile.',
    })
    const candidate = {
      ...identity, id: 'candidate-conflict', sourceRevision: 4, sourceSeq: 12, extractor: 'fixture/model',
      title: 'Test runner', content: 'Use the nightly integration profile.', tags: ['testing'], confidence: 0.8,
    }
    expect(await ctx.nqMemory.enqueueCandidate(candidate)).toBe(true)
    expect(await ctx.nqMemory.listCandidates('local')).toMatchObject([
      { id: 'candidate-conflict', relation: 'conflict', relatedRecordId: stored.id },
    ])
    const replacement = await ctx.nqMemory.decideCandidate('local', candidate.id, 'confirm')
    expect(replacement).toMatchObject({
      content: 'Use the nightly integration profile.', supersedes: [stored.id], confidence: 0.8,
      extractor: 'fixture/model', sourceRevision: 4, sourceSeqFrom: 0, sourceSeqTo: 12, contentVersion: 1,
    })
    // Recall follows the replacement; review still sees the replaced record.
    expect((await ctx.nqMemory.search({ ownerId: 'local', query: 'test profile', limit: 10 })).map(match => match.record.id))
      .toEqual([replacement?.id])
    const audit = await ctx.nqMemory.search({ ownerId: 'local', query: 'test profile', limit: 10, includeSuperseded: true })
    expect(audit.map(match => match.record.id).sort()).toEqual([stored.id, replacement?.id].sort())
    expect(audit.find(match => match.record.id === stored.id)?.record).toMatchObject({
      content: 'Use the fast unit-test profile.', supersededBy: replacement?.id,
    })
    expect((await remoteOf(ctx).list({ query: 'test profile' })).records).toHaveLength(2)
  })

  it('keeps a forgotten fact from being confirmed as a candidate', async () => {
    const { ctx } = await boot()
    const stored = await ctx.nqMemory.save({
      ...identity, layer: 'long', title: 'Deploy window', content: 'Ship after 22:00 local time.',
    })
    expect(await ctx.nqMemory.forget('local', stored.id)).toBe(true)
    expect(await ctx.nqMemory.enqueueCandidate({
      ...identity, id: 'candidate-after-forget', sourceRevision: 5, sourceSeq: 20, extractor: 'fixture/model',
      title: stored.title, content: stored.content, tags: [], confidence: 0.9,
    })).toBe(false)
    expect(await ctx.nqMemory.search({ ownerId: 'local', query: 'ship deploy', limit: 10 })).toEqual([])
  })

  it('counts one automatic recall per completed request', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-nq-memory-recall-'))
    roots.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(Storage)
    await ctx.plugin({ name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root })
    await ctx.plugin({
      name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig,
    }, { backend: 'json' })
    const requests: GenerateOptions[] = []
    class CaptureAdapter extends LlmAdapter {
      override resolveModel(provider: string, model: string) {
        return Promise.resolve({ provider, id: model, name: model })
      }
      async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
        requests.push(request)
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new CaptureAdapter()))
    await ctx.plugin({ name: memoryName, inject: memoryInject, apply: memoryApply, Config }, {
      snapshotMode: 'project', contextRecords: 6, contextMaxChars: 3_600, automationLockPath: join(root, '.automation-owner'),
    })
    const loop = await mountAgentLoopTestHarness(ctx)
    const options = { provider: 'fixture', model: 'fixture' }
    const writer = await loop.create(SessionId('recall-writer'), options, { cwd: root })
    expect((await executeModelToolFixture(ctx, {
      agent: writer, callId: ToolCallId('write'), name: 'memory_write',
      arguments: { id: 'recall-fact', layer: 'long', title: '缓存构建约定', content: '编译时使用离线镜像' },
      signal: new AbortController().signal,
    })).isError).toBe(false)
    const remote = remoteOf(ctx)
    const recalled = async () => {
      const loop2 = await loop.create(SessionId(`recall-${requests.length}`), options, { cwd: root })
      loop2.followup(createUserMessage({ content: [{ type: 'text', text: '缓存构建怎么做？' }], source: { kind: 'user' } }))
      await loop2.whenIdle()
    }
    await recalled()
    await vi.waitFor(async () => {
      const fact = (await remote.list({})).records.find(item => item.id === 'recall-fact')
      expect(fact?.useCount).toBe(1)
      expect(fact?.accessedAt).toBeGreaterThan(fact?.createdAt ?? Infinity)
    }, { timeout: 5_000 })
    await recalled()
    await vi.waitFor(async () => {
      expect((await remote.list({})).records.find(item => item.id === 'recall-fact')?.useCount).toBe(2)
    }, { timeout: 5_000 })
  })

  it('forgets memory of a permanently deleted Session and keeps a closed one', async () => {
    const { ctx, root } = await boot(undefined, { sessions: true })
    const deleted = await ctx.sessionPersistence.create({
      version: SESSION_FORMAT_VERSION, id: SessionId('deleted-source'), createdAt: 1, cwd: root, isSeeded: false,
    })
    // A fresh Session materializes on flush; deletion addresses stored logs only.
    await deleted.flush()
    await deleted.close()
    const closed = await ctx.sessionPersistence.create({
      version: SESSION_FORMAT_VERSION, id: SessionId('closed-source'), createdAt: 1, cwd: root, isSeeded: false,
    })
    await closed.flush()
    await closed.close()
    const doomed = await ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 'deleted-source', layer: 'long',
      title: 'Soon forgotten', content: 'This fact belongs to a deleted conversation.',
    })
    await ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 'closed-source', layer: 'long',
      title: 'Still retained', content: 'Closing a conversation keeps its memory.',
    })
    // Closing is not deletion: nothing is forgotten yet.
    expect(await ctx.nqMemory.reconcileDeletedSources('local')).toEqual([])

    const intent = await ctx.sessionPersistence.beginDeletion([SessionId('deleted-source')])
    await ctx.sessionPersistence.purgeDeletion(intent.id)
    expect(await ctx.nqMemory.reconcileDeletedSources('local')).toEqual(['deleted-source'])
    expect(await ctx.nqMemory.search({ ownerId: 'local', query: 'belongs', limit: 10 })).toEqual([])
    expect((await ctx.nqMemory.search({ ownerId: 'local', query: 'closing', limit: 10 })).map(match => match.record.title))
      .toEqual(['Still retained'])
    // The deleted source stays tombstoned, so extraction cannot bring the fact back.
    expect(await ctx.nqMemory.enqueueCandidate({
      ownerId: 'local', channel: 'web', sessionId: 'deleted-source', id: 'candidate-from-deleted',
      sourceRevision: 1, sourceSeq: 3, extractor: 'fixture/model', title: doomed.title, content: doomed.content,
      tags: [], confidence: 0.8,
    })).toBe(false)
  })
})
