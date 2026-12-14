/** The read-only repository-status route over the Host's session lookup and workspace-changes service. */
import { Context } from '@deepseek-ai/cordis'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import type { BrowserAuth } from '@deepseek-ai/dsh-client-connection/src/browser-auth.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { SessionQueryError } from '@deepseek-ai/dsh-session-query'
import type { SessionEventReadRequest } from '@deepseek-ai/dsh-session-query'
import type { WorkspaceGitStatus } from '@deepseek-ai/dsh-workspace-changes/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as sidebarFiles from '../src/index.ts'
import { GIT_STATUS_PATH, gitStatusUrl, isGitStatus } from '../src/git-status.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
  vi.restoreAllMocks()
})

const STATUS: WorkspaceGitStatus = {
  branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, changed: 3, untracked: 2,
  untrackedFiles: ['notes.txt', 'tmp/draft.md'], truncated: false,
}

/** What one fixture serves: the Session's directory, lookup and status failures, and the service's shape. */
interface FixtureOptions {
  cwd?: string | undefined
  lookupError?: Error
  status?: WorkspaceGitStatus | undefined
  statusError?: Error
  withoutStatus?: boolean
  withoutChanges?: boolean
}

async function fixture(options: FixtureOptions = {}) {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  const readEvent = vi.fn(async (_request: SessionEventReadRequest, _signal?: AbortSignal) => {
    if (options.lookupError !== undefined) throw options.lookupError
    return { session: { cwd: 'cwd' in options ? options.cwd : '/work/app' } }
  })
  ctx.provide('sessionQuery', { readEvent } as never)
  const gitStatus = vi.fn(async (_cwd: string, _signal: AbortSignal): Promise<WorkspaceGitStatus | undefined> => {
    if (options.statusError !== undefined) throw options.statusError
    return 'status' in options ? options.status : STATUS
  })
  if (options.withoutChanges !== true) {
    ctx.provide('workspaceChanges', options.withoutStatus === true
      ? { summary: vi.fn(), diff: vi.fn() }
      : { summary: vi.fn(), diff: vi.fn(), gitStatus })
  }
  const connection = new HostConnectionService(ctx, [], {} as BrowserAuth)
  await ctx.plugin(sidebarFiles)
  const handler = connection.createSharedFetchHandler('/api')
  const read = (query = '?sessionId=owner') =>
    handler.fetch(new Request(`http://localhost${GIT_STATUS_PATH}${query}`), connection.browserPeer)
  return { ctx, read, readEvent, gitStatus }
}

describe('repository status route', () => {
  it('serves the status around the Session working directory without caching', async () => {
    const { read, readEvent, gitStatus } = await fixture()
    const response = await read()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual(STATUS)
    expect(readEvent).toHaveBeenCalledWith(
      { sessionId: 'owner', seq: 0, before: 0, after: 0 }, expect.any(AbortSignal))
    expect(gitStatus).toHaveBeenCalledWith('/work/app', expect.any(AbortSignal))
  })

  it('rejects a read without a Session before any lookup', async () => {
    const { read, readEvent, gitStatus } = await fixture()
    expect((await read('')).status).toBe(400)
    expect((await read('?seq=9')).status).toBe(400)
    expect(readEvent).not.toHaveBeenCalled()
    expect(gitStatus).not.toHaveBeenCalled()
  })

  it('hides the strip for a Session without a working directory', async () => {
    const { read, gitStatus } = await fixture({ cwd: undefined })
    expect((await read()).status).toBe(404)
    expect(gitStatus).not.toHaveBeenCalled()
  })

  it('hides the strip outside a repository', async () => {
    const { read } = await fixture({ status: undefined })
    expect((await read()).status).toBe(404)
  })

  it('hides the strip when the change service serves no status read', async () => {
    const { read, readEvent } = await fixture({ withoutStatus: true })
    expect((await read()).status).toBe(404)
    expect(readEvent).not.toHaveBeenCalled()
  })

  it('registers no route at all without the change service', async () => {
    const { read, readEvent } = await fixture({ withoutChanges: true })
    const response = await read()
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('not found')
    expect(readEvent).not.toHaveBeenCalled()
  })

  it.each(['SESSION_QUERY_SESSION_NOT_FOUND', 'SESSION_QUERY_EVENT_NOT_FOUND'] as const)(
    'hides the strip when the session lookup reports %s', async (code) => {
      const { read } = await fixture({ lookupError: new SessionQueryError('missing', code) })
      expect((await read()).status).toBe(404)
    })

  it('hides the strip for a remote session-not-found and a missing directory', async () => {
    const remote = await fixture({ lookupError: Object.assign(new Error('gone'), { isDSHRemoteError: true, code: 'session/not-found' }) })
    expect((await remote.read()).status).toBe(404)
    const missing = await fixture({ lookupError: Object.assign(new Error('gone'), { code: 'ENOENT' }) })
    expect((await missing.read()).status).toBe(404)
  })

  it('reports unexpected lookup and status failures without leaking details', async () => {
    const lookup = await fixture({ lookupError: new Error('/private/host/path') })
    const failed = await lookup.read()
    expect(failed.status).toBe(500)
    expect(await failed.text()).not.toContain('/private/host/path')
    const status = await fixture({ statusError: new Error('/private/host/path') })
    const broken = await status.read()
    expect(broken.status).toBe(500)
    expect(await broken.text()).not.toContain('/private/host/path')
  })
})

describe('status validation', () => {
  it('addresses the status route relative to the document', () => {
    expect(GIT_STATUS_PATH).toBe('/api/workspace.git-status')
    expect(gitStatusUrl(SessionId('owner'))).toBe('api/workspace.git-status?sessionId=owner')
  })

  it('accepts branch, detached, and capped status records', () => {
    expect(isGitStatus(STATUS)).toBe(true)
    expect(isGitStatus({
      branch: null, upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0, untrackedFiles: [], truncated: false,
    })).toBe(true)
    expect(isGitStatus({ ...STATUS, untrackedFiles: [], truncated: true })).toBe(true)
  })

  it('refuses records with missing or malformed fields', () => {
    expect(isGitStatus(null)).toBe(false)
    expect(isGitStatus(undefined)).toBe(false)
    expect(isGitStatus([])).toBe(false)
    expect(isGitStatus('main')).toBe(false)
    expect(isGitStatus({ ...STATUS, branch: '' })).toBe(false)
    expect(isGitStatus({ ...STATUS, branch: 3 })).toBe(false)
    expect(isGitStatus({ ...STATUS, upstream: '' })).toBe(false)
    expect(isGitStatus({ ...STATUS, ahead: -1 })).toBe(false)
    expect(isGitStatus({ ...STATUS, behind: 1.5 })).toBe(false)
    expect(isGitStatus({ ...STATUS, changed: '3' })).toBe(false)
    expect(isGitStatus({ ...STATUS, untracked: Number.NaN })).toBe(false)
    expect(isGitStatus({ ...STATUS, untrackedFiles: [''] })).toBe(false)
    expect(isGitStatus({ ...STATUS, untrackedFiles: 'notes.txt' })).toBe(false)
    expect(isGitStatus({ ...STATUS, truncated: 'false' })).toBe(false)
    const { untracked: _omitted, ...rest } = STATUS
    expect(isGitStatus(rest)).toBe(false)
  })
})
