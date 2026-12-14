/**
 * Reactive state store for non-intrusive Automation Task run popups and
 * deep-link focus requests into the Automation Tasks panel.
 */

import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export type RunToastPhase = 'started' | 'completed'

export interface ScheduleRunToastItem {
  readonly toastId: string
  readonly taskId: ScheduleId
  readonly title: string
  readonly prompt: string
  readonly phase: RunToastPhase
  readonly sessionId?: SessionId | undefined
  readonly timestamp: number
}

export interface AutomationFocusRequest {
  readonly nonce: number
  readonly taskId: ScheduleId
  readonly view: 'running' | 'executed'
  readonly sessionId?: SessionId | undefined
}

export interface ScheduleRunToastSnapshot {
  readonly items: readonly ScheduleRunToastItem[]
}

export interface ScheduleRunCoordinator {
  readonly toastObservable: HostObservable<ScheduleRunToastSnapshot>
  readonly focusObservable: HostObservable<AutomationFocusRequest | null>
  pushToast(item: Omit<ScheduleRunToastItem, 'toastId' | 'timestamp'>): void
  dismissToast(toastId: string): void
  requestFocus(taskId: ScheduleId, view: 'running' | 'executed', sessionId?: SessionId): void
  clearFocus(): void
}

const MAX_TOASTS = 3

function createObservable<T>(initial: T): {
  readonly observable: HostObservable<T>
  set(next: T): void
  get(): T
} {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    observable: {
      getSnapshot: () => value,
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    get: () => value,
    set(next: T) {
      value = next
      for (const listener of listeners) listener()
    },
  }
}

export function createScheduleRunCoordinator(): ScheduleRunCoordinator {
  const toasts = createObservable<ScheduleRunToastSnapshot>({ items: [] })
  const focus = createObservable<AutomationFocusRequest | null>(null)
  let seq = 0

  return {
    toastObservable: toasts.observable,
    focusObservable: focus.observable,
    pushToast(item) {
      const toastId = `sched-toast-${++seq}`
      const entry: ScheduleRunToastItem = {
        ...item,
        toastId,
        timestamp: Date.now(),
      }
      // Replace any earlier toast for the same task so rapid start->finish stays clean.
      const rest = toasts.get().items.filter(existing => existing.taskId !== item.taskId)
      const next = [entry, ...rest].slice(0, MAX_TOASTS)
      toasts.set({ items: next })
    },
    dismissToast(toastId) {
      const current = toasts.get().items
      const next = current.filter(item => item.toastId !== toastId)
      if (next.length !== current.length) toasts.set({ items: next })
    },
    requestFocus(taskId, view, sessionId) {
      focus.set({ nonce: ++seq, taskId, view, ...(sessionId === undefined ? {} : { sessionId }) })
    },
    clearFocus() {
      if (focus.get() !== null) focus.set(null)
    },
  }
}
