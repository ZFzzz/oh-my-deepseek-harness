/**
 * Subprocess-seam tests against the local provider using plain node children:
 * capture, exit facts, missing executables, cancellation, and the deadline.
 * No ocr installation is required.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import {
  createSubprocessRunner, OcrCancelledError, OcrCliNotFoundError, OcrTimeoutError, parseReviewEnvelope,
} from '../src/ocr.ts'

let dir: string
let ctx: Context

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nq-code-review-runner-'))
  ctx = new Context()
  await ctx.plugin(LocalSubprocessRuntime)
})

afterEach(async () => {
  await ctx.fiber.dispose()
  await rm(dir, { recursive: true, force: true })
})

describe('createSubprocessRunner', () => {
  it('captures stdout and stderr with exit facts', async () => {
    const runner = createSubprocessRunner(ctx, { timeoutMs: 30000, graceMs: 1000, maxOutputBytes: 1048576 })
    const outcome = await runner.run(
      ['node', '-e', 'console.log(JSON.stringify({ status: "success", comments: [] })); console.error("note")'],
      dir, new AbortController().signal,
    )
    expect(outcome.exitCode).toBe(0)
    expect(outcome.signal).toBeNull()
    expect(outcome.stdoutLossy).toBe(false)
    expect(outcome.stderr.trim()).toBe('note')
    expect(parseReviewEnvelope(outcome.stdout).status).toBe('success')
  })

  it('reports non-zero exits without throwing', async () => {
    const runner = createSubprocessRunner(ctx, { timeoutMs: 30000, graceMs: 1000, maxOutputBytes: 1048576 })
    const outcome = await runner.run(['node', '-e', 'console.error("boom"); process.exit(3)'], dir, new AbortController().signal)
    expect(outcome.exitCode).toBe(3)
    expect(outcome.stderr).toContain('boom')
  })

  it('classifies a missing executable as cli-not-found', async () => {
    const runner = createSubprocessRunner(ctx, { timeoutMs: 30000, graceMs: 1000, maxOutputBytes: 1048576 })
    await expect(runner.run(['dsh-missing-ocr-executable'], dir, new AbortController().signal)).rejects.toBeInstanceOf(OcrCliNotFoundError)
  })

  it('aborts the child when the caller cancels', async () => {
    const runner = createSubprocessRunner(ctx, { timeoutMs: 30000, graceMs: 500, maxOutputBytes: 1048576 })
    const controller = new AbortController()
    const pending = runner.run(['node', '-e', 'setTimeout(() => {}, 30000)'], dir, controller.signal)
    setTimeout(() => { controller.abort() }, 100)
    await expect(pending).rejects.toBeInstanceOf(OcrCancelledError)
  })

  it('terminates the child when the deadline elapses', async () => {
    const runner = createSubprocessRunner(ctx, { timeoutMs: 500, graceMs: 500, maxOutputBytes: 1048576 })
    await expect(runner.run(['node', '-e', 'setTimeout(() => {}, 30000)'], dir, new AbortController().signal)).rejects.toBeInstanceOf(OcrTimeoutError)
  })

  it('flags lossy stdout when the capture cap is exceeded', async () => {
    const runner = createSubprocessRunner(ctx, { timeoutMs: 30000, graceMs: 1000, maxOutputBytes: 1024 })
    const outcome = await runner.run(['node', '-e', 'process.stdout.write("x".repeat(8192))'], dir, new AbortController().signal)
    expect(outcome.stdoutLossy).toBe(true)
  })
})
