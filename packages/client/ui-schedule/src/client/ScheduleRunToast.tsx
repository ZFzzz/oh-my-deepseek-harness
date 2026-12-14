/**
 * Polished, non-intrusive bottom-right floating notification card displayed
 * whenever an Automation Task starts or completes. Never steals focus or
 * blocks active work; clicking the card jumps directly to the Automation
 * Tasks panel and opens that task's live/completed execution details.
 */

import { useEffect, useRef } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ScheduleCatalogEntry, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CatalogSnapshot } from './catalog-source.ts'
import type { RunToastPhase, ScheduleRunToastItem, ScheduleRunToastSnapshot } from './schedule-run-toast.ts'
import css from './ScheduleRunToast.module.css'

export interface ScheduleRunToastInjected {
  readonly hooks: {
    readonly runToasts: HostObservable<ScheduleRunToastSnapshot>
    readonly catalog: HostObservable<CatalogSnapshot<ScheduleCatalogEntry>>
  }
  readonly onCatalogUpdate: () => void
  readonly dismiss: (toastId: string) => void
  readonly openTask: (taskId: ScheduleId, phase: RunToastPhase, sessionId?: SessionId) => void
}

type Props = PropsRuntime<'shell.overlay'> & InjectFace<ScheduleRunToastInjected> & PropsLocale<'schedule.manager'>

const AUTO_DISMISS_MS = 8_000

function ToastCard({
  item,
  onDismiss,
  onOpen,
}: {
  readonly item: ScheduleRunToastItem
  readonly onDismiss: () => void
  readonly onOpen: () => void
}) {
  const hoveredRef = useRef(false)
  const remainingRef = useRef(AUTO_DISMISS_MS)
  const startedAtRef = useRef(Date.now())
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const schedule = () => {
      startedAtRef.current = Date.now()
      timerRef.current = setTimeout(() => {
        if (!hoveredRef.current) onDismiss()
      }, remainingRef.current)
    }
    schedule()
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current)
    }
  }, [onDismiss])

  const handleMouseEnter = () => {
    hoveredRef.current = true
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    remainingRef.current = Math.max(800, remainingRef.current - (Date.now() - startedAtRef.current))
  }

  const handleMouseLeave = () => {
    hoveredRef.current = false
    startedAtRef.current = Date.now()
    timerRef.current = setTimeout(() => {
      if (!hoveredRef.current) onDismiss()
    }, remainingRef.current)
  }

  const timeText = new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const isStarted = item.phase === 'started'

  return (
    <div
      role="status"
      aria-live="polite"
      className={css.card}
      data-phase={item.phase}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={() => {
        onDismiss()
        onOpen()
      }}
    >
      <span className={css.accent} aria-hidden />
      <div className={css.header}>
        <span className={css.badge}>
          <span className={css.pulseWrap} aria-hidden>
            <span className={css.pulseDot} />
            {isStarted && <span className={css.pulseRing} />}
          </span>
          {isStarted ? '自动化任务已启动' : '自动化任务已完成'}
        </span>
        <button
          type="button"
          className={css.closeBtn}
          aria-label="关闭提醒"
          onClick={(event) => {
            event.stopPropagation()
            onDismiss()
          }}
        >
          ×
        </button>
      </div>
      <p className={css.title}>{item.title}</p>
      <p className={css.prompt}>{item.prompt}</p>
      <div className={css.footer}>
        <span>{timeText}</span>
        <span className={css.cta}>
          {isStarted ? '点击查看实时执行 →' : '点击查看执行结果 →'}
        </span>
      </div>
      <div className={css.progressTrack} aria-hidden>
        <div className={css.progressBar} />
      </div>
    </div>
  )
}

export function ScheduleRunToast({ useRunToasts, useCatalog, onCatalogUpdate, dismiss, openTask }: Props) {
  const { items } = useRunToasts(snapshot => snapshot)
  const catalog = useCatalog(snapshot => snapshot)
  useEffect(() => {
    onCatalogUpdate()
  }, [catalog, onCatalogUpdate])
  if (items.length === 0) return null
  return (
    <div className={css.viewport} data-testid="schedule-run-toast-viewport">
      {items.map(item => (
        <ToastCard
          key={item.toastId}
          item={item}
          onDismiss={() => { dismiss(item.toastId) }}
          onOpen={() => { openTask(item.taskId, item.phase, item.sessionId) }}
        />
      ))}
    </div>
  )
}
