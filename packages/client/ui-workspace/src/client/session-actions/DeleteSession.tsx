/** Permanent-delete scope and confirmation dialog. */
import { useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionDeleteConfirmInjected, SessionDeleteConfirmProps, SessionDeleteRequest } from '../contract/slots.ts'
import css from '../rows/WorkspaceBrowser.module.css'

/** Render the Host-verified scope and require an explicit, retryable commit. */
export function SessionDeleteConfirmDialog({ useDeleteRequest, settleSessionDelete, confirmSessionDelete, t }: SessionDeleteConfirmProps) {
  const request = useDeleteRequest(pending => pending)
  if (request === null) return null
  return <DeleteForm key={`${request.sessionId}-${request.preview?.selectedSessionIds.join(',') ?? 'error'}`} request={request} onSettle={settleSessionDelete} confirm={confirmSessionDelete} t={t} />
}

function DeleteForm({ request, onSettle, confirm, t }: {
  request: SessionDeleteRequest
  onSettle: () => void
  confirm: SessionDeleteConfirmInjected['confirmSessionDelete']
  t: SessionDeleteConfirmProps['t']
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(request.error ?? null)
  const close = () => { if (!pending) onSettle() }
  const commit = () => {
    if (pending || request.preview === null || request.preview.blockers.length > 0) return
    setPending(true)
    setError(null)
    confirm(request.sessionId).then(onSettle).catch((reason: unknown) => {
      setPending(false)
      setError(reason instanceof Error ? reason.message : t('sessionDelete.error'))
    })
  }
  const preview = request.preview
  return (
    <Modal open onClose={close} closeLabel={t('close')} title={t('sessionDelete.title')}
      description={t('sessionDelete.description', { title: request.displayTitle })}
      footer={<>
        <Button variant="outline" disabled={pending} onClick={close}>{t('cancel')}</Button>
        <Button variant="outline" className={css.deleteAction} disabled={pending || preview === null || preview.blockers.length > 0} onClick={commit}>{t('sessionDelete.action')}</Button>
      </>}>
      {preview === null ? <div role="alert">{error ?? t('sessionDelete.error')}</div> : <>
        <p>{t('sessionDelete.scope', { count: preview.selectedSessionIds.length })}</p>
        <ul>
          <li>{t('sessionDelete.activityCount', { count: preview.activeActivities.length })}</li>
          <li>{t('sessionDelete.workspaceCount', { count: preview.workspaceReferences.length })}</li>
          <li>{t(preview.archived ? 'sessionDelete.archived' : 'sessionDelete.notArchived')}</li>
          <li>{t(preview.pinned ? 'sessionDelete.pinned' : 'sessionDelete.notPinned')}</li>
        </ul>
        {preview.activeActivities.map(({ sessionId, activity }, index) => (
          <p key={`${sessionId}-${index}`}>{t('sessionDelete.activityLine', {
            sessionId, kind: activity.kind,
            items: (activity.items ?? []).map(item => item.label ?? item.id).join(', '),
          })}</p>
        ))}
        {preview.workspaceReferences.map(item => <p key={item.workspaceId}>{item.title}: {item.sessionIds.length}</p>)}
        <p>{t('sessionDelete.retained', { items: preview.retainedElsewhere.join(', ') })}</p>
        {preview.blockers.map((blocker, index) => <p role="alert" key={`${blocker.kind}-${index}`}>{t('sessionDelete.blocked', {
          reason: blocker.kind === 'unsafe-subtree' ? blocker.reason
            : blocker.kind === 'activity' ? `${blocker.activities.map(item => item.kind).join(', ')} (${blocker.sessionId})`
              : blocker.kind === 'shared-reference' ? `${blocker.sourceSessionId} → ${blocker.referencedSessionId}` : blocker.kind,
        })}</p>)}
        {pending && <div role="status">{t('sessionDelete.pending')}</div>}
        {error !== null && <div role="alert">{error}</div>}
      </>}
    </Modal>
  )
}
