/**
 * The assistant message's "Save as memory" action: one icon button in the
 * conversation.chat.assistant-actions strip that opens the session's
 * save-as-memory dialog prefilled with the message text.
 */

import { IconDatabaseOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SaveMemoryInjected } from './save-memory.ts'
import css from './SaveMemoryActions.module.css'

/** Props of one assistant-message save-as-memory entry. */
export type SaveMemoryActionProps = PropsRuntime<'conversation.chat.assistant-actions'>
  & InjectFace<Pick<SaveMemoryInjected, 'open'>>
  & PropsLocale<'memory.center'>

/**
 * Render the save-as-memory button while the Peer may write memory.
 * @param props - the owner's message text, the open verb, and the locale seat.
 * @returns the icon button, or nothing without save access.
 */
export function SaveMemoryActions({ text, open, useAccess, t }: SaveMemoryActionProps) {
  if (!useAccess('nqMemory/save')) return null
  return (
    <Tooltip label={t('saveMemory.action')} side="bottom">
      <button type="button" className={css.action} aria-label={t('saveMemory.action')}
        onClick={() => { open(text) }}>
        <IconDatabaseOutlineRegular />
      </button>
    </Tooltip>
  )
}
