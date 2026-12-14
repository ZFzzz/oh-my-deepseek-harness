/** Source-safe task-board browser registration. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { replayTeamActivityWire } from '@deepseek-ai/dsh-agent-team/client'
import { TeamDisableConfirmation, type TeamDisableConfirmationInjected, type TeamDisableRequest } from './TeamDisableConfirmation.tsx'
import { TeamBoard } from './TeamBoard.tsx'
import { TeamCommandRow } from './TeamCommandRow.tsx'
import { TeamRoom, type TeamRoomInjected } from './TeamRoom.tsx'
import { TeamRoomEntry, type TeamRoomEntryInjected } from './TeamRoomEntry.tsx'
import { en, ja, es, fr, de, ru, pt, NS, zh, type TeamKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Shared task-board copy. */
    'agent-team': TeamKey
  }
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Live member observations owned by a visible team room. */
    teamRoom: unknown
  }
}

/** Required browser services for slots and localized copy. */
export const inject = ['slots', 'locale']

/**
 * Register the task-board dictionaries and subagent catalog sections.
 * The panel reads the root Session’s `agentTeam` projection through standard Session hooks.
 * @param ctx - Client Context carrying the injected locale and slot services.
 */
export function registerAgentTeamUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'client-ui-agent-team: dictionaries')
  ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview', key: 'team', locale: NS,
  }, TeamCommandRow))
  ctx.inject(['remote', 'remote.agentTeams'], (scope) => {
    scope.slots.inject('shell.overlay', function* () {
      const disableRequest = createSnapshotStore<TeamDisableRequest | null>(null)
      const selectTeamMode = async (sessionId: SessionId, enabled: boolean): Promise<string | null> => {
        const response = await scope.remote.agentTeams.setEnabled(sessionId, enabled)
        return response.ok ? null : response.error.message
      }
      yield () => { disableRequest.set(null) }
      yield scope.slots.register({
        name: 'shell.overlay', id: 'agent-team.disable', locale: NS,
        inject: (): TeamDisableConfirmationInjected => ({
          hooks: { disableRequest },
          cancelDisable: (sessionId) => {
            if (disableRequest.getSnapshot()?.sessionId === sessionId) disableRequest.set(null)
          },
          disableTeam: sessionId => selectTeamMode(sessionId, false),
        }),
      }, TeamDisableConfirmation)
    })
  })
  ctx.slots.inject('conversation.session.header.actions.subagent.footer', () => ctx.slots.register({
    name: 'conversation.session.header.actions.subagent.footer', id: 'agent-team', locale: NS,
  }, TeamBoard))
  ctx.inject(['sessions', 'uiWorkspace', 'sidebarRight', 'sidebarRightTabs'], (scope) => {
    const id = '@deepseek-ai/dsh-client-ui-agent-team'
    const t = scope.locale.bind(NS)
    scope.effect(() => scope.sidebarRightTabs.register({
      id, kind: 'agent-team', priority: 'builtin', title: () => t('room.title'),
    }), 'client-ui-agent-team: room tab')
    // Team mode shares the unified subagent catalog entry: the room opens
    // from the same dropdown footer that carries the shared task board.
    scope.slots.inject('conversation.session.header.actions.subagent.footer', () => scope.slots.register({
      name: 'conversation.session.header.actions.subagent.footer', id: 'agent-team.room', order: 10, locale: NS,
      inject: (sessionId): TeamRoomEntryInjected => ({
        openRoom: () => { scope.sidebarRight.openTabIn(sessionId, 'agent-team') },
      }),
    }, TeamRoomEntry))
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab', key: id, locale: NS,
      inject: (sessionId): TeamRoomInjected => {
        const remote = scope.get('remote.agentTeams') as ClientContext['remote']['agentTeams'] | undefined
        const layout = scope.get('layout')
        const settingsPanel = 'agent-teams' as MainPanelId
        const settingsAvailable = layout !== undefined && scope.slots.entries('main').some(entry => entry.options.key === settingsPanel)
        return {
          openMember: (id) => { scope.uiWorkspace.openSession(id) },
          loadHistory: async (id, beforeSeq) => {
            const child = scope.sessions.subagentAddress(id)
            const address = child === undefined ? { kind: 'session' as const, sessionId: id }
              : { kind: 'subagent' as const, ...child }
            const result = await scope.remote.session.page({ address, beforeSeq, maxMessages: 24 })
            if (!result.ok) throw new Error(result.error.message)
            const events = result.value.records.map(record => record.event)
            return {
              items: replayTeamActivityWire(events),
              beforeSeq: result.value.hasMore ? events[0]?.seq : undefined,
            }
          },
          ...settingsAvailable ? { openTeamSettings: () => { layout.selectPanel(settingsPanel) } } : {},
          ...remote === undefined ? {} : {
            enableTeamMode: async () => {
              const result = await remote.setEnabled(sessionId, true)
              if (!result.ok) return result.error.message
              await scope.sessions.refreshProjections(sessionId)
              return null
            },
            deleteActivity: async (items) => {
              const result = await remote.deleteActivity(sessionId, { items })
              if (!result.ok) return result.error.message
              await scope.sessions.refreshProjections(sessionId)
              return null
            },
            teamActions: {
              list: async () => {
                const result = await remote.listSavedTeams()
                return result.ok ? result.value : result.error.message
              },
              apply: async (id: string) => {
                const result = await remote.applySavedTeam(sessionId, id)
                if (!result.ok) return result.error.message
                await scope.sessions.refreshProjections(sessionId)
                return null
              },
            },
          },
          watchMembers: (ids, onError) => {
            const references: SessionReference[] = []
            const controller = new AbortController()
            const release = (): void => {
              controller.abort()
              for (const reference of references) reference.release()
            }
            try {
              for (const sessionId of ids) references.push(scope.sessions.retain(sessionId, { source: 'teamRoom', signal: controller.signal }))
              void Promise.all(references.map(async (reference) => {
                await reference.ready
                if (!controller.signal.aborted) await scope.sessions.refreshProjections(reference.sessionId)
              })).catch((error: unknown) => {
                if (!controller.signal.aborted) onError(error instanceof Error ? error.message : String(error))
              })
            } catch (error: unknown) {
              release()
              onError(error instanceof Error ? error.message : String(error))
            }
            return release
          },
        }
      },
    }, TeamRoom))
  })
}
