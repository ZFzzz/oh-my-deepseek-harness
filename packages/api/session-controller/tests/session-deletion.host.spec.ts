import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {} from '@deepseek-ai/dsh-agent/types'
import type {} from '@deepseek-ai/dsh-jobs/view'
import type {} from '@deepseek-ai/dsh-schedule/client'
import type {} from '@deepseek-ai/dsh-subagent'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import { createSessionTestController } from './test-remote.ts'
import type { SessionController } from '../src/index.ts'

interface Fixture {
  readonly ctx: Context
  readonly root: string
  readonly controller: SessionController
  readonly archived: Set<string>
  readonly pinned: Set<string>
  readonly workspaces: Array<{ id: string; title: string; members: Set<string>; detachSession: ReturnType<typeof vi.fn> }>
}

const fixtures: Fixture[] = []

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.ctx.fiber.dispose()
    await rm(fixture.root, { recursive: true, force: true })
  }
})

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-session-deletion-host-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  if (ctx.get('sessions') === undefined) await ctx.plugin(SessionStore)
  if (ctx.get('sessionProjections') === undefined) await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'logs'), compression: 'none' })
  await mountAgentLoopTestHarness(ctx)

  const archived = new Set<string>()
  const pinned = new Set<string>()
  const workspaces: Fixture['workspaces'] = []
  const registry = {
    list: () => workspaces.map(workspace => ({
      id: workspace.id,
      title: workspace.title,
      get sessionIds() { return [...workspace.members].map(SessionId) },
      detachSession: workspace.detachSession,
    })),
    get archivedSessionIds() { return [...archived].map(SessionId) },
    get pinnedSessionIds() { return [...pinned].map(SessionId) },
    unarchiveSession: async (id: string) => { archived.delete(id) },
    unpinSession: async (id: string) => { pinned.delete(id) },
  }
  ctx.provide('workspaceRegistry', registry as never)
  const controller = await createSessionTestController(ctx, {
    defaultModelSelection: () => ({ provider: 'fixture', model: 'fixture-model' }),
    cwd: root,
  })
  const result = { ctx, root, controller, archived, pinned, workspaces }
  fixtures.push(result)
  return result
}

async function store(
  f: Fixture,
  id: string,
  meta: Partial<Pick<SessionHeader, 'parentSession' | 'origin' | 'isSeeded'>> = {},
  events: readonly SessionEvent[] = [],
): Promise<SessionId> {
  const sessionId = SessionId(id)
  const header: SessionHeader = {
    version: SESSION_FORMAT_VERSION, id: sessionId, createdAt: 1, cwd: f.root, isSeeded: false, ...meta,
  }
  const handle = await f.ctx.sessionPersistence.create(header,
    header.isSeeded ? { inheritedEventCount: SessionLogOffset(0) } : undefined)
  if (events.length > 0) await handle.append(events)
  await handle.flush()
  await handle.close()
  return sessionId
}

describe('Session permanent-deletion Host flow', () => {
  it('rejects every item in a batch when any selected Session is blocked', async () => {
    const f = await fixture()
    const idle = await store(f, 'batch-idle')
    const held = await store(f, 'batch-held')
    f.ctx.on('workspace/session-activity', async ({ sessionId }, next) => sessionId === held
      ? [{ kind: 'job', items: [{ id: 'job-held' }] }]
      : next())
    const sessionIds = [idle, held]
    const preview = await f.controller.deletePreviewBatch({ sessionIds })
    expect(preview.previews).toMatchObject([
      { sessionId: idle, blockers: [] },
      { sessionId: held, blockers: [{ kind: 'activity' }] },
    ])
    await expect(f.controller.deleteBatch({ sessionIds })).resolves.toMatchObject({
      deletedSessionIds: [], remainingSessionIds: sessionIds, failure: { sessionId: held },
    })
    await expect(f.ctx.sessionPersistence.stat(idle)).resolves.toBeDefined()
    await expect(f.ctx.sessionPersistence.stat(held)).resolves.toBeDefined()
  })

  it('reports completed and remaining roots when cleanup fails mid-batch', async () => {
    const f = await fixture()
    const first = await store(f, 'batch-first')
    const second = await store(f, 'batch-second')
    const third = await store(f, 'batch-third')
    const members = new Set([String(second)])
    f.workspaces.push({
      id: 'batch-cleanup-workspace', title: 'Workspace', members,
      detachSession: vi.fn(async (sessionId: string) => {
        if (sessionId === String(second)) throw new Error('cleanup blocked')
        members.delete(sessionId)
      }),
    })
    await expect(f.controller.deleteBatch({ sessionIds: [first, second, third] })).resolves.toMatchObject({
      deletedSessionIds: [first], remainingSessionIds: [second, third], failure: { sessionId: second },
    })
    await expect(f.ctx.sessionPersistence.stat(first)).resolves.toBeUndefined()
    await expect(f.ctx.sessionPersistence.stat(third)).resolves.toBeDefined()
  })
  it('closes an idle Agent it owns, detaches Host references, then purges the selected Session', async () => {
    const f = await fixture()
    const id = await store(f, 'idle-owned')
    const membership = new Set([String(id)])
    const detachSession = vi.fn(async (sessionId: string) => { membership.delete(sessionId) })
    f.workspaces.push({ id: 'workspace-one', title: 'Workspace', members: membership, detachSession })
    f.archived.add(String(id))
    await expect(f.controller.resolveAgent(id)).resolves.toMatchObject({ agent: { id } })

    const preview = await f.controller.deletePreview({ sessionId: id })
    expect(preview).toMatchObject({
      selectedSessionIds: [id], archived: true, pinned: false,
      workspaceReferences: [{ sessionIds: [id] }], blockers: [],
    })
    await expect(f.controller.deleteSession({ sessionId: id })).resolves.toEqual({ deletedSessionIds: [id] })
    expect(f.ctx.agents.get(id)).toBeUndefined()
    expect(membership.has(String(id))).toBe(false)
    expect(detachSession).toHaveBeenCalledWith(id)
    expect(f.archived.has(String(id))).toBe(false)
    await expect(f.ctx.sessionPersistence.stat(id)).resolves.toBeUndefined()
  })

  it.each(['job', 'schedule', 'subagent'] as const)('blocks deletion while an active %s is associated', async (kind) => {
    const f = await fixture()
    const id = await store(f, `active-${kind}`)
    f.ctx.on('workspace/session-activity', async ({ sessionId }, next) => {
      const prior = await next()
      return sessionId === id ? [...prior, { kind, items: [{ id: `${kind}-1`, label: `${kind} task` }] }] : prior
    })
    const preview = await f.controller.deletePreview({ sessionId: id })
    expect(preview.blockers).toContainEqual({
      kind: 'activity', sessionId: id, activities: [{ kind, items: [{ id: `${kind}-1`, label: `${kind} task` }] }],
    })
    await expect(f.controller.deleteSession({ sessionId: id })).rejects.toMatchObject({
      name: 'RemoteError', code: 'session/deletion-blocked',
    })
    await expect(f.ctx.sessionPersistence.stat(id)).resolves.toBeDefined()
  })

  it('deletes only locally catalogued child Sessions with their parent', async () => {
    const f = await fixture()
    // SubagentRuntime declares workingDirectory; this fixture never opens a
    // workspace, so satisfy the inject with an inert service.
    f.ctx.provide('workingDirectory', {} as never)
    await f.ctx.plugin(SubagentRuntime)
    expect(f.ctx.subagents).toBeDefined()
    const childId = SessionId('catalogued-exclusive-child')
    const rootId = await store(f, 'catalogued-exclusive-root', {}, [{
      type: 'subagent/catalog', seq: SessionSeq(0), time: 1,
      data: { version: 0, childId, childCreatedAt: 1, mode: 'one-shot', label: 'worker' },
    }])
    await store(f, String(childId), { origin: 'subagent', parentSession: rootId })

    const preview = await f.controller.deletePreview({ sessionId: rootId })
    expect(preview).toMatchObject({ selectedSessionIds: [childId, rootId], descendantCount: 1, blockers: [] })
    const deletion = await f.controller.deleteSession({ sessionId: rootId })
    expect(deletion.deletedSessionIds.map(String).sort()).toEqual([rootId, childId].map(String).sort())
    await expect(f.ctx.sessionPersistence.stat(rootId)).resolves.toBeUndefined()
    await expect(f.ctx.sessionPersistence.stat(childId)).resolves.toBeUndefined()
  })

  it('rejects a shared fork reference and preserves both Sessions', async () => {
    const f = await fixture()
    const source = await store(f, 'referenced-source')
    const fork = await store(f, 'independent-fork', { parentSession: source, isSeeded: true })
    const preview = await f.controller.deletePreview({ sessionId: source })
    expect(preview.blockers).toContainEqual({
      kind: 'shared-reference', sourceSessionId: fork, referencedSessionId: source,
    })
    await expect(f.controller.deleteSession({ sessionId: source })).rejects.toMatchObject({
      code: 'session/deletion-blocked',
    })
    await expect(f.ctx.sessionPersistence.stat(source)).resolves.toBeDefined()
    await expect(f.ctx.sessionPersistence.stat(fork)).resolves.toBeDefined()
  })

  it('does not publish deletion or remove data when another writer owns the Session', async () => {
    const f = await fixture()
    const id = await store(f, 'foreign-writer')
    const writer = await f.ctx.sessionPersistence.open(id, 'write')
    await expect(f.controller.deleteSession({ sessionId: id })).rejects.toMatchObject({
      code: 'session/deletion-blocked',
    })
    expect(await f.ctx.sessionPersistence.listDeletionIntents()).toEqual([])
    await expect(f.ctx.sessionPersistence.stat(id)).resolves.toBeDefined()
    await writer.close()
  })

  it('keeps the admission gate closed during cleanup so a concurrent resume cannot reacquire the Session', async () => {
    const f = await fixture()
    const id = await store(f, 'resume-race')
    await f.controller.resolveAgent(id)
    const apiAgents = (f.controller as unknown as { agents: { disposeOwnedAgent: (id: SessionId) => Promise<boolean> } }).agents
    const originalDispose = apiAgents.disposeOwnedAgent.bind(apiAgents)
    const started = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const disposeOwnedAgent = vi.spyOn(apiAgents, 'disposeOwnedAgent').mockImplementation(async (sessionId) => {
      started.resolve(undefined)
      await release.promise
      return await originalDispose(sessionId)
    })

    const deletion = f.controller.deleteSession({ sessionId: id })
    await started.promise
    await expect(f.controller.resolveAgent(id)).resolves.toMatchObject({
      error: { code: 'session/deletion-busy' },
    })
    release.resolve(undefined)
    await expect(deletion).resolves.toEqual({ deletedSessionIds: [id] })
    expect(disposeOwnedAgent).toHaveBeenCalledOnce()
    expect(f.ctx.agents.get(id)).toBeUndefined()
  })

  it('retains a durable pending operation after Host reference cleanup fails, then retries it', async () => {
    const f = await fixture()
    const id = await store(f, 'host-cleanup-retry')
    const detachSession = vi.fn()
      .mockRejectedValueOnce(new Error('workspace write failed'))
      .mockResolvedValue(undefined)
    f.workspaces.push({ id: 'workspace-fails-once', title: 'Workspace', members: new Set([String(id)]), detachSession })
    const removed: string[] = []
    f.ctx.on('api-session/removed', (removedId) => { removed.push(String(removedId)) })

    await expect(f.controller.deleteSession({ sessionId: id })).rejects.toMatchObject({
      code: 'session/deletion-pending',
    })
    expect(removed).toEqual([])
    expect(await f.ctx.sessionPersistence.listDeletionIntents()).toMatchObject([
      { completed: false, sessions: [{ sessionId: id, purged: false }] },
    ])
    await expect(f.controller.deleteSession({ sessionId: id })).resolves.toEqual({ deletedSessionIds: [id] })
    await expect(f.ctx.sessionPersistence.stat(id)).resolves.toBeUndefined()
    expect(detachSession).toHaveBeenCalledTimes(2)
    expect(removed).toEqual([String(id)])
  })

  it('repeats Host cleanup when an already-purged intent is retried', async () => {
    const f = await fixture()
    const id = await store(f, 'completed-intent-retry')
    const detachSession = vi.fn()
    f.workspaces.push({ id: 'workspace-completed', title: 'Workspace', members: new Set([String(id)]), detachSession })
    await expect(f.controller.deleteSession({ sessionId: id })).resolves.toEqual({ deletedSessionIds: [id] })
    detachSession.mockClear()
    await expect(f.controller.deleteSession({ sessionId: id })).resolves.toEqual({ deletedSessionIds: [id] })
    expect(detachSession).toHaveBeenCalledWith(id)
  })
})
