/**
 * Run bundled OpenCodeReview over a frozen local change set, validate every
 * finding against the head source, execute configured checks, and persist a
 * Markdown and JSON report. Background runs serve bounded evidence-checked
 * findings to the panel and model tools. API credentials pass only through the
 * child environment.
 * @module @deepseek-ai/dsh-nq-code-review
 */

import { randomUUID } from 'node:crypto'
import { basename, resolve } from 'node:path'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-credentials'
import { reviewEnvironment } from './review-environment.ts'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { realpathNormalize, type Workspace } from '@deepseek-ai/dsh-workspace'
import {
  buildReviewArgv, CodeReviewOutputError, createSubprocessRunner, isValidReviewRange, parseReviewEnvelope,
  OcrCancelledError, OcrCliNotFoundError, OcrTimeoutError, STDERR_TAIL_CHARS,
  type OcrRunner,
} from './ocr.ts'
import {
  createProcessRunner, createSourceReader, GitFailureError, resolveTarget,
  type ProcessRunner, type ResolvedReviewTarget, type SourceReader,
} from './target.ts'
import { computeVerdict, verifyFindings } from './verify.ts'
import { summaryOf } from './report.ts'
import { MAX_RETAINED_RUNS, RunStore, type StoredRun, type StoredRunMeta } from './store.ts'
import { parseCodingMergeUrl } from './code-host.ts'
import type {
  CodeReviewCancelRequest, CodeReviewCancelResult, CodeReviewFailure, CodeReviewFailureCode, CodeReviewReportRequest,
  CodeReviewReportResult, CodeReviewRunPhase, CodeReviewRunState, CodeReviewRunStatus, CodeReviewRunsResult,
  CodeReviewRunSummary, CodeReviewStartRequest, CodeReviewStartResult, CodeReviewStatusRequest, CodeReviewStatusResult,
  CodeReviewTargetRequest, CodeReviewWorkspacesResult, ReviewCheck, ReviewGap, ReviewReport, ReviewVerdict,
} from './types.ts'

export type * from './types.ts'
export {
  buildReviewArgv, CodeReviewOutputError, createSubprocessRunner, isValidReviewRange,
  OcrCancelledError, OcrCliNotFoundError, OcrTimeoutError,
  type OcrFinding, type OcrProcessLimits, type OcrReviewResult, type OcrRunOutcome, type OcrRunner, type OcrSummary,
  type OcrWarning, type ReviewArgvOptions,
} from './ocr.ts'
export {
  createProcessRunner, createSourceReader, GitFailureError, resolveTarget,
  type ProcessLimits, type ProcessResult, type ProcessRunner, type ResolvedReviewTarget, type SourceReadRequest,
  type ResolveTargetOptions, type SourceReader,
} from './target.ts'
export { computeVerdict, titleOf, verifyFindings, type VerdictInput, type VerifyInput, type VerifyResult } from './verify.ts'
export { RunStore, type StoredRun, type StoredRunMeta } from './store.ts'
export { parseCodingMergeUrl, type CodingMergeRef } from './code-host.ts'

/** One configured check command. */
export interface ReviewCheckConfig {
  /** Display name recorded in the report. */
  readonly name: string
  /** Literal argv executed with the workspace as cwd; never shell-interpreted. */
  command: string[]
}

/** Validated plugin configuration. */
export interface Config {
  /** When false the plugin mounts inert: no capability, no Remote, no tools. */
  enabled?: boolean
  /** CLI executable name or absolute path. */
  executable?: string
  /** Wall-clock deadline for one review, including executable lookup. */
  timeoutMs?: number
  /** Termination grace period for the managed process range. */
  graceMs?: number
  /** Maximum captured bytes per output stream. */
  maxOutputBytes?: number
  /** Parallel reviewer workers passed to the CLI. */
  concurrency?: number
  /** Per-task CLI timeout in minutes. */
  taskTimeoutMinutes?: number
  /** CLI token budget; 0 means unlimited. */
  maxTokensBudget?: number
  /** Global cap on simultaneously running reviews. */
  maxConcurrentReviews?: number
  /** Reviewer background context used when a request carries none. */
  defaultBackground?: string
  /** Durable run-store root; defaults to `<dshHome>/code-review/runs`. */
  dataRoot?: string
  /** Checks executed after the reviewer; empty means no checks run. */
  checks?: ReviewCheckConfig[]
  /** Wall-clock deadline for one check command. */
  checkTimeoutMs?: number
  /** Runner implementation override for offline tests. */
  runnerImpl?: OcrRunner
  /** Git and check process seam override for offline tests. */
  processRunnerImpl?: ProcessRunner
  /** Head-source reader override for offline tests. */
  sourceReaderImpl?: SourceReader
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  executable: z.string().default('ocr'),
  timeoutMs: z.number().step(1).min(1_000).max(3_600_000).default(900_000),
  graceMs: z.number().step(1).min(100).max(60_000).default(5_000),
  maxOutputBytes: z.number().step(1).min(1_048_576).max(268_435_456).default(33_554_432),
  concurrency: z.number().step(1).min(1).max(64).default(8),
  taskTimeoutMinutes: z.number().step(1).min(1).max(120).default(15),
  maxTokensBudget: z.number().step(1).min(0).max(10_000_000).default(0),
  maxConcurrentReviews: z.number().step(1).min(1).max(8).default(1),
  defaultBackground: z.string(),
  dataRoot: z.string(),
  checks: z.array(z.object({
    name: z.string().required(),
    command: z.array(z.string()).required(),
  })).default([]),
  checkTimeoutMs: z.number().step(1).min(1_000).max(3_600_000).default(300_000),
}).default({})

/** Upper bound on findings returned by one status tool call. */
const MAX_TOOL_FINDINGS = 50
/** Upper bound on checks returned by one status tool call. */
const MAX_TOOL_CHECKS = 20
/** Upper bound on gaps returned by one status tool call. */
const MAX_TOOL_GAPS = 20
/** Tail of one check's combined output retained in the report. */
const CHECK_OUTPUT_TAIL_CHARS = 4_000
/** Character cap for free text returned through the model tool. */
const TOOL_TEXT_CHARS = 600

/** Deployment policy the capability applies to every run. */
export interface CodeReviewPolicy {
  /** CLI executable name or absolute path. */
  readonly executable: string
  /** Parallel reviewer workers. */
  readonly concurrency: number
  /** Per-task CLI timeout in minutes. */
  readonly taskTimeoutMinutes: number
  /** CLI token budget; 0 means unlimited. */
  readonly maxTokensBudget: number
  /** Global cap on simultaneously running reviews. */
  readonly maxConcurrentReviews: number
  /** Reviewer background context used when a request carries none. */
  readonly defaultBackground?: string
  /** Checks executed after the reviewer. */
  readonly checks: readonly ReviewCheckConfig[]
  /** Wall-clock deadline for one check command. */
  readonly checkTimeoutMs: number
}

/** Collaborators owned by the capability. */
export interface CodeReviewDependencies {
  /** Reviewer backend. */
  readonly ocr: OcrRunner
  /** Git and check process seam. */
  readonly process: ProcessRunner
  /** Head-source reader used by evidence validation. */
  readonly sourceReader: SourceReader
  /** Registered-workspace listing used for path validation. */
  readonly listWorkspaces: () => readonly Workspace[]
  /** Deployment policy. */
  readonly policy: CodeReviewPolicy
  /** Durable run store. */
  readonly store: RunStore
}

/** One retained run; mutable only inside the capability. */
interface RunRecord {
  readonly runId: string
  readonly workspacePath: string
  readonly targetRequest: CodeReviewTargetRequest
  readonly background?: string
  state: CodeReviewRunState
  phase?: CodeReviewRunPhase | undefined
  readonly startedAt: number
  finishedAt?: number
  report?: ReviewReport
  verdict?: ReviewVerdict
  findingCount?: number
  failure?: CodeReviewFailure
  stale?: boolean
  resolved?: ResolvedReviewTarget
  controller?: AbortController | undefined
  done: Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** NQ code-review capability; lifecycle-owned by this plugin. */
    nqCodeReview: CodeReviewCapability
  }
}

/** Normalize the local target selectors shared by the Remote and model tool. */
function targetRequestOf(request: CodeReviewStartRequest): CodeReviewTargetRequest | { readonly error: 'invalid-range' | 'invalid-target' } {
  if (request.target !== undefined) {
    if (request.commit !== undefined || request.from !== undefined || request.to !== undefined) return { error: 'invalid-target' }
    const target = request.target
    if (target.kind === 'working') return target
    if (target.kind === 'commit') return target.commit.trim() === '' ? { error: 'invalid-target' } : target
    if (target.from.trim().length === 0 || (target.to ?? '').trim().length === 0) return { error: 'invalid-target' }
    return target
  }
  if (!isValidReviewRange(request)) return { error: 'invalid-range' }
  if (request.commit !== undefined) return { kind: 'commit', commit: request.commit }
  if (request.from !== undefined) return { kind: 'range', from: request.from, ...(request.to === undefined ? {} : { to: request.to }) }
  return { kind: 'working' }
}

/** Project one loaded store entry into an immutable retained record. */
function recordOfStored(run: StoredRun): RunRecord {
  return {
    runId: run.meta.runId,
    workspacePath: run.meta.workspacePath,
    targetRequest: { kind: 'working' },
    state: run.meta.state,
    ...(run.meta.state === 'running' && run.meta.phase !== undefined ? { phase: run.meta.phase } : {}),
    startedAt: run.meta.startedAt,
    ...(run.meta.finishedAt === undefined ? {} : { finishedAt: run.meta.finishedAt }),
    ...(run.meta.verdict === undefined ? {} : { verdict: run.meta.verdict }),
    ...(run.meta.findingCount === undefined ? {} : { findingCount: run.meta.findingCount }),
    ...(run.meta.failure === undefined ? {} : { failure: run.meta.failure }),
    ...(run.meta.stale === undefined ? {} : { stale: run.meta.stale }),
    done: Promise.resolve(),
  }
}

/** Tail a combined stream for one check summary. */
function tailOf(text: string): string {
  const trimmed = text.trim()
  return trimmed.length <= CHECK_OUTPUT_TAIL_CHARS ? trimmed : trimmed.slice(-CHECK_OUTPUT_TAIL_CHARS)
}

/** Truncate one free-text field for tool output. */
function clip(text: string, max: number = TOOL_TEXT_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** Review capability shared by the model tools, the Host Remote, and the panel. */
export class CodeReviewCapability {
  private readonly deps: CodeReviewDependencies
  private readonly records = new Map<string, RunRecord>()

  /**
   * @param deps - reviewer backend, process/source seams, workspace registry, policy, and store.
   */
  constructor(deps: CodeReviewDependencies) {
    this.deps = deps
    for (const run of deps.store.loadSync(MAX_RETAINED_RUNS)) this.records.set(run.meta.runId, recordOfStored(run))
  }

  /**
   * List the registered workspaces the browser may review.
   * @returns workspaces in registry order.
   */
  workspaces(): CodeReviewWorkspacesResult {
    return { workspaces: this.deps.listWorkspaces().map(workspace => ({ id: workspace.id, path: workspace.path, title: workspace.title })) }
  }

  /**
   * Validate one request and start a background review.
   * @param request - workspace path, local change selection, optional URL, and background.
   * @returns the run id immediately, or a typed rejection.
   */
  async start(request: CodeReviewStartRequest): Promise<CodeReviewStartResult> {
    if (request.url !== undefined) {
      return { ok: false, code: parseCodingMergeUrl(request.url) === undefined ? 'invalid-target' : 'provider-unavailable' }
    }
    const targetRequest = targetRequestOf(request)
    if ('error' in targetRequest) return { ok: false, code: targetRequest.error }
    const workspacePath = await this.canonicalWorkspacePath(request.workspacePath)
    if (workspacePath === undefined) return { ok: false, code: 'unknown-workspace' }
    const active = [...this.records.values()].filter(run => run.state === 'running')
    if (active.some(run => run.workspacePath === workspacePath)) return { ok: false, code: 'busy' }
    if (active.length >= this.deps.policy.maxConcurrentReviews) return { ok: false, code: 'busy' }
    const background = request.background ?? this.deps.policy.defaultBackground
    const record: RunRecord = {
      runId: randomUUID(),
      workspacePath,
      targetRequest,
      ...(background === undefined ? {} : { background }),
      state: 'running',
      phase: 'resolving-target',
      startedAt: Date.now(),
      done: Promise.resolve(),
    }
    this.records.set(record.runId, record)
    record.done = this.execute(record)
    return { ok: true, runId: record.runId }
  }

  /**
   * Read one retained run.
   * @param request - run id returned by start.
   * @returns the run record, or a typed not-found rejection.
   */
  status(request: CodeReviewStatusRequest): CodeReviewStatusResult {
    const record = this.records.get(request.runId)
    if (record === undefined) return { ok: false, code: 'not-found' }
    if (record.report === undefined && record.state !== 'running') {
      const report = this.deps.store.readReportSync(record.runId)
      if (report !== undefined) record.report = report
    }
    return { ok: true, run: this.runStatusOf(record) }
  }

  /**
   * Ask one running review to stop; the process seams terminate their children.
   * @param request - run id returned by start.
   * @returns whether a running run was asked to stop.
   */
  cancel(request: CodeReviewCancelRequest): CodeReviewCancelResult {
    const record = this.records.get(request.runId)
    if (record === undefined || record.state !== 'running') return { cancelled: false }
    record.controller?.abort()
    return { cancelled: true }
  }

  /**
   * List retained runs, newest first.
   * @returns run summaries with current workspace titles.
   */
  runs(): CodeReviewRunsResult {
    const titles = new Map(this.deps.listWorkspaces().map(workspace => [workspace.path, workspace.title]))
    const runs: CodeReviewRunSummary[] = [...this.records.values()]
      .sort((left, right) => right.startedAt - left.startedAt)
      .map(record => ({
        runId: record.runId,
        workspacePath: record.workspacePath,
        workspaceTitle: titles.get(record.workspacePath) ?? basename(record.workspacePath),
        state: record.state,
        startedAt: record.startedAt,
        ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
        ...(record.verdict === undefined ? {} : { verdict: record.verdict }),
        ...(record.findingCount === undefined ? {} : { findingCount: record.findingCount }),
        ...(record.stale === undefined ? {} : { stale: record.stale }),
      }))
    return { runs }
  }

  /**
   * Export one finished report.
   * @param request - run id and requested serialization.
   * @returns serialized text and a suggested file name, or a typed rejection.
   */
  async report(request: CodeReviewReportRequest): Promise<CodeReviewReportResult> {
    const record = this.records.get(request.runId)
    if (record === undefined) return { ok: false, code: 'not-found' }
    if (record.state === 'running' || record.state === 'cancelled') return { ok: false, code: 'not-ready' }
    const content = await this.deps.store.readReport(request.runId, request.format)
    if (content === undefined) return { ok: false, code: 'io-error' }
    return {
      ok: true,
      content,
      fileName: `code-review-${request.runId}.${request.format === 'markdown' ? 'md' : 'json'}`,
    }
  }

  /**
   * Abort every running review and await its settlement before unmount.
   * @returns resolution after all owned runs settled.
   */
  async dispose(): Promise<void> {
    const active = [...this.records.values()].filter(run => run.state === 'running')
    for (const run of active) run.controller?.abort()
    await Promise.all(active.map(run => run.done))
  }

  /** Canonicalize one request path and match it against the registry. */
  private async canonicalWorkspacePath(path: string): Promise<string | undefined> {
    let canonical: string
    try {
      canonical = await realpathNormalize(path)
    } catch (_error: unknown) {
      // Relative or vanished paths still resolve for the registry comparison.
      canonical = resolve(path)
    }
    return this.deps.listWorkspaces().some(workspace => workspace.path === canonical) ? canonical : undefined
  }

  /** Project one record onto the wire status fields. */
  private runStatusOf(record: RunRecord): CodeReviewRunStatus {
    return {
      runId: record.runId,
      workspacePath: record.workspacePath,
      state: record.state,
      ...(record.phase === undefined ? {} : { phase: record.phase }),
      startedAt: record.startedAt,
      ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
      ...(record.report === undefined ? {} : { report: record.report }),
      ...(record.failure === undefined ? {} : { failure: record.failure }),
      ...(record.stale === undefined ? {} : { stale: record.stale }),
    }
  }

  /** Record one typed failure. */
  private fail(record: RunRecord, code: CodeReviewFailureCode, message: string): void {
    record.state = 'failed'
    record.phase = undefined
    record.failure = { code, message }
  }

  /** Build the small status record persisted beside each report. */
  private metaOf(record: RunRecord, state: CodeReviewRunState = record.state): StoredRunMeta {
    return {
      runId: record.runId,
      workspacePath: record.workspacePath,
      state,
      ...(state === 'running' && record.phase !== undefined ? { phase: record.phase } : {}),
      startedAt: record.startedAt,
      ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
      ...(record.report === undefined ? {} : {
        verdict: record.report.verdict,
        findingCount: record.report.findings.length,
        summary: record.report.summary,
        backend: record.report.provenance.backend,
        ...(record.report.provenance.model === undefined ? {} : { model: record.report.provenance.model }),
        ...(record.report.provenance.provider === undefined ? {} : { provider: record.report.provenance.provider }),
      }),
      ...(record.stale === undefined ? {} : { stale: record.stale }),
      ...(record.failure === undefined ? {} : { failure: record.failure }),
    }
  }

  /** Persist one settled run; a write failure becomes the run failure. */
  private async persist(record: RunRecord, state: CodeReviewRunState = record.state): Promise<void> {
    try {
      await this.deps.store.write(this.metaOf(record, state), record.report, record.resolved?.target.diff)
    } catch (error) {
      this.fail(record, 'report-write-failed', `The review settled but its report could not be written: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Evict the oldest finished runs beyond the retention bound. */
  private prune(): void {
    const finished = [...this.records.values()].filter(run => run.state !== 'running')
    if (finished.length <= MAX_RETAINED_RUNS) return
    finished.sort((left, right) => (left.finishedAt ?? 0) - (right.finishedAt ?? 0))
    for (const run of finished.slice(0, finished.length - MAX_RETAINED_RUNS)) this.records.delete(run.runId)
    this.deps.store.pruneTo([...this.records.keys()])
  }

  /** Build the reviewer argv for the frozen selection. */
  private reviewerArgv(record: RunRecord): readonly [string, ...string[]] {
    const target = record.targetRequest
    return buildReviewArgv({
      executable: this.deps.policy.executable,
      workspacePath: record.workspacePath,
      ...(target.kind === 'commit' ? { commit: target.commit } : {}),
      ...(target.kind === 'range' ? { from: target.from, ...(target.to === undefined ? {} : { to: target.to }) } : {}),
      ...(record.background === undefined ? {} : { background: record.background }),
      concurrency: this.deps.policy.concurrency,
      taskTimeoutMinutes: this.deps.policy.taskTimeoutMinutes,
      maxTokensBudget: this.deps.policy.maxTokensBudget,
    })
  }

  /** Execute every configured check with a bounded deadline. */
  private async runChecks(record: RunRecord, signal: AbortSignal): Promise<ReviewCheck[]> {
    const checks: ReviewCheck[] = []
    for (const check of this.deps.policy.checks) {
      const startedAt = Date.now()
      const controller = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, this.deps.policy.checkTimeoutMs)
      const forward = (): void => { controller.abort() }
      if (signal.aborted) controller.abort()
      else signal.addEventListener('abort', forward, { once: true })
      const program = check.command[0]
      if (program === undefined) {
        checks.push({
          name: check.name,
          command: [...check.command],
          exitCode: null,
          status: 'error',
          durationMs: Date.now() - startedAt,
          outputSummary: 'Check has an empty command.',
        })
        clearTimeout(timer)
        signal.removeEventListener('abort', forward)
        continue
      }
      try {
        const result = await this.deps.process([program, ...check.command.slice(1)], record.workspacePath, controller.signal)
        const status = result.exitCode === 0 ? 'passed' : result.exitCode === null ? 'error' : 'failed'
        checks.push({
          name: check.name,
          command: [...check.command],
          exitCode: result.exitCode,
          status,
          durationMs: Date.now() - startedAt,
          outputSummary: tailOf([result.stdout, result.stderr].filter(part => part.trim() !== '').join('\n')),
        })
      } catch (error) {
        if (signal.aborted) throw new OcrCancelledError()
        checks.push({
          name: check.name,
          command: [...check.command],
          exitCode: null,
          status: 'error',
          durationMs: Date.now() - startedAt,
          /* oxlint-disable typescript/no-unnecessary-condition -- the timer assigns this flag asynchronously. */
          outputSummary: timedOut
            ? `Check timed out after ${String(this.deps.policy.checkTimeoutMs)} ms.`
            : tailOf(error instanceof Error ? error.message : String(error)),
          /* oxlint-enable typescript/no-unnecessary-condition */
        })
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', forward)
      }
    }
    return checks
  }

  /** Map one thrown error onto a typed failure. */
  private failureOf(error: unknown): CodeReviewFailure {
    if (error instanceof GitFailureError) return { code: 'git-failure', message: error.message }
    if (error instanceof OcrCliNotFoundError) return { code: 'cli-not-found', message: error.message }
    if (error instanceof OcrTimeoutError) return { code: 'timeout', message: error.message }
    if (error instanceof CodeReviewOutputError) return { code: 'bad-output', message: error.message }
    return { code: 'exit-failure', message: error instanceof Error ? error.message : String(error) }
  }

  /** Execute one run to settlement; never rejects. */
  private async execute(record: RunRecord): Promise<void> {
    const controller = new AbortController()
    record.controller = controller
    const signal = controller.signal
    try {
      record.phase = 'resolving-target'
      const resolved = await resolveTarget({
        workspacePath: record.workspacePath,
        target: record.targetRequest,
        runner: this.deps.process,
        signal,
      })
      record.resolved = resolved
      record.phase = 'reviewing'
      if (signal.aborted) throw new OcrCancelledError()
      const outcome = await this.deps.ocr.run(this.reviewerArgv(record), record.workspacePath, signal)
      if (outcome.exitCode !== 0) {
        const cause = outcome.exitCode === null ? `signal ${outcome.signal ?? 'unknown'}` : `code ${String(outcome.exitCode)}`
        const tail = outcome.stderr.trim()
        this.fail(record, 'exit-failure', `ocr exited with ${cause}${tail === '' ? '' : `: ${tail.slice(-STDERR_TAIL_CHARS)}`}`)
        return
      }
      if (outcome.stdoutLossy) {
        this.fail(record, 'bad-output', 'stdout exceeded the capture cap; raise maxOutputBytes or narrow the review range')
        return
      }
      const envelope = parseReviewEnvelope(outcome.stdout)
      record.phase = 'verifying'
      const sources = new Map<string, string | undefined>()
      for (const path of resolved.target.changedFiles) {
        sources.set(path, await this.deps.sourceReader({
          workspacePath: record.workspacePath,
          target: resolved.target,
          sourceMode: resolved.sourceMode,
          path,
          signal,
        }))
      }
      const verified = verifyFindings({ findings: envelope.findings, target: resolved.target, sources })
      const checks = await this.runChecks(record, signal)
      const gaps: ReviewGap[] = [...verified.gaps]
      if (envelope.findingsTruncated) {
        gaps.push({ code: 'truncated', message: 'The reviewer returned more findings than the retention bound; additional findings were dropped.' })
      }
      if (checks.length === 0) {
        gaps.push({ code: 'checks-not-run', message: 'No checks are configured; test, lint, and typecheck results are not part of this report.' })
      }
      record.phase = 'reporting'
      let stale = false
      try {
        const again = await resolveTarget({
          workspacePath: record.workspacePath,
          target: record.targetRequest,
          runner: this.deps.process,
          signal,
        })
        if (again.target.headCommit !== resolved.target.headCommit || again.target.diffSha256 !== resolved.target.diffSha256) {
          stale = true
          gaps.push({ code: 'target-changed', message: 'The reviewed target moved while the run was in flight; the frozen diff no longer matches the workspace head.' })
        }
      } catch (error) {
        /* oxlint-disable typescript/no-unnecessary-condition -- AbortSignal state changes outside this frame. */
        if (signal.aborted) throw error
        /* oxlint-enable typescript/no-unnecessary-condition */
        stale = true
        gaps.push({ code: 'target-changed', message: `The target could not be re-resolved to confirm its head: ${error instanceof Error ? error.message : String(error)}` })
      }
      const verdict = computeVerdict({ findings: verified.findings, checks, stale })
      const finishedAt = Date.now()
      const report: ReviewReport = {
        schemaVersion: 1,
        verdict,
        target: resolved.target,
        findings: verified.findings,
        checks,
        gaps,
        summary: summaryOf(verdict, verified.findings, checks, gaps),
        provenance: {
          backend: 'ocr',
          ...(envelope.provider === undefined ? {} : { provider: envelope.provider }),
          ...(envelope.model === undefined ? {} : { model: envelope.model }),
          startedAt: record.startedAt,
          finishedAt,
          durationMs: finishedAt - record.startedAt,
          filesReviewed: envelope.summary?.filesReviewed ?? resolved.target.changedFiles.length,
          ...(envelope.summary === undefined ? {} : { totalTokens: envelope.summary.totalTokens }),
        },
        generatedAt: finishedAt,
      }
      record.finishedAt = finishedAt
      record.stale = stale
      record.report = report
      record.verdict = verdict
      record.findingCount = report.findings.length
      await this.persist(record, 'succeeded')
      if (record.state !== 'failed') record.state = 'succeeded'
      if (record.state === 'succeeded') record.phase = undefined
    } catch (error) {
      if (signal.aborted || error instanceof OcrCancelledError) {
        record.phase = undefined
        record.state = 'cancelled'
      } else {
        const failure = this.failureOf(error)
        this.fail(record, failure.code, failure.message)
      }
      await this.persist(record)
    } finally {
      record.finishedAt ??= Date.now()
      record.controller = undefined
      this.prune()
    }
  }
}

/**
 * Host Remote for workspace listing, background reviews, status polling,
 * cancellation, run history, and report export.
 */
export class NqCodeReviewRemoteService extends TypertRemoteService {
  static inject = ['nqCodeReview']

  /**
   * @param ctx - Host context carrying the live review capability.
   */
  constructor(ctx: Context) {
    super(ctx, 'nqCodeReviewRemote', { namespace: 'nqCodeReview' })
  }

  /**
   * List registered workspaces for the panel's selector.
   * @returns workspaces in registry order.
   */
  @Remote('workspaces')
  workspaces(): Promise<CodeReviewWorkspacesResult> {
    return Promise.resolve(this.ctx.nqCodeReview.workspaces())
  }

  /**
   * Start one background review from the panel.
   * @param request - workspace path, local change selection, optional URL, and background.
   * @returns the run id, or a typed rejection.
   */
  @Remote('start')
  start(request: CodeReviewStartRequest): Promise<CodeReviewStartResult> {
    return this.ctx.nqCodeReview.start(request)
  }

  /**
   * Poll one run from the panel.
   * @param request - run id returned by start.
   * @returns the run record, or a typed not-found rejection.
   */
  @Remote('status')
  status(request: CodeReviewStatusRequest): Promise<CodeReviewStatusResult> {
    return Promise.resolve(this.ctx.nqCodeReview.status(request))
  }

  /**
   * Cancel one running review from the panel.
   * @param request - run id returned by start.
   * @returns whether a running run was asked to stop.
   */
  @Remote('cancel')
  cancel(request: CodeReviewCancelRequest): Promise<CodeReviewCancelResult> {
    return Promise.resolve(this.ctx.nqCodeReview.cancel(request))
  }

  /**
   * List recent runs for the panel's history.
   * @returns run summaries, newest first.
   */
  @Remote('runs')
  runs(): Promise<CodeReviewRunsResult> {
    return Promise.resolve(this.ctx.nqCodeReview.runs())
  }

  /**
   * Export one finished report.
   * @param request - run id and requested serialization.
   * @returns serialized text and a suggested file name, or a typed rejection.
   */
  @Remote('report')
  report(request: CodeReviewReportRequest): Promise<CodeReviewReportResult> {
    return this.ctx.nqCodeReview.report(request)
  }
}

/** Plugin identity consumed by the Cordis loader. */
export const name = 'nq-code-review'
/** Required shared-instance services. */
export const inject = ['tools', 'subprocess', 'workspaceRegistry']

/**
 * Mount the code-review capability, its Remote, and the two model tools.
 * @param ctx - host context providing tools, subprocess, and workspace services.
 * @param config - optional review policy.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const resolved = Config(config) as Required<Omit<Config, 'defaultBackground' | 'runnerImpl' | 'processRunnerImpl' | 'sourceReaderImpl'>> & Pick<Config, 'defaultBackground'>
  if (!resolved.enabled) return
  for (const check of resolved.checks) {
    if (check.name.trim() === '') throw new Error('nq-code-review: every check needs a non-empty name')
    if (check.command.length === 0 || check.command[0] === '') throw new Error(`nq-code-review: check ${JSON.stringify(check.name)} needs a non-empty command`)
  }
  const ocr = config.runnerImpl ?? createSubprocessRunner(ctx, {
    timeoutMs: resolved.timeoutMs,
    graceMs: resolved.graceMs,
    maxOutputBytes: resolved.maxOutputBytes,
  }, () => reviewEnvironment(ctx))
  const process = config.processRunnerImpl ?? createProcessRunner(ctx, {
    graceMs: resolved.graceMs,
    maxOutputBytes: resolved.maxOutputBytes,
  })
  const capability = new CodeReviewCapability({
    ocr,
    process,
    sourceReader: config.sourceReaderImpl ?? createSourceReader(process),
    listWorkspaces: () => ctx.workspaceRegistry.list(),
    policy: {
      executable: resolved.executable,
      concurrency: resolved.concurrency,
      taskTimeoutMinutes: resolved.taskTimeoutMinutes,
      maxTokensBudget: resolved.maxTokensBudget,
      maxConcurrentReviews: resolved.maxConcurrentReviews,
      ...(resolved.defaultBackground === undefined ? {} : { defaultBackground: resolved.defaultBackground }),
      checks: resolved.checks,
      checkTimeoutMs: resolved.checkTimeoutMs,
    },
    store: new RunStore(config.dataRoot),
  })
  ctx.effect(() => {
    const dispose = ctx.reflect.provide('nqCodeReview', capability)
    return async () => {
      await capability.dispose()
      await dispose()
    }
  }, 'nq-code-review: capability service')
  void ctx.plugin(NqCodeReviewRemoteService)

  ctx.tools.register(defineTool({
    name: 'code_review_start',
    description:
      'Start a background evidence-checked code review over a registered workspace change set and return its runId immediately. '
      + 'Omit all selectors to review the working tree against HEAD, pass commit for one commit, or from/to for a ref range. '
      + 'Review URLs are rejected with provider-unavailable until an internal code-host provider exists. '
      + 'Poll code_review_status for progress, the verdict, findings, checks, and gaps.',
    parameters: {
      workspacePath: { type: 'string', description: 'Registered workspace directory; defaults to the session working directory when it is registered.' },
      url: { type: 'string', description: 'Code-host change request URL; rejected with provider-unavailable in this build.' },
      commit: { type: 'string', description: 'Review one commit; mutually exclusive with from/to.' },
      from: { type: 'string', description: 'Range base ref; requires no commit.' },
      to: { type: 'string', description: 'Range end ref; requires from.' },
      background: { type: 'string', description: 'Optional reviewer context such as project goals or conventions.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          code: { type: 'string', enum: ['unknown-workspace', 'invalid-range', 'invalid-target', 'provider-unavailable', 'busy'] },
          runId: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Code review started (runId ${value.runId ?? ''}). Poll code_review_status for the verdict and findings.`
          : `Code review did not start (${value.code ?? 'unknown'}).`,
      }],
    },
    async execute(args, exec) {
      const workspacePath = args.workspacePath ?? exec.agent?.session.header.cwd ?? ''
      return capability.start({
        workspacePath,
        ...(args.url === undefined ? {} : { url: args.url }),
        ...(args.commit === undefined ? {} : { commit: args.commit }),
        ...(args.from === undefined ? {} : { from: args.from }),
        ...(args.to === undefined ? {} : { to: args.to }),
        ...(args.background === undefined ? {} : { background: args.background }),
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Start code review',
      kind: 'other',
      rawInput: {
        workspacePath: args.workspacePath ?? '',
        ...(args.url === undefined ? {} : { url: args.url }),
        ...(args.commit === undefined ? {} : { commit: args.commit }),
        ...(args.from === undefined ? {} : { from: args.from }),
        ...(args.to === undefined ? {} : { to: args.to }),
      },
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'code_review_status',
    description:
      'Read one evidence-checked code review run: lifecycle state, verdict, up to 50 findings with verification status, executed checks, and coverage gaps. '
      + 'Runs settle in the background; poll until the state leaves running. Evicted runs report not-found.',
    parameters: {
      runId: { type: 'string', required: true, description: 'Run id returned by code_review_start.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          code: { type: 'string', enum: ['not-found'] },
          runId: { type: 'string' },
          state: { type: 'string', enum: ['running', 'succeeded', 'failed', 'cancelled'] },
          phase: { type: 'string', enum: ['resolving-target', 'reviewing', 'verifying', 'reporting'] },
          stale: { type: 'boolean' },
          failureCode: { type: 'string', enum: ['invalid-target', 'git-failure', 'cli-not-found', 'exit-failure', 'bad-output', 'timeout', 'head-changed', 'report-write-failed'] },
          failureMessage: { type: 'string' },
          verdict: { type: 'string', enum: ['block', 'needs-changes', 'no-confirmed-issue', 'insufficient-evidence'] },
          summary: { type: 'string' },
          findings: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                severity: { type: 'string', required: true, enum: ['blocker', 'high', 'medium', 'low'] },
                category: { type: 'string', required: true, enum: ['correctness', 'security', 'performance', 'maintainability', 'test', 'style', 'documentation', 'other'] },
                path: { type: 'string', required: true },
                startLine: { type: 'integer', required: true },
                endLine: { type: 'integer', required: true },
                title: { type: 'string', required: true },
                verification: { type: 'string', required: true, enum: ['confirmed', 'plausible', 'unverified'] },
                problem: { type: 'string', required: true },
                impact: { type: 'string', required: true },
                trigger: { type: 'string', required: true },
                suggestion: { type: 'string' },
                confidence: { type: 'number', required: true },
              },
            },
          },
          findingsOmitted: { type: 'integer', required: true },
          checks: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                status: { type: 'string', required: true, enum: ['passed', 'failed', 'skipped', 'error'] },
                exitCode: { type: 'integer' },
                durationMs: { type: 'integer', required: true },
                outputSummary: { type: 'string', required: true },
              },
            },
          },
          checksOmitted: { type: 'integer', required: true },
          gaps: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                code: { type: 'string', required: true, enum: ['evidence-not-found', 'file-missing', 'line-out-of-range', 'duplicate-finding', 'reviewer-failed', 'checks-not-run', 'target-changed', 'truncated'] },
                message: { type: 'string', required: true },
                path: { type: 'string' },
              },
            },
          },
          gapsOmitted: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => {
        if (!value.ok) return [{ type: 'text', text: `Code review run not found (${value.code ?? 'unknown'}); it may have been evicted.` }]
        if (value.state === 'running') return [{ type: 'text', text: `Code review ${value.runId ?? ''} is still running (${value.phase ?? 'working'}).` }]
        if (value.state === 'failed') return [{ type: 'text', text: `Code review failed (${value.failureCode ?? 'unknown'}): ${value.failureMessage ?? ''}` }]
        if (value.state === 'cancelled') return [{ type: 'text', text: 'Code review was cancelled.' }]
        const lines = value.findings.map(finding => `- [${finding.severity}/${finding.category}/${finding.verification}] ${finding.path}:${String(finding.startLine)}-${String(finding.endLine)}: ${finding.title}`)
        return [{
          type: 'text',
          text: `Code review succeeded: ${value.verdict ?? 'unknown'}.\n${lines.join('\n')}`
            + (value.findingsOmitted > 0 ? `\n… ${String(value.findingsOmitted)} more finding(s) omitted; the review panel shows the full list.` : '')
            + (value.checks.length > 0 ? `\nChecks: ${value.checks.map(check => `${check.name}=${check.status}`).join(', ')}` : '\nNo checks executed.')
            + (value.gaps.length > 0 ? `\nGaps: ${String(value.gaps.length + value.gapsOmitted)} (${value.gaps.map(gap => gap.code).join(', ')})` : ''),
        }]
      },
    },
    execute(args) {
      const result = capability.status({ runId: args.runId })
      if (!result.ok || result.run === undefined) {
        return Promise.resolve({ ok: false, code: 'not-found' as const, findings: [], findingsOmitted: 0, checks: [], checksOmitted: 0, gaps: [], gapsOmitted: 0 })
      }
      const run = result.run
      const report = run.report
      const findings = report?.findings ?? []
      const checks = report?.checks ?? []
      const gaps = report?.gaps ?? []
      const shownFindings = findings.slice(0, MAX_TOOL_FINDINGS)
      const shownChecks = checks.slice(0, MAX_TOOL_CHECKS)
      const shownGaps = gaps.slice(0, MAX_TOOL_GAPS)
      return Promise.resolve({
        ok: true,
        runId: run.runId,
        state: run.state,
        ...(run.phase === undefined ? {} : { phase: run.phase }),
        ...(run.stale === undefined ? {} : { stale: run.stale }),
        ...(run.failure === undefined ? {} : { failureCode: run.failure.code, failureMessage: clip(run.failure.message, 2_000) }),
        ...(report === undefined ? {} : { verdict: report.verdict, summary: clip(report.summary, 1_000) }),
        findings: shownFindings.map(finding => ({
          id: finding.id,
          severity: finding.severity,
          category: finding.category,
          path: finding.path,
          startLine: finding.startLine,
          endLine: finding.endLine,
          title: clip(finding.title, 200),
          verification: finding.verification,
          problem: clip(finding.problem, 1_000),
          impact: clip(finding.impact),
          trigger: clip(finding.trigger),
          ...(finding.suggestion === undefined ? {} : { suggestion: clip(finding.suggestion, 1_000) }),
          confidence: finding.confidence,
        })),
        findingsOmitted: findings.length - shownFindings.length,
        checks: shownChecks.map(check => ({
          name: check.name,
          status: check.status,
          ...(check.exitCode === null ? {} : { exitCode: check.exitCode }),
          durationMs: check.durationMs,
          outputSummary: clip(check.outputSummary),
        })),
        checksOmitted: checks.length - shownChecks.length,
        gaps: shownGaps.map(gap => ({
          code: gap.code,
          message: clip(gap.message),
          ...(gap.path === undefined ? {} : { path: gap.path }),
        })),
        gapsOmitted: gaps.length - shownGaps.length,
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Code review status',
      kind: 'other',
      rawInput: { runId: args.runId },
    }),
  }))
}
