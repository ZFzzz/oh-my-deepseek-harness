// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { JobsSource, JobsSnapshot } from '@deepseek-ai/dsh-api-job-controller/client'
import type { JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'
import type { ScheduleCatalogEntry, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import { en as jobEn } from '../../ui-jobs/src/client/locales.ts'
import { en } from '../src/client/task-manager-locales.ts'
import { TaskActivity } from '../src/client/TaskActivity.tsx'
import type { TaskActivityProps } from '../src/client/TaskActivity.tsx'

afterEach(cleanup)

const id = 'activity-session' as SessionId
const sessions: SessionListState = {
  ids: [id],
  byId: { [id]: { id, displayTitle: 'Recent work', running: false, blank: false, updatedAt: 1, retainedBy: {} } },
  phase: 'ready', projectionsBySession: {},
}
const jobsSnapshot = { rows: {}, catalog: [], observed: {} } as const
const jobs: JobsSource = {
  getSnapshot: () => jobsSnapshot,
  subscribe: () => () => {},
}

function mount(overrides: Partial<TaskActivityProps> = {}) {
  const props: TaskActivityProps = {
    sessions, jobs, scheduled: [], scheduleLabel: () => 'Scheduled task', openScheduled: vi.fn(),
    useJobs: () => { throw new Error('job panel was not opened') },
    watchCatalog: () => () => {},
    watchRows: vi.fn(() => () => {}),
    observe: () => () => {},
    killJob: async () => true,
    openSession: vi.fn(), canOpenSession: () => true,
    loadRecentTurns: vi.fn(async () => [
      { turn: 1, time: 10, state: 'completed' as const },
      { turn: 2, time: 20, state: 'error' as const },
      { turn: 3, time: 30, state: 'running' as const },
    ]),
    t: makeTranslate(en), jobT: makeTranslate(jobEn),
    ...allowAllAccess,
    ...overrides,
  }
  const view = render(<TaskActivity {...props} />)
  return { props, view }
}

describe('TaskActivity', () => {
  it('projects only the recent event-window turn outcomes supplied by the reader', async () => {
    mount()
    expect(await screen.findByText('Completed')).toBeTruthy()
    expect(screen.getByText('Failed')).toBeTruthy()
    expect(screen.getByText('Running')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open log' }).hasAttribute('disabled')).toBe(false)
  })

  it('does not read or expose turn details without session/events access', async () => {
    const loadRecentTurns = vi.fn(async () => [{ turn: 1, time: 10, state: 'completed' as const }])
    mount({ useSessionAccess: (_sessionId, action) => action !== 'session/events' && action !== 'session/follow', loadRecentTurns })
    expect(screen.getByText('Turn history is not available to this peer.')).toBeTruthy()
    expect(loadRecentTurns).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Open log' }).hasAttribute('disabled')).toBe(true)
  })

  it('keeps the outcome unknown when the retained event window has no matching start', async () => {
    mount({ loadRecentTurns: vi.fn(async () => []) })
    expect(await screen.findByText('No recent turn outcome is shown. Open the session log to inspect it.')).toBeTruthy()
  })


  it('keeps catalog jobs for an owner outside the recent-session rows and applies output/kill gates', async () => {
    const olderOwner = 'older-job-owner' as SessionId
    const job: JobView = {
      id: 'bash-retained' as JobId, kind: 'bash', label: 'background build', owner: olderOwner,
      status: 'running', startedAt: 1, output: { total: 3, earliest: 0 },
    }
    const jobState: JobsSnapshot = { rows: { [olderOwner]: [job] }, catalog: [job], observed: { [String(job.id)]: { jobId: job.id, text: 'build output line', gapBefore: false, streaming: true } } }
    const observed = vi.fn(() => () => {})
    const killJob = vi.fn(async () => true)
    const { props } = mount({
      jobs: { getSnapshot: () => jobState, subscribe: () => () => {} },
      useJobs: select => select(jobState),
      observe: observed,
      killJob,
    })
    expect(screen.getByText(String(olderOwner))).toBeTruthy()
    expect(screen.queryByText('older-job-owner', { selector: 'strong' })).toBeTruthy()
    const manage = screen.getByRole('button', { name: 'View output and controls' })
    fireEvent.click(manage)
    await waitFor(() => { expect(props.watchRows).toHaveBeenCalledWith(olderOwner) })
    fireEvent.click(screen.getByRole('button', { name: '1 background job' }))
    const expand = await screen.findByRole('button', { name: 'Show live output of background build' })
    fireEvent.click(expand)
    await waitFor(() => { expect(observed).toHaveBeenCalledWith(olderOwner, job.id) })
    expect(await screen.findByText('build output line')).toBeTruthy()
    const stop = await screen.findByRole('button', { name: 'Stop task background build' })
    fireEvent.click(stop)
    fireEvent.click(screen.getByRole('button', { name: 'Click again to confirm' }))
    await waitFor(() => { expect(killJob).toHaveBeenCalledWith(olderOwner, job.id) })
  })


  it('hides stop controls when job/kill is not granted', async () => {
    const owner = 'restricted-job-owner' as SessionId
    const job: JobView = { id: 'bash-restricted' as JobId, kind: 'bash', label: 'restricted job', owner, status: 'running', startedAt: 1, output: { total: 0, earliest: 0 } }
    const state: JobsSnapshot = { rows: { [owner]: [job] }, catalog: [job], observed: {} }
    mount({ jobs: { getSnapshot: () => state, subscribe: () => () => {} }, useJobs: select => select(state),
      useSessionAccess: (_sessionId, action) => action !== 'job/kill' })
    fireEvent.click(screen.getByRole('button', { name: 'View output and controls' }))
    fireEvent.click(screen.getByRole('button', { name: '1 background job' }))
    expect(screen.queryByRole('button', { name: 'Stop task restricted job' })).toBeNull()
  })

  it('aborts an in-flight retained turn read when its row unmounts', () => {
    let signal: AbortSignal | undefined
    const never = new Promise<readonly { turn: number; time: number; state: 'unknown' }[]>(() => {})
    const { view } = mount({ loadRecentTurns: (_id, _running, requestSignal) => { signal = requestSignal; return never } })
    expect(signal?.aborted).toBe(false)
    view.unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('shows scheduled delivery without claiming that its turn succeeded', () => {
    const entry = {
      kind: 'rrule', id: 'scheduled-1' as ScheduleId, title: 'Daily summary', prompt: 'Summarize',
      rrule: 'DTSTART:20261201T090000Z\nRRULE:FREQ=DAILY', scheduledAt: '2026-12-01T09:00:00.000Z',
      target: { kind: 'session', sessionId: id }, involvedSessionIds: [id], status: 'active',
      createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-01T08:00:00.000Z',
      lastDelivery: { scheduledAt: '2026-12-01T09:00:00.000Z', deliveredAt: '2026-12-01T09:00:03.000Z', targetSessionId: id, messageId: 'message-1' },
    } as ScheduleCatalogEntry
    const openScheduled = vi.fn()
    mount({ scheduled: [entry], scheduleLabel: () => 'Daily summary', openScheduled })
    expect(screen.getByText('Delivery recorded; execution outcome is unknown here.')).toBeTruthy()
    screen.getByRole('button', { name: 'Open task' }).click()
    expect(openScheduled).toHaveBeenCalledWith(entry.id)
  })
})
