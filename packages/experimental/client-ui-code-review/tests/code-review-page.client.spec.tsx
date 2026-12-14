// @vitest-environment jsdom
/**
 * The code review page over a fake review snapshot: workspace auto-selection,
 * request construction per range mode, start and run failure notices, phase
 * progress, verdict and stale banners, finding filters, checks and gaps,
 * report export, and the recent-run list.
 */
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type {
  CodeReviewReportFormat, CodeReviewRunStatus, CodeReviewRunSummary, CodeReviewStartRequest,
  CodeReviewWorkspace, ReviewCheck, ReviewFinding, ReviewGap, ReviewReport, ReviewTarget, ReviewVerdict,
} from '@deepseek-ai/dsh-nq-code-review/types'
import { CodeReviewPage, type CodeReviewPageProps } from '../src/client/CodeReviewPage.tsx'
import type {
  CodeReviewExportOutcome, CodeReviewSnapshot, CodeReviewStartOutcome,
} from '../src/client/code-review-source.ts'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const t: CodeReviewPageProps['t'] = makeTranslate(zh, commonZh)

const workspaces: readonly CodeReviewWorkspace[] = [
  { id: 'w-1', path: '/repo', title: '主仓库' },
  { id: 'w-2', path: '/other', title: '其他仓库' },
]

function targetOf(over: Partial<ReviewTarget> = {}): ReviewTarget {
  return {
    source: 'local',
    repository: '/repo',
    baseCommit: '1'.repeat(40),
    headCommit: '2'.repeat(40),
    changedFiles: ['a.ts', 'b.ts'],
    files: [
      { path: 'a.ts', status: 'modified', additions: 2, deletions: 1 },
      { path: 'b.ts', status: 'added', additions: 6, deletions: 0 },
    ],
    diff: '--- a/a.ts\n+++ b/a.ts\n',
    diffSha256: 'sha',
    ...over,
  }
}

function findingOf(over: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    id: 'f-1',
    fingerprint: 'fp-1',
    severity: 'high',
    category: 'correctness',
    path: 'a.ts',
    startLine: 3,
    endLine: 5,
    title: '存在空指针风险',
    problem: 'x 为空时直接解引用',
    impact: '请求崩溃',
    evidence: 'const a = 1',
    trigger: '当 x 为空',
    confidence: 0.9,
    verification: 'confirmed',
    origin: 'reviewer',
    ...over,
  }
}

function checkOf(over: Partial<ReviewCheck> = {}): ReviewCheck {
  return {
    name: 'unit', command: ['pnpm', 'test'], exitCode: 0, status: 'passed',
    durationMs: 500, outputSummary: '48 passed', ...over,
  }
}

function gapOf(over: Partial<ReviewGap> = {}): ReviewGap {
  return { code: 'line-out-of-range', message: '行号超出当前文件', path: 'a.ts', ...over }
}

function reportOf(over: Partial<ReviewReport> = {}): ReviewReport {
  return {
    schemaVersion: 1,
    verdict: 'needs-changes',
    target: targetOf(),
    findings: [findingOf()],
    checks: [],
    gaps: [],
    summary: '整体结构清晰',
    provenance: { backend: 'ocr', startedAt: 1, finishedAt: 2, durationMs: 1000, filesReviewed: 2 },
    generatedAt: 2,
    ...over,
  }
}

function runOf(over: Partial<CodeReviewRunStatus> = {}): CodeReviewRunStatus {
  return {
    runId: 'r-1', workspacePath: '/repo', state: 'running',
    startedAt: 1_700_000_000_000, ...over,
  }
}

function snapshotOf(over: Partial<CodeReviewSnapshot> = {}): CodeReviewSnapshot {
  return {
    workspaces, runs: [], status: 'ready', settled: true,
    viewed: null, viewedRunId: null, viewedLoading: false, viewFailure: null,
    starting: false, startFailure: null, cancelling: false,
    ...over,
  }
}

interface Actions {
  onStart: (request: CodeReviewStartRequest) => Promise<CodeReviewStartOutcome>
  onCancel: () => Promise<void>
  onSelectRun: (runId: string) => Promise<void>
  onRetry: () => Promise<void>
  onExport: (runId: string, format: CodeReviewReportFormat) => Promise<CodeReviewExportOutcome>
}

function actionsOf(over: Partial<Actions> = {}): Actions {
  return {
    onStart: vi.fn(() => Promise.resolve({ started: 'r-1' })),
    onCancel: vi.fn(() => Promise.resolve()),
    onSelectRun: vi.fn(() => Promise.resolve()),
    onRetry: vi.fn(() => Promise.resolve()),
    onExport: vi.fn(async (): Promise<CodeReviewExportOutcome> => ({
      ok: true, content: '# report', fileName: 'report.md',
    })),
    ...over,
  }
}

function renderPage(snapshot: CodeReviewSnapshot, actions: Actions) {
  // The renderer delivers the merged framework standard seats at runtime; the
  // fake supplies only the seats this page reads.
  const props = {
    useReview: (select: (value: CodeReviewSnapshot) => unknown) => select(snapshot),
    ...actions,
    t,
  }
  return render(createElement(CodeReviewPage, props as never))
}

describe('CodeReviewPage', () => {
  it('auto-selects the first workspace and starts a working-tree review', () => {
    const actions = actionsOf()
    renderPage(snapshotOf(), actions)
    const select = screen.getByLabelText(zh['workspace.label']) as HTMLSelectElement
    expect(select.value).toBe('/repo')
    fireEvent.click(screen.getByRole('button', { name: zh['run.action'] }))
    expect(actions.onStart).toHaveBeenCalledWith({ workspacePath: '/repo' })
  })

  it('requires a commit in single-commit mode and sends the trimmed SHA', () => {
    const actions = actionsOf()
    renderPage(snapshotOf(), actions)
    fireEvent.click(screen.getByRole('tab', { name: zh['range.commit'] }))
    expect((screen.getByRole<HTMLButtonElement>('button', { name: zh['run.action'] })).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(zh['range.commitPlaceholder']), { target: { value: ' abc123 ' } })
    fireEvent.click(screen.getByRole('button', { name: zh['run.action'] }))
    expect(actions.onStart).toHaveBeenCalledWith({
      workspacePath: '/repo', target: { kind: 'commit', commit: 'abc123' },
    })
  })

  it('sends a ref range with an optional end ref and trimmed background', () => {
    const actions = actionsOf()
    renderPage(snapshotOf(), actions)
    fireEvent.click(screen.getByRole('tab', { name: zh['range.range'] }))
    expect((screen.getByRole<HTMLButtonElement>('button', { name: zh['run.action'] })).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(zh['range.fromPlaceholder']), { target: { value: 'main' } })
    fireEvent.change(screen.getByPlaceholderText(zh['background.placeholder']), { target: { value: ' 修复登录 ' } })
    fireEvent.click(screen.getByRole('button', { name: zh['run.action'] }))
    expect(actions.onStart).toHaveBeenCalledWith({
      workspacePath: '/repo', target: { kind: 'range', from: 'main' }, background: '修复登录',
    })
    fireEvent.change(screen.getByPlaceholderText(zh['range.toPlaceholder']), { target: { value: 'feature' } })
    fireEvent.click(screen.getByRole('button', { name: zh['run.action'] }))
    expect(actions.onStart).toHaveBeenCalledWith({
      workspacePath: '/repo', target: { kind: 'range', from: 'main', to: 'feature' }, background: '修复登录',
    })
  })

  it('shows the typed start rejection notices', () => {
    const cases = [
      ['busy', zh['start.busy']],
      ['unknown-workspace', zh['start.unknownWorkspace']],
      ['invalid-range', zh['start.invalidRange']],
      ['invalid-target', zh['start.invalidTarget']],
      ['provider-unavailable', zh['start.providerUnavailable']],
      ['transport', zh['start.error']],
    ] as const
    for (const [code, copy] of cases) {
      renderPage(snapshotOf({ startFailure: code }), actionsOf())
      expect(screen.getByRole('alert').textContent).toContain(copy)
      cleanup()
    }
  })

  it('marks the active review phase, shows cancel, and disables the run action', () => {
    const actions = actionsOf()
    renderPage(snapshotOf({ viewed: runOf({ phase: 'verifying' }), viewedRunId: 'r-1' }), actions)
    expect(screen.getByRole('status').textContent).toContain(zh['run.running'])
    const current = screen.getByText(zh['phase.verifying']).closest('li')
    expect(current?.getAttribute('aria-current')).toBe('step')
    expect(screen.getByText(zh['phase.reviewing']).closest('li')?.getAttribute('aria-current')).toBeNull()
    expect((screen.getByRole<HTMLButtonElement>('button', { name: zh['run.action'] })).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: zh['run.cancel'] }))
    expect(actions.onCancel).toHaveBeenCalledTimes(1)
    cleanup()
    renderPage(snapshotOf({ viewed: runOf({ phase: 'reviewing' }), viewedRunId: 'r-1', cancelling: true }), actions)
    expect((screen.getByRole<HTMLButtonElement>('button', { name: zh['run.cancelling'] })).disabled).toBe(true)
  })

  it('renders every verdict banner with its tone, the target range, and the summary', () => {
    const cases: readonly [ReviewVerdict, string, string][] = [
      ['block', 'danger', zh['verdict.block']],
      ['needs-changes', 'warning', zh['verdict.needsChanges']],
      ['no-confirmed-issue', 'success', zh['verdict.noConfirmedIssue']],
      ['insufficient-evidence', 'neutral', zh['verdict.insufficientEvidence']],
    ]
    for (const [verdict, tone, copy] of cases) {
      renderPage(snapshotOf({
        viewed: runOf({ state: 'succeeded', finishedAt: 2, report: reportOf({ verdict }) }),
        viewedRunId: 'r-1',
      }), actionsOf())
      const banner = screen.getByText(copy).closest('[data-tone]')
      expect(banner?.getAttribute('data-tone')).toBe(tone)
      expect(screen.getByText('1111111..2222222')).toBeTruthy()
      expect(screen.getByText('2 个文件')).toBeTruthy()
      expect(screen.getByText('整体结构清晰')).toBeTruthy()
      expect(screen.getByText(zh['target.source.local'])).toBeTruthy()
      cleanup()
    }
  })

  it('shows the stale warning for a report whose target moved', () => {
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2, report: reportOf(), stale: true }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByText(zh['target.stale'])).toBeTruthy()
  })

  it('renders a finding card with evidence, impact, trigger, confidence, and suggestion', () => {
    renderPage(snapshotOf({
      viewed: runOf({
        state: 'succeeded', finishedAt: 2,
        report: reportOf({ findings: [findingOf({ suggestion: 'const a = 2' })] }),
      }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByText('存在空指针风险')).toBeTruthy()
    expect(screen.getByText('a.ts:3–5')).toBeTruthy()
    expect(screen.getByText(zh['verification.confirmed'])).toBeTruthy()
    expect(screen.getByText('置信度 90%')).toBeTruthy()
    expect(screen.getByText('x 为空时直接解引用')).toBeTruthy()
    expect(screen.getByText('请求崩溃')).toBeTruthy()
    expect(screen.getByText('当 x 为空')).toBeTruthy()
    expect(screen.getByText('const a = 1')).toBeTruthy()
    expect(screen.getByText('const a = 2')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: zh['code.copy'] })).toHaveLength(2)
  })

  it('filters findings by severity and category and reports no matches', () => {
    const report = reportOf({
      findings: [
        findingOf(),
        findingOf({
          id: 'f-2', fingerprint: 'fp-2', title: '命名不一致', startLine: 9, endLine: 9,
          category: 'style', severity: 'low', verification: 'plausible',
        }),
      ],
    })
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2, report }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByText('2 个问题')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(zh['filter.severity']), { target: { value: 'high' } })
    expect(screen.getByText('存在空指针风险')).toBeTruthy()
    expect(screen.queryByText('命名不一致')).toBeNull()
    expect(screen.getByText('1 个问题')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(zh['filter.severity']), { target: { value: 'all' } })
    fireEvent.change(screen.getByLabelText(zh['filter.category']), { target: { value: 'style' } })
    expect(screen.queryByText('存在空指针风险')).toBeNull()
    expect(screen.getByText('命名不一致')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(zh['filter.category']), { target: { value: 'security' } })
    expect(screen.getByText(zh['findings.noMatches'])).toBeTruthy()
  })

  it('renders the checks table and the coverage gaps', () => {
    const report = reportOf({
      checks: [
        checkOf(),
        checkOf({
          name: 'lint', command: ['pnpm', 'lint'], exitCode: 1, status: 'failed',
          durationMs: 2500, outputSummary: '输出尾部',
        }),
        checkOf({
          name: 'typecheck', command: ['pnpm', 'typecheck'], exitCode: null, status: 'skipped',
          durationMs: 750, outputSummary: '',
        }),
      ],
      gaps: [gapOf()],
    })
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2, report }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByText(zh['checks.name'])).toBeTruthy()
    expect(screen.getByText('unit')).toBeTruthy()
    expect(screen.getByText(zh['check.status.passed'])).toBeTruthy()
    expect(screen.getByText(zh['check.status.failed'])).toBeTruthy()
    expect(screen.getByText(zh['checks.exitNone'])).toBeTruthy()
    expect(screen.getByText('500 ms')).toBeTruthy()
    expect(screen.getByText('2.5 s')).toBeTruthy()
    expect(screen.getByText('输出尾部')).toBeTruthy()
    expect(screen.getByText(zh['checks.noOutput'])).toBeTruthy()
    expect(screen.getByText('line-out-of-range')).toBeTruthy()
    expect(screen.getByText('行号超出当前文件')).toBeTruthy()
  })

  it('exports markdown and JSON through the injected callback and downloads the file', async () => {
    const createObjectURL = vi.fn(() => 'blob:report')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    let downloaded: { name: string; href: string } | null = null
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloaded = { name: this.download, href: this.href }
    })
    const onExport = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '# report', fileName: 'review.md' })
      .mockResolvedValueOnce({ ok: true, content: '{}', fileName: 'review.json' })
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2, report: reportOf() }),
      viewedRunId: 'r-1',
    }), actionsOf({ onExport }))

    fireEvent.click(screen.getByRole('button', { name: zh['export.markdown'] }))
    await vi.waitFor(() => { expect(downloaded).toEqual({ name: 'review.md', href: 'blob:report' }) })
    expect(onExport).toHaveBeenCalledWith('r-1', 'markdown')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:report')

    fireEvent.click(screen.getByRole('button', { name: zh['export.json'] }))
    await vi.waitFor(() => { expect(onExport).toHaveBeenCalledWith('r-1', 'json') })
  })

  it('shows a localized export failure notice', async () => {
    const onExport = vi.fn(() => Promise.resolve({ ok: false as const, code: 'not-ready' as const }))
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2, report: reportOf() }),
      viewedRunId: 'r-1',
    }), actionsOf({ onExport }))
    fireEvent.click(screen.getByRole('button', { name: zh['export.markdown'] }))
    await vi.waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(zh['export.error.notReady'])
    })
  })

  it('shows the clean, insufficient-evidence, missing-report, failed, and not-found states', () => {
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2, report: reportOf({ verdict: 'no-confirmed-issue', findings: [] }) }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByText(zh['findings.empty'])).toBeTruthy()
    cleanup()
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2, report: reportOf({ verdict: 'insufficient-evidence', findings: [] }) }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByText(zh['findings.insufficient'])).toBeTruthy()
    cleanup()
    renderPage(snapshotOf({
      viewed: runOf({ state: 'succeeded', finishedAt: 2 }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByText(zh['report.missing'])).toBeTruthy()
    cleanup()
    renderPage(snapshotOf({
      viewed: runOf({ state: 'failed', finishedAt: 2, failure: { code: 'cli-not-found', message: 'install ocr first' } }),
      viewedRunId: 'r-1',
    }), actionsOf())
    expect(screen.getByRole('alert').textContent).toContain(zh['failure.cliNotFound'])
    expect(screen.getByText('install ocr first')).toBeTruthy()
    cleanup()
    renderPage(snapshotOf({ viewFailure: 'not-found', viewedRunId: 'r-9' }), actionsOf())
    expect(screen.getByText(zh['run.notFound'])).toBeTruthy()
  })

  it('lists recent runs with verdicts and finding counts and reopens another', () => {
    const rows: readonly CodeReviewRunSummary[] = [
      {
        runId: 'r-1', workspacePath: '/repo', workspaceTitle: '主仓库', state: 'succeeded',
        startedAt: 1_700_000_000_000, finishedAt: 2, verdict: 'needs-changes', findingCount: 3,
      },
      {
        runId: 'r-2', workspacePath: '/repo', workspaceTitle: '主仓库', state: 'running',
        startedAt: 1_700_000_100_000,
      },
    ]
    const actions = actionsOf()
    renderPage(snapshotOf({ runs: rows, viewedRunId: 'r-1' }), actions)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(within(items[0]!).getByRole('button').getAttribute('aria-current')).toBe('true')
    expect(within(items[0]!).getByText('3 个问题')).toBeTruthy()
    expect(within(items[0]!).getByText(zh['verdict.needsChanges'])).toBeTruthy()
    fireEvent.click(within(items[1]!).getByRole('button'))
    expect(actions.onSelectRun).toHaveBeenCalledWith('r-2')
  })

  it('shows the empty, loading, and error catalog states with a retry', () => {
    const actions = actionsOf()
    renderPage(snapshotOf({ workspaces: [] }), actions)
    expect(screen.getByText(zh['workspace.empty'])).toBeTruthy()
    cleanup()
    renderPage(snapshotOf({ status: 'loading', settled: false }), actions)
    expect(screen.getByText(zh['status.loading'])).toBeTruthy()
    cleanup()
    renderPage(snapshotOf({ status: 'error' }), actions)
    fireEvent.click(screen.getByRole('button', { name: zh['status.retry'] }))
    expect(actions.onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows view failures and retries the viewed run', () => {
    const actions = actionsOf()
    renderPage(snapshotOf({ viewFailure: 'transport', viewedRunId: 'r-1' }), actions)
    expect(screen.getByText(zh['run.viewError'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['status.retry'] }))
    expect(actions.onSelectRun).toHaveBeenCalledWith('r-1')
  })
})
