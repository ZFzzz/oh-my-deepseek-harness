/** Serve the read-only repository status around a viewed Session's working directory. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-workspace-changes/types'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import { GIT_STATUS_PATH } from './git-status.ts'

/** Translate session lookup failures into the not-found or failure status the browser hides the strip on. */
function failureStatus(error: unknown): number {
  const remote = remoteErrorOf(error)
  const missing = remote?.code === 'session/not-found'
    || error instanceof Error && 'code' in error
    && (error.code === 'SESSION_QUERY_SESSION_NOT_FOUND' || error.code === 'SESSION_QUERY_EVENT_NOT_FOUND' || error.code === 'ENOENT')
  return missing ? 404 : 500
}

/** The status around the Session's working directory; 404 when the Session, its directory, or the repository status is unavailable. */
async function handleGitStatus(ctx: Context, request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get('sessionId')
  if (!id) return new Response('Invalid git status coordinates.', { status: 400 })
  const gitStatus = ctx.workspaceChanges.gitStatus
  if (gitStatus === undefined) return new Response('Repository status unavailable.', { status: 404 })
  try {
    // Seq 0 exists in every logged Session; only its header's working directory is read here.
    const read = await ctx.sessionQuery.readEvent({ sessionId: id as SessionId, seq: 0 as SessionSeq, before: 0, after: 0 }, request.signal)
    const cwd = read.session.cwd
    if (cwd === undefined) return new Response('Session has no working directory.', { status: 404 })
    const status = await gitStatus(cwd, request.signal)
    if (status === undefined) return new Response('Repository status unavailable.', { status: 404 })
    return Response.json(status, { headers: { 'cache-control': 'no-store' } })
  } catch (error: unknown) {
    request.signal.throwIfAborted()
    return new Response('Repository status unavailable.', { status: failureStatus(error) })
  }
}

/**
 * Register the repository-status route inside Connection's authentication fence.
 * @param ctx - session lookup, change service, and route lifetime.
 */
export function registerGitStatusRoute(ctx: Context): void {
  const lifetime = new AbortController()
  const pending = new Set<Promise<Response>>()
  ctx.effect(() => async () => {
    lifetime.abort()
    await Promise.allSettled(pending)
  })
  ctx.connection.fetch.register({
    path: GIT_STATUS_PATH, methods: ['GET'], requestBody: 'buffered',
    fetch: (request) => {
      const task = handleGitStatus(ctx, new Request(request, { signal: AbortSignal.any([request.signal, lifetime.signal]) }))
      pending.add(task)
      void task.then(() => { pending.delete(task) }, () => { pending.delete(task) })
      return task
    },
  })
}
