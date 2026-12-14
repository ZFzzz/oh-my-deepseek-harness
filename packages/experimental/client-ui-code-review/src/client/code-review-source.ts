/** Authoritative workspace catalog, run registry, viewed-run polling, and report export for the code review panel. */

import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  CodeReviewCancelResult, CodeReviewReportFormat, CodeReviewReportResult, CodeReviewRunStatus,
  CodeReviewRunSummary, CodeReviewRunsResult, CodeReviewStartFailure, CodeReviewStartRequest,
  CodeReviewStartResult, CodeReviewStatusResult, CodeReviewWorkspace, CodeReviewWorkspacesResult,
} from '@deepseek-ai/dsh-nq-code-review/types'

/** Catalog and viewed-run state exposed to the code review page. */
export interface CodeReviewSnapshot {
  /** Registered workspaces the selector may offer. */
  readonly workspaces: readonly CodeReviewWorkspace[]
  /** Retained runs, newest first. */
  readonly runs: readonly CodeReviewRunSummary[]
  /** Catalog read state. */
  readonly status: 'loading' | 'ready' | 'error'
  /** Whether an authoritative catalog read has ever succeeded. */
  readonly settled: boolean
  /** Run shown in the results pane, once its status read succeeded. */
  readonly viewed: CodeReviewRunStatus | null
  /** Run id the results pane last tried to read. */
  readonly viewedRunId: string | null
  /** Whether a status read for the viewed run is in flight. */
  readonly viewedLoading: boolean
  /** Why the viewed run could not be read, when it could not. */
  readonly viewFailure: 'transport' | 'not-found' | null
  /** Whether a start call is in flight. */
  readonly starting: boolean
  /** Why the last start was rejected, when it was. */
  readonly startFailure: CodeReviewStartFailure | 'transport' | null
  /** Whether a cancel call for the viewed run is in flight. */
  readonly cancelling: boolean
}

/** Start outcome: the minted run id, or the typed rejection. */
export type CodeReviewStartOutcome =
  | { readonly started: string }
  | { readonly failed: CodeReviewStartFailure | 'transport' }

/** Export outcome: the serialized report, or the typed rejection. */
export type CodeReviewExportOutcome =
  | { readonly ok: true; readonly content: string; readonly fileName: string }
  | { readonly ok: false; readonly code: 'not-found' | 'not-ready' | 'io-error' | 'transport' }

/** Remote operations and invalidations scoped by the registering entry. */
export interface CodeReviewDependencies {
  /** List the registered workspaces. */
  readonly workspaces: () => Promise<RemoteResult<CodeReviewWorkspacesResult>>
  /** Start one background review run. */
  readonly start: (request: CodeReviewStartRequest) => Promise<RemoteResult<CodeReviewStartResult>>
  /** Read one run's state and result. */
  readonly status: (runId: string) => Promise<RemoteResult<CodeReviewStatusResult>>
  /** Ask one running run to stop. */
  readonly cancel: (runId: string) => Promise<RemoteResult<CodeReviewCancelResult>>
  /** List the retained run summaries. */
  readonly runs: () => Promise<RemoteResult<CodeReviewRunsResult>>
  /** Read one finished report serialized in the requested format. */
  readonly report: (runId: string, format: CodeReviewReportFormat) => Promise<RemoteResult<CodeReviewReportResult>>
  /** Subscribe to connection resets; returns the unsubscriber. */
  readonly subscribeReset: (listener: () => void) => () => void
  /** Status poll interval while the viewed run is running; defaults to 2000 ms. */
  readonly pollIntervalMs?: number
}

/** Props injected through the code review slot. */
export interface CodeReviewInjected {
  /** Framework-bound observable of the catalog and viewed run. */
  readonly hooks: { readonly review: HostObservable<CodeReviewSnapshot> }
  /**
   * Start one review, then show and poll the minted run.
   * @param request - workspace, range, and background for the run.
   * @returns the run id, or the typed rejection that started nothing.
   */
  readonly onStart: (request: CodeReviewStartRequest) => Promise<CodeReviewStartOutcome>
  /**
   * Ask the viewed running run to stop, then read its state back.
   * @returns resolution after the cancel attempt settled.
   */
  readonly onCancel: () => Promise<void>
  /**
   * Show one retained run and poll it while it is running.
   * @param runId - run id from the recent-run list or a start result.
   * @returns resolution after the first status read published.
   */
  readonly onSelectRun: (runId: string) => Promise<void>
  /**
   * Reload the catalog after a read failure or connection reset.
   * @returns resolution after publishing the read result.
   */
  readonly onRetry: () => Promise<void>
  /**
   * Read one finished report for download; the page owns the browser download.
   * @param runId - retained run whose report to serialize.
   * @param format - Markdown or JSON.
   * @returns the serialized text and suggested file name, or the typed failure.
   */
  readonly onExport: (runId: string, format: CodeReviewReportFormat) => Promise<CodeReviewExportOutcome>
}

/**
 * Create a review source whose catalog and viewed-run polling follow its
 * framework subscribers; a running run is polled until it settles, and every
 * async continuation is retired by an epoch bump on reselect or teardown.
 * @param deps - Remote calls, the connection-reset invalidation, and the poll interval.
 * @returns observable review state and the page's action callbacks.
 */
export function createCodeReviewSource(deps: CodeReviewDependencies): CodeReviewInjected {
  const pollIntervalMs = deps.pollIntervalMs ?? 2000
  let snapshot: CodeReviewSnapshot = {
    workspaces: [], runs: [], status: 'loading', settled: false,
    viewed: null, viewedRunId: null, viewedLoading: false, viewFailure: null,
    starting: false, startFailure: null, cancelling: false,
  }
  const listeners = new Set<() => void>()
  let disposers: readonly (() => void)[] = []
  let epoch = 0
  let viewEpoch = 0
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  const publish = (next: CodeReviewSnapshot): void => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const clearPoll = (): void => {
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer)
      pollTimer = undefined
    }
  }
  const readRuns = async (current: number): Promise<void> => {
    let result: RemoteResult<CodeReviewRunsResult>
    try {
      result = await deps.runs()
    } catch (_error: unknown) {
      // A failed list refresh keeps the previous rows; the catalog read owns the error state.
      return
    }
    if (current !== epoch || !result.ok) return
    publish({ ...snapshot, runs: result.value.runs })
  }
  const readView = async (runId: string, current: number): Promise<void> => {
    let result: RemoteResult<CodeReviewStatusResult>
    try {
      result = await deps.status(runId)
    } catch (_error: unknown) {
      // Transport rejection has the same visible retry path as a Remote failure.
      if (current === viewEpoch) publish({ ...snapshot, viewedLoading: false, viewFailure: 'transport', cancelling: false })
      return
    }
    if (current !== viewEpoch) return
    if (!result.ok) {
      publish({ ...snapshot, viewedLoading: false, viewFailure: 'transport', cancelling: false })
      return
    }
    const value = result.value
    if (!value.ok || value.run === undefined) {
      publish({ ...snapshot, viewed: null, viewedLoading: false, viewFailure: 'not-found', cancelling: false })
      return
    }
    const run = value.run
    publish({ ...snapshot, viewed: run, viewedLoading: false, viewFailure: null, cancelling: false })
    if (run.state === 'running') {
      pollTimer = setTimeout(() => { void readView(runId, current) }, pollIntervalMs)
      return
    }
    void readRuns(epoch)
  }
  const select = (runId: string): Promise<void> => {
    clearPoll()
    const current = ++viewEpoch
    publish({ ...snapshot, viewed: null, viewedRunId: runId, viewedLoading: true, viewFailure: null })
    return readView(runId, current)
  }
  const readCatalog = async (current: number): Promise<void> => {
    let workspaces: RemoteResult<CodeReviewWorkspacesResult>
    let runs: RemoteResult<CodeReviewRunsResult>
    try {
      [workspaces, runs] = await Promise.all([deps.workspaces(), deps.runs()])
    } catch (_error: unknown) {
      // Transport rejection has the same visible retry path as a Remote failure.
      if (current === epoch) publish({ ...snapshot, status: 'error' })
      return
    }
    if (current !== epoch) return
    if (!workspaces.ok || !runs.ok) {
      publish({ ...snapshot, status: 'error' })
      return
    }
    publish({
      ...snapshot,
      workspaces: workspaces.value.workspaces,
      runs: runs.value.runs,
      status: 'ready',
      settled: true,
    })
  }
  const refresh = (): Promise<void> => {
    clearPoll()
    viewEpoch++
    publish({
      ...snapshot, status: 'loading', viewed: null, viewedRunId: null,
      viewedLoading: false, viewFailure: null, startFailure: null,
    })
    return readCatalog(++epoch)
  }
  const invalidate = (): void => { void refresh() }
  const start = async (request: CodeReviewStartRequest): Promise<CodeReviewStartOutcome> => {
    if (snapshot.starting) return { failed: 'busy' }
    publish({ ...snapshot, starting: true, startFailure: null })
    let result: RemoteResult<CodeReviewStartResult>
    try {
      result = await deps.start(request)
    } catch (_error: unknown) {
      publish({ ...snapshot, starting: false, startFailure: 'transport' })
      return { failed: 'transport' }
    }
    if (!result.ok) {
      publish({ ...snapshot, starting: false, startFailure: 'transport' })
      return { failed: 'transport' }
    }
    const value = result.value
    if (!value.ok || value.runId === undefined) {
      const failed = value.code ?? 'transport'
      publish({ ...snapshot, starting: false, startFailure: failed })
      return { failed }
    }
    publish({ ...snapshot, starting: false })
    await select(value.runId)
    return { started: value.runId }
  }
  const exportReport = async (
    runId: string,
    format: CodeReviewReportFormat,
  ): Promise<CodeReviewExportOutcome> => {
    let result: RemoteResult<CodeReviewReportResult>
    try {
      result = await deps.report(runId, format)
    } catch (_error: unknown) {
      // A transport rejection has the same visible retry path as a Remote failure.
      return { ok: false, code: 'transport' }
    }
    if (!result.ok) return { ok: false, code: 'transport' }
    const value = result.value
    if (!value.ok || value.content === undefined || value.fileName === undefined) {
      return { ok: false, code: value.code ?? 'not-ready' }
    }
    return { ok: true, content: value.content, fileName: value.fileName }
  }
  const cancel = async (): Promise<void> => {
    const run = snapshot.viewed
    if (run === null || run.state !== 'running' || snapshot.cancelling) return
    publish({ ...snapshot, cancelling: true })
    let result: RemoteResult<CodeReviewCancelResult>
    try {
      result = await deps.cancel(run.runId)
    } catch (_error: unknown) {
      // A failed cancel keeps the poll running; the next status read shows the true state.
      if (snapshot.viewedRunId === run.runId) publish({ ...snapshot, cancelling: false })
      return
    }
    if (snapshot.viewedRunId !== run.runId) return
    if (!result.ok) {
      publish({ ...snapshot, cancelling: false })
      return
    }
    clearPoll()
    await readView(run.runId, viewEpoch)
  }
  return {
    hooks: {
      review: {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          if (listeners.size === 1) {
            disposers = [deps.subscribeReset(invalidate)]
            invalidate()
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size !== 0) return
            for (const dispose of disposers) dispose()
            disposers = []
            epoch++
            viewEpoch++
            clearPoll()
            snapshot = { ...snapshot, starting: false, cancelling: false, viewedLoading: false }
          }
        },
      },
    },
    onStart: start,
    onCancel: cancel,
    onSelectRun: select,
    onRetry: refresh,
    onExport: exportReport,
  }
}
