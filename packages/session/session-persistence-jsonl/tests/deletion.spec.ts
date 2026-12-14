/** Permanent-deletion journal, exclusion, and restart behavior for JSONL storage. */

import { Context } from '@deepseek-ai/cordis'
import SessionStore, { SESSION_FORMAT_VERSION, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import {
  SessionAlreadyOwnedError,
  SessionDeletionIntentId,
  SessionDeletionJournalCorruptionError,
  SessionPersistenceDeletionError,
} from '@deepseek-ai/dsh-session-persistence'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectDir, sessionDir } from '../src/format.ts'

const injectedFailures = vi.hoisted(() => ({
  removePath: undefined as string | undefined,
  removeRemaining: 0,
  renameRemaining: 0,
  gatePath: undefined as string | undefined,
  gateStarted: undefined as (() => void) | undefined,
  gateWait: undefined as Promise<void> | undefined,
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rm: (async (...args: Parameters<typeof actual.rm>) => {
      const path = String(args[0])
      if (path === injectedFailures.gatePath && injectedFailures.gateWait !== undefined) {
        injectedFailures.gateStarted?.()
        await injectedFailures.gateWait
      }
      if (path === injectedFailures.removePath && injectedFailures.removeRemaining > 0) {
        injectedFailures.removeRemaining -= 1
        await actual.rm(...args)
        throw new Error('injected directory durability failure after removal')
      }
      return actual.rm(...args)
    }),
    rename: (async (...args: Parameters<typeof actual.rename>) => {
      if (injectedFailures.renameRemaining > 0) {
        injectedFailures.renameRemaining -= 1
        throw new Error('injected deletion journal publish failure')
      }
      return actual.rename(...args)
    }),
  }
})

interface Mounted {
  readonly ctx: Context
  readonly dispose: () => Promise<void>
}

const roots: string[] = []
const outsidePaths: string[] = []
const contexts: Context[] = []

async function mount(root: string): Promise<Mounted> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  const fiber = await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  return { ctx, dispose: () => fiber.dispose() }
}

async function freshRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-deletion-'))
  roots.push(root)
  return root
}

async function persist(ctx: Context, id: string, cwd = '/work'): Promise<void> {
  const handle = await ctx.sessionPersistence.create({
    version: SESSION_FORMAT_VERSION,
    id: SessionId(id),
    createdAt: 1,
    cwd,
    isSeeded: false,
  })
  await handle.append([{ type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 } }])
  await handle.close()
}

afterEach(async () => {
  injectedFailures.removePath = undefined
  injectedFailures.removeRemaining = 0
  injectedFailures.renameRemaining = 0
  injectedFailures.gatePath = undefined
  injectedFailures.gateStarted = undefined
  injectedFailures.gateWait = undefined
  const settled = await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  for (const path of outsidePaths.splice(0)) await rm(path, { force: true })
  const failures: unknown[] = []
  for (const result of settled) if (result.status === 'rejected') failures.push(result.reason)
  if (failures.length > 0) throw new AggregateError(failures, 'permanent-deletion fixture cleanup failed')
})

describe('JSONL permanent Session deletion', () => {
  it('purges only the selected session directory and keeps a completed tombstone across restart', async () => {
    const root = await freshRoot()
    const first = await mount(root)
    await persist(first.ctx, 'delete-me')
    await persist(first.ctx, 'keep-me')
    const targetDirectory = sessionDir(root, '/work', SessionId('delete-me'))
    const retainedDirectory = sessionDir(root, '/work', SessionId('keep-me'))
    const retainedFile = join(projectDir(root, '/work'), 'unrelated.txt')
    await writeFile(retainedFile, 'preserve')

    const intent = await first.ctx.sessionPersistence.beginDeletion([SessionId('delete-me')])
    await expect(first.ctx.sessionPersistence.beginDeletion([SessionId('delete-me')])).resolves.toEqual(intent)
    expect(intent.sessions).toEqual([{ sessionId: SessionId('delete-me'), purged: false }])
    expect((await first.ctx.sessionPersistence.list()).map(snapshot => snapshot.header.id)).toEqual([SessionId('keep-me')])
    await expect(first.ctx.sessionPersistence.open(SessionId('delete-me'), 'read'))
      .rejects.toBeInstanceOf(SessionPersistenceDeletionError)
    await first.ctx.sessionPersistence.purgeDeletion(intent.id)

    await expect(stat(targetDirectory)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await stat(retainedDirectory)).isDirectory()).toBe(true)
    await expect(readFile(retainedFile, 'utf8')).resolves.toBe('preserve')
    await expect(first.ctx.sessionPersistence.stat(SessionId('delete-me'))).resolves.toBeUndefined()
    expect(await first.ctx.sessionPersistence.listDeletionIntents()).toMatchObject([
      { id: intent.id, completed: true, sessions: [{ sessionId: SessionId('delete-me'), purged: true }] },
    ])
    await first.dispose()

    const restarted = await mount(root)
    expect((await restarted.ctx.sessionPersistence.list()).map(snapshot => snapshot.header.id)).toEqual([SessionId('keep-me')])
    await expect(restarted.ctx.sessionPersistence.open(SessionId('delete-me'), 'read'))
      .rejects.toBeInstanceOf(SessionPersistenceDeletionError)
    await expect(restarted.ctx.sessionPersistence.create({
      version: SESSION_FORMAT_VERSION, id: SessionId('delete-me'), createdAt: 2, cwd: '/work', isSeeded: false,
    })).rejects.toBeInstanceOf(SessionPersistenceDeletionError)
  })

  it('does not publish an intent while a write handle owns the session', async () => {
    const root = await freshRoot()
    const { ctx } = await mount(root)
    await persist(ctx, 'owned')
    const writer = await ctx.sessionPersistence.open(SessionId('owned'), 'write')
    await expect(ctx.sessionPersistence.beginDeletion([SessionId('owned')]))
      .rejects.toBeInstanceOf(SessionAlreadyOwnedError)
    expect(await ctx.sessionPersistence.listDeletionIntents()).toEqual([])
    expect((await ctx.sessionPersistence.list()).map(snapshot => snapshot.header.id)).toContain(SessionId('owned'))
    await writer.close()
  })

  it('blocks a retained reader after the durable intent is published', async () => {
    const root = await freshRoot()
    const { ctx } = await mount(root)
    await persist(ctx, 'reader')
    const reader = await ctx.sessionPersistence.open(SessionId('reader'), 'read')
    await ctx.sessionPersistence.beginDeletion([SessionId('reader')])
    await expect(reader.read()).rejects.toBeInstanceOf(SessionPersistenceDeletionError)
    await reader.close()
  })

  it('records only physically purged members and resumes a partial removal across restart', async () => {
    const root = await freshRoot()
    const first = await mount(root)
    await persist(first.ctx, 'retry-first')
    await persist(first.ctx, 'retry-second')
    const firstDirectory = sessionDir(root, '/work', SessionId('retry-first'))
    const secondDirectory = sessionDir(root, '/work', SessionId('retry-second'))
    const intent = await first.ctx.sessionPersistence.beginDeletion([
      SessionId('retry-first'), SessionId('retry-second'),
    ])
    injectedFailures.removePath = secondDirectory
    injectedFailures.removeRemaining = 1
    await expect(first.ctx.sessionPersistence.purgeDeletion(intent.id))
      .rejects.toThrow('injected directory durability failure after removal')
    expect((await first.ctx.sessionPersistence.listDeletionIntents())[0]).toMatchObject({
      id: intent.id,
      completed: false,
      sessions: [
        { sessionId: SessionId('retry-first'), purged: true },
        { sessionId: SessionId('retry-second'), purged: false },
      ],
    })
    await expect(stat(firstDirectory)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(secondDirectory)).rejects.toMatchObject({ code: 'ENOENT' })
    for (const id of ['retry-first', 'retry-second']) {
      await expect(first.ctx.sessionPersistence.open(SessionId(id), 'read'))
        .rejects.toBeInstanceOf(SessionPersistenceDeletionError)
    }
    await first.dispose()

    const restarted = await mount(root)
    expect((await restarted.ctx.sessionPersistence.list()).map(snapshot => snapshot.header.id))
      .not.toEqual(expect.arrayContaining([SessionId('retry-first'), SessionId('retry-second')]))
    await expect(restarted.ctx.sessionPersistence.purgeDeletion(intent.id)).resolves.toBeUndefined()
    expect((await restarted.ctx.sessionPersistence.listDeletionIntents())[0]).toMatchObject({ id: intent.id, completed: true })
    for (const id of ['retry-first', 'retry-second']) {
      await expect(restarted.ctx.sessionPersistence.open(SessionId(id), 'read'))
        .rejects.toBeInstanceOf(SessionPersistenceDeletionError)
    }
  })

  it('retries when removal succeeded but publishing the purged marker failed', async () => {
    const root = await freshRoot()
    const first = await mount(root)
    await persist(first.ctx, 'marker-retry')
    const directory = sessionDir(root, '/work', SessionId('marker-retry'))
    const intent = await first.ctx.sessionPersistence.beginDeletion([SessionId('marker-retry')])
    injectedFailures.renameRemaining = 1

    await expect(first.ctx.sessionPersistence.purgeDeletion(intent.id))
      .rejects.toThrow('injected deletion journal publish failure')
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await first.ctx.sessionPersistence.listDeletionIntents())[0]).toMatchObject({
      id: intent.id, completed: false, sessions: [{ sessionId: SessionId('marker-retry'), purged: false }],
    })
    await first.dispose()

    const restarted = await mount(root)
    await restarted.ctx.sessionPersistence.purgeDeletion(intent.id)
    expect((await restarted.ctx.sessionPersistence.listDeletionIntents())[0]).toMatchObject({
      id: intent.id, completed: true, sessions: [{ sessionId: SessionId('marker-retry'), purged: true }],
    })
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('serializes concurrent retries before they can recreate a completed session directory', async () => {
    const root = await freshRoot()
    const { ctx } = await mount(root)
    await persist(ctx, 'parallel-purge')
    const directory = sessionDir(root, '/work', SessionId('parallel-purge'))
    const intent = await ctx.sessionPersistence.beginDeletion([SessionId('parallel-purge')])
    let startGate!: () => void
    let finishGate!: () => void
    const started = new Promise<void>((resolve) => { startGate = resolve })
    const gate = new Promise<void>((resolve) => { finishGate = resolve })
    injectedFailures.gatePath = directory
    injectedFailures.gateStarted = startGate
    injectedFailures.gateWait = gate

    const firstPurge = ctx.sessionPersistence.purgeDeletion(intent.id)
    await started
    await expect(ctx.sessionPersistence.purgeDeletion(intent.id)).rejects.toBeInstanceOf(SessionAlreadyOwnedError)
    finishGate()
    await firstPurge
    injectedFailures.gatePath = undefined
    injectedFailures.gateWait = undefined
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('fails closed on an unknown journal field without touching paths from that file', async () => {
    const root = await freshRoot()
    const { ctx } = await mount(root)
    const outside = join(root, '..', `${root.split('/').at(-1)}-outside-sentinel`)
    outsidePaths.push(outside)
    await writeFile(outside, 'keep')
    await writeFile(join(root, '.session-deletions.json'), JSON.stringify({
      version: 1,
      intents: [{ id: 'tampered', completed: false, sessions: [{ sessionId: '../outside', cwd: '/', path: outside }] }],
    }))
    await expect(ctx.sessionPersistence.list()).rejects.toBeInstanceOf(SessionDeletionJournalCorruptionError)
    await expect(ctx.sessionPersistence.purgeDeletion(SessionDeletionIntentId('tampered')))
      .rejects.toBeInstanceOf(SessionDeletionJournalCorruptionError)
    await expect(readFile(outside, 'utf8')).resolves.toBe('keep')
    await rm(outside, { force: true })
  })
})
