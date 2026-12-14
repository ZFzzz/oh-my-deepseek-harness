/** Durable, root-wide journal for explicitly selected permanent Session deletions. */

import { createHash, randomUUID } from 'node:crypto'
import { open, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { SessionId } from '@deepseek-ai/dsh-session'
import { SessionDeletionIntentId, type SessionDeletionIntent } from '@deepseek-ai/dsh-session-persistence'
import { SessionDeletionJournalCorruptionError } from '@deepseek-ai/dsh-session-persistence'
import { SessionWriteLease } from './lease.ts'

const JOURNAL_FILENAME = '.session-deletions.json'
const JOURNAL_LOCK_DIRECTORY = '.session-deletion-journal-lock'
const JOURNAL_VERSION = 1

interface StoredSession {
  readonly sessionId: ReturnType<typeof SessionId>
  readonly cwd?: string
  readonly purged: boolean
}

interface StoredIntent {
  readonly id: string
  readonly sessions: readonly StoredSession[]
  readonly completed: boolean
}

interface JournalValue {
  readonly version: 1
  readonly intents: readonly StoredIntent[]
}

interface BeginSession {
  readonly sessionId: ReturnType<typeof SessionId>
  readonly cwd?: string
}

/** Store and serialize durable deletion intents for one configured Session root. */
export class SessionDeletionJournal {
  private readonly path: string
  private cachedValue: JournalValue | undefined
  private cachedRevision: string | undefined

  /** @param root - configured Session-persistence root. */
  constructor(private readonly root: string) {
    this.path = join(root, JOURNAL_FILENAME)
  }

  /**
   * Read a snapshot. Atomic replacement means concurrent readers see one complete version.
   * @returns current pending and completed intents.
   */
  async list(): Promise<readonly SessionDeletionIntent[]> {
    return (await this.readValue()).intents.map(toPublicIntent)
  }

  /** Find the durable state that blocks one session id. */
  async getForSession(sessionId: ReturnType<typeof SessionId>): Promise<SessionDeletionIntent | undefined> {
    const intent = (await this.readValue()).intents.find(candidate =>
      candidate.sessions.some(session => session.sessionId === sessionId))
    return intent === undefined ? undefined : toPublicIntent(intent)
  }

  /** Return pending cleanup paths for one intent; completed intents have no retained paths. */
  async pendingSessions(id: string): Promise<readonly BeginSession[] | undefined> {
    const intent = (await this.readValue()).intents.find(candidate => candidate.id === id)
    if (intent === undefined) return undefined
    return intent.sessions.flatMap(session => session.purged ? [] : [{
      sessionId: session.sessionId,
      ...session.cwd === undefined ? {} : { cwd: session.cwd },
    }])
  }

  /** Serialize retries for one intent before they inspect pending members. */
  async acquirePurgeLease(id: string): Promise<SessionWriteLease> {
    const safeId = createHash('sha256').update(id).digest('hex')
    return SessionWriteLease.acquire(
      join(this.root, '.session-deletion-purge-locks', safeId),
      SessionId(`purge-${safeId}`),
    )
  }

  /**
   * Add one exact selected set, refusing overlap and reusing an exact prior intent.
   * @param sessions - selected ids and their authoritative stored cwd values.
   * @returns the durable intent.
   */
  async begin(sessions: readonly BeginSession[]): Promise<SessionDeletionIntent> {
    const sessionIds = sessions.map(session => session.sessionId)
    if (sessionIds.length === 0 || new Set(sessionIds).size !== sessionIds.length) {
      throw new TypeError('a deletion intent requires a non-empty set of unique session ids')
    }
    const ordered = [...sessions].sort((left, right) => String(left.sessionId).localeCompare(String(right.sessionId)))
    return this.transact((current) => {
      const selected = new Set(ordered.map(session => String(session.sessionId)))
      const containing = current.intents.filter(intent => intent.sessions.some(session => selected.has(String(session.sessionId))))
      if (containing.length > 0) {
        const only = containing[0]
        if (containing.length === 1 && only !== undefined && sameIds(only.sessions, ordered)) {
          return { next: current, result: toPublicIntent(only) }
        }
        throw new Error('a selected session already belongs to another permanent-deletion intent')
      }
      const intent: StoredIntent = {
        id: randomUUID(), sessions: ordered.map(session => ({ ...session, purged: false })), completed: false,
      }
      const next: JournalValue = { version: JOURNAL_VERSION, intents: [...current.intents, intent] }
      return { next, result: toPublicIntent(intent) }
    })
  }

  /**
   * Mark an intent complete after every corresponding directory has been removed.
   * @param id - intent identity.
   * @returns the updated intent.
   */
  async markPurged(id: string, sessionId: ReturnType<typeof SessionId>): Promise<SessionDeletionIntent> {
    return this.transact((current) => {
      const existing = current.intents.find(intent => intent.id === id)
      if (existing === undefined) throw new Error(`permanent-deletion intent "${id}" does not exist`)
      const target = existing.sessions.find(session => session.sessionId === sessionId)
      if (target === undefined) throw new Error(`session "${sessionId}" does not belong to deletion intent "${id}"`)
      if (target.purged) return { next: current, result: toPublicIntent(existing) }
      const sessions = existing.sessions.map(session => session.sessionId === sessionId
        ? { sessionId, purged: true }
        : session)
      const updated: StoredIntent = { id: existing.id, sessions, completed: sessions.every(session => session.purged) }
      const next: JournalValue = {
        version: JOURNAL_VERSION,
        intents: current.intents.map(intent => intent.id === id ? updated : intent),
      }
      return { next, result: toPublicIntent(updated) }
    })
  }

  /**
   * Serialize a whole journal update across processes with a stable root-level kernel lock.
   * @param update - synchronous validated state transition.
   * @returns the transition result after its replacement is durable.
   */
  private async transact<T>(
    update: (current: JournalValue) => { readonly next: JournalValue; readonly result: T },
  ): Promise<T> {
    const lease = await SessionWriteLease.acquire(
      join(this.root, JOURNAL_LOCK_DIRECTORY), SessionId('session-deletion-journal'),
    )
    try {
      const current = await this.readValue()
      const { next, result } = update(current)
      if (next !== current) await writeAtomic(this.path, JSON.stringify(next))
      return result
    } finally {
      await lease.release()
    }
  }

  /** Read and validate the durable file, refusing corrupted state instead of exposing deleted logs. */
  private async readValue(): Promise<JournalValue> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const before = await this.journalRevision()
      if (before === undefined) {
        this.cachedValue = { version: JOURNAL_VERSION, intents: [] }
        this.cachedRevision = undefined
        return this.cachedValue
      }
      if (this.cachedValue !== undefined && before === this.cachedRevision) return this.cachedValue
      let text: string
      try {
        text = await readFile(this.path, 'utf8')
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      const after = await this.journalRevision()
      if (after !== before) continue
      try {
        const value: unknown = JSON.parse(text)
        if (!isJournalValue(value)) throw new TypeError('unexpected deletion-journal fields')
        this.cachedValue = value
        this.cachedRevision = after
        return this.cachedValue
      } catch (error: unknown) {
        throw new SessionDeletionJournalCorruptionError(this.path, {
          cause: error instanceof Error ? error : new Error(String(error)),
        })
      }
    }
    throw new Error(`session deletion journal changed repeatedly while being read: "${this.path}"`)
  }

  /** Identity token for atomic journal replacement; avoids reparsing history on every lookup. */
  private async journalRevision(): Promise<string | undefined> {
    try {
      const identity = await stat(this.path, { bigint: true })
      return [identity.dev, identity.ino, identity.size, identity.mtimeNs, identity.ctimeNs].join(':')
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
}

/** Persist a directory-entry change on POSIX; Windows rename is write-through through libuv. */
export async function syncDirectory(path: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await open(path, 'r')
  try { await handle.sync() }
  finally { await handle.close() }
}

/** Publish journal bytes with the storage-json durability protocol. */
async function writeAtomic(path: string, data: string): Promise<void> {
  const tmp = join(dirname(path), `.session-deletions.${randomUUID()}.tmp`)
  try {
    const handle = await open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(data, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(tmp, path)
    await syncDirectory(dirname(path))
  } catch (error: unknown) {
    try {
      await rm(tmp, { force: true })
    } catch (cleanupError: unknown) {
      throw new AggregateError([error, cleanupError], `deletion journal publish and temporary cleanup failed for "${path}"`)
    }
    throw error
  }
}

/** Check the on-disk JSON vocabulary before using any id or path. */
function isJournalValue(value: unknown): value is JournalValue {
  if (!isRecord(value) || value.version !== JOURNAL_VERSION || !Array.isArray(value.intents)) return false
  const intentIds = new Set<string>()
  const sessionOwners = new Set<string>()
  for (const rawIntent of value.intents) {
    if (!isRecord(rawIntent) || typeof rawIntent.id !== 'string' || rawIntent.id.length === 0
      || intentIds.has(rawIntent.id) || typeof rawIntent.completed !== 'boolean' || !Array.isArray(rawIntent.sessions)) return false
    intentIds.add(rawIntent.id)
    if (rawIntent.sessions.length === 0) return false
    const local = new Set<string>()
    for (const rawSession of rawIntent.sessions) {
      if (!isRecord(rawSession) || typeof rawSession.sessionId !== 'string' || rawSession.sessionId.length === 0) return false
      const sessionId = rawSession.sessionId
      if (typeof rawSession.purged !== 'boolean') return false
      if (local.has(sessionId) || sessionOwners.has(sessionId)) return false
      local.add(sessionId)
      sessionOwners.add(sessionId)
      if (rawSession.cwd !== undefined && typeof rawSession.cwd !== 'string') return false
      if ((rawIntent.completed || rawSession.purged) && rawSession.cwd !== undefined) return false
      if (Object.keys(rawSession).some(key => key !== 'sessionId' && key !== 'cwd' && key !== 'purged')) return false
    }
    if (rawIntent.completed !== rawIntent.sessions.every((session: unknown) => isRecord(session) && session.purged === true)) return false
    if (Object.keys(rawIntent).some(key => key !== 'id' && key !== 'sessions' && key !== 'completed')) return false
  }
  return Object.keys(value).every(key => key === 'version' || key === 'intents')
}

/** Narrow parsed JSON objects without accepting arrays. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Compare a prior operation's exact selected ids with a new request. */
function sameIds(left: readonly StoredSession[], right: readonly BeginSession[]): boolean {
  return left.length === right.length && left.every((session, index) => sameSession(session, right.at(index)))
}

/** Compare one stored record with its positional request entry, when present. */
function sameSession(left: StoredSession, right: BeginSession | undefined): boolean {
  return right !== undefined && left.sessionId === right.sessionId && left.cwd === right.cwd
}

/** Expose only ids and lifecycle state; cwd remains an internal cleanup detail. */
function toPublicIntent(intent: StoredIntent): SessionDeletionIntent {
  return {
    id: SessionDeletionIntentId(intent.id),
    sessions: intent.sessions.map(({ sessionId, purged }) => ({ sessionId, purged })),
    completed: intent.completed,
  }
}
