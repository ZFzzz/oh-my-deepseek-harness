/** Workspace rename, removal, and directory-change dialogs, keyed by their captured request. */
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {
  DirectoryFlowOwnerProps, WorkspaceActionRequest, WorkspaceBrowserProps, WorkspaceRebindRefusal,
} from '../contract/slots.ts'
import css from './WorkspaceBrowser.module.css'

type Props = Pick<
  WorkspaceBrowserProps,
  'renameWorkspace' | 'deleteWorkspace' | 'rebindWorkspace' | 'settleWorkspaceAction' | 't' | 'useDirectoryFlow'
> & {
  request: WorkspaceActionRequest
  workspaces: readonly WorkspaceView[]
  /** Render this surface's directory-flow hole (occupied only in a composition with a picker). */
  renderDirectoryFlow: (owner: DirectoryFlowOwnerProps) => ReactNode
}

/** @param props - captured request, current Workspace list, and existing mutations. @returns the active dialog. */
export function WorkspaceDialogs({
  request, workspaces, renameWorkspace, deleteWorkspace, rebindWorkspace, settleWorkspaceAction,
  renderDirectoryFlow, useDirectoryFlow, t,
}: Props) {
  const composingRef = useRef(false)
  const renameTarget = request.action === 'rename' ? request : null
  const [renameDraft, setRenameDraft] = useState(request.displayTitle)
  const [renaming, setRenaming] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)
  const renameTrimmed = renameDraft.trim()
  // Self is excluded by identity, not by title: the draft is seeded with the
  // localized label, which for an automatically titled Workspace equals its
  // own displayed title without being a conflict with itself.
  const renameDuplicate = renameTarget !== null && renameTrimmed !== ''
    && workspaces.some(w => w.workspaceId !== renameTarget.workspaceId && w.title === renameTrimmed)
  const renameBlocked = renaming || renameTrimmed === ''
    || renameTarget === null || renameTrimmed === renameTarget.storedTitle || renameDuplicate
  const closeRename = () => {
    if (renaming) return
    settleWorkspaceAction()
    setRenameError(null)
  }
  const confirmRename = () => {
    if (renameBlocked) return
    setRenaming(true)
    setRenameError(null)
    renameWorkspace(renameTarget.workspaceId, renameTrimmed).then(() => {
      setRenaming(false)
      settleWorkspaceAction()
    }).catch((reason: unknown) => {
      setRenaming(false)
      setRenameError(reason instanceof Error ? reason.message : String(reason))
    })
  }

  const deleteTarget = request.action === 'delete' ? request : null
  const [deleting, setDeleting] = useState(false)
  const [deleteCommittedId, setDeleteCommittedId] = useState<WorkspaceId | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  useEffect(() => {
    if (deleteCommittedId === null
      || workspaces.some(workspace => workspace.workspaceId === deleteCommittedId)) return
    setDeleting(false)
    setDeleteCommittedId(null)
    settleWorkspaceAction()
  }, [deleteCommittedId, workspaces, settleWorkspaceAction])
  const closeDelete = () => {
    if (deleting) return
    settleWorkspaceAction()
    setDeleteError(null)
  }
  const confirmDelete = () => {
    /* v8 ignore next -- the Modal is absent without a target and its button is disabled while deleting. */
    if (deleting || deleteTarget === null) return
    setDeleting(true)
    setDeleteCommittedId(null)
    setDeleteError(null)
    deleteWorkspace(deleteTarget.workspaceId).then(() => {
      // Keep the confirmation pending until this component has rendered the
      // committed list projection without the deleted id. Closing earlier
      // exposes one stale React frame to the next Create Workspace gesture.
      setDeleteCommittedId(deleteTarget.workspaceId)
    }).catch((reason: unknown) => {
      setDeleting(false)
      setDeleteError(reason instanceof Error ? reason.message : String(reason))
    })
  }

  const rebindTarget = request.action === 'rebind' ? request : null
  const reboundWorkspace = rebindTarget === null
    ? undefined
    : workspaces.find(workspace => workspace.workspaceId === rebindTarget.workspaceId)
  const [targetDraft, setTargetDraft] = useState('')
  const [rebinding, setRebinding] = useState(false)
  const [rebindRefusal, setRebindRefusal] = useState<WorkspaceRebindRefusal | undefined>()
  // Picking runs in this surface's directory-flow hole instead of over the
  // confirmation: a composed in-app picker is itself a dialog, and two
  // stacked dialogs would fight over focus. The chosen path comes back into
  // the confirmation, where the summary and the validation error live.
  const [picking, setPicking] = useState(false)
  const directoryFlowAvailable = useDirectoryFlow(occupied => occupied)
  const trimmedTarget = targetDraft.trim()
  const rebindBlocked = rebinding || trimmedTarget === ''
  const closeRebind = () => {
    if (rebinding) return
    settleWorkspaceAction()
    setRebindRefusal(undefined)
  }
  const confirmRebind = () => {
    /* v8 ignore next -- the Modal is absent without a target and its button is disabled while rebinding. */
    if (rebindBlocked || rebindTarget === null) return
    setRebinding(true)
    setRebindRefusal(undefined)
    rebindWorkspace(rebindTarget.workspaceId, trimmedTarget).then((refusal) => {
      setRebinding(false)
      if (refusal === undefined) {
        settleWorkspaceAction()
        return
      }
      setRebindRefusal(refusal)
    }).catch((reason: unknown) => {
      setRebinding(false)
      setRebindRefusal({ kind: 'failed', message: reason instanceof Error ? reason.message : String(reason) })
    })
  }
  const flowOwner: DirectoryFlowOwnerProps = {
    open: picking,
    busy: false,
    onPicked: (path) => {
      setTargetDraft(path)
      setPicking(false)
      setRebindRefusal(undefined)
    },
    onCancel: () => { setPicking(false) },
    onError: (message) => {
      setPicking(false)
      setRebindRefusal({ kind: 'failed', message })
    },
  }
  /** Refusal copy: the claimed holder is named by its current list title. */
  const refusalText = rebindRefusal === undefined
    ? null
    : rebindRefusal.kind === 'claimed'
      ? t('rebind.claimed', {
        name: workspaces.find(workspace => workspace.workspaceId === rebindRefusal.holderId)?.title
          ?? String(rebindRefusal.holderId),
      })
      : rebindRefusal.kind === 'invalid-path'
        ? t('rebind.invalidPath')
        : rebindRefusal.message

  return <>
    <Modal
      open={renameTarget !== null}
      onClose={closeRename}
      closeLabel={t('close')}
      title={t('rename.workspace.title')}
      footer={(
        <>
          <Button variant="outline" disabled={renaming} onClick={closeRename}>{t('cancel')}</Button>
          <Button variant="primary" disabled={renameBlocked} onClick={confirmRename}>{t('rename')}</Button>
        </>
      )}
    >
      <input
        className={css.renameInput}
        value={renameDraft}
        aria-label={t('field.workspaceName')}
        data-modal-autofocus
        disabled={renaming}
        onFocus={(e) => { e.target.select() }}
        onChange={(e) => { setRenameDraft(e.target.value); setRenameError(null) }}
        onCompositionStart={() => { composingRef.current = true }}
        onCompositionEnd={() => { composingRef.current = false }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !composingRef.current) {
            e.preventDefault()
            confirmRename()
          }
        }}
      />
      {renameDuplicate && (
        <div className={css.renameError} role="alert">{t('conflict.named', { name: renameTrimmed })}</div>
      )}
      {renameError !== null && <div className={css.renameError} role="alert">{renameError}</div>}
    </Modal>

    <Modal
      open={deleteTarget !== null}
      onClose={closeDelete}
      closeLabel={t('close')}
      title={t('delete.workspace')}
      {...deleteTarget === null
        ? {}
        : { description: t('delete.desc', { name: deleteTarget.displayTitle }) }}
      footer={(
        <>
          <Button variant="outline" disabled={deleting} onClick={closeDelete}>{t('cancel')}</Button>
          <Button
            variant="outline"
            className={css.deleteAction}
            disabled={deleting}
            onClick={confirmDelete}
          >
            {t('delete.workspace')}
          </Button>
        </>
      )}
    >
      {deleting && <div className={css.deleteStatus} role="status">{t('delete.pending')}</div>}
      {deleteError !== null && <div className={css.renameError} role="alert">{deleteError}</div>}
    </Modal>

    <Modal
      open={rebindTarget !== null && !picking}
      onClose={closeRebind}
      closeLabel={t('close')}
      title={t('rebind.title')}
      footer={(
        <>
          <Button variant="outline" disabled={rebinding} onClick={closeRebind}>{t('cancel')}</Button>
          <Button variant="primary" disabled={rebindBlocked} onClick={confirmRebind}>{t('rebind.confirm')}</Button>
        </>
      )}
    >
      {rebindTarget !== null && (
        <>
          <div className={css.rebindSummary}>
            <div className={css.rebindRow}>
              <span className={css.rebindLabel}>{t('rebind.current')}</span>
              <code className={css.rebindPath} title={reboundWorkspace?.path}>{reboundWorkspace?.path}</code>
            </div>
            <div className={css.rebindRow}>
              <span className={css.rebindLabel}>{t('rebind.sessions')}</span>
              <span>{t('rebind.sessionCount', { n: reboundWorkspace?.sessionIds.length ?? 0 })}</span>
            </div>
          </div>
          <div className={css.rebindTarget}>
            <input
              className={css.renameInput}
              value={targetDraft}
              aria-label={t('rebind.target')}
              placeholder={t('rebind.placeholder')}
              data-modal-autofocus
              disabled={rebinding}
              onChange={(e) => { setTargetDraft(e.target.value); setRebindRefusal(undefined) }}
              onCompositionStart={() => { composingRef.current = true }}
              onCompositionEnd={() => { composingRef.current = false }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !composingRef.current) {
                  e.preventDefault()
                  confirmRebind()
                }
              }}
            />
            {directoryFlowAvailable && (
              <Button variant="outline" disabled={rebinding} onClick={() => { setPicking(true) }}>
                {t('rebind.browse')}
              </Button>
            )}
          </div>
          <div className={css.rebindNote}>{t('rebind.note')}</div>
          {rebinding && <div className={css.deleteStatus} role="status">{t('rebind.pending')}</div>}
          {refusalText !== null && <div className={css.renameError} role="alert">{refusalText}</div>}
        </>
      )}
    </Modal>
    {renderDirectoryFlow(flowOwner)}
  </>
}
