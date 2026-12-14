/**
 * Host half of the files tab: serves the read-only repository status around a
 * viewed Session's working directory once the connection, session-query, and
 * workspace-changes services are all present. The file tree itself is listed
 * over the workspaceFiles Remote namespace; the browser half ships via
 * exports["./client"], discovered through the package.json dsh.client
 * declaration.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-workspace-changes/types'
import { registerGitStatusRoute } from './git-status-route.ts'

/**
 * Register the repository-status route when its optional services are available.
 * @param ctx - host context; the route waits for `connection`, `sessionQuery`, and `workspaceChanges`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['connection', 'sessionQuery', 'workspaceChanges'], (scope) => {
    registerGitStatusRoute(scope)
  })
}
