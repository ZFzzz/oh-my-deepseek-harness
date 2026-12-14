// @vitest-environment jsdom
/**
 * The memory center page over a fake catalog snapshot: Host search and
 * filters, the record editor's save and typed rejection paths, and the
 * confirmed deletion flow.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { MemoryCandidate, MemoryCandidateDecisionRequest, MemoryListRequest, MemoryProjectPauseRequest, MemoryRecallVerifyRequest, MemoryRecallVerifyResult, MemorySaveRequest, MemoryView } from '@deepseek-ai/dsh-nq-memory/types'
import type { MemoryExportResult } from '@deepseek-ai/dsh-nq-memory'
import { MemoryCenterPage, type MemoryCenterPageProps } from '../src/client/MemoryCenterPage.tsx'
import type {
  MemoryCatalogSnapshot, MemoryDeleteOutcome, MemoryExportOutcome, MemoryImportOutcome, MemorySaveOutcome,
} from '../src/client/memory-source.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t: MemoryCenterPageProps['t'] = makeTranslate(zh, commonZh)

function makeRecord(over: Partial<MemoryView> = {}): MemoryView {
  return {
    id: 'm-1', layer: 'long', scope: 'owner', ownerId: 'local', sessionId: 's-1',
    sourceChannel: 'web', title: '中文回答偏好', content: '回答默认使用中文', tags: ['偏好'],
    importance: 4, createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000,
    accessedAt: 1_700_000_000_000, expiresAt: null, status: 'active',
    ...over,
  }
}

function snapshotOf(records: readonly MemoryView[], over: Partial<MemoryCatalogSnapshot> = {}): MemoryCatalogSnapshot {
  return { records, offset: 0, status: 'ready', settled: true, deleting: [], ...over }
}

interface Actions {
  onDecideCandidate: (request: MemoryCandidateDecisionRequest) => Promise<boolean>
  onOpenSourceSession: (sessionId: string) => void
  onSetAutomationPaused: (paused: boolean) => Promise<boolean>
  onSave: (request: MemorySaveRequest) => Promise<MemorySaveOutcome>
  onDelete: (id: string) => Promise<MemoryDeleteOutcome>
  onSetProjectPaused: (request: MemoryProjectPauseRequest) => Promise<boolean>
  onRetry: () => Promise<void>
  onQuery: (request: MemoryListRequest) => Promise<void>
  onExport: () => Promise<MemoryExportOutcome>
  onImport: (records: readonly MemoryView[]) => Promise<MemoryImportOutcome>
  onVerifyRecall: (request: MemoryRecallVerifyRequest) => Promise<MemoryRecallVerifyResult | { readonly failed: 'transport' }>
}

/** One backup envelope the export action hands to the download helper. */
const envelope: MemoryExportResult = {
  format: 'nq-memory-export', version: 1, exportedAt: 1_700_000_000_000, ownerId: 'local', records: [makeRecord()],
}

function actionsOf(over: Partial<Actions> = {}): Actions {
  return {
    onDecideCandidate: vi.fn(() => Promise.resolve(true)),
    onOpenSourceSession: vi.fn(),
    onSetAutomationPaused: vi.fn(() => Promise.resolve(true)),
    onSave: vi.fn(() => Promise.resolve({ saved: makeRecord() })),
    onDelete: vi.fn((): Promise<MemoryDeleteOutcome> => Promise.resolve('deleted')),
    onSetProjectPaused: vi.fn(() => Promise.resolve(true)),
    onRetry: vi.fn(() => Promise.resolve()),
    onQuery: vi.fn(() => Promise.resolve()),
    onExport: vi.fn((): Promise<MemoryExportOutcome> => Promise.resolve({ exported: envelope })),
    onImport: vi.fn((): Promise<MemoryImportOutcome> => Promise.resolve({ imported: 1, duplicates: 2, rejected: 3 })),
    onVerifyRecall: vi.fn((): Promise<MemoryRecallVerifyResult> => Promise.resolve({ ok: true, paused: false, records: [], text: '' })),
    ...over,
  }
}

function renderPage(snapshot: MemoryCatalogSnapshot, actions: Actions) {
  const props = {
    useCatalog: (select: (value: MemoryCatalogSnapshot) => unknown) => select(snapshot),
    ...actions,
    t,
  } as unknown as MemoryCenterPageProps
  return render(<MemoryCenterPage {...props} />)
}

describe('MemoryCenterPage', () => {
  it('shows candidate provenance, opens its source session, and requires an explicit review action', () => {
    const candidate: MemoryCandidate = {
      id: 'candidate-1', ownerId: 'local', channel: 'web', sessionId: 'session-source', sourceRevision: 2,
      sourceSeq: 45, extractedAt: 1_700_100_000_000, extractor: 'model-a', title: '候选偏好',
      content: '回答默认使用中文', tags: ['偏好'], confidence: 0.92, status: 'pending',
    }
    const actions = actionsOf()
    renderPage(snapshotOf([], { candidates: [candidate] }), actions)
    expect(screen.getByText('来源证据')).toBeTruthy()
    expect(screen.getByText(/seq 45/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '打开来源会话' }))
    expect(actions.onOpenSourceSession).toHaveBeenCalledWith('session-source')
    expect(screen.getByRole('button', { name: '确认保存' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '拒绝' })).toBeTruthy()
  })

  it('shows recall metadata and lets a project be paused from its record', async () => {
    const projectKey = 'a'.repeat(64)
    const record = makeRecord({ projectKey, accessedAt: 1_700_100_000_000 })
    const actions = actionsOf({ onSetProjectPaused: vi.fn(() => Promise.resolve(false)) })
    renderPage(snapshotOf([record]), actions)
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    expect(screen.getByText('来源会话')).toBeTruthy()
    expect(screen.getByText('最近自动召回')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: '暂停此项目的记忆' }))
    await screen.findByRole('alert')
    expect(actions.onSetProjectPaused).toHaveBeenCalledWith({ projectKey, paused: true })
  })

  it('allows resuming a project with no records remaining', () => {
    const projectKey = 'a'.repeat(64)
    const actions = actionsOf()
    renderPage(snapshotOf([], { pausedProjectKeys: [projectKey] }), actions)
    fireEvent.click(screen.getByRole('button', { name: '恢复记忆' }))
    expect(actions.onSetProjectPaused).toHaveBeenCalledWith({ projectKey, paused: false })
  })

  it('uses Host search, layer and archive filters and changes pages', () => {
    const actions = actionsOf()
    renderPage(snapshotOf([makeRecord()], { nextOffset: 50 }), actions)
    expect(screen.getByText('中文回答偏好')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    expect(actions.onQuery).toHaveBeenLastCalledWith({ query: '', includeArchived: false, offset: 50, limit: 50 })
    fireEvent.change(screen.getByPlaceholderText('搜索标题、内容或标签…'), { target: { value: '构建' } })
    expect(actions.onQuery).toHaveBeenLastCalledWith({ query: '构建', includeArchived: false, offset: 0, limit: 50 })
    fireEvent.click(screen.getByRole('tab', { name: '短期' }))
    expect(actions.onQuery).toHaveBeenLastCalledWith({ query: '构建', layers: ['short'], includeArchived: false, offset: 0, limit: 50 })
    fireEvent.click(screen.getByRole('switch', { name: '含已归档' }))
    expect(actions.onQuery).toHaveBeenLastCalledWith({ query: '构建', layers: ['short'], includeArchived: true, offset: 0, limit: 50 })
  })

  it('shows the empty state and the retry notice', () => {
    const actions = actionsOf()
    const empty = renderPage(snapshotOf([]), actions)
    expect(screen.getByText(zh['list.empty'])).toBeTruthy()
    cleanup()

    renderPage(snapshotOf([], { status: 'error', settled: false }), actions)
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(actions.onRetry).toHaveBeenCalledTimes(1)
    expect(empty.container).toBeTruthy()
  })

  it('opens the selected record in the editor and saves the corrected fields', async () => {
    const record = makeRecord()
    const actions = actionsOf({ onSave: vi.fn(() => Promise.resolve({ saved: { ...record, title: '修正后的标题' } })) })
    renderPage(snapshotOf([record]), actions)
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    const title = screen.getByPlaceholderText('一句话概括这条记忆') as HTMLInputElement
    expect(title.value).toBe('中文回答偏好')
    fireEvent.change(title, { target: { value: '修正后的标题' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(actions.onSave).toHaveBeenCalledTimes(1) })
    expect(actions.onSave).toHaveBeenCalledWith(expect.objectContaining({
      id: 'm-1', title: '修正后的标题', content: '回答默认使用中文', layer: 'long',
    }))
  })

  it('creates a record from the empty draft and keeps the draft on a sensitive rejection', async () => {
    const actions = actionsOf({ onSave: vi.fn((): Promise<MemorySaveOutcome> => Promise.resolve({ failed: 'sensitive-content' })) })
    renderPage(snapshotOf([]), actions)
    fireEvent.click(screen.getByRole('button', { name: '新建记忆' }))
    fireEvent.change(screen.getByPlaceholderText('一句话概括这条记忆'), { target: { value: '密钥备注' } })
    fireEvent.change(screen.getByPlaceholderText('要长期保留的事实、偏好或经验'), { target: { value: 'sk-12345' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['save.sensitive']) })
    expect(screen.getByPlaceholderText<HTMLInputElement>('一句话概括这条记忆').value).toBe('密钥备注')
    expect(actions.onSave).toHaveBeenCalledWith(expect.objectContaining({ title: '密钥备注', content: 'sk-12345' }))
    expect((actions.onSave as ReturnType<typeof vi.fn>).mock.calls[0]![0]).not.toHaveProperty('id')
  })

  it('requires a title and content before saving', () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    fireEvent.click(screen.getByRole('button', { name: '新建记忆' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('一句话概括这条记忆'), { target: { value: '只有标题' } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('要长期保留的事实、偏好或经验'), { target: { value: '内容' } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(false)
  })

  it('deletes only after the confirmation and closes the editor on the acknowledged removal', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([makeRecord()]), actions)
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    const dialog = screen.getByRole('dialog', { name: '删除这条记忆？' })
    expect(actions.onDelete).not.toHaveBeenCalled()
    // The dialog header close button shares the cancel label; the footer button is the last match.
    const cancels = within(dialog).getAllByRole('button', { name: '取消' })
    fireEvent.click(cancels[cancels.length - 1]!)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(actions.onDelete).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }))
    await waitFor(() => { expect(actions.onDelete).toHaveBeenCalledWith('m-1') })
    await waitFor(() => { expect(screen.queryByPlaceholderText('一句话概括这条记忆')).toBeNull() })
  })

  it('keeps the editor open and reports a failed deletion', async () => {
    const actions = actionsOf({ onDelete: vi.fn((): Promise<MemoryDeleteOutcome> => Promise.resolve('failed')) })
    renderPage(snapshotOf([makeRecord()]), actions)
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['delete.error']) })
    expect(screen.getByPlaceholderText('一句话概括这条记忆')).toBeTruthy()
  })

  it('shows the owner partition and creation time beside the channel source', () => {
    renderPage(snapshotOf([makeRecord()]), actionsOf())
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    expect(screen.getByText('归属')).toBeTruthy()
    expect(screen.getByText('local')).toBeTruthy()
    expect(screen.getByText('创建于')).toBeTruthy()
    expect(screen.getByText('来源')).toBeTruthy()
    expect(screen.getByText('web')).toBeTruthy()
  })

  it('exports every record as one JSON download', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:memory-export')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const actions = actionsOf()
      renderPage(snapshotOf([makeRecord()]), actions)
      fireEvent.click(screen.getByRole('button', { name: '导出 JSON' }))
      await waitFor(() => { expect(actions.onExport).toHaveBeenCalledTimes(1) })
      await waitFor(() => { expect(click).toHaveBeenCalledTimes(1) })
      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:memory-export')
    } finally {
      createObjectURL.mockRestore()
      revokeObjectURL.mockRestore()
      click.mockRestore()
    }
  })

  it('reports a failed export without a download', async () => {
    const actions = actionsOf({ onExport: vi.fn((): Promise<MemoryExportOutcome> => Promise.resolve({ failed: 'transport' })) })
    renderPage(snapshotOf([makeRecord()]), actions)
    fireEvent.click(screen.getByRole('button', { name: '导出 JSON' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['export.error']) })
  })

  it('imports a valid export file and reports the per-status counts', async () => {
    const actions = actionsOf()
    const { container } = renderPage(snapshotOf([makeRecord()]), actions)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([JSON.stringify(envelope)], 'backup.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => { expect(actions.onImport).toHaveBeenCalledWith(envelope.records) })
    await waitFor(() => {
      expect(screen.getByText('导入完成：新增 1 条，跳过重复 2 条，拒绝 3 条。')).toBeTruthy()
    })
  })

  it('rejects an invalid export file before any Remote call', async () => {
    const actions = actionsOf()
    const { container } = renderPage(snapshotOf([makeRecord()]), actions)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['{"hello":"world"}'], 'foreign.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['import.invalidFile']) })
    expect(actions.onImport).not.toHaveBeenCalled()
  })

  it('reports a failed import without counts', async () => {
    const actions = actionsOf({ onImport: vi.fn((): Promise<MemoryImportOutcome> => Promise.resolve({ failed: 'transport' })) })
    const { container } = renderPage(snapshotOf([makeRecord()]), actions)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([JSON.stringify(envelope)], 'backup.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['import.error']) })
  })

  it('assigns a project convention through the workspace picker and saves the digest', async () => {
    const projectKey = 'a'.repeat(64)
    const actions = actionsOf()
    renderPage(snapshotOf([], { projects: [{ projectKey, path: '/tmp/project-a', title: 'project-a' }] }), actions)
    fireEvent.click(screen.getByRole('button', { name: '新建记忆' }))
    fireEvent.change(screen.getByPlaceholderText('一句话概括这条记忆'), { target: { value: '发版冒烟约定' } })
    fireEvent.change(screen.getByPlaceholderText('要长期保留的事实、偏好或经验'), { target: { value: '发版前先做冒烟验证' } })
    fireEvent.click(screen.getByRole('tab', { name: '项目约定' }))
    // The project is unselected, so the save stays unavailable.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
    fireEvent.change(screen.getByRole('combobox', { name: '所属项目' }), { target: { value: projectKey } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(actions.onSave).toHaveBeenCalledTimes(1) })
    expect(actions.onSave).toHaveBeenCalledWith(expect.objectContaining({ recallScope: 'project', projectKey }))
  })

  it('saves a cross-project preference and demotes it when the layer becomes short', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    fireEvent.click(screen.getByRole('button', { name: '新建记忆' }))
    fireEvent.change(screen.getByPlaceholderText('一句话概括这条记忆'), { target: { value: '回复语言' } })
    fireEvent.change(screen.getByPlaceholderText('要长期保留的事实、偏好或经验'), { target: { value: '默认使用简体中文' } })
    fireEvent.click(screen.getByRole('tab', { name: '跨项目偏好' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(actions.onSave).toHaveBeenCalledWith(expect.objectContaining({ recallScope: 'cross-project' })) })
    cleanup()

    renderPage(snapshotOf([]), actionsOf())
    fireEvent.click(screen.getByRole('button', { name: '新建记忆' }))
    fireEvent.click(screen.getByRole('tab', { name: '跨项目偏好' }))
    // The list filter and the editor both offer a short-term tab; the editor's is last.
    const shortTabs = screen.getAllByRole('tab', { name: '短期' })
    fireEvent.click(shortTabs[shortTabs.length - 1]!)
    expect(screen.getByRole<HTMLButtonElement>('tab', { name: '跨项目偏好' }).disabled).toBe(true)
    expect(screen.getByText(zh['recall.manualHelp'])).toBeTruthy()
  })

  it('verifies a fresh-session recall from the selected record and reports the paused state', async () => {
    const projectKey = 'a'.repeat(64)
    const record = makeRecord({ projectKey })
    const onVerifyRecall = vi.fn()
      .mockResolvedValueOnce({ ok: true, paused: false, records: [{ id: 'm-1', title: '中文回答偏好' }], text: '## Durable memory' })
      .mockResolvedValueOnce({ ok: true, paused: true, records: [], text: '' })
    renderPage(snapshotOf([record], { projects: [{ projectKey, path: '/tmp/project-a', title: 'project-a' }] }), actionsOf({ onVerifyRecall }))
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    // The workspace title replaces the raw digest in the metadata.
    expect(screen.getByText('project-a')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '验证新会话召回' }))
    await waitFor(() => { expect(screen.getByText('新会话将召回这条记忆')).toBeTruthy() })
    expect(onVerifyRecall).toHaveBeenCalledWith({ projectKey, query: '中文回答偏好' })
    expect(screen.getByText('新会话将注入 1 条记忆：')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '验证新会话召回' }))
    await waitFor(() => { expect(screen.getByText(zh['verify.paused'])).toBeTruthy() })
  })

  it('attributes a record stored under a former directory digest to the moved project', async () => {
    const projectKey = 'b'.repeat(64)
    const formerKey = 'c'.repeat(64)
    const record = makeRecord({ projectKey: formerKey })
    renderPage(snapshotOf([record], {
      projects: [{
        projectKey, previousProjectKeys: [formerKey], path: '/tmp/project-b', title: 'project-b',
      }],
    }), actionsOf())
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    // The alias resolves to the workspace title instead of the raw digest.
    expect(screen.getByText('project-b')).toBeTruthy()
    expect(screen.queryByText(formerKey.slice(0, 12))).toBeNull()
  })

  it('reports an excluded record and a failed verification without a success claim', async () => {
    const onVerifyRecall = vi.fn()
      .mockResolvedValueOnce({ ok: true, paused: false, records: [], text: '' })
      .mockResolvedValueOnce({ failed: 'transport' })
    renderPage(snapshotOf([makeRecord()]), actionsOf({ onVerifyRecall }))
    fireEvent.click(screen.getByRole('button', { name: /中文回答偏好/ }))
    fireEvent.click(screen.getByRole('button', { name: '验证新会话召回' }))
    await waitFor(() => { expect(screen.getByText(zh['verify.excluded'])).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '验证新会话召回' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['verify.error']) })
  })

  it('supports dedicated automation model selection, Codex project summary preview, one-click consolidation, and provenance/supersedes chain', async () => {
    const projectKey = 'd'.repeat(64)
    const older = makeRecord({ id: 'm-old', title: '旧规范', supersededBy: 'm-new' })
    const newer = makeRecord({
      id: 'm-new',
      title: '新规范',
      projectKey,
      extractor: 'openai/gpt-4o-mini',
      confidence: 0.94,
      useCount: 7,
      supersedes: ['m-old'],
    })
    const onSetAutomationModel = vi.fn(() => Promise.resolve(true))
    const onSetLifecyclePolicy = vi.fn(() => Promise.resolve(true))
    const onConsolidateNow = vi.fn(() => Promise.resolve({ applied: 2, promoted: 1, demoted: 1, archived: 0, purged: 3, summaryUpdated: true }))
    const props = {
      useCatalog: (select: (value: MemoryCatalogSnapshot) => unknown) => select(snapshotOf([newer, older], {
        projects: [{ projectKey, path: '/tmp/proj', title: 'nq-repo' }],
        automation: {
          available: true,
          enabled: true,
          paused: false,
          usedToday: 120,
          dailyBudget: 120000,
          autoConsolidate: true,
          decayDays: 60,
        },
        automationModels: [{ provider: 'openai', model: 'gpt-4o-mini', label: 'OpenAI · gpt-4o-mini' }],
        projectSummaries: {
          [projectKey]: {
            projectKey,
            summaryText: '- Prefer pnpm and strict TypeScript',
            sourceRecordCount: 4,
            generatedAt: 1_700_000_000_000,
            model: 'openai/gpt-4o-mini',
          },
        },
      })),
      ...actionsOf(),
      onSetAutomationModel,
      onSetLifecyclePolicy,
      onConsolidateNow,
      t,
    } as unknown as MemoryCenterPageProps
    render(<MemoryCenterPage {...props} />)

    expect(screen.getByText(zh['automation.autoModeBadge'])).toBeTruthy()
    expect(screen.getByText('- Prefer pnpm and strict TypeScript')).toBeTruthy()

    // Positive switch: aria-checked="true" when paused=false
    const autoSwitch = screen.getByRole('switch', { name: zh['automation.pause'] })
    expect(autoSwitch.getAttribute('aria-checked')).toBe('true')

    fireEvent.change(screen.getByLabelText(zh['automation.decayLabel']), { target: { value: '90' } })
    await waitFor(() => {
      expect(onSetLifecyclePolicy).toHaveBeenCalledWith({ decayDays: 90 })
    })

    fireEvent.change(screen.getByLabelText(zh['automation.modelLabel']), { target: { value: 'openai\u0000gpt-4o-mini' } })
    await waitFor(() => {
      expect(onSetAutomationModel).toHaveBeenCalledWith({ provider: 'openai', model: 'gpt-4o-mini' })
    })

    fireEvent.click(screen.getByRole('button', { name: zh['automation.consolidateAction'] }))
    await waitFor(() => {
      expect(onConsolidateNow).toHaveBeenCalledWith(projectKey)
      expect(screen.getByText('整理完成：收录 2 条，升级 1 条，降级 1 条，清除 3 条。')).toBeTruthy()
    })

    // Provenance and clickable supersedes chain in detail pane
    fireEvent.click(screen.getByRole('button', { name: /新规范/ }))
    expect(screen.getByText('openai/gpt-4o-mini')).toBeTruthy()
    expect(screen.getByText('94%')).toBeTruthy()
    expect(screen.getByText('7')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'm-old' }))
    expect(screen.getByRole('button', { name: 'm-new' })).toBeTruthy()
  })

  it('renders the Trash filter tab, auto-delete toggle, restore action, and empty-trash confirmation', async () => {
    const trashedRecord = makeRecord({
      id: 'm-trashed',
      title: '过期的临时记忆',
      content: '已进入垃圾箱等待决定',
      layer: 'short',
      status: 'trashed',
      trashedAt: 1_710_000_000_000,
      trashReason: 'expired',
    })
    const onQuery = vi.fn(async () => {})
    const onSetLifecyclePolicy = vi.fn(async () => true)
    const onRestore = vi.fn(async () => true)
    const onEmptyTrash = vi.fn(async () => 1)
    const snapshot = snapshotOf([trashedRecord], {
      candidates: [],
      automation: {
        available: true,
        enabled: true,
        paused: false,
        usedToday: 0,
        dailyBudget: 120_000,
        autoConsolidate: true,
        decayDays: 60,
        autoDeleteTrash: false,
        trashCount: 1,
      },
    })
    const actions = {
      ...actionsOf({ onQuery }),
      onSetLifecyclePolicy,
      onRestore,
      onEmptyTrash,
    } as unknown as Actions
    renderPage(snapshot, actions)

    // Switch to Trash tab
    fireEvent.click(screen.getByText('垃圾箱 (1)'))
    expect(onQuery).toHaveBeenCalledWith({ query: '', onlyTrashed: true, offset: 0, limit: 50 })

    // Toggle auto-delete switch inside Trash bar
    const autoDeleteSwitches = screen.getAllByRole('switch', { name: zh['trash.autoDeleteLabel'] })
    expect(autoDeleteSwitches.length).toBeGreaterThanOrEqual(1)
    fireEvent.click(autoDeleteSwitches[autoDeleteSwitches.length - 1]!)
    await waitFor(() => {
      expect(onSetLifecyclePolicy).toHaveBeenCalledWith({ autoDeleteTrash: true })
    })

    // Restore single trashed record
    fireEvent.click(screen.getByRole('button', { name: zh['trash.restoreAction'] }))
    await waitFor(() => {
      expect(onRestore).toHaveBeenCalledWith('m-trashed')
    })

    // Empty Trash requires confirmation modal
    fireEvent.click(screen.getByRole('button', { name: zh['trash.emptyAction'] }))
    expect(screen.getByText(zh['trash.emptyConfirmTitle'])).toBeTruthy()
    const confirmButtons = screen.getAllByRole('button', { name: zh['trash.emptyAction'] })
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!)
    await waitFor(() => {
      expect(onEmptyTrash).toHaveBeenCalledOnce()
    })
  })
})
