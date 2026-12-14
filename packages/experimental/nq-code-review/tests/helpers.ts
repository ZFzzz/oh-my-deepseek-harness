/** Shared offline fakes for code-review tests: no real git or ocr process. */
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import type { OcrRunOutcome, OcrRunner } from '../src/ocr.ts'
import type { ProcessResult, ProcessRunner } from '../src/target.ts'
import type { CodeReviewPolicy, ReviewCheckConfig } from '../src/index.ts'

/** One recorded process invocation. */
export interface ProcessCall {
  readonly argv: readonly string[]
  readonly cwd: string
}

/** Process runner whose behavior each test controls. */
export function processRunner(behavior: (argv: readonly string[], cwd: string) => ProcessResult | Promise<ProcessResult>): {
  runner: ProcessRunner
  calls: ProcessCall[]
} {
  const calls: ProcessCall[] = []
  return {
    calls,
    runner: async (argv, cwd) => {
      calls.push({ argv, cwd })
      return behavior(argv, cwd)
    },
  }
}

/** Successful process result. */
export function ok(stdout = ''): ProcessResult {
  return { stdout, stderr: '', exitCode: 0 }
}

/** Failing process result. */
export function fail(exitCode: number, stderr = ''): ProcessResult {
  return { stdout: '', stderr, exitCode }
}

/** OCR runner whose behavior each test controls. */
export function ocrRunner(behavior: (signal: AbortSignal) => Promise<OcrRunOutcome>): {
  runner: OcrRunner
  calls: { argv: readonly string[]; cwd: string }[]
} {
  const calls: { argv: readonly string[]; cwd: string }[] = []
  return {
    calls,
    runner: {
      run: (argv, cwd, signal) => {
        calls.push({ argv, cwd })
        return behavior(signal)
      },
    },
  }
}

/** Successful OCR outcome carrying the given findings. */
export function ocrSuccess(comments: readonly unknown[], extra: Record<string, unknown> = {}): OcrRunOutcome {
  return {
    stdout: JSON.stringify({
      status: 'success',
      llm: { provider: 'deepseek', model: 'chat' },
      summary: { files_reviewed: 1, comments: comments.length, total_tokens: 12, input_tokens: 7, output_tokens: 5, elapsed: '1s' },
      comments,
      ...extra,
    }),
    stderr: '',
    exitCode: 0,
    signal: null,
    stdoutLossy: false,
  }
}

/** Minimal registered-workspace record; the capability reads id/path/title only. */
export function workspace(path: string, title = 'main'): Workspace {
  return { id: `ws-${title}`, path, title } as never
}

/** A promise with external resolve/reject handles for gating fake runs. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/** Default deployment policy for tests. */
export function policy(overrides: Partial<CodeReviewPolicy> = {}, checks: ReviewCheckConfig[] = []): CodeReviewPolicy {
  return {
    executable: 'ocr',
    concurrency: 4,
    taskTimeoutMinutes: 10,
    maxTokensBudget: 0,
    maxConcurrentReviews: 2,
    checks,
    checkTimeoutMs: 30_000,
    ...overrides,
  }
}
