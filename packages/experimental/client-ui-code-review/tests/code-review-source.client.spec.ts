/**
 * The code review source: first-subscriber catalog reads, epoch retirement,
 * start single-flight and typed rejections, viewed-run polling to settlement,
 * cancel readback, report export mapping, and connection-reset invalidation.
 */
import { describe, expect, it, vi } from 'vitest'
import type {
  CodeReviewReportResult, CodeReviewRunStatus, CodeReviewRunSummary, CodeReviewRunsResult,
  CodeReviewStartRequest, CodeReviewStatusResult, CodeReviewWorkspace, CodeReviewWorkspacesResult,
  ReviewReport,
} from '@deepseek-ai/dsh-nq-code-review/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { createCodeReviewSource, type CodeReviewDependencies } from '../src/client/code-review-source.ts'

const workspace: CodeReviewWorkspace = { id: 'w-1', path: '/repo', title: 'Repo' }

const report: ReviewReport = {
  schemaVersion: 1,
  verdict: 'needs-changes',
  target: {
    source: 'local',
    repository: '/repo',
    baseCommit: 'a'.repeat(40),
    headCommit: 'b'.repeat(40),
    changedFiles: ['a.ts'],
    files: [{ path: 'a.ts', status: 'modified', additions: 2, deletions: 1 }],
    diff: '--- a/a.ts\n+++ b/a.ts\n',
    diffSha256: 'sha',
  },
  findings: [{
    id: 'f-1', fingerprint: 'fp-1', severity: 'high', category: 'correctness', path: 'a.ts',
    startLine: 3, endLine: 5, title: 'Null dereference', problem: 'x is null', impact: 'crash',
    evidence: 'const x = null', trigger: 'when x is null', suggestion: 'guard x', confidence: 0.9,
    verification: 'confirmed', origin: 'reviewer',
  }],
  checks: [],
  gaps: [],
  summary: 'One confirmed finding.',
  provenance: { backend: 'ocr', startedAt: 1, finishedAt: 2, durationMs: 1000, filesReviewed: 1 },
  generatedAt: 2,
}

const runningRun: CodeReviewRunStatus = {
  runId: 'r-1', workspacePath: '/repo', state: 'running', phase: 'reviewing', startedAt: 1,
}
const succeededRun: CodeReviewRunStatus = { ...runningRun, state: 'succeeded', finishedAt: 2, report }
const cancelledRun: CodeReviewRunStatus = { ...runningRun, state: 'cancelled', finishedAt: 2 }

const runningRow: CodeReviewRunSummary = {
  runId: 'r-1', workspacePath: '/repo', workspaceTitle: 'Repo', state: 'running', startedAt: 1,
}
const succeededRow: CodeReviewRunSummary = {
  ...runningRow, state: 'succeeded', finishedAt: 2, verdict: 'needs-changes', findingCount: 1,
}

const okWorkspaces: RemoteResult<CodeReviewWorkspacesResult> = { ok: true, value: { workspaces: [workspace] } }
const okRuns = (runs: readonly CodeReviewRunSummary[] = [runningRow]): RemoteResult<CodeReviewRunsResult> =>
  ({ ok: true, value: { runs } })
const okStatus = (run: CodeReviewRunStatus): RemoteResult<CodeReviewStatusResult> =>
  ({ ok: true, value: { ok: true, run } })
const okReport = (result: CodeReviewReportResult): RemoteResult<CodeReviewReportResult> =>
  ({ ok: true, value: result })

const request: CodeReviewStartRequest = { workspacePath: '/repo' }

function deps(over: Partial<CodeReviewDependencies> = {}): CodeReviewDependencies {
  return {
    workspaces: () => Promise.resolve(okWorkspaces),
    start: () => Promise.resolve({ ok: true, value: { ok: true, runId: 'r-1' } }),
    status: () => Promise.resolve(okStatus(runningRun)),
    cancel: () => Promise.resolve({ ok: true, value: { cancelled: true } }),
    runs: () => Promise.resolve(okRuns()),
    report: () => Promise.resolve(okReport({ ok: true, content: '# report', fileName: 'report.md' })),
    subscribeReset: () => () => {},
    ...over,
  }
}

/** Subscribe, settle the first catalog read, and hand back the teardown. */
async function opened(source: ReturnType<typeof createCodeReviewSource>) {
  const listener = vi.fn()
  const dispose = source.hooks.review.subscribe(listener)
  await Promise.resolve()
  await Promise.resolve()
  return { listener, dispose }
}

describe('createCodeReviewSource', () => {
  it('reads the catalog on the first subscriber and publishes workspaces and runs', async () => {
    const workspaces = vi.fn(() => Promise.resolve(okWorkspaces))
    const runs = vi.fn(() => Promise.resolve(okRuns()))
    const source = createCodeReviewSource(deps({ workspaces, runs }))
    expect(source.hooks.review.getSnapshot().status).toBe('loading')
    const { dispose } = await opened(source)
    expect(workspaces).toHaveBeenCalledTimes(1)
    expect(runs).toHaveBeenCalledTimes(1)
    const snapshot = source.hooks.review.getSnapshot()
    expect(snapshot.status).toBe('ready')
    expect(snapshot.settled).toBe(true)
    expect(snapshot.workspaces).toEqual([workspace])
    expect(snapshot.runs).toEqual([runningRow])
    dispose()
  })

  it('keeps the last catalog and reports an error when a refresh fails, then recovers on retry', async () => {
    const workspaces = vi.fn()
      .mockResolvedValueOnce(okWorkspaces)
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Unavailable', {}) })
      .mockResolvedValueOnce({ ok: true, value: { workspaces: [] } })
    const source = createCodeReviewSource(deps({ workspaces }))
    const { dispose } = await opened(source)
    await source.onRetry()
    const failed = source.hooks.review.getSnapshot()
    expect(failed.status).toBe('error')
    expect(failed.workspaces).toEqual([workspace])
    await source.onRetry()
    expect(source.hooks.review.getSnapshot().status).toBe('ready')
    expect(source.hooks.review.getSnapshot().workspaces).toEqual([])
    dispose()
  })

  it('treats a transport rejection like a Remote failure', async () => {
    const workspaces = vi.fn().mockRejectedValue(new Error('Disconnected'))
    const source = createCodeReviewSource(deps({ workspaces }))
    const { dispose } = await opened(source)
    expect(source.hooks.review.getSnapshot().status).toBe('error')
    dispose()
  })

  it('starts a run, publishes its phase, polls until it settles, and refreshes the run list', async () => {
    const start = vi.fn((_request: CodeReviewStartRequest) => Promise.resolve({ ok: true as const, value: { ok: true as const, runId: 'r-1' } }))
    const status = vi.fn()
      .mockResolvedValueOnce(okStatus(runningRun))
      .mockResolvedValueOnce(okStatus(succeededRun))
    const runs = vi.fn()
      .mockResolvedValueOnce(okRuns())
      .mockResolvedValueOnce(okRuns([succeededRow]))
    const source = createCodeReviewSource(deps({ start, status, runs, pollIntervalMs: 1 }))
    const { dispose } = await opened(source)
    await expect(source.onStart(request)).resolves.toEqual({ started: 'r-1' })
    expect(start).toHaveBeenCalledWith(request)
    expect(source.hooks.review.getSnapshot().viewed).toEqual(runningRun)
    expect(source.hooks.review.getSnapshot().viewed?.phase).toBe('reviewing')
    await vi.waitFor(() => { expect(source.hooks.review.getSnapshot().viewed).toEqual(succeededRun) })
    await vi.waitFor(() => { expect(source.hooks.review.getSnapshot().runs).toEqual([succeededRow]) })
    expect(status).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('maps typed start rejections without a status read and contains transport failures', async () => {
    const status = vi.fn(() => Promise.resolve(okStatus(runningRun)))
    const start = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'unknown-workspace' } })
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'invalid-range' } })
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'invalid-target' } })
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'provider-unavailable' } })
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'busy' } })
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Unavailable', {}) })
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createCodeReviewSource(deps({ start, status }))
    const { dispose } = await opened(source)
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'unknown-workspace' })
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'invalid-range' })
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'invalid-target' })
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'provider-unavailable' })
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'busy' })
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'transport' })
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'transport' })
    expect(source.hooks.review.getSnapshot().startFailure).toBe('transport')
    expect(status).not.toHaveBeenCalled()
    dispose()
  })

  it('single-flights a start while one is in flight', async () => {
    let resolveStart: ((value: RemoteResult<{ ok: true; runId: string }>) => void) | undefined
    const start = vi.fn(() => new Promise<RemoteResult<{ ok: true; runId: string }>>((resolve) => { resolveStart = resolve }))
    const source = createCodeReviewSource(deps({ start }))
    const { dispose } = await opened(source)
    const first = source.onStart(request)
    expect(source.hooks.review.getSnapshot().starting).toBe(true)
    await expect(source.onStart(request)).resolves.toEqual({ failed: 'busy' })
    resolveStart!({ ok: true, value: { ok: true, runId: 'r-1' } })
    await expect(first).resolves.toEqual({ started: 'r-1' })
    expect(start).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('cancels the viewed running run and reads the settled state back', async () => {
    const cancel = vi.fn((_runId: string) => Promise.resolve({ ok: true as const, value: { cancelled: true } }))
    const status = vi.fn()
      .mockResolvedValueOnce(okStatus(runningRun))
      .mockResolvedValueOnce(okStatus(cancelledRun))
    const source = createCodeReviewSource(deps({ cancel, status, pollIntervalMs: 1 }))
    const { dispose } = await opened(source)
    await source.onStart(request)
    await source.onCancel()
    expect(cancel).toHaveBeenCalledWith('r-1')
    expect(source.hooks.review.getSnapshot().viewed).toEqual(cancelledRun)
    expect(source.hooks.review.getSnapshot().cancelling).toBe(false)
    dispose()
  })

  it('ignores cancel when no running run is viewed', async () => {
    const cancel = vi.fn(() => Promise.resolve({ ok: true as const, value: { cancelled: true } }))
    const source = createCodeReviewSource(deps({ cancel }))
    const { dispose } = await opened(source)
    await source.onCancel()
    expect(cancel).not.toHaveBeenCalled()
    dispose()
  })

  it('keeps polling after a failed cancel so the next read shows the true state', async () => {
    const cancel = vi.fn().mockRejectedValue(new Error('Disconnected'))
    const status = vi.fn(() => Promise.resolve(okStatus(runningRun)))
    const source = createCodeReviewSource(deps({ cancel, status, pollIntervalMs: 1 }))
    const { dispose } = await opened(source)
    await source.onStart(request)
    await source.onCancel()
    const snapshot = source.hooks.review.getSnapshot()
    expect(snapshot.cancelling).toBe(false)
    expect(snapshot.viewed).toEqual(runningRun)
    await vi.waitFor(() => { expect(status.mock.calls.length).toBeGreaterThan(1) })
    dispose()
  })

  it('exports a finished report and maps the requested format', async () => {
    const reportCall = vi.fn((_runId: string, _format: string) =>
      Promise.resolve(okReport({ ok: true, content: '{"verdict":"block"}', fileName: 'review.json' })))
    const source = createCodeReviewSource(deps({ report: reportCall }))
    const { dispose } = await opened(source)
    await expect(source.onExport('r-1', 'json')).resolves.toEqual({
      ok: true, content: '{"verdict":"block"}', fileName: 'review.json',
    })
    expect(reportCall).toHaveBeenCalledWith('r-1', 'json')
    dispose()
  })

  it('maps report export failures and transport rejections to typed codes', async () => {
    const reportCall = vi.fn()
      .mockResolvedValueOnce(okReport({ ok: false, code: 'not-ready' }))
      .mockResolvedValueOnce(okReport({ ok: false, code: 'not-found' }))
      .mockResolvedValueOnce(okReport({ ok: false, code: 'io-error' }))
      .mockResolvedValueOnce(okReport({ ok: true }))
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createCodeReviewSource(deps({ report: reportCall }))
    const { dispose } = await opened(source)
    await expect(source.onExport('r-1', 'markdown')).resolves.toEqual({ ok: false, code: 'not-ready' })
    await expect(source.onExport('r-1', 'markdown')).resolves.toEqual({ ok: false, code: 'not-found' })
    await expect(source.onExport('r-1', 'markdown')).resolves.toEqual({ ok: false, code: 'io-error' })
    await expect(source.onExport('r-1', 'markdown')).resolves.toEqual({ ok: false, code: 'not-ready' })
    await expect(source.onExport('r-1', 'markdown')).resolves.toEqual({ ok: false, code: 'transport' })
    dispose()
  })

  it('shows a retained run and maps a not-found status', async () => {
    const status = vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: false as const, code: 'not-found' as const } }))
    const source = createCodeReviewSource(deps({ status }))
    const { dispose } = await opened(source)
    await source.onSelectRun('r-9')
    const snapshot = source.hooks.review.getSnapshot()
    expect(snapshot.viewedRunId).toBe('r-9')
    expect(snapshot.viewed).toBeNull()
    expect(snapshot.viewFailure).toBe('not-found')
    dispose()
  })

  it('reports a transport view failure and retries the same run', async () => {
    const status = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Unavailable', {}) })
      .mockResolvedValueOnce(okStatus(succeededRun))
    const source = createCodeReviewSource(deps({ status }))
    const { dispose } = await opened(source)
    await source.onSelectRun('r-1')
    expect(source.hooks.review.getSnapshot().viewFailure).toBe('transport')
    await source.onSelectRun('r-1')
    const snapshot = source.hooks.review.getSnapshot()
    expect(snapshot.viewFailure).toBeNull()
    expect(snapshot.viewed).toEqual(succeededRun)
    dispose()
  })

  it('retires outstanding catalog reads when the last subscriber leaves', async () => {
    let resolveWorkspaces: ((value: RemoteResult<CodeReviewWorkspacesResult>) => void) | undefined
    const workspaces = vi.fn(() => new Promise<RemoteResult<CodeReviewWorkspacesResult>>((resolve) => { resolveWorkspaces = resolve }))
    const source = createCodeReviewSource(deps({ workspaces }))
    const dispose = source.hooks.review.subscribe(vi.fn())
    dispose()
    resolveWorkspaces!(okWorkspaces)
    await Promise.resolve()
    await Promise.resolve()
    expect(source.hooks.review.getSnapshot().workspaces).toEqual([])
    expect(source.hooks.review.getSnapshot().settled).toBe(false)
  })

  it('retires a superseded status read when another run is selected', async () => {
    const pending = new Map<string, (value: RemoteResult<CodeReviewStatusResult>) => void>()
    const status = vi.fn((runId: string) => new Promise<RemoteResult<CodeReviewStatusResult>>((resolve) => {
      pending.set(runId, resolve)
    }))
    const source = createCodeReviewSource(deps({ status }))
    const { dispose } = await opened(source)
    void source.onSelectRun('r-1')
    void source.onSelectRun('r-2')
    pending.get('r-2')!(okStatus({ ...runningRun, runId: 'r-2' }))
    await Promise.resolve()
    pending.get('r-1')!(okStatus(runningRun))
    await Promise.resolve()
    await Promise.resolve()
    const snapshot = source.hooks.review.getSnapshot()
    expect(snapshot.viewedRunId).toBe('r-2')
    expect(snapshot.viewed?.runId).toBe('r-2')
    dispose()
  })

  it('stops polling when the last subscriber leaves', async () => {
    const status = vi.fn(() => Promise.resolve(okStatus(runningRun)))
    const source = createCodeReviewSource(deps({ status, pollIntervalMs: 1 }))
    const { dispose } = await opened(source)
    await source.onStart(request)
    await vi.waitFor(() => { expect(status.mock.calls.length).toBeGreaterThan(1) })
    dispose()
    const reads = status.mock.calls.length
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    expect(status.mock.calls.length).toBe(reads)
  })

  it('keeps the run rows when the settle refresh fails', async () => {
    const status = vi.fn()
      .mockResolvedValueOnce(okStatus(runningRun))
      .mockResolvedValueOnce(okStatus(succeededRun))
    const runs = vi.fn()
      .mockResolvedValueOnce(okRuns())
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createCodeReviewSource(deps({ status, runs, pollIntervalMs: 1 }))
    const { dispose } = await opened(source)
    await source.onStart(request)
    await vi.waitFor(() => { expect(source.hooks.review.getSnapshot().viewed).toEqual(succeededRun) })
    await Promise.resolve()
    expect(source.hooks.review.getSnapshot().runs).toEqual([runningRow])
    dispose()
  })

  it('reloads the catalog when the connection resets', async () => {
    let reset: (() => void) | undefined
    const workspaces = vi.fn(() => Promise.resolve(okWorkspaces))
    const source = createCodeReviewSource(deps({
      workspaces,
      subscribeReset: (listener) => { reset = listener; return () => { reset = undefined } },
    }))
    const { dispose } = await opened(source)
    expect(workspaces).toHaveBeenCalledTimes(1)
    reset!()
    await Promise.resolve()
    await Promise.resolve()
    expect(workspaces).toHaveBeenCalledTimes(2)
    dispose()
    expect(reset).toBeUndefined()
  })
})
