// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ScheduleCatalogEntry, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RunExecutionDetail, type ExecutionTurnSnapshot } from '../src/client/RunExecutionDetail.tsx'
import { TaskEditorFields, newTaskDraft, projectChoices, taskDraft, taskDraftPatch, type TaskEditorDraft } from '../src/client/TaskEditorFields.tsx'
import { zh as managerZh } from '../src/client/task-manager-locales.ts'

afterEach(() => {
  cleanup()
  globalThis.localStorage?.clear()
})

const TASK: ScheduleCatalogEntry = {
  kind: 'rrule',
  id: 'sched-1' as ScheduleId,
  title: '每日巡检任务',
  prompt: '检查线上接口状态并汇总报告',
  status: 'active',
  rrule: 'DTSTART;TZID=Asia/Shanghai:20261210T090000\nRRULE:FREQ=DAILY',
  scheduledAt: '2026-12-12T01:00:00.000Z',
  target: { kind: 'new', create: { cwd: '/tmp/repo' } },
  createdAt: '2026-12-10T01:00:00.000Z',
  updatedAt: '2026-12-11T01:00:00.000Z',
  involvedSessionIds: [],
  lastDelivery: {
    messageId: 'm1' as NonNullable<ScheduleCatalogEntry['lastDelivery']>['messageId'],
    scheduledAt: '2026-12-11T01:00:00.000Z',
    deliveredAt: '2026-12-11T01:00:00.000Z',
    targetSessionId: 'sess-run-1' as SessionId,
  },
}

const TURNS: readonly ExecutionTurnSnapshot[] = [
  {
    turn: 1,
    startedAt: Date.parse('2026-12-10T01:00:00.000Z'),
    endedAt: Date.parse('2026-12-10T01:00:12.000Z'),
    status: 'completed',
    prompt: '第一次巡检',
    tools: [
      {
        id: 'tc-1',
        name: 'web_fetch',
        inputRaw: { method: 'GET', url: 'https://api.example.com/health' },
        inputSummary: '{"method":"GET","url":"https://api.example.com/health"}',
        outputSummary: '{"ok":true}',
        done: true,
      },
    ],
    output: '## 巡检结论\n\n- 接口正常\n- 耗时 **12ms**',
  },
  {
    turn: 2,
    startedAt: Date.parse('2026-12-11T01:00:00.000Z'),
    endedAt: Date.parse('2026-12-11T01:00:08.000Z'),
    status: 'completed',
    prompt: '第二次巡检',
    tools: [],
    output: '全部正常',
  },
]

describe('RunExecutionDetail vertical run list, bulk delete, and large detail modal', () => {
  it('renders vertical run list, opens large detail modal with structured API call & markdown, and supports select-all delete', () => {
    render(
      <RunExecutionDetail
        task={TASK}
        observeTranscript={(_id, onUpdate) => {
          onUpdate({ loading: false, turns: TURNS })
          return () => {}
        }}
        onRunNow={vi.fn()}
        runBusy={false}
        onEditRule={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    // Vertical run list shows both turns (newest first)
    expect(screen.getByText('第 2 次')).toBeTruthy()
    expect(screen.getByText('第 1 次')).toBeTruthy()

    // Click turn 1 to open large detail modal
    fireEvent.click(screen.getByText('第 1 次'))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('每日巡检任务 · 第 1 次执行')
    expect(dialog.textContent).toContain('HTTP 接口')
    expect(dialog.textContent).toContain('GET https://api.example.com/health')
    expect(dialog.textContent).toContain('巡检结论')

    // Close modal via close button
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    // Select all & bulk delete runs
    fireEvent.click(screen.getByText('全选（共 2 次执行）'))
    fireEvent.click(screen.getByRole('button', { name: /删除所选 \(2\)/ }))
    expect(screen.queryByText('第 1 次')).toBeNull()
    expect(screen.queryByText('第 2 次')).toBeNull()
  })

  it('allows selecting standalone execution both when creating a task and when editing an existing task', () => {
    const t = makeTranslate(managerZh)
    const projects = projectChoices([
      { path: '', title: 'ungrouped' },
      { path: '/tmp/repo', title: 'repo' },
    ] as never, '默认工作区')

    // 1. Editing an already-used task bound to /tmp/repo -> switch to standalone
    let currentDraft: TaskEditorDraft = taskDraft(TASK)
    const onChange = vi.fn((next: TaskEditorDraft) => { currentDraft = next })
    const { rerender } = render(
      <TaskEditorFields draft={currentDraft} onChange={onChange} projects={projects} disabled={false} original={TASK} t={t} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /关联工作区/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: '独立执行（不关联项目聊天）' }))
    expect(currentDraft.cwd).toBe('')
    const patch = taskDraftPatch(currentDraft, TASK)
    expect(patch.target).toEqual({ kind: 'new', create: {} })

    // 2. Creating a new task -> starts standalone, switches to repo, and switches back to standalone cleanly
    currentDraft = newTaskDraft()
    rerender(
      <TaskEditorFields draft={currentDraft} onChange={onChange} projects={projects} disabled={false} t={t} />,
    )
    expect(screen.getByRole('button', { name: /关联工作区/ }).textContent).toContain('独立执行（不关联项目聊天）')
    fireEvent.click(screen.getByRole('button', { name: /关联工作区/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /repo/ }))
    expect(currentDraft.cwd).toBe('/tmp/repo')
    rerender(
      <TaskEditorFields draft={currentDraft} onChange={onChange} projects={projects} disabled={false} t={t} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /关联工作区/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: '独立执行（不关联项目聊天）' }))
    expect(currentDraft.cwd).toBe('')
  })
})
