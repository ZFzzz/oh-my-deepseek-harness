/** Bounded retries of durably closed manual compaction attempts. */
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import { ManualCompactionError } from '@deepseek-ai/dsh-compaction'
import type { CompactionResult } from '@deepseek-ai/dsh-compaction'
import { SummaryRouteError } from './summarizer.ts'

/** Model-request failures safe to repeat before any checkpoint is committed. */
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  'TRANSPORT', 'TIMEOUT', 'STREAM_CLOSED', 'SERVER', 'RATE_LIMIT',
])

/**
 * Retry only transient summary failures after the failed transaction has closed and flushed.
 * Provider policy may further restrict retries; the compaction budget also bounds always mode.
 * @param ctx - provider retry policy and diagnostic owner.
 * @param operation - one standalone compaction transaction including its durability checkpoint.
 * @param maxRetries - maximum extra attempts permitted by the compaction policy.
 * @param signal - cancellation covering both the request and each backoff wait.
 * @returns the first committed checkpoint; throws the last failure when retries are exhausted.
 */
export async function retryManualCompaction(
  ctx: Context,
  operation: () => Promise<CompactionResult>,
  maxRetries: number,
  signal: AbortSignal,
): Promise<CompactionResult> {
  for (let retry = 0; ; retry += 1) {
    signal.throwIfAborted()
    try {
      return await operation()
    } catch (error: unknown) {
      signal.throwIfAborted()
      if (retry >= maxRetries || !(error instanceof ManualCompactionError) || error.code !== 'summary') throw error
      const failure = error.cause
      if (!(failure instanceof SummaryRouteError) || !TRANSIENT_CODES.has(failure.code)) throw error
      const policy = ctx.llm.providerRetryPolicy(failure.target.provider)
      if (policy.mode === 'normal') {
        const limit = failure.code === 'TRANSPORT' || failure.code === 'TIMEOUT' || failure.code === 'STREAM_CLOSED'
          ? policy.streamMaxRetries ?? policy.maxRetries
          : policy.maxRetries
        if (retry >= limit || !policy.retryableCodes.includes(failure.code)) throw error
      }
      const exponential = Math.min(policy.initialDelayMs * 2 ** retry, policy.maxDelayMs)
      const jitter = 1 - policy.jitterRatio + 2 * policy.jitterRatio * Math.random()
      const delayMs = Math.max(
        Math.min(exponential * jitter, policy.maxDelayMs),
        failure.failure.providerRetryAfterMs ?? 0,
      )
      ctx.logger.warn(`manual compaction request failed (${failure.code}); retry ${retry + 1}/${maxRetries}`)
      await delay(delayMs, undefined, { signal })
    }
  }
}
