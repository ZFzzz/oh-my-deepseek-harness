/**
 * Browser catalogs for retained Host tasks and the selected Session's active
 * reminders, plus the right-Sidebar page that shows one task's detail.
 *
 * The page type reaches the Sidebar through its public path only: the
 * definition into `ctx.sidebarRightTabs`, the body into the keyed
 * `sidebar.right.pane.tab` seat, and the chip title into
 * `sidebar.right.pane.tab.title`, both under the definition's `id`. Because the
 * Sidebar persists a tab's layout record and not the parameters its opener
 * passed, the page also owns a binding from each tab page to the task it last
 * showed, which its body and chip read back after a reload. The Session
 * header entry and the task tab share one Host catalog source, so opening or
 * deleting from either view reads and refreshes the same records.
 *
 * The created task of a `schedule_create` call renders at Turn level: a Turn
 * Definition publishes the settled result against its Turn, and ui-chat's
 * `conversation.chat.turnTail` list seat renders the card beneath
 * the closing prose, outside the collapsible Tool group, opening the same
 * right-Sidebar detail the header entry opens. The call's Tool-group cell
 * stays with ui-tool's generic keyed tool view, so this package registers no
 * `tool.call.toolview` entry for the wire name.
 *
 * Two ambient surfaces read the ONE Host catalog the page owns: ui-workspace's
 * `sidebar.session.row.leading` seat marks an idle row whose Session has an
 * active task, and its `sidebar.session.row.hover` seat lists those tasks
 * inside the row's hover card. Both project the same source, so N visible rows
 * issue one query rather than one per row. The header entry projects the same
 * source onto the open Session's active tasks.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-jobs/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-job-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { RemoteFailure, RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'
import type { ScheduleId, ScheduleCatalogEntry, ScheduleDeleteResult } from '@deepseek-ai/dsh-schedule/client'
import { createCatalogSource, type CatalogDeleteOutcome } from './catalog-source.ts'
import { createClearEnded } from './clear-ended.ts'
import { createDeleteToastSource, ScheduleDeleteToast } from './DeleteToast.tsx'
import { createScheduleRunCoordinator } from './schedule-run-toast.ts'
import { ScheduleRunToast, type ScheduleRunToastInjected } from './ScheduleRunToast.tsx'
import type { ExecutionToolStep, ExecutionTurnSnapshot, ObserveSessionTranscript } from './RunExecutionDetail.tsx'
import { taskName } from './schedule-format.ts'
import { SCHEDULE_TASK_ID, SCHEDULE_TASK_KIND, scheduleTaskDefinition } from './definition.ts'
import { ScheduleCatalogAction } from './ScheduleCatalogAction.tsx'
import { ScheduleTurnCard, type ScheduleTurnCardInjected } from './ScheduleTurnCard.tsx'
import { scheduleTurnDefinition } from './schedule-turn.ts'
import { ScheduleTaskTab, type ScheduleTaskBindingInjected, type ScheduleTaskCatalogInjected, type ScheduleTaskTabInjected } from './ScheduleTaskTab.tsx'
import { ScheduleTaskTabTitle } from './ScheduleTaskTabTitle.tsx'
import { SessionScheduleHover } from './SessionScheduleHover.tsx'
import { SessionScheduleMark } from './SessionScheduleMark.tsx'
import { TaskTabBindings } from './task-tab-bindings.ts'
import { createEditorStore } from './editor-store.ts'
import { TaskManagerPage, type TaskManagerInjected } from './TaskManagerPage.tsx'
import type { TaskDetailInjected } from './TaskDetail.tsx'
import { TaskManagerIcon } from './TaskManagerIcon.tsx'
import { sessionLinkState } from './session-link.ts'
import { en, ja, es, fr, de, ru, pt, NS, zh, type ScheduleCatalogKey } from './locales.ts'
import { en as managerEn, ja as managerJa, es as managerEs, fr as managerFr, de as managerDe, ru as managerRu, pt as managerPt, zh as managerZh, type TaskManagerKey } from './task-manager-locales.ts'

const MANAGER_NS = 'schedule.manager'
const PANEL_ID = 'schedules' as MainPanelId

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Temporary recent-turn projection retained by the task center. */
    taskCenter: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Active Schedule catalog copy. */
    'schedule.catalog': ScheduleCatalogKey
    /** Host task management page and task tab copy. */
    'schedule.manager': TaskManagerKey
  }
}

/** Required services for catalogs, ambient Session marks, the right Sidebar, Remote queries, linked-Session navigation, and access. */
export const inject = [
  'slots', 'locale', 'remote', 'remote.schedule', 'conversation', 'uiConversation', 'uiWorkspace', 'sessions',
  'workspaces', 'sidebarRightTabs', 'sidebarRight', 'remoteAccess', 'jobs',
]

async function settle<T>(call: () => Promise<RemoteResult<T>>): Promise<RemoteResult<T> | undefined> {
  try { return await call() }
  catch (_error: unknown) {
    // A rejected call leaves the outcome unknown, so its caller shows the same localized retry as a Remote failure.
    return undefined
  }
}

function inputCorrection(error: RemoteFailure): 'host.notFuture' | 'host.invalidRule' | undefined {
  if (error.code !== 'schedule/input-invalid') return undefined
  const { code } = error.details
  if (code === 'not_future') return 'host.notFuture'
  return code === 'invalid_rule' || code === 'frequency_too_high' || code === 'invalid_time_zone' || code === 'time_out_of_range'
    ? 'host.invalidRule' : undefined
}

/**
 * Register the Host task page, the Session-header reminder catalog, the
 * right-Sidebar page that shows one task's detail, and the transcript card of
 * one created task while the current Peer may read the task catalog.
 * @param ctx - browser services used by these contributions.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-schedule: dictionaries')
  const managerDictionaries = {
    zh: managerZh,
    en: managerEn,
    ja: managerJa,
    es: managerEs,
    fr: managerFr,
    de: managerDe,
    ru: managerRu,
    pt: managerPt,
  }
  ctx.effect(() => ctx.locale.register(MANAGER_NS, managerDictionaries), 'ui-schedule: manager dictionaries')
  const t = ctx.locale.bind(MANAGER_NS)
  ctx.effect(() => ctx.sidebarRightTabs.register(scheduleTaskDefinition(t)), 'ui-schedule: task tab type')
  // The created task is a Turn-level element, not a Tool-group row: the Turn
  // Definition publishes the settled result and the tail list entry below
  // renders the card beneath the closing prose.
  ctx.uiConversation.events.register(scheduleTurnDefinition)
  ctx.remoteAccess.whenAccess('schedule/catalog', function* () {
    const manager = createCatalogSource<ScheduleCatalogEntry>({
      list: () => ctx.remote.schedule.catalog(),
      remove: async (id): Promise<RemoteResult<ScheduleDeleteResult>> => {
        const result = await ctx.remote.schedule.edit({ id, action: 'delete' })
        if (!result.ok) return result
        return { ok: true, value: 'deleted' in result.value ? { id, deleted: true } : { id, deleted: false, code: 'schedule_not_found' } }
      },
      subscribeChanged: listener => ctx.remote.$on('schedule/changed', listener),
      subscribeReset: listener => ctx.on('connection/reset', listener),
    })
    // One outcome store behind one `shell.overlay` entry announces every deletion
    // this plugin's surfaces settle, so the notice outlives the panel, popover, or
    // tab the deletion started in.
    const deleteToast = createDeleteToastSource()
    const reportedDelete = (onDelete: (id: ScheduleId) => Promise<CatalogDeleteOutcome>) =>
      async (id: ScheduleId): Promise<CatalogDeleteOutcome> => {
        const outcome = await onDelete(id)
        deleteToast.report(outcome)
        return outcome
      }
    const runCoordinator = createScheduleRunCoordinator()
    // Track catalog transitions to (1) publish standalone schedule session IDs so they stay out
    // of project chat sidebars, and (2) fire sleek non-intrusive start/complete popups.
    const previousActive = new Map<ScheduleId, boolean>()
    const previousDelivery = new Map<ScheduleId, string | undefined>()
    let catalogHydrated = false
    const syncCatalogState = (): void => {
      const snap = manager.hooks.catalog.getSnapshot()
      if (snap.status !== 'ready') return
      const hiddenSessions = new Set<string>()
      for (const rec of snap.records) {
        if (rec.target.kind === 'new_once') hiddenSessions.add(rec.target.sessionId)
        if (rec.lastDelivery?.targetSessionId !== undefined && (rec.target.kind !== 'session' || rec.involvedSessionIds.length <= 1)) {
          hiddenSessions.add(rec.lastDelivery.targetSessionId)
        }
      }
      ;(globalThis as { __NQ_SCHEDULE_SESSION_IDS__?: ReadonlySet<string> }).__NQ_SCHEDULE_SESSION_IDS__ = hiddenSessions

      if (!catalogHydrated) {
        catalogHydrated = true
        for (const rec of snap.records) {
          previousActive.set(rec.id, rec.executionActive === true)
          previousDelivery.set(rec.id, rec.lastDelivery?.messageId)
        }
        return
      }
      for (const rec of snap.records) {
        const wasActive = previousActive.get(rec.id) === true
        const isActive = rec.executionActive === true
        const prevMsg = previousDelivery.get(rec.id)
        const currMsg = rec.lastDelivery?.messageId
        if ((!wasActive && isActive) || (isActive && currMsg !== undefined && currMsg !== prevMsg)) {
          runCoordinator.pushToast({
            taskId: rec.id,
            title: taskName(rec),
            prompt: rec.prompt,
            phase: 'started',
            sessionId: rec.lastDelivery?.targetSessionId,
          })
        } else if (wasActive && !isActive) {
          runCoordinator.pushToast({
            taskId: rec.id,
            title: taskName(rec),
            prompt: rec.prompt,
            phase: 'completed',
            sessionId: rec.lastDelivery?.targetSessionId,
          })
        }
        previousActive.set(rec.id, isActive)
        previousDelivery.set(rec.id, currMsg)
      }
    }

    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'schedule.delete-toast', locale: MANAGER_NS,
      inject: () => ({ hooks: deleteToast.hooks, dismiss: deleteToast.dismiss }),
    }, ScheduleDeleteToast))
    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'schedule.run-toast', locale: MANAGER_NS,
      inject: (): ScheduleRunToastInjected => ({
        hooks: { runToasts: runCoordinator.toastObservable, catalog: manager.hooks.catalog },
        onCatalogUpdate: syncCatalogState,
        dismiss: runCoordinator.dismissToast,
        openTask: (taskId, phase, sessionId) => {
          runCoordinator.requestFocus(taskId, phase === 'started' ? 'running' : 'executed', sessionId)
          const layout = ctx.get('layout') as { selectPanel?(id: MainPanelId | null): void } | undefined
          try { layout?.selectPanel?.(PANEL_ID) } catch {}
        },
      }),
    }, ScheduleRunToast))
    // The Host answered, so this readback must not join a read that was sent
    // before it: naming every request seen so far makes the source issue a new
    // one, the way the post-deletion readback supersedes.
    const refresh = (): Promise<void> => manager.onRetry(manager.hooks.catalog.getSnapshot().readRequest)
    const openSession = (id: SessionId): void => {
      if (sessionLinkState(id, ctx.sessions.list.getSnapshot(), ctx.workspaces.list.getSnapshot()) === 'available') {
        ctx.uiWorkspace.openSession(id)
      }
    }
    const loadRecentTurns = async (id: SessionId, running: boolean, signal: AbortSignal) => {
      const reference = ctx.sessions.retain(id, { source: 'taskCenter', signal })
      try {
        await reference.ready
        const entries = reference.binding.eventSource.getSnapshot().entries
        const starts = new Map<number, SessionEvent<'turn/start'>>()
        const ends = new Map<number, SessionEvent<'turn/end'>>()
        for (const entry of entries) {
          if (entry.type !== 'event') continue
          const event = entry.event
          if (event.type === 'turn/start') starts.set(event.data.turn, event)
          if (event.type === 'turn/end') ends.set(event.data.turn, event)
        }
        return [...starts.values()].toSorted((left, right) => left.seq - right.seq).slice(-5).map((start) => {
          const end = ends.get(start.data.turn)
          const state: 'running' | 'completed' | 'error' | 'unknown' = end?.data.reason.kind === 'completed' ? 'completed'
            : end?.data.reason.kind === 'error' ? 'error'
              : end === undefined && running ? 'running' : 'unknown'
          return { turn: start.data.turn, time: start.time, state }
        })
      } finally {
        reference.release()
      }
    }
    /**
     * Remove every ended Host task and read the catalog back.
     *
     * The readback names every request seen so far, so it supersedes a read sent
     * before the removal instead of joining it.
     * @returns the settled bulk-removal outcome.
     */
    const observeSessionTranscript: ObserveSessionTranscript = (sessionId, onUpdate) => {
      const controller = new AbortController()
      let closed = false
      let unsubscribeEvents: (() => void) | undefined
      let released = false
      let reference: ReturnType<typeof ctx.sessions.retain> | undefined

      const parseEntries = (entries: readonly { readonly type: string; readonly event?: SessionEvent }[]): ExecutionTurnSnapshot[] => {
        const turns: {
          turn: number
          startedAt: number
          endedAt?: number
          status: ExecutionTurnSnapshot['status']
          errorMessage?: string
          promptParts: string[]
          outputParts: string[]
          tools: Map<string, ExecutionToolStep>
        }[] = []
        let current = undefined as (typeof turns)[number] | undefined

        const ensureTurn = (turnNum: number, time: number) => {
          let found = turns.find(item => item.turn === turnNum)
          if (!found) {
            found = { turn: turnNum, startedAt: time, status: 'running', promptParts: [], outputParts: [], tools: new Map() }
            turns.push(found)
          }
          current = found
          return found
        }

        const formatBlocks = (content: unknown): string => {
          if (typeof content === 'string') return content
          if (!Array.isArray(content)) return ''
          return content
            .map((block) => {
              if (typeof block !== 'object' || block === null) return ''
              const rec = block as Record<string, unknown>
              if (rec.type === 'text' && typeof rec.text === 'string') return rec.text
              return ''
            })
            .filter(Boolean)
            .join('\n')
        }

        for (const entry of entries) {
          if (entry.type !== 'event' || !entry.event) continue
          const evt = entry.event as unknown as { type: string; time?: number; data?: Record<string, unknown> }
          const data = evt.data ?? {}
          const time = typeof evt.time === 'number' ? evt.time : Date.now()
          if (evt.type === 'turn/start') {
            const turnNum = typeof data.turn === 'number' ? data.turn : turns.length + 1
            ensureTurn(turnNum, time)
          } else if (evt.type === 'user/message') {
            const target = current ?? ensureTurn(turns.length + 1, time)
            const msg = data.message as Record<string, unknown> | undefined
            const text = formatBlocks(msg?.content ?? data.content)
            if (text.trim()) target.promptParts.push(text.trim())
          } else if (evt.type === 'assistant/message') {
            const target = current ?? ensureTurn(turns.length + 1, time)
            const msg = data.message as Record<string, unknown> | undefined
            const blocks = Array.isArray(msg?.content) ? msg.content : []
            for (const item of blocks) {
              if (typeof item !== 'object' || item === null) continue
              const block = item as Record<string, unknown>
              if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
                target.outputParts.push(block.text)
              } else if (block.type === 'tool-call' && typeof block.id === 'string' && typeof block.name === 'string') {
                const rawInput = block.input !== undefined ? JSON.stringify(block.input, null, 2).slice(0, 4000) : undefined
                target.tools.set(block.id, {
                  id: block.id,
                  name: block.name,
                  inputRaw: block.input,
                  inputSummary: rawInput,
                  done: false,
                })
              }
            }
          } else if (evt.type === 'tool/result') {
            const target = current ?? ensureTurn(turns.length + 1, time)
            const callId = typeof data.callId === 'string' ? data.callId : (typeof data.id === 'string' ? data.id : '')
            const toolName = typeof data.name === 'string' ? data.name : 'tool'
            const prev = callId ? target.tools.get(callId) : undefined
            const resultText = formatBlocks(data.content ?? data.output).slice(0, 6000)
            target.tools.set(callId || `${toolName}-${target.tools.size}`, {
              id: callId || `${toolName}-${target.tools.size}`,
              name: prev?.name ?? toolName,
              inputRaw: prev?.inputRaw,
              inputSummary: prev?.inputSummary,
              outputSummary: resultText || (typeof data.error === 'string' ? data.error : undefined),
              isError: data.isError === true || typeof data.error === 'string',
              done: true,
            })
          } else if (evt.type === 'turn/end') {
            const turnNum = typeof data.turn === 'number' ? data.turn : (current?.turn ?? turns.length)
            const target = ensureTurn(turnNum, time)
            target.endedAt = time
            const reason = data.reason as Record<string, unknown> | undefined
            const kind = typeof reason?.kind === 'string' ? reason.kind : 'unknown'
            target.status = kind === 'completed' ? 'completed'
              : kind === 'error' ? 'error'
                : kind === 'aborted' ? 'aborted' : 'unknown'
            const err = reason?.error as Record<string, unknown> | undefined
            if (typeof err?.message === 'string') target.errorMessage = err.message
          }
        }

        return turns.map(item => ({
          turn: item.turn,
          startedAt: item.startedAt,
          endedAt: item.endedAt,
          status: item.status,
          errorMessage: item.errorMessage,
          prompt: item.promptParts.join('\n\n'),
          tools: [...item.tools.values()],
          output: item.outputParts.join('\n\n'),
        }))
      }

      try {
        reference = ctx.sessions.retain(sessionId, { source: 'taskCenter', signal: controller.signal })
      } catch (err: unknown) {
        onUpdate({ loading: false, error: err instanceof Error ? err.message : String(err), turns: [] })
        return () => {}
      }

      const publish = (): void => {
        if (closed || !reference) return
        const entries = reference.binding.eventSource.getSnapshot().entries
        onUpdate({ loading: false, turns: parseEntries(entries as readonly { readonly type: string; readonly event?: SessionEvent }[]) })
      }

      void reference.ready.then(() => {
        if (closed || !reference) return
        publish()
        unsubscribeEvents = reference.binding.eventSource.subscribe(publish)
      }).catch((err: unknown) => {
        if (closed) return
        onUpdate({ loading: false, error: err instanceof Error ? err.message : String(err), turns: [] })
      })

      return () => {
        closed = true
        controller.abort()
        unsubscribeEvents?.()
        if (reference && !released) {
          released = true
          reference.release()
        }
      }
    }

    const clearEnded = createClearEnded({
      removeInactive: () => ctx.remote.schedule.deleteInactive(),
      refresh,
    })
    const detail: TaskDetailInjected & ScheduleTaskCatalogInjected = {
      hooks: manager.hooks,
      onDelete: reportedDelete(manager.onDelete),
      onRetry: manager.onRetry,
      loadHistory: request => ctx.remote.schedule.history(request),
      onOpenSession: openSession,
      hostActions: {
        edit: async (request) => {
          const result = await settle(() => ctx.remote.schedule.edit(request))
          if (result === undefined) return { failed: 'host.saveError' }
          if (!result.ok) return { failed: inputCorrection(result.error) ?? 'host.saveError' }
          await refresh()
          if (!('code' in result.value)) return 'saved'
          return { failed: result.value.code === 'schedule_conflict' ? 'host.conflict' : 'detail.missing' }
        },
        run: async (id) => {
          const result = await settle(() => ctx.remote.schedule.run({ id }))
          if (result === undefined || !result.ok) return { failed: 'host.runError' }
          await refresh()
          if (!('code' in result.value)) return 'queued'
          return { failed: result.value.code === 'schedule_execution_pending' ? 'host.executionPending' : 'detail.missing' }
        },
        loadNewSessionInterval: async () => {
          const result = await settle(() => ctx.remote.schedule.deliveryLimits())
          return result?.ok === true ? result.value.newSessionIntervalSeconds : undefined
        },
      },
    }
    // The Sidebar persists a tab's layout record and not its navigation
    // parameters, so this page type keeps the task it last showed per Session and
    // tab id. That Session's committed tab ids bound every write, so a closed tab
    // leaves no entry behind.
    const taskBindings = new TaskTabBindings(
      sessionId => ctx.sidebarRight.tabsIn(sessionId).map(tab => tab.id),
    )
    yield ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: SCHEDULE_TASK_ID,
      locale: MANAGER_NS,
      store: createEditorStore(),
      inject: (): ScheduleTaskTabInjected => ({ ...detail, taskBindings }),
    }, ScheduleTaskTab))
    yield ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab.title',
      key: SCHEDULE_TASK_ID,
      locale: MANAGER_NS,
      inject: (): ScheduleTaskCatalogInjected & ScheduleTaskBindingInjected => ({ hooks: detail.hooks, taskBindings }),
    }, ScheduleTaskTabTitle))
    yield ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: MANAGER_NS,
      store: createEditorStore(),
      inject: (): TaskManagerInjected => ({
        ...detail,
        onNewTask: () => { ctx.uiWorkspace.startSession(undefined, { prompt: t('host.createPrompt'), whenDraftExists: 'append' }) },
        onClearEnded: async () => {
          const outcome = await clearEnded()
          deleteToast.reportClear(outcome)
        },
        onCreateTask: async (request) => {
          const result = await settle(() => ctx.remote.schedule.create(request))
          if (result === undefined) return { failed: 'host.createError' }
          if (!result.ok) return { failed: inputCorrection(result.error) ?? 'host.createError' }
          manager.retainCreated(result.value)
          await refresh()
          return { created: result.value }
        },
        hooks: { ...detail.hooks, jobs: ctx.jobs.state },
        jobs: ctx.jobs.state,
        watchJobCatalog: () => ctx.jobs.watchCatalog(),
        watchJobRows: sessionId => ctx.jobs.watchRows(sessionId),
        observeJob: (sessionId, id) => ctx.jobs.observe(sessionId, id),
        killJob: async (sessionId, id) => (await ctx.jobs.kill(sessionId, id as JobId)).ok,
        jobT: ctx.locale.bind('job'),
        loadRecentTurns,
        observeSessionTranscript,
        focusObservable: runCoordinator.focusObservable,
        clearFocusRequest: runCoordinator.clearFocus,
      }),
    }, TaskManagerPage))
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 10,
      locale: MANAGER_NS,
      label: () => t('panel'),
    }, TaskManagerIcon))
    yield ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
      name: 'conversation.chat.turnTail',
      id: 'schedule-created',
      order: 20,
      locale: MANAGER_NS,
      inject: (sessionId: SessionId): ScheduleTurnCardInjected => ({
        hooks: { catalog: manager.hooks.catalog },
        onRetry: manager.onRetry,
        openTaskDetail: (id) => {
          ctx.sidebarRight.openTab(SCHEDULE_TASK_KIND, { params: { sessionId, id } })
        },
      }),
    }, ScheduleTurnCard))
    yield ctx.slots.inject(
      'conversation.session.header.utilities',
      () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: 'schedule-catalog',
        // Sits left of the overflow menu (order 0) and right of the header's
        // leading utilities (order -10), matching the shipped mock.
        order: -5,
        locale: NS,
        inject: sessionId => ({
          hooks: manager.hooks,
          onRetry: manager.onRetry,
          onDelete: detail.onDelete,
          openTaskDetail: (id: ScheduleId) => {
            ctx.sidebarRight.openTab(SCHEDULE_TASK_KIND, { params: { sessionId, id } })
          },
        }),
      }, ScheduleCatalogAction),
    )
    yield ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register({
      name: 'sidebar.session.row.leading',
      id: 'schedule-mark',
      order: 10,
      locale: NS,
      inject: () => ({ hooks: { catalog: manager.hooks.catalog } }),
    }, SessionScheduleMark))
    yield ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
      name: 'sidebar.session.row.hover',
      id: 'schedule-tasks',
      order: 10,
      locale: NS,
      inject: () => ({ hooks: { catalog: manager.hooks.catalog } }),
    }, SessionScheduleHover))
  })
}
