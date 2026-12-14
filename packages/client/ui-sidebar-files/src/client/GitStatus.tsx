/**
 * The files page's read-only git strip: the session repository's branch,
 * ahead/behind counts, and changed/untracked totals, read from the Host's
 * status route. A failed or unavailable read leaves the strip hidden; the
 * strip draws no controls, so the header keeps its reload and actions alone.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { IconBranchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceGitStatus } from '@deepseek-ai/dsh-workspace-changes/types'
import { gitStatusUrl, isGitStatus } from '../git-status.ts'
import type {} from './locales.ts'
import css from './FilesBody.module.css'

/** The strip's inputs: the viewed Session, the header's reload counter, and copy. */
export interface GitStatusProps {
  /** The Session whose working directory's repository status is read. */
  sessionId: SessionId
  /** Incremented by the header's reload to read the status again. */
  epoch: number
  /** Translate the strip's labels. */
  t: TranslateNS<'sidebarFiles'>
}

/**
 * The git strip beside the workspace path.
 * @param props - the viewed Session, the reload counter, and copy.
 * @returns the branch and counts, or nothing while no status is served.
 */
export function GitStatus({ sessionId, epoch, t }: GitStatusProps): ReactNode {
  const [status, setStatus] = useState<WorkspaceGitStatus | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    setStatus(null)
    void (async () => {
      try {
        const response = await fetch(gitStatusUrl(sessionId), { signal: controller.signal })
        if (!response.ok) return
        const value: unknown = await response.json()
        if (!controller.signal.aborted && isGitStatus(value)) setStatus(value)
      } catch {
        // The strip is best-effort: a failed or aborted read leaves it hidden.
      }
    })()
    return () => { controller.abort() }
  }, [sessionId, epoch])
  if (status === null) return null
  return (
    <span className={css.git} data-files-git aria-label={t('git.label')}>
      <IconBranchOutlineRegular />
      <span className={css.gitBranch} data-files-git-branch title={status.branch ?? t('git.detached')}>
        {status.branch ?? t('git.detached')}
      </span>
      {status.ahead > 0 && (
        <span data-files-git-ahead title={t('git.ahead', { count: status.ahead })}>↑{status.ahead}</span>
      )}
      {status.behind > 0 && (
        <span data-files-git-behind title={t('git.behind', { count: status.behind })}>↓{status.behind}</span>
      )}
      {status.changed > 0 && <span data-files-git-changed>{t('git.changed', { count: status.changed })}</span>}
      {status.untracked > 0 && <span data-files-git-untracked>{t('git.untracked', { count: status.untracked })}</span>}
    </span>
  )
}
