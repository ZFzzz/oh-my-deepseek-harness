/**
 * The session's save-as-memory dialog and success toast, rendered as one
 * entry of conversation.input.overlay. The write is confirmed only after the
 * Host acknowledges it: success closes the draft and toasts; a rejection
 * keeps the draft open with the typed failure beside the fields.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Input, Modal, SegmentedControl, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MemoryRecallScope } from '@deepseek-ai/dsh-nq-memory/types'
import { saveDraftValid, type SaveMemoryInjected } from './save-memory.ts'
import css from './SaveMemoryDialog.module.css'

/** Props of one session's save-as-memory dialog entry. */
export type SaveMemoryDialogProps = PropsRuntime<'conversation.input.overlay'>
  & InjectFace<SaveMemoryInjected>
  & PropsLocale<'memory.center'>

/**
 * Render the dialog while a draft is open and the success toast after an
 * acknowledged save.
 * @param props - the dialog hook, the draft verbs, and the locale seat.
 * @returns the modal and/or the toast, or nothing at rest.
 */
export function SaveMemoryDialog({ useDialog, edit, submit, dismiss, dismissToast, t }: SaveMemoryDialogProps) {
  const state = useDialog(draft => draft)
  // The toast centers over the composer card this entry renders inside of.
  const probeRef = useRef<HTMLSpanElement>(null)
  const [card, setCard] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    setCard(probeRef.current?.closest<HTMLElement>('[data-composer-card]') ?? null)
  }, [])
  const toast = state.toast
  const onToastDone = useCallback(() => { dismissToast() }, [dismissToast])
  // A toast retires with the entry that showed it; the surface must not
  // replay it when the session returns.
  useEffect(() => () => { dismissToast() }, [dismissToast])
  const valid = saveDraftValid(state)
  const failure = state.failure === null ? null
    : t(state.failure === 'sensitive-content' ? 'save.sensitive' : state.failure === 'owner-mismatch' ? 'save.ownerMismatch' : 'save.error')
  return (
    <>
      <span ref={probeRef} hidden />
      {toast > 0 && (
        <Toast key={toast} text={t('saveMemory.saved')} tone="success" anchor={card} onDone={onToastDone} />
      )}
      <Modal
        open={state.open}
        onClose={dismiss}
        title={t('saveMemory.dialogTitle')}
        description={t('saveMemory.hint')}
        closeLabel={t('saveMemory.cancel')}
        footer={(
          <>
            <Button onClick={dismiss}>{t('saveMemory.cancel')}</Button>
            <Button variant="primary" disabled={state.saving || !valid}
              onClick={() => { void submit() }}>
              {state.saving ? t('save.pending') : t('save.action')}
            </Button>
          </>
        )}
      >
        <div className={css.form}>
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('field.title')}</span>
            <Input data-modal-autofocus value={state.title} placeholder={t('field.titlePlaceholder')} maxLength={200}
              onChange={(event) => { edit({ title: event.target.value }) }} />
          </label>
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('field.content')}</span>
            <textarea className={css.textarea} value={state.content} placeholder={t('field.contentPlaceholder')}
              maxLength={4000} rows={6} onChange={(event) => { edit({ content: event.target.value }) }} />
          </label>
          <div className={css.field}>
            <span className={css.fieldLabel}>{t('field.recallScope')}</span>
            <SegmentedControl<MemoryRecallScope>
              id="save-memory-recall-scope"
              value={state.recallScope}
              label={t('field.recallScope')}
              options={[
                { value: 'cross-project', label: t('recall.crossProject') },
                { value: 'project', label: t('recall.project') },
                { value: 'manual', label: t('recall.manual') },
              ]}
              onChange={(recallScope) => { edit({ recallScope }) }}
            />
            <span className={css.noticeText}>
              {t(state.recallScope === 'cross-project' ? 'recall.crossProjectHelp' : state.recallScope === 'project' ? 'recall.projectHelp' : 'recall.manualHelp')}
            </span>
          </div>
          {state.recallScope === 'project' && (
            <label className={css.field}>
              <span className={css.fieldLabel}>{t('field.project')}</span>
              {state.projects.length === 0
                ? <span className={css.noticeText}>{t('project.noneAvailable')}</span>
                : (
                  <select className={css.select} value={state.projectKey}
                    onChange={(event) => { edit({ projectKey: event.target.value }) }}>
                    <option value="">{t('project.pick')}</option>
                    {state.projects.map(project => (
                      <option key={project.projectKey} value={project.projectKey}>{project.title} · {project.path}</option>
                    ))}
                  </select>
                )}
            </label>
          )}
          {failure !== null && <p className={css.error} role="alert">{failure}</p>}
        </div>
      </Modal>
    </>
  )
}
