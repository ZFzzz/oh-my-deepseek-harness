/** Unified composer work-mode selector and localized `/spec` + `/grill` chat command receipts. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the ui-conversation SlotMap merge (the input.left seat).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the ui-chat SlotMap merge (conversation.chat.commandview).
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: pulls the ui-renderer Context merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the `spec` SessionProjectionMap merge for useProjection.
import type {} from '@deepseek-ai/dsh-spec-mode/client'
// Type-only: pulls optional Agent Teams remote and right-sidebar panel services.
import type {} from '@deepseek-ai/dsh-agent-team/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { SpecCommandRow } from './SpecCommandRow.tsx'
import { SpecModeSwitch } from './SpecModeControl.tsx'
import { de, en, es, fr, ja, pt, ru, zh, type SpecKey } from './locales.ts'

export type { SpecKey } from './locales.ts'
export { SpecCommandRow, type SpecCommandRowProps } from './SpecCommandRow.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The composer mode selector and `/spec`, `/grill` command copy. */
    spec: SpecKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'spec'

/** Injected business face of the unified composer work-mode selector. */
export interface SpecSwitchInjected {
  /**
   * Request one logged mode transition through the Session's own command channel.
   * @param line - e.g. `/spec on`, `/spec off`, `/grill on`, `/grill off`, `/plan off`.
   * @returns null on an admitted execution; a user-visible failure line otherwise.
   */
  dispatch: (line: string) => Promise<string | null>
  /** Toggle multi-agent teamwork for the current root Session when Agent Teams is composed. */
  selectTeamMode?: (enabled: boolean) => Promise<string | null>
  /** Open the collaboration room in the right sidebar when available. */
  openRoom?: () => void
}

/** Services for the composer selector and command rows. */
export const inject = ['slots', 'sessions', 'locale']

/**
 * Register the unified composer Mode selector (`conversation.input.left`) and
 * localized `/spec` + `/grill` command rows (`conversation.chat.commandview`).
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-spec-mode: dictionaries')
  ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview',
    key: 'spec',
    locale: NS,
  }, SpecCommandRow))
  ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview',
    key: 'grill',
    locale: NS,
  }, SpecCommandRow))
  ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview',
    key: 'ponytail',
    locale: NS,
  }, SpecCommandRow))
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: '@deepseek-ai/dsh-client-ui-spec-mode',
    order: 10,
    locale: NS,
    inject: (sessionId: SessionId): SpecSwitchInjected => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) throw new Error(`ui-spec-mode: unknown session "${sessionId}"`)
      const session = binding.session
      const teamRemote = ctx.get('remote.agentTeams') as ClientContext['remote']['agentTeams'] | undefined
      const sidebar = ctx.get('sidebarRight')
      return {
        // The Host owns the state change; this control only forwards the gesture
        // and reports a failure, so a replayed log and this control cannot disagree.
        dispatch: async (line) => {
          const result = await session.command(line)
          if (!result.ok) return `${result.error.message} (${result.error.code})`
          return result.value.matched ? null : `unknown command: ${line}`
        },
        ...teamRemote === undefined ? {} : {
          selectTeamMode: async (enabled) => {
            const response = await teamRemote.setEnabled(sessionId, enabled)
            return response.ok ? null : response.error.message
          },
        },
        ...sidebar === undefined ? {} : {
          openRoom: () => { sidebar.openTabIn(sessionId, 'agent-team') },
        },
      }
    },
  }, SpecModeSwitch))
}
