/** Cross-session retained reminders with local search and selection. */
import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Button, IconClockOutlineRegular, IconCloseOutlineRegular, IconEllipsisOutlineRegular, IconPlayOutlineRegular,
  IconPlusOutlineRegular, IconSearchOutlineRegular, IconTrashOutlineRegular, IconChevronDownOutlineRegular,
  IconEditOutlineRegular, Input, Menu, MenuItemButton, Modal, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ScheduleId, ScheduleCatalogEntry, ScheduleCreateRequest } from '@deepseek-ai/dsh-schedule/client'
import type { JobsSnapshot, JobsSource } from '@deepseek-ai/dsh-api-job-controller/client'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { TaskCreateOutcome } from './TaskDetail.tsx'
import type { TaskEditorStoreProps } from './editor-store.ts'
import { taskNextRunAt, taskSessionId } from './task-record.ts'
import type { CatalogSnapshot } from './catalog-source.ts'
import { CatalogFeedback } from './CatalogFeedback.tsx'
import { TaskDetail, useTaskDetail, type TaskDetailInjected } from './TaskDetail.tsx'
import { useRelativeClock } from './relative-clock.ts'
import { formatScheduleFrequency, formatScheduleNextRun, nextRunParts, recordTimeZone, taskName, zoneLabel } from './schedule-format.ts'
import type { FrequencyZone } from './schedule-format.ts'
import { ScheduleEmptyIllustration } from './ScheduleEmptyIllustration.tsx'
import { RunExecutionDetail, type ObserveSessionTranscript } from './RunExecutionDetail.tsx'
import type { AutomationFocusRequest } from './schedule-run-toast.ts'
import css from './TaskManagerPage.module.css'

/** Injected catalog and task actions for the management page. */
export interface TaskManagerInjected extends TaskDetailInjected {
  /** Host task catalog with its query and deletion state. */
  readonly hooks: {
    readonly catalog: HostObservable<CatalogSnapshot<ScheduleCatalogEntry>>
    readonly jobs: HostObservable<JobsSnapshot>
  }
  /** Owner job state used by the cross-session task activity view. */
  readonly jobs: JobsSource
  /** Owner-only whole-registry job roster, backed by the existing registry. */
  readonly watchJobCatalog: () => () => void
  /** Session-fenced roster, observation, and stop operations for the job panel. */
  readonly watchJobRows: (sessionId: SessionId) => () => void
  readonly observeJob: (sessionId: SessionId | undefined, id: JobId) => () => void
  readonly killJob: (sessionId: SessionId, id: string) => Promise<boolean>
  /** Job-panel copy owned by ui-jobs. */
  readonly jobT: import('@deepseek-ai/dsh-client-ui-slots').TranslateNS<'job'>
  /** Read recent durable turn markers from an already-open event window. */
  readonly loadRecentTurns: (id: SessionId, running: boolean, signal: AbortSignal) => Promise<readonly { turn: number; time: number; state: 'running' | 'completed' | 'error' | 'unknown' }[]>
  /**
   * Start a new Session, where a reminder is created by asking the model to
   * schedule it, using the existing new-conversation action.
   */
  readonly onNewTask: () => void
  /**
   * Remove every ended Host task, after this page has confirmed the action.
   *
   * The call requests no task ids, so the Host's ended set is the one removed;
   * the page's rows are only a snapshot that a delivery can have moved. It
   * resolves once the settled outcome has been reported through the app-wide
   * notice, which is the only place the result is stated.
   * @returns resolution after the outcome is reported.
   */
  readonly onClearEnded: () => Promise<void>
  /** Create a task directly through the Host, without a model request. */
  readonly onCreateTask: (request: ScheduleCreateRequest) => Promise<TaskCreateOutcome>
  /** Optional live transcript observer for in-place execution details. */
  readonly observeSessionTranscript?: ObserveSessionTranscript | undefined
  /** Optional focus request observable triggered by clicking a run notification toast. */
  readonly focusObservable?: HostObservable<AutomationFocusRequest | null> | undefined
  /** Clear a consumed deep-link focus request. */
  readonly clearFocusRequest?: (() => void) | undefined
}

/** Root-scoped task catalog props derived from the framework and injected actions. */
export type TaskManagerPageProps = PropsRuntime<'main'>
  & InjectFace<TaskManagerInjected>
  & TaskEditorStoreProps
  & PropsLocale<'schedule.manager'>

type StatusFilter = 'all' | ScheduleCatalogEntry['status']
type AutomationView = 'rules' | 'running' | 'executed'

/**
 * Render retained tasks with manual creation, inline editing, and authoritative deletion.
 * @param props - framework catalog snapshot, localized copy, and action callbacks.
 * @returns the searchable task list beside the selected task's detail.
 */
export function TaskManagerPage(props: TaskManagerPageProps) {
  const { useCatalog, onClearEnded, onRetry, onCreateTask, t } = props
  const [createMenuOpen, setCreateMenuOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const catalog = useCatalog(snapshot => snapshot)
  const { records, status } = catalog
  const [search, setSearch] = useState('')
  const [view, setView] = useState<AutomationView>('rules')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active')
  const [selectedId, setSelectedId] = useState<ScheduleId | null>(null)
  const [detailMode, setDetailMode] = useState<'rule' | 'execution'>('rule')
  const [executionSessionId, setExecutionSessionId] = useState<SessionId | undefined>(undefined)
  const [clearConfirm, setClearConfirm] = useState(false)
  const [clearMenu, setClearMenu] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [checkedTaskIds, setCheckedTaskIds] = useState<ReadonlySet<ScheduleId>>(() => new Set())
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [runningIds, setRunningIds] = useState<Readonly<Record<string, boolean>>>({})
  const [runFeedback, setRunFeedback] = useState<{ id: ScheduleId; ok: boolean; text: string } | null>(null)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current) }, [])

  const triggerTaskNow = async (record: ScheduleCatalogEntry): Promise<void> => {
    if (runningIds[record.id]) return
    setRunningIds(prev => ({ ...prev, [record.id]: true }))
    setRunFeedback(null)
    try {
      const outcome = await props.hostActions.run(record.id)
      const text = outcome === 'queued' ? t('host.run') : t(outcome.failed)
      setRunFeedback({ id: record.id, ok: outcome === 'queued', text })
      if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current)
      feedbackTimerRef.current = setTimeout(() => { setRunFeedback(null) }, 3500)
    } finally {
      setRunningIds((prev) => {
        const next = { ...prev }
        delete next[record.id]
        return next
      })
    }
  }
  // The rows state how long remains, so they read the shared ticking clock
  // rather than a value sampled at mount: a catalog refresh can move the target
  // this text describes.
  const now = useRelativeClock()
  const detail = useTaskDetail(props, catalog, selectedId ?? undefined)
  const { record: catalogRecord, task: selected,
    props: { id: detailId, confirmId, onConfirm: setConfirmId, onTabChange: setTab } } = detail
  const rowRef = useRef<HTMLButtonElement | null>(null)
  const createTriggerRef = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const clearTriggerRef = useRef<HTMLButtonElement | null>(null)
  // Set when the confirmation opens: its settled removal can hide the trigger
  // before the Modal returns focus, and so can another client's cleanup.
  const clearFocusPending = useRef(false)
  // Set when the removal settles: a readback superseded by `schedule/changed`
  // can publish its rows after the dialog closed, removing the trigger then.
  const clearSettled = useRef(false)
  const confirming = records.find(record => record.id === confirmId)
  // The bulk action's target and count come from the complete catalog, not from
  // the filtered rows: it removes every ended task, whatever the view shows.
  // Deep-link from floating run notification toast: jump directly to Running/Executed + open execution details.
  useEffect(() => {
    const observable = props.focusObservable
    if (!observable) return
    const applyFocus = (): void => {
      const req = observable.getSnapshot()
      if (!req) return
      setManualOpen(false)
      setView(req.view)
      setSelectedId(req.taskId)
      setExecutionSessionId(req.sessionId)
      setDetailMode('execution')
      props.clearFocusRequest?.()
    }
    applyFocus()
    return observable.subscribe(applyFocus)
  }, [props.focusObservable, props.clearFocusRequest])

  const runningTasks = useMemo(
    () => records.filter(record => record.executionActive === true),
    [records],
  )
  const executedTasks = useMemo(
    () => records
      .filter(record => record.lastDelivery !== undefined)
      .toSorted((left, right) =>
        Date.parse(right.lastDelivery?.deliveredAt ?? '0') - Date.parse(left.lastDelivery?.deliveredAt ?? '0')),
    [records],
  )

  const endedCount = useMemo(
    () => records.filter(record => record.status === 'ended').length,
    [records],
  )
  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()
    return records.filter(record => (
      (statusFilter === 'all' || record.status === statusFilter)
      && (record.prompt.toLowerCase().includes(query)
        || (taskSessionId(record) ?? '').toLowerCase().includes(query)
        || taskName(record).toLowerCase().includes(query))
    )).toSorted((left, right) =>
      Date.parse(taskNextRunAt(left)) - Date.parse(taskNextRunAt(right)))
  }, [records, search, statusFilter])

  const currentViewTasks = view === 'rules' ? rows : view === 'running' ? runningTasks : executedTasks
  const deletableViewTasks = useMemo(
    () => currentViewTasks.filter(record => record.executionActive !== true),
    [currentViewTasks],
  )
  const checkedInView = useMemo(
    () => deletableViewTasks.filter(record => checkedTaskIds.has(record.id)),
    [deletableViewTasks, checkedTaskIds],
  )
  const allViewChecked = deletableViewTasks.length > 0 && checkedInView.length === deletableViewTasks.length

  useEffect(() => {
    setCheckedTaskIds((prev) => {
      if (prev.size === 0) return prev
      const validIds = new Set(records.map(r => r.id))
      let changed = false
      const next = new Set<ScheduleId>()
      for (const id of prev) {
        if (validIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [records])

  const toggleTaskCheck = (id: ScheduleId): void => {
    setCheckedTaskIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleCheckAllInView = (): void => {
    if (allViewChecked) {
      setCheckedTaskIds((prev) => {
        const next = new Set(prev)
        for (const item of deletableViewTasks) next.delete(item.id)
        return next
      })
    } else {
      setCheckedTaskIds((prev) => {
        const next = new Set(prev)
        for (const item of deletableViewTasks) next.add(item.id)
        return next
      })
    }
  }

  const confirmBulkDeleteTasks = async (): Promise<void> => {
    if (bulkDeleting || checkedInView.length === 0) return
    setBulkDeleting(true)
    const ids = checkedInView.map(item => item.id)
    try {
      for (const id of ids) {
        await props.onDelete(id)
      }
      setCheckedTaskIds((prev) => {
        const next = new Set(prev)
        for (const id of ids) next.delete(id)
        return next
      })
      if (selectedId !== null && ids.includes(selectedId)) {
        closeDetails()
      }
    } finally {
      setBulkDeleting(false)
      setBulkDeleteConfirm(false)
    }
  }

  const emptyTitle = search.trim() !== '' ? 'list.noMatches'
    : statusFilter === 'paused' ? 'list.emptyPaused'
      : statusFilter === 'ended' ? 'list.emptyInactive'
        : statusFilter === 'active' ? 'list.emptyActive' : 'list.empty'
  // The list's frequency line omits a rule zone equal to the host's and otherwise names it.
  const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const frequencyZone: FrequencyZone = { system: systemZone, label: zone => zoneLabel(zone, t) }

  useEffect(() => {
    // The detail focuses its own panel; with nothing selected, focus returns
    // to the control that opened it, or to the page heading once that control is gone.
    // An open confirmation owns the focus until it closes, even when a refresh
    // drops the selected task behind it.
    if (selectedId !== null || manualOpen || clearConfirm) return
    if (rowRef.current !== null) {
      const target = rowRef.current.isConnected ? rowRef.current : headingRef.current
      target?.focus()
      rowRef.current = null
    }
  }, [selectedId, manualOpen, clearConfirm])

  useEffect(() => {
    if (status !== 'ready') return
    if (selectedId !== null && selected === undefined) setSelectedId(null)
    if (confirmId !== null && confirming === undefined) setConfirmId(null)
  }, [status, selectedId, selected, confirmId, confirming])

  const closeDetails = (): void => {
    setSelectedId(null)
    setManualOpen(false)
    setDetailMode('rule')
    setExecutionSessionId(undefined)
  }
  const createManually = (trigger: HTMLButtonElement | null): void => {
    rowRef.current = trigger
    setSelectedId(null); setManualOpen(true); setDetailMode('rule'); setTab('rule')
  }
  const openExecutionDetail = (record: ScheduleCatalogEntry, trigger?: HTMLButtonElement | null): void => {
    if (trigger) rowRef.current = trigger
    setManualOpen(false)
    setSelectedId(record.id)
    setExecutionSessionId(record.lastDelivery?.targetSessionId)
    setDetailMode('execution')
  }

  // The Modal restores focus to the element it captured when it opened; the
  // trigger can be removed or rebuilt while the confirmation is open, so the
  // page points focus at the current control, or the heading when it is gone.
  // A settled removal whose readback lands later unmounts the trigger after the
  // dialog closed, which drops focus to the document body; that handoff is
  // caught by the same effect watching the ended count.
  useEffect(() => {
    if (clearConfirm) return
    if (clearFocusPending.current) {
      clearFocusPending.current = false
      const trigger = clearTriggerRef.current
      if (trigger?.isConnected === true) {
        trigger.focus()
        return
      }
      clearSettled.current = false
      headingRef.current?.focus()
      return
    }
    if (!clearSettled.current || endedCount > 0 || document.activeElement !== document.body) return
    clearSettled.current = false
    headingRef.current?.focus()
  }, [clearConfirm, endedCount])

  const confirmClearEnded = (): void => {
    // The confirmation button stays focusable while the removal runs, so a
    // second press has to be ignored here instead of by `disabled`.
    if (clearing) return
    setClearing(true)
    void onClearEnded().finally(() => {
      clearSettled.current = true
      setClearing(false)
      setClearConfirm(false)
    })
  }

  return (
    <section
      className={clsx(css.page, (selected !== undefined || manualOpen) && css.hasDetails)}
      aria-label={t('title')}
      data-testid="task-manager-page"
      onKeyDown={(event) => {
        // An Escape that closed a dropdown is already consumed by the Menu's
        // document capture listener. A confirmation's own Escape reaches the
        // Modal's document bubble listener, which runs after this React handler,
        // so the `clearConfirm` guard is what keeps this page from also closing
        // the detail while the dialog closes.
        if (event.key !== 'Escape' || event.defaultPrevented || confirmId !== null || clearConfirm
          || selectedId === null && !manualOpen) return
        event.preventDefault()
        event.stopPropagation()
        closeDetails()
      }}
    >
      <div className={css.listPane}>
        <div className={css.pageScroll}>
          <div className={css.pageContent}>
            <div className={css.pageHeading}>
              <h1 ref={headingRef} tabIndex={-1}>{t('title')}</h1>
              <div className={css.creationActions}>
                <span className={css.createGroup} role="group" aria-label={t('host.create')}>
                  <Button variant="primary" size="sm" className={clsx(css.headerAction, css.createPrimary)} icon={<IconPlusOutlineRegular size={13} />}
                    onClick={() => { createManually(createTriggerRef.current) }}>{t('new.action')}</Button>
                  <Menu open={createMenuOpen} onClose={() => { setCreateMenuOpen(false) }} align="end" portal autoFocus
                    listClassName={css.createMenu}
                    anchor={<Button ref={createTriggerRef} variant="primary" size="sm" className={css.createMore} aria-label={t('host.createMethod')}
                      aria-haspopup="menu" aria-expanded={createMenuOpen} onClick={() => { setCreateMenuOpen(value => !value) }}>
                      <IconChevronDownOutlineRegular size={12} />
                    </Button>}>
                    <MenuItemButton icon={<IconEditOutlineRegular size={14} />}
                      onSelect={() => { setCreateMenuOpen(false); createManually(createTriggerRef.current) }}>
                      {t('host.manualCreate')}
                    </MenuItemButton>
                  </Menu>
                </span>
              </div>
            </div>
            <div className={css.viewSwitcher} role="tablist" aria-label="自动化任务视图">
              <button
                type="button"
                role="tab"
                aria-selected={view === 'rules'}
                className={clsx(css.viewTab, view === 'rules' && css.viewTabActive)}
                onClick={() => { setView('rules') }}
              >
                任务规则
                <span className={css.viewCount}>{records.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'running'}
                className={clsx(css.viewTab, view === 'running' && css.viewTabActive)}
                onClick={() => { setView('running') }}
              >
                正在执行
                <span className={clsx(css.viewCount, runningTasks.length > 0 && css.viewCountRunning)}>
                  {runningTasks.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'executed'}
                className={clsx(css.viewTab, view === 'executed' && css.viewTabActive)}
                onClick={() => { setView('executed') }}
              >
                已执行记录
                <span className={css.viewCount}>{executedTasks.length}</span>
              </button>
            </div>
            {view === 'rules' && (
              <>
            <div className={css.filters}>
              <div className={css.filterTabs} role="group" aria-label={t('statusFilter.label')}>
                {(['active', 'paused', 'ended', 'all'] as const).map(value => (
                  <button
                    key={value}
                    type="button"
                    className={clsx(css.filterTab, statusFilter === value && css.filterTabActive)}
                    aria-pressed={statusFilter === value}
                    onClick={() => { setStatusFilter(value) }}
                  >
                    {t(value === 'all' ? 'statusFilter.all' : `status.${value}`)}
                  </button>
                ))}
              </div>
            </div>
            <div className={css.searchTools}>
              <div className={css.searchField}>
                <Input
                  type="search"
                  icon={<IconSearchOutlineRegular />}
                  aria-label={t('search.label')}
                  placeholder={t('search.placeholder')}
                  value={search}
                  onChange={(event) => { setSearch(event.target.value) }}
                />
                {search !== '' && <Button size="sm" className={css.searchClear} aria-label={t('search.clear')} onClick={() => { setSearch('') }}>
                  <IconCloseOutlineRegular />
                </Button>}
              </div>
              {statusFilter !== 'active' && endedCount > 0 && <Menu
                open={clearMenu}
                onClose={() => { setClearMenu(false) }}
                align="end"
                portal
                items={[{
                  id: 'clear-inactive', label: t(clearing ? 'clear.pending' : 'clear.action'),
                  icon: <IconTrashOutlineRegular />, danger: true,
                  disabled: clearing || status !== 'ready',
                }]}
                onSelect={() => {
                  setClearMenu(false)
                  clearFocusPending.current = true
                  setClearConfirm(true)
                }}
                anchor={<Tooltip label={t('list.more')} side="bottom" portal disabled={clearMenu}>
                  <Button
                    ref={clearTriggerRef}
                    variant="outline"
                    className={css.catalogMore}
                    aria-label={t('list.more')}
                    aria-haspopup="menu"
                    aria-expanded={clearMenu}
                    aria-busy={clearing}
                    onClick={() => { setClearMenu(value => !value) }}
                  >
                    <IconEllipsisOutlineRegular />
                  </Button>
                </Tooltip>}
              />}
            </div>
            <div className={css.list}>
              {selected === undefined && <CatalogFeedback status={status} populated={rows.length > 0} onRetry={onRetry} t={t} />}
              {deletableViewTasks.length > 0 && (
                <div className={css.bulkBar}>
                  <label className={css.checkAllLabel}>
                    <input
                      type="checkbox"
                      className={css.checkbox}
                      checked={allViewChecked}
                      onChange={toggleCheckAllInView}
                    />
                    <span>
                      {checkedInView.length > 0
                        ? `已选 ${checkedInView.length} / ${deletableViewTasks.length} 个任务`
                        : `全选（${deletableViewTasks.length}）`}
                    </span>
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.deleteButton}
                    disabled={checkedInView.length === 0 || bulkDeleting || status !== 'ready'}
                    icon={<IconTrashOutlineRegular size={13} />}
                    onClick={() => { setBulkDeleteConfirm(true) }}
                  >
                    批量删除{checkedInView.length > 0 ? ` (${checkedInView.length})` : ''}
                  </Button>
                </div>
              )}
              {status === 'ready' && rows.length === 0 && <div className={css.empty} role="status">
                <ScheduleEmptyIllustration className={css.emptyIllustration} />
                <h2>{t(emptyTitle)}</h2>
                <Button variant="outline" className={css.emptyAction} onClick={(event) => { createManually(event.currentTarget) }}>
                  {t('empty.action')}
                </Button>
              </div>}
              <ul className={css.listRows} aria-label={t('list.label')} aria-busy={status === 'loading'}>
                {rows.map((record) => {
                  // One pair per row: the same absolute stamp and distance reach
                  // both halves, from one formatting call.
                  const nextRunAt = taskNextRunAt(record)
                  const nextRun = nextRunParts(nextRunAt, t('time.locale'), now, t)
                  const floorEndsAt = record.deliveryFloorEndsAt === undefined ? undefined : Date.parse(record.deliveryFloorEndsAt)
                  const deliveryFloor = floorEndsAt !== undefined && floorEndsAt > now
                  const isRowRunning = runningIds[record.id] === true
                  const runDisabled = isRowRunning || status === 'loading' || record.executionActive === true || deliveryFloor
                  const rowNotice = runFeedback?.id === record.id ? runFeedback : null
                  const isChecked = checkedTaskIds.has(record.id)
                  return (
                    <li key={record.id} className={css.rowItem}>
                      <input
                        type="checkbox"
                        className={css.checkbox}
                        aria-label={`选择任务 ${taskName(record)}`}
                        disabled={record.executionActive === true}
                        checked={isChecked}
                        onChange={() => { toggleTaskCheck(record.id) }}
                      />
                      <Button
                        className={clsx(css.row, selectedId === record.id && css.selectedRow,
                          record.status !== 'active' && css.endedRow)}
                        aria-label={taskName(record)}
                        aria-describedby={`${detailId}-metadata-${record.id}`}
                        aria-expanded={selectedId === record.id}
                        aria-controls={selectedId === record.id ? detailId : undefined}
                        onClick={(event) => {
                          rowRef.current = event.currentTarget
                          setManualOpen(false)
                          setSelectedId(record.id)
                          setDetailMode('rule')
                          setTab('rule')
                        }}
                      >
                        <IconClockOutlineRegular className={css.rowGlyph} />
                        <span className={css.rowContent}>
                          <span className={css.rowTitle}>{taskName(record)}</span>
                          <span className={css.rowSummary} id={`${detailId}-metadata-${record.id}`}>
                            {record.status !== 'active'
                              && <span className={css.metadata}>{t(`status.${record.status}`)}</span>}
                            <span className={css.metadata}>{formatScheduleFrequency(record, t, frequencyZone)}</span>
                            {record.status === 'active' && <span className={css.metadata}>
                              {t('list.nextPrefix')}<time dateTime={nextRunAt}>
                                {nextRun.absolute}
                              </time>
                              {' '}<span className={css.nextRunRelative}>{nextRun.relative}</span>
                            </span>}
                          </span>
                        </span>
                      </Button>
                      <div className={css.rowQuickActions}>
                        {rowNotice !== null && (
                          <span className={clsx(css.rowRunStatus, !rowNotice.ok && css.rowRunStatusError)} role="status">
                            {rowNotice.ok ? '✓' : rowNotice.text}
                          </span>
                        )}
                        {(record.executionActive === true || record.lastDelivery !== undefined) && (
                          <Button
                            size="sm"
                            variant="outline"
                            className={css.rowRunAction}
                            onClick={() => { openExecutionDetail(record) }}
                          >
                            执行详情
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className={css.rowRunAction}
                          icon={<IconPlayOutlineRegular size={12} />}
                          aria-label={`${t('host.run')} ${taskName(record)}`}
                          disabled={runDisabled}
                          onClick={() => { void triggerTaskNow(record) }}
                        >
                          {t('host.run')}
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
              </>
            )}
            {view === 'running' && (
              <div className={css.list}>
                {runningTasks.length === 0 ? (
                  <div className={css.empty} role="status">
                    <ScheduleEmptyIllustration className={css.emptyIllustration} />
                    <h2>当前没有正在执行的自动化任务</h2>
                    <Button variant="outline" className={css.emptyAction} onClick={() => { setView('rules') }}>
                      前往任务规则手动触发
                    </Button>
                  </div>
                ) : (
                  <ul className={css.listRows} aria-label="正在执行的自动化任务">
                    {runningTasks.map((record) => {
                      const startedText = record.lastDelivery?.deliveredAt
                        ? formatScheduleNextRun(record.lastDelivery.deliveredAt, t('time.locale'), recordTimeZone(record))
                        : '刚刚启动'
                      return (
                        <li key={record.id} className={css.rowItem}>
                          <Button
                            className={clsx(css.row, selectedId === record.id && detailMode === 'execution' && css.selectedRow)}
                            onClick={(event) => { openExecutionDetail(record, event.currentTarget) }}
                          >
                            <span className={css.runningDot} aria-hidden />
                            <span className={css.rowContent}>
                              <span className={css.rowTitle}>{taskName(record)}</span>
                              <span className={css.rowSummary}>
                                <span className={css.metadata}>执行中 · 启动于 {startedText}</span>
                                <span className={css.metadata}>{record.prompt.slice(0, 60)}</span>
                              </span>
                            </span>
                          </Button>
                          <div className={css.rowQuickActions}>
                            <Button size="sm" variant="outline" className={css.rowRunAction} onClick={() => { openExecutionDetail(record) }}>
                              查看实时详情
                            </Button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
            {view === 'executed' && (
              <div className={css.list}>
                {deletableViewTasks.length > 0 && (
                  <div className={css.bulkBar}>
                    <label className={css.checkAllLabel}>
                      <input
                        type="checkbox"
                        className={css.checkbox}
                        checked={allViewChecked}
                        onChange={toggleCheckAllInView}
                      />
                      <span>
                        {checkedInView.length > 0
                          ? `已选 ${checkedInView.length} / ${deletableViewTasks.length} 个任务`
                          : `全选（${deletableViewTasks.length}）`}
                      </span>
                    </label>
                    <Button
                      size="sm"
                      variant="outline"
                      className={css.deleteButton}
                      disabled={checkedInView.length === 0 || bulkDeleting || status !== 'ready'}
                      icon={<IconTrashOutlineRegular size={13} />}
                      onClick={() => { setBulkDeleteConfirm(true) }}
                    >
                      批量删除{checkedInView.length > 0 ? ` (${checkedInView.length})` : ''}
                    </Button>
                  </div>
                )}
                {executedTasks.length === 0 ? (
                  <div className={css.empty} role="status">
                    <ScheduleEmptyIllustration className={css.emptyIllustration} />
                    <h2>暂无已执行的自动化任务记录</h2>
                  </div>
                ) : (
                  <ul className={css.listRows} aria-label="已执行的自动化任务">
                    {executedTasks.map((record) => {
                      const deliveredText = record.lastDelivery?.deliveredAt
                        ? formatScheduleNextRun(record.lastDelivery.deliveredAt, t('time.locale'), recordTimeZone(record))
                        : ''
                      const isRowRunning = runningIds[record.id] === true || record.executionActive === true
                      const isChecked = checkedTaskIds.has(record.id)
                      return (
                        <li key={record.id} className={css.rowItem}>
                          <input
                            type="checkbox"
                            className={css.checkbox}
                            aria-label={`选择任务 ${taskName(record)}`}
                            disabled={record.executionActive === true}
                            checked={isChecked}
                            onChange={() => { toggleTaskCheck(record.id) }}
                          />
                          <Button
                            className={clsx(css.row, selectedId === record.id && detailMode === 'execution' && css.selectedRow)}
                            onClick={(event) => { openExecutionDetail(record, event.currentTarget) }}
                          >
                            <span className={record.executionActive === true ? css.runningDot : css.executedDot} aria-hidden />
                            <span className={css.rowContent}>
                              <span className={css.rowTitle}>{taskName(record)}</span>
                              <span className={css.rowSummary}>
                                <span className={css.metadata}>{record.executionActive === true ? '执行中' : '最近执行：' + deliveredText}</span>
                                <span className={css.metadata}>{formatScheduleFrequency(record, t, frequencyZone)}</span>
                              </span>
                            </span>
                          </Button>
                          <div className={css.rowQuickActions}>
                            <Button size="sm" variant="outline" className={css.rowRunAction} onClick={() => { openExecutionDetail(record) }}>
                              查看详情
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className={css.rowRunAction}
                              icon={<IconPlayOutlineRegular size={12} />}
                              disabled={isRowRunning}
                              onClick={() => { void triggerTaskNow(record) }}
                            >
                              {t('host.run')}
                            </Button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {manualOpen ? <TaskDetail {...detail.props} onCreateTask={onCreateTask} onClose={closeDetails} onDeleted={closeDetails}
        onCreated={(task) => {
          setManualOpen(false); setSearch(''); setStatusFilter('all'); setSelectedId(task.id); setDetailMode('rule'); setTab('rule')
        }} /> : selected !== undefined && detailMode === 'execution' ? (
          <RunExecutionDetail
            task={selected}
            sessionId={executionSessionId}
            observeTranscript={props.observeSessionTranscript}
            runBusy={runningIds[selected.id] === true}
            onRunNow={() => { void triggerTaskNow(selected) }}
            onEditRule={() => { setDetailMode('rule'); setTab('rule') }}
            onClose={closeDetails}
          />
        ) : selected !== undefined && <TaskDetail
        {...detail.props}
        task={selected}
        authoritative={catalogRecord !== undefined}
        onDeleted={closeDetails}
        onClose={closeDetails}
      />}
      <Modal
        className={css.confirmDialog as string}
        contentClassName={css.confirmContent as string}
        open={clearConfirm}
        title={t('clear.title', { count: endedCount })}
        description={t('clear.description')}
        closeLabel={t('clear.close')}
        // Dismissal waits for the settled removal: the confirmation is the only
        // place that states the operation is still running.
        onClose={() => { if (!clearing) setClearConfirm(false) }}
        footer={<div className={css.confirmActions}>
          <Button variant="outline" disabled={clearing} onClick={() => { setClearConfirm(false) }}>
            {t('delete.cancel')}
          </Button>
          <Button
            variant="outline"
            className={css.deleteButton}
            aria-disabled={clearing}
            onClick={confirmClearEnded}
          >
            {t(clearing ? 'clear.pending' : 'clear.confirm')}
          </Button>
        </div>}
      />

      <Modal
        className={css.confirmDialog as string}
        contentClassName={css.confirmContent as string}
        open={bulkDeleteConfirm}
        title={`批量删除选中的 ${checkedInView.length} 个自动化任务？`}
        description="删除后这些任务将停止调度且无法恢复（正在执行中的任务不会被选中删除）。"
        closeLabel={t('delete.cancel')}
        onClose={() => { if (!bulkDeleting) setBulkDeleteConfirm(false) }}
        footer={<div className={css.confirmActions}>
          <Button variant="outline" disabled={bulkDeleting} onClick={() => { setBulkDeleteConfirm(false) }}>
            {t('delete.cancel')}
          </Button>
          <Button
            variant="outline"
            className={css.deleteButton}
            disabled={bulkDeleting}
            onClick={() => { void confirmBulkDeleteTasks() }}
          >
            {bulkDeleting ? '正在删除…' : `确认删除 (${checkedInView.length})`}
          </Button>
        </div>}
      />

    </section>
  )
}
