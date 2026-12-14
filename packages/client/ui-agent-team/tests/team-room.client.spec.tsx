// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TeamTaskId } from '@deepseek-ai/dsh-agent-team/client'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate, RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { TeamRoom, type TeamRoomProps } from '../src/client/TeamRoom.tsx'
import { TeamRoomEntry, type TeamRoomEntryProps } from '../src/client/TeamRoomEntry.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
const ROOT = SessionId('root')
const CHILD = SessionId('reviewer')

function bench() {
  const sessions = createSnapshotStore<SessionListState>({
    ids: [ROOT, CHILD], phase: 'ready', byId: {},
    projectionsBySession: {
      [ROOT]: { state: 'ready', error: null, values: {
        agentTeam: { enabled: true, deletedActivity: [], tasks: [] },
        subagentCatalog: [{ id: CHILD, createdAt: 1, mode: 'continuable', name: 'reviewer', label: '审查员 · 检查并发问题' }],
        teamActivity: { dropped: 0, items: [{ seq: SessionSeq(4), at: 1_000, kind: 'message', senderId: CHILD, text: '已确认竞态条件' }] },
      } },
      [CHILD]: { state: 'ready', error: null, values: {
        subagentCatalog: [],
        modelSelection: { next: { provider: 'gemini', model: 'gemini-test' }, lastUsed: null },
        teamActivity: { dropped: 2, items: [{ seq: SessionSeq(1), at: 2_000, kind: 'update', text: '已完成复核' }] },
      } },
    },
  })
  const statuses = createSnapshotStore(new Map())
  const watchMembers = vi.fn<TeamRoomProps['watchMembers']>(() => vi.fn())
  const props = {
    sessionId: ROOT,
    useSessions: bindSnapshotSelector(sessions),
    useSessionStatus: bindSnapshotSelector(statuses),
    useProjection: ((key: 'agentTeam' | 'modelSelection', selector?: (value: object | undefined) => unknown) => bindSnapshotSelector(sessions)((state) => {
      const value = state.projectionsBySession[ROOT]?.values[key]
      return selector === undefined ? value : selector(value)
    })) as TeamRoomProps['useProjection'],
    useTabInfo: () => ({ tab: { visible: true } }),
    watchMembers, openMember: vi.fn(), t: makeTranslate(zh),
  } as TeamRoomProps
  return { props, sessions, watchMembers }
}

describe('team collaboration room', () => {
  it('keeps the enabled catalog-footer room entry available for an empty team and hides it when Team mode is off', () => {
    const b = bench()
    const openRoom = vi.fn()
    const dismissCatalog = vi.fn()
    const entry = { ...b.props, openRoom, dismissCatalog } as TeamRoomEntryProps
    render(<TeamRoomEntry {...entry} />)
    fireEvent.click(screen.getByRole('button', { name: '打开协作室' }))
    expect(openRoom).toHaveBeenCalledOnce()
    expect(dismissCatalog).toHaveBeenCalledOnce()
    act(() => {
      const prior = b.sessions.getSnapshot()
      b.sessions.set({ ...prior, projectionsBySession: { [ROOT]: { state: 'ready', error: null, values: { agentTeam: { enabled: false, deletedActivity: [], tasks: [] } } } } })
    })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows recorded roles, models and attributed messages with navigation to the real member', () => {
    const b = bench()
    render(<TeamRoom {...b.props} />)
    expect(b.watchMembers).toHaveBeenCalledWith([ROOT, CHILD], expect.any(Function))
    expect(screen.getByText('审查员 · 检查并发问题')).toBeDefined()
    expect(screen.getByText('gemini / gemini-test')).toBeDefined()
    expect(screen.getByText('reviewer → 主智能体')).toBeDefined()
    expect(screen.getByText('已确认竞态条件')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /审查员 · 检查并发问题/u }))
    expect(b.props.openMember).toHaveBeenCalledWith(CHILD)
  })

  it('loads older room history and deletes multiple selected entries', async () => {
    const b = bench()
    const loadHistory = vi.fn(async () => ({
      items: [
        { seq: SessionSeq(2), at: 500, kind: 'message' as const, senderId: ROOT, text: '派发检查' },
        { seq: SessionSeq(3), at: 750, kind: 'message' as const, senderId: CHILD, text: '开始检查' },
      ],
      beforeSeq: undefined,
    }))
    const deleteActivity = vi.fn(async () => null)
    render(<TeamRoom {...b.props} loadHistory={loadHistory} deleteActivity={deleteActivity} />)
    fireEvent.click(screen.getByRole('button', { name: '查看更早记录' }))
    expect(await screen.findByText('派发检查')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '选择记录' }))
    const checkboxes = screen.getAllByRole('checkbox')
    fireEvent.click(checkboxes[0]!)
    fireEvent.click(checkboxes[1]!)
    fireEvent.click(screen.getByRole('button', { name: '删除所选（2）' }))
    await waitFor(() => expect(deleteActivity).toHaveBeenCalledWith([
      { sessionId: CHILD, seq: SessionSeq(2) },
      { sessionId: CHILD, seq: SessionSeq(3) },
    ]))
  })

  it('applies the explicitly selected team, showing a failed write until it is retried', async () => {
    const b = bench()
    const apply = vi.fn(async (_id: string) => 'Host unavailable' as string | null)
    const list = vi.fn(async () => [{ id: 'review', name: '开发与审查' }])
    const openTeamSettings = vi.fn()
    render(<TeamRoom {...b.props} teamActions={{ list, apply }} openTeamSettings={openTeamSettings} />)
    const select = await screen.findByRole('combobox', { name: '选择团队' })
    const applyButton = screen.getByRole('button', { name: '应用团队' })
    expect(applyButton).toHaveProperty('disabled', true)
    fireEvent.change(select, { target: { value: 'review' } })
    fireEvent.click(applyButton)
    expect((await screen.findByRole('alert')).textContent).toContain('Host unavailable')
    expect(apply).toHaveBeenCalledExactlyOnceWith('review')
    apply.mockResolvedValueOnce(null)
    fireEvent.click(applyButton)
    await waitFor(() => { expect(applyButton).toHaveProperty('disabled', true) })
    expect(apply).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: '编辑团队' }))
    expect(openTeamSettings).toHaveBeenCalledOnce()
  })

  it('distinguishes undispatched roles, the saved default model, and the model actually used', () => {
    const b = bench()
    const prior = b.sessions.getSnapshot()
    const root = prior.projectionsBySession[ROOT]!
    const child = prior.projectionsBySession[CHILD]!
    const first = 'task-1' as TeamTaskId
    const second = 'task-2' as TeamTaskId
    b.sessions.set({ ...prior, projectionsBySession: {
      [ROOT]: { ...root, values: { ...root.values, agentTeam: {
        enabled: true,
        deletedActivity: [],
        appliedTeam: { id: 'review', name: '开发与审查', roles: [
          { name: '审查员', responsibilityPrompt: '检查风险', provider: 'gemini', model: 'gemini-default' },
          { name: '开发员', responsibilityPrompt: '完成实现' },
        ] },
        tasks: [
          { id: first, revision: 1, subject: '完成实现', description: '', status: 'pending', ready: true, blockedBy: [], writeScopes: [], writeScopeWarnings: [] },
          { id: second, revision: 2, subject: '审查实现', description: '', status: 'pending', ready: false, blockedBy: [first], writeScopes: [], writeScopeWarnings: [] },
        ],
        latestHandoffs: [{ taskId: second, fromOwnerId: ROOT, toOwnerId: CHILD, at: 1_000 }],
      } } },
      [CHILD]: { ...child, values: { ...child.values, modelSelection: {
        next: { provider: 'gemini', model: 'gemini-next' }, lastUsed: { provider: 'gemini', model: 'gemini-used' },
      } } },
    } })
    render(<TeamRoom {...b.props} />)
    expect(screen.getByText('当前团队：开发与审查')).toBeDefined()
    expect(screen.getAllByText('待调度')).toHaveLength(1)
    expect(screen.getByText('默认模型：gemini / gemini-default')).toBeDefined()
    expect(screen.getByText('实际模型：gemini / gemini-used')).toBeDefined()
    expect(screen.getByText('等待完成：完成实现')).toBeDefined()
    expect(screen.getByText('最近转派：主智能体 → reviewer')).toBeDefined()
  })

  it('updates real activity without reacquiring members and releases observation when hidden', () => {
    const b = bench()
    const release = vi.fn()
    b.watchMembers.mockReturnValue(release)
    const view = render(<TeamRoom {...b.props} />)
    act(() => {
      const prior = b.sessions.getSnapshot()
      b.sessions.set({ ...prior, projectionsBySession: { ...prior.projectionsBySession, [CHILD]: { state: 'ready', error: null, values: {
        subagentCatalog: [], teamActivity: { dropped: 0, items: [{ seq: SessionSeq(2), at: 3_000, kind: 'update', text: '新的执行进度' }] },
      } } } })
    })
    expect(screen.getByText('新的执行进度')).toBeDefined()
    expect(b.watchMembers).toHaveBeenCalledTimes(1)
    const useTabInfo = (() => ({ tab: { visible: false } })) as TeamRoomProps['useTabInfo']
    view.rerender(<TeamRoom {...b.props} useTabInfo={useTabInfo} />)
    expect(release).toHaveBeenCalledOnce()
    view.unmount()
    expect(release).toHaveBeenCalledOnce()
  })

  it('keeps loaded activity visible beside query errors and retries member observation', () => {
    const b = bench()
    render(<TeamRoom {...b.props} />)
    act(() => {
      const prior = b.sessions.getSnapshot()
      b.sessions.set({ ...prior, projectionsBySession: { ...prior.projectionsBySession, [CHILD]: {
        ...prior.projectionsBySession[CHILD]!, state: 'error', error: new RemoteError('gateway/internal', 'offline', {}),
      } } })
    })
    expect(screen.getByRole('alert').textContent).toContain('offline')
    expect(screen.getByText('已确认竞态条件')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(b.watchMembers).toHaveBeenCalledTimes(2)
  })
})
