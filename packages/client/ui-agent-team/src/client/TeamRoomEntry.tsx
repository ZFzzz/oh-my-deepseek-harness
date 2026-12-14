/** Catalog-footer entry that opens the sidebar team room from the unified subagent entry. */

import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IconUsersOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-agent-team/client'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { NS } from './locales.ts'
import css from './TeamRoom.module.css'

/** Room navigation supplied by the footer registration. */
export interface TeamRoomEntryInjected {
  readonly openRoom: () => void
}

/** Framework-derived catalog-footer props. */
export type TeamRoomEntryProps = PropsRuntime<'conversation.session.header.actions.subagent.footer'>
  & PropsLocale<typeof NS> & InjectFace<TeamRoomEntryInjected>

/**
 * Open the existing sidebar room page from the subagent catalog dropdown.
 * Renders only while Team mode is enabled for the root Session; ordinary
 * delegation shares the same dropdown without this row. Opening the room
 * navigates away from the dropdown, so the catalog closes with the click.
 * @param props - Session standard props, room navigation, the catalog's dismissal request, and translator.
 * @returns The room entry button, or null when Team mode is off.
 */
export function TeamRoomEntry({ useProjection, openRoom, dismissCatalog, t }: TeamRoomEntryProps) {
  const enabled = useProjection('agentTeam', team => team?.enabled === true)
  if (!enabled) return null
  return (
    <button
      type="button"
      className={css.trigger}
      onClick={() => { openRoom(); dismissCatalog() }}
      aria-label={t('room.open')}
    >
      <IconUsersOutlineRegular size={16} /><span>{t('room.open')}</span>
    </button>
  )
}
