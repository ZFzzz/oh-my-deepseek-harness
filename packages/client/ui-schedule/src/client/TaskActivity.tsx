/** Cross-session view of retained Session activity and Host-owned background jobs. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'
import type { JobsSource } from '@deepseek-ai/dsh-api-job-controller/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ScheduleCatalogEntry, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { JobListActionProps } from '@deepseek-ai/dsh-client-ui-jobs/client'
import css from './TaskManagerPage.module.css'

type Translate = TranslateNS<'schedule.manager'>

/** Props are kept to the existing Session, jobs, and navigation seams. */
export interface TaskActivityProps {
  readonly sessions: SessionListState
  readonly scheduled: readonly ScheduleCatalogEntry[]
  readonly scheduleLabel: (entry: ScheduleCatalogEntry) => string
  readonly openScheduled: (id: ScheduleId) => void
  readonly jobs: JobsSource
  readonly useJobs: JobListActionProps['useJobs']
  readonly useRemoteAccess: (action: 'job/catalog') => boolean
  readonly useSessionAccess: (id: SessionId, action: 'session/events' | 'session/follow' | 'job/list' | 'job/follow' | 'job/kill') => boolean
  readonly watchCatalog: () => () => void
  readonly watchRows: JobListActionProps['watchRows']
  readonly observe: JobListActionProps['observe']
  readonly killJob: JobListActionProps['killJob']
  readonly openSession: (id: SessionId) => void
  readonly canOpenSession: (id: SessionId) => boolean
  readonly loadRecentTurns: (id: SessionId, running: boolean, signal: AbortSignal) => Promise<readonly { turn: number; time: number; state: 'running' | 'completed' | 'error' | 'unknown' }[]>
  readonly t: Translate
  readonly jobT: JobListActionProps['t']
}

function OwnerJobGroup(props: TaskActivityProps & { sessionId: SessionId; jobRows: readonly JobView[]; title: string }) {
  const { sessionId, jobRows, title, useSessionAccess, useJobs, watchRows, observe, killJob, t, jobT, openSession, canOpenSession } = props
  const [expanded, setExpanded] = useState(false)
  const [watching, setWatching] = useState(false)
  const [activeId, setActiveId] = useState<JobId | undefined>(undefined)
  const [armed, setArmed] = useState<JobId | undefined>(undefined)
  const canList = useSessionAccess(sessionId, 'job/list')
  const canKill = useSessionAccess(sessionId, 'job/kill')
  const observed = useJobs(state => state.observed)
  useEffect(() => {
    if (!watching) return undefined
    return watchRows(sessionId)
  }, [watching, sessionId, watchRows])
  useEffect(() => {
    if (activeId === undefined) return undefined
    return observe(sessionId, activeId)
  }, [activeId, observe, sessionId])
  const count = jobRows.length
  return <li className={css.activityRow}>
    <div className={css.activityRowHead}>
      <div className={css.activityRowCopy}>
        <strong>{title}</strong>
      </div>
      <div className={css.activityActions}>
        <Button size="sm" variant="outline" disabled={!canOpenSession(sessionId)} onClick={() => { openSession(sessionId) }}>{t('activity.openSession')}</Button>
        <Button size="sm" variant="outline" disabled={!canList} onClick={() => { setWatching(true) }}>{t('activity.viewOutput')}</Button>
      </div>
    </div>
    <Button size="sm" variant="outline" aria-expanded={expanded}
      onClick={() => { setExpanded(value => !value) }}>
      {count === 1 ? t('activity.jobCountOne') : t('activity.jobCount', { count })}
    </Button>
    {!canList && <p className={css.activityUnknown} role="note">{t('activity.jobsRestricted')}</p>}
    {expanded && canList && <ul className={css.activityJobRows} aria-label={t('activity.jobsForSession', { title })}>
      {jobRows.map((job) => {
        const view = observed[String(job.id)]
        return <li key={String(job.id)}>
          <span>{job.label}</span>
          <span>{jobT(`status.${job.status}`)}</span>
          <Button size="sm" variant="outline" onClick={() => { setActiveId(job.id) }}>{t('activity.showOutput', { label: job.label })}</Button>
          {view?.text !== undefined && view.text !== '' && <p>{view.text}</p>}
          {canKill && (job.status === 'running' || job.status === 'stopping') && <Button size="sm" variant="outline"
            onClick={() => {
              if (armed === job.id) { setArmed(undefined); void killJob(sessionId, String(job.id)) } else setArmed(job.id)
            }}>
            {armed === job.id ? t('activity.confirmStop') : t('activity.stopTask', { label: job.label })}
          </Button>}
        </li>
      })}
    </ul>}
  </li>
}

/** Render known Session running state and every job retained by the Host registry. */
export function TaskActivity(props: TaskActivityProps) {
  const { sessions, jobs, scheduled, scheduleLabel, openScheduled, useRemoteAccess, watchCatalog, t, jobT } = props
  const canReadJobs = useRemoteAccess('job/catalog')
  const [catalogRetry, setCatalogRetry] = useState(0)
  const subscribe = useCallback((listener: () => void) => jobs.subscribe(listener), [jobs])
  const getSnapshot = useCallback(() => jobs.getSnapshot(), [jobs])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => canReadJobs ? watchCatalog() : undefined, [canReadJobs, watchCatalog, catalogRetry])

  const recentSessions = useMemo(() => sessions.ids
    .map(id => sessions.byId[id])
    .filter((session): session is NonNullable<typeof session> => session !== undefined && !session.blank)
    .toSorted((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 20), [sessions])
  const owners = useMemo(() => {
    const groups = new Map<SessionId, JobView[]>()
    for (const job of snapshot.catalog ?? []) {
      if (job.owner === undefined) continue
      const rows = groups.get(job.owner) ?? []
      rows.push(job)
      groups.set(job.owner, rows)
    }
    return [...groups].toSorted((left, right) => (right[1][0]?.startedAt ?? 0) - (left[1][0]?.startedAt ?? 0))
  }, [snapshot.catalog])
  const unowned = (snapshot.catalog ?? []).filter(job => job.owner === undefined)

  return <section className={css.activity} aria-label={t('activity.title')} data-testid="cross-session-activity">
    <header className={css.activityHeading}>
      <div><h2>{t('activity.title')}</h2><p>{t('activity.appClose')}</p></div>
    </header>
    <div className={css.activityColumns}>
      <section className={css.activitySection} aria-labelledby="task-activity-sessions">
        <h3 id="task-activity-sessions">{t('activity.sessions')}</h3>
        {recentSessions.length === 0 ? <p className={css.activityUnknown}>{t('activity.noSessions')}</p>
          : <ul className={css.activityRows}>
            {recentSessions.map(session => <SessionActivityRow key={session.id} {...props} session={session} />)}
          </ul>}
      </section>
      <section className={css.activitySection} aria-labelledby="task-activity-jobs">
        <h3 id="task-activity-jobs">{t('activity.background')}</h3>
        {!canReadJobs ? <p className={css.activityUnknown} role="note">{t('activity.jobsRestricted')}</p>
          : snapshot.catalogError === true ? <div className={css.activityUnknown} role="alert">
            <span>{t('activity.jobsError')}</span>
            <Button size="sm" variant="outline" onClick={() => { setCatalogRetry(value => value + 1) }}>{t('activity.retry')}</Button>
          </div>
            : snapshot.catalog === undefined ? <p aria-live="polite">{t('activity.jobsLoading')}</p>
              : owners.length === 0 && unowned.length === 0 ? <p className={css.activityUnknown}>{t('activity.noJobs')}</p>
                : <ul className={css.activityRows}>
                  {owners.map(([ownerId, jobRows]) => <OwnerJobGroup key={ownerId}
                    {...props} sessionId={ownerId} jobRows={jobRows}
                    title={sessions.byId[ownerId]?.displayTitle ?? String(ownerId)} />)}
                  {unowned.map(job => <li key={String(job.id)} className={css.activityRow}>
                    <div className={css.activityRowCopy}><strong>{job.label}</strong><span>{jobT(`status.${job.status}`)}</span></div>
                    <p className={css.activityUnknown}>{t('activity.ownerUnknown')}</p>
                  </li>)}
                </ul>}
      </section>
      <section className={css.activitySection} aria-labelledby="task-activity-scheduled">
        <h3 id="task-activity-scheduled">{t('activity.scheduled')}</h3>
        {scheduled.length === 0 ? <p className={css.activityUnknown}>{t('activity.noScheduled')}</p>
          : <ul className={css.activityRows}>{scheduled.slice()
            .toSorted((left, right) => Date.parse(right.updatedAt ?? right.createdAt ?? '') - Date.parse(left.updatedAt ?? left.createdAt ?? ''))
            .slice(0, 5).map(entry => <li key={String(entry.id)} className={css.activityRow}>
              <div className={css.activityRowHead}>
                <div className={css.activityRowCopy}>
                  <strong>{scheduleLabel(entry)}</strong>
                  <span>{t(`status.${entry.status}`)}</span>
                  {entry.lastDelivery !== undefined && <span>{t('activity.deliveryUnknown')}</span>}
                </div>
                <Button size="sm" variant="outline" onClick={() => { openScheduled(entry.id) }}>{t('activity.openTask')}</Button>
              </div>
            </li>)}</ul>}
      </section>
    </div>
  </section>
}

function SessionActivityRow(props: TaskActivityProps & { session: NonNullable<SessionListState['byId'][SessionId]> }) {
  const { session, useSessionAccess, loadRecentTurns, canOpenSession, openSession, t } = props
  const canReadEvents = useSessionAccess(session.id, 'session/events')
  const [turns, setTurns] = useState<Awaited<ReturnType<TaskActivityProps['loadRecentTurns']>>>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setTurns(undefined)
    setFailed(false)
    if (!canReadEvents) return () => { active = false; controller.abort() }
    void loadRecentTurns(session.id, session.running, controller.signal).then((value) => {
      if (active) setTurns(value)
    }, () => {
      if (active) setFailed(true)
    })
    return () => { active = false; controller.abort() }
  }, [canReadEvents, loadRecentTurns, session.id, session.running, session.updatedAt])
  return (
    <li className={css.activityRow}>
      <div className={css.activityRowHead}>
        <div className={css.activityRowCopy}>
          <strong>{session.displayTitle}</strong>
          <span>{t(session.running ? 'activity.session.running' : 'activity.session.idle')}</span>
          <span>{t('activity.lastSeen', { time: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(session.updatedAt) })}</span>
        </div>
        <Button size="sm" variant="outline" disabled={!canReadEvents || !canOpenSession(session.id)} onClick={() => { openSession(session.id) }}>{t('activity.openLog')}</Button>
      </div>
      {!canReadEvents ? <p className={css.activityUnknown} role="note">{t('activity.eventsRestricted')}</p>
        : failed ? <p className={css.activityUnknown} aria-live="polite">{t('activity.turnUnknown')}</p>
          : turns === undefined ? <p className={css.activityUnknown} aria-live="polite">{t('activity.turnsLoading')}</p>
            : turns.length === 0 ? <p className={css.activityUnknown}>{t('activity.turnUnknown')}</p>
              : <ul className={css.activityJobRows} aria-label={t('activity.turnsForSession', { title: session.displayTitle })}>
                {turns.map(turn => <li key={turn.turn}>
                  <span>{t('activity.turnLabel', { turn: turn.turn })}</span>
                  <span>{t(`activity.turn.${turn.state}`)}</span>
                  <time dateTime={new Date(turn.time).toISOString()}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(turn.time)}</time>
                </li>)}
              </ul>}
    </li>
  )
}
