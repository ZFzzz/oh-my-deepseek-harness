/**
 * open-code-review CLI integration: literal argv construction, defensive
 * envelope parsing, and the cancellable subprocess runner. The CLI is invoked
 * as literal argv; model credentials are supplied only in the child environment.
 * Parsed findings stay in this internal shape until evidence validation assigns
 * severity, category, and verification.
 * @module @deepseek-ai/dsh-nq-code-review/ocr
 */

import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { SubprocessExecutableNotFoundError, type SubprocessCollectedOutputs } from '@deepseek-ai/dsh-subprocess'

/** Upper bound on retained findings per run. */
export const MAX_COMMENTS = 500
/** Upper bound on retained warnings per run. */
export const MAX_WARNINGS = 500
/** Per-field character cap applied to CLI text before retention. */
export const MAX_FIELD_CHARS = 20_000
/** Tail of stderr kept in an exit-failure message. */
export const STDERR_TAIL_CHARS = 4_000

/** Install instruction surfaced when the CLI executable is missing. */
export const OCR_INSTALL_HINT = 'The bundled review executable is missing. Reinstall the complete desktop application.'

/** The ocr executable is not installed or not on PATH. */
export class OcrCliNotFoundError extends Error {
  /**
   * @param executable - configured executable name that failed lookup.
   */
  constructor(executable: string) {
    super(`open-code-review executable '${executable}' was not found. ${OCR_INSTALL_HINT}`)
    this.name = 'OcrCliNotFoundError'
  }
}

/** One review exceeded its wall-clock deadline. */
export class OcrTimeoutError extends Error {
  /**
   * @param timeoutMs - deadline that elapsed, in milliseconds.
   */
  constructor(timeoutMs: number) {
    super(`open-code-review exceeded the ${String(timeoutMs)} ms deadline and was terminated`)
    this.name = 'OcrTimeoutError'
  }
}

/** The caller aborted the review before it settled. */
export class OcrCancelledError extends Error {
  constructor() {
    super('open-code-review was cancelled')
    this.name = 'OcrCancelledError'
  }
}

/** The CLI stdout was not a parseable review envelope. */
export class CodeReviewOutputError extends Error {
  /**
   * @param message - what failed validation.
   */
  constructor(message: string) {
    super(`open-code-review produced invalid output: ${message}`)
    this.name = 'CodeReviewOutputError'
  }
}

/**
 * Decide whether legacy range fields name a valid, non-conflicting change range.
 * @param request - legacy `commit`, `from`, and `to` selectors.
 * @returns true for a working-tree review, one commit, or a from-based range.
 */
export function isValidReviewRange(request: { readonly commit?: string; readonly from?: string; readonly to?: string }): boolean {
  const { commit, from, to } = request
  if (commit !== undefined) return commit.trim() !== '' && from === undefined && to === undefined
  if (to !== undefined && (from === undefined || to.trim() === '')) return false
  return from === undefined || from.trim() !== ''
}

/** Complete inputs for one `ocr review` argv. */
export interface ReviewArgvOptions {
  /** Configured executable name or absolute path. */
  readonly executable: string
  /** Canonical workspace directory passed as --repo. */
  readonly workspacePath: string
  /** Single commit to review, when set. */
  readonly commit?: string
  /** Range base ref, when set. */
  readonly from?: string
  /** Range end ref; only meaningful with from. */
  readonly to?: string
  /** Reviewer background context, when non-empty. */
  readonly background?: string
  /** Parallel reviewer workers. */
  readonly concurrency: number
  /** Per-task CLI timeout in minutes. */
  readonly taskTimeoutMinutes: number
  /** Token budget; 0 omits the flag (unlimited). */
  readonly maxTokensBudget: number
}

/**
 * Build the literal `ocr review` argv for one request. The caller validates
 * the range with {@link isValidReviewRange} first; no shell interpretation
 * ever applies to these arguments.
 * @param options - executable, workspace, range, and CLI policy fields.
 * @returns executable followed by literal arguments.
 */
export function buildReviewArgv(options: ReviewArgvOptions): readonly [string, ...string[]] {
  const argv: string[] = [
    options.executable, 'review',
    '--repo', options.workspacePath,
    '--format', 'json',
    '--audience', 'agent',
  ]
  if (options.commit !== undefined) argv.push('--commit', options.commit)
  if (options.from !== undefined) argv.push('--from', options.from)
  if (options.to !== undefined) argv.push('--to', options.to)
  if (options.background !== undefined && options.background !== '') argv.push('--background', options.background)
  argv.push('--concurrency', String(options.concurrency))
  argv.push('--timeout', String(options.taskTimeoutMinutes))
  if (options.maxTokensBudget > 0) argv.push('--max-tokens-budget', String(options.maxTokensBudget))
  return argv as [string, ...string[]]
}

/** One CLI finding before evidence validation. */
export interface OcrFinding {
  /** Repository-relative path reported by the reviewer. */
  readonly path: string
  /** Reviewer text; becomes the finding problem. */
  readonly problem: string
  /** First reported line, 1-based. */
  readonly startLine: number
  /** Last reported line, 1-based. */
  readonly endLine: number
  /** Raw category label; validation maps it onto the report vocabulary. */
  readonly category?: string
  /** Raw severity label; validation maps it onto the report vocabulary. */
  readonly severity?: string
  /** Suggested replacement code, when supplied. */
  readonly suggestionCode?: string
  /** Source excerpt the reviewer claims to reference. */
  readonly existingCode?: string
}

/** One non-finding warning emitted by the CLI. */
export interface OcrWarning {
  /** Affected file, when the warning is file-scoped. */
  readonly file: string
  /** Human-readable warning text. */
  readonly message: string
  /** Warning kind reported by the CLI. */
  readonly type: string
}

/** Reviewer accounting reported by the CLI. */
export interface OcrSummary {
  /** Files the reviewer examined. */
  readonly filesReviewed: number
  /** Total tokens consumed. */
  readonly totalTokens: number
  /** Input tokens consumed. */
  readonly inputTokens: number
  /** Output tokens produced. */
  readonly outputTokens: number
  /** Human-readable elapsed time. */
  readonly elapsed: string
  /** Whether the CLI stopped at its token budget. */
  readonly budgetExceeded?: boolean
}

/** Parsed `ocr review` envelope. */
export interface OcrReviewResult {
  /** Reviewer status string. */
  readonly status: string
  /** Optional reviewer message. */
  readonly message?: string
  /** Provider route reported by the CLI. */
  readonly provider?: string
  /** Model reported by the CLI. */
  readonly model?: string
  /** Reviewer accounting, when reported. */
  readonly summary?: OcrSummary
  /** Bounded parsed findings before evidence validation. */
  readonly findings: readonly OcrFinding[]
  /** Bounded non-finding warnings. */
  readonly warnings: readonly OcrWarning[]
  /** Overall project summary, when reported. */
  readonly projectSummary?: string
  /** Whether the finding list hit the retention bound. */
  readonly findingsTruncated: boolean
}

/** Narrow an unknown JSON value to a plain record. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Read a string field, truncating oversized text; non-strings read as absent. */
function textField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  if (typeof value !== 'string' || value === '') return undefined
  return value.length > MAX_FIELD_CHARS ? value.slice(0, MAX_FIELD_CHARS) : value
}

/** Read a finite number field; anything else reads as absent. */
function numberField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Normalize one CLI finding; throws when required fields are missing. */
function parseFinding(value: unknown, index: number): OcrFinding {
  const record = asRecord(value)
  if (record === undefined) throw new CodeReviewOutputError(`comment ${String(index)} is not an object`)
  const path = textField(record, 'path')
  const content = textField(record, 'content')
  const startLine = numberField(record, 'start_line')
  const endLine = numberField(record, 'end_line')
  if (path === undefined || content === undefined || startLine === undefined || endLine === undefined) {
    throw new CodeReviewOutputError(`comment ${String(index)} lacks path, content, or line range`)
  }
  const category = textField(record, 'category')
  const severity = textField(record, 'severity')
  const suggestionCode = textField(record, 'suggestion_code')
  const existingCode = textField(record, 'existing_code')
  return {
    path,
    problem: content,
    startLine,
    endLine,
    ...(category === undefined ? {} : { category }),
    ...(severity === undefined ? {} : { severity }),
    ...(suggestionCode === undefined ? {} : { suggestionCode }),
    ...(existingCode === undefined ? {} : { existingCode }),
  }
}

/** Normalize the optional summary block; absent or malformed blocks read as absent. */
function parseSummary(value: unknown): OcrSummary | undefined {
  const record = asRecord(value)
  if (record === undefined) return undefined
  return {
    filesReviewed: numberField(record, 'files_reviewed') ?? 0,
    totalTokens: numberField(record, 'total_tokens') ?? 0,
    inputTokens: numberField(record, 'input_tokens') ?? 0,
    outputTokens: numberField(record, 'output_tokens') ?? 0,
    elapsed: textField(record, 'elapsed') ?? '',
    ...(record['budget_exceeded'] === true ? { budgetExceeded: true } : {}),
  }
}

/** Normalize one warning; entries without a message are dropped. */
function parseWarning(value: unknown): OcrWarning | undefined {
  const record = asRecord(value)
  if (record === undefined) return undefined
  const message = textField(record, 'message')
  if (message === undefined) return undefined
  return { file: textField(record, 'file') ?? '', message, type: textField(record, 'type') ?? '' }
}

/**
 * Parse and bound one `ocr review --format json --audience agent` envelope.
 * This is a subprocess-output boundary: every field is validated at runtime,
 * unknown categories/severities stay raw for validation to normalize, and
 * oversized text is truncated.
 * @param stdout - complete CLI stdout text.
 * @returns the bounded, typed review result.
 * @throws {CodeReviewOutputError} when the envelope is not valid review JSON.
 */
export function parseReviewEnvelope(stdout: string): OcrReviewResult {
  let payload: unknown
  try {
    payload = JSON.parse(stdout)
  } catch (error) {
    throw new CodeReviewOutputError(`stdout is not JSON (${error instanceof Error ? error.message : String(error)})`)
  }
  const envelope = asRecord(payload)
  if (envelope === undefined) throw new CodeReviewOutputError('envelope is not a JSON object')
  const status = textField(envelope, 'status')
  if (status === undefined) throw new CodeReviewOutputError('envelope lacks a status string')
  const rawComments = envelope['comments']
  // Go nil slices serialize as null; both null and an absent field mean no findings.
  if (rawComments !== null && rawComments !== undefined && !Array.isArray(rawComments)) {
    throw new CodeReviewOutputError('comments is neither an array nor null')
  }
  const findings: OcrFinding[] = []
  let findingsTruncated = false
  if (Array.isArray(rawComments)) {
    for (const [index, entry] of rawComments.entries()) {
      if (findings.length >= MAX_COMMENTS) {
        findingsTruncated = true
        break
      }
      findings.push(parseFinding(entry, index))
    }
  }
  const warnings: OcrWarning[] = []
  const rawWarnings = envelope['warnings']
  if (Array.isArray(rawWarnings)) {
    for (const entry of rawWarnings) {
      if (warnings.length >= MAX_WARNINGS) break
      const warning = parseWarning(entry)
      if (warning !== undefined) warnings.push(warning)
    }
  }
  const llm = asRecord(envelope['llm'])
  const provider = llm === undefined ? undefined : textField(llm, 'provider')
  const model = llm === undefined ? undefined : textField(llm, 'model')
  const message = textField(envelope, 'message')
  const summary = parseSummary(envelope['summary'])
  const projectSummary = textField(envelope, 'project_summary')
  return {
    status,
    ...(message === undefined ? {} : { message }),
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(summary === undefined ? {} : { summary }),
    findings,
    warnings,
    ...(projectSummary === undefined ? {} : { projectSummary }),
    findingsTruncated,
  }
}

/** Complete exit facts of one CLI invocation. */
export interface OcrRunOutcome {
  /** Complete captured stdout text. */
  readonly stdout: string
  /** Complete captured stderr text. */
  readonly stderr: string
  /** Exit code; null when a signal killed the process. */
  readonly exitCode: number | null
  /** Terminating signal, when one killed the process. */
  readonly signal: string | null
  /** Whether stdout exceeded the capture cap and lost its head. */
  readonly stdoutLossy: boolean
}

/**
 * One cancellable CLI invocation. Implementations throw
 * {@link OcrCliNotFoundError} when the executable is missing,
 * {@link OcrTimeoutError} when the deadline elapses, and
 * {@link OcrCancelledError} when the caller's signal aborts.
 */
export interface OcrRunner {
  /**
   * Run one argv to settlement.
   * @param argv - executable followed by literal arguments.
   * @param cwd - process working directory.
   * @param signal - caller cancellation.
   * @returns complete exit facts and captured output.
   */
  run(argv: readonly [string, ...string[]], cwd: string, signal: AbortSignal): Promise<OcrRunOutcome>
}

/** Resource limits owned by the code-review plugin. */
export interface OcrProcessLimits {
  /** Wall-clock deadline for one review, including executable lookup. */
  readonly timeoutMs: number
  /** Termination grace period for the managed process range. */
  readonly graceMs: number
  /** Maximum captured bytes per output stream. */
  readonly maxOutputBytes: number
}

/** One fused deadline: the caller's signal plus a wall-clock timer. */
interface Deadline {
  /** Signal combining caller cancellation and the timer. */
  readonly signal: AbortSignal
  /** Whether the timer, rather than the caller, aborted the run. */
  timedOut(): boolean
  /** Release the timer and the caller-signal listener. */
  dispose(): void
}

/** Fuse caller cancellation with a wall-clock deadline without extra dependencies. */
function withDeadline(signal: AbortSignal, timeoutMs: number): Deadline {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onAbort = (): void => { controller.abort() }
  if (signal.aborted) controller.abort()
  else signal.addEventListener('abort', onAbort, { once: true })
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    },
  }
}

/**
 * Create the cancellable runner over the subprocess seam with an optional
 * operation-local model environment.
 * @param ctx - context carrying the subprocess provider.
 * @param limits - deadline, grace, and capture caps.
 * @param environment - Resolve child-only model settings and credentials.
 * @returns a runner that classifies lookup, timeout, and cancellation failures.
 */
export function createSubprocessRunner(ctx: Context, limits: OcrProcessLimits,
  environment?: () => Promise<NodeJS.ProcessEnv>): OcrRunner {
  return {
    async run(argv, cwd, signal) {
      const deadline = withDeadline(signal, limits.timeoutMs)
      try {
        let program: string
        try {
          const executable = argv[0] === 'ocr' ? bundledReviewExecutable() : argv[0]
          program = await ctx.subprocess.resolveExecutable(executable, undefined, deadline.signal)
        } catch (error) {
          if (error instanceof SubprocessExecutableNotFoundError || (error instanceof Error && 'code' in error && error.code === 'MODULE_NOT_FOUND')) throw new OcrCliNotFoundError(argv[0])
          throw error
        }
        const child = ctx.subprocess.spawn({
          argv: [program, ...argv.slice(1)],
          cwd,
          ...(environment === undefined ? {} : { env: await environment() }),
          signal: deadline.signal,
          graceMs: limits.graceMs,
          stdio: {
            stdin: 'ignore',
            stdout: { maxBytes: limits.maxOutputBytes },
            stderr: { maxBytes: limits.maxOutputBytes },
          },
        })
        try {
          const outcome = await child.done
          if (deadline.timedOut()) throw new OcrTimeoutError(limits.timeoutMs)
          if (signal.aborted) throw new OcrCancelledError()
          // The spawn spec above collects both streams.
          const captured = child.collected as Required<SubprocessCollectedOutputs>
          const stdout = captured.stdout.readFrom(0)
          const stderr = captured.stderr.readFrom(0)
          return {
            stdout: stdout.text,
            stderr: stderr.text,
            exitCode: outcome.exitCode,
            signal: outcome.signal,
            stdoutLossy: stdout.lossy,
          }
        } finally {
          child.terminate()
          await child.waitForExit()
        }
      } catch (error) {
        if (deadline.timedOut()) throw new OcrTimeoutError(limits.timeoutMs)
        if (signal.aborted) throw new OcrCancelledError()
        throw error
      } finally {
        deadline.dispose()
      }
    },
  }
}

/** Resolve the installed platform executable, including physical ASAR unpacking.
 * @returns Absolute path of the packaged review binary.
 */
export function bundledReviewExecutable(): string {
  const require = createRequire(import.meta.url)
  const name = '@alibaba-group/ocr-' + process.platform + '-' + process.arch
  const manifest = require.resolve(name + '/package.json')
  return join(dirname(manifest), 'bin', process.platform === 'win32' ? 'opencodereview.exe' : 'opencodereview')
    .replace(/app\.asar([/\\])/u, 'app.asar.unpacked$1')
}
