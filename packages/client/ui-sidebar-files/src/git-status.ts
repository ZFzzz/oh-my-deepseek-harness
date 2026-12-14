/** Validate the repository status record that crosses the Host route, and address the read-only status read. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceGitStatus } from '@deepseek-ai/dsh-workspace-changes/types'

/** Authenticated GET route serving the repository status around one Session's working directory. */
export const GIT_STATUS_PATH = '/api/workspace.git-status'

/**
 * Browser-relative form of {@link GIT_STATUS_PATH}; see
 * .agents/notes/implemented/architecture/2026-09-14-web-document-relative-app-routes.md.
 */
export const GIT_STATUS_ROUTE = GIT_STATUS_PATH.slice(1)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate a repository status read from the status route.
 * @param value - decoded JSON.
 * @returns whether the record carries branch facts, change counts, and a capped untracked list.
 */
export function isGitStatus(value: unknown): value is WorkspaceGitStatus {
  if (!isRecord(value)) return false
  const { branch, upstream, ahead, behind, changed, untracked, untrackedFiles, truncated } = value
  return (branch === null || typeof branch === 'string' && branch.length > 0)
    && (upstream === null || typeof upstream === 'string' && upstream.length > 0)
    && [ahead, behind, changed, untracked].every(field => Number.isSafeInteger(field) && (field as number) >= 0)
    && Array.isArray(untrackedFiles) && untrackedFiles.every(path => typeof path === 'string' && path.length > 0)
    && typeof truncated === 'boolean'
}

/**
 * Build authenticated coordinates for the repository status around one Session's working directory.
 * @param sessionId - viewed Session.
 * @returns document-relative status route.
 */
export function gitStatusUrl(sessionId: SessionId): string {
  return `${GIT_STATUS_ROUTE}?${new URLSearchParams({ sessionId })}`
}
