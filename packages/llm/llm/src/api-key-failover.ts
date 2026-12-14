/** Retry a provider request with its next credential before any output is published. */
import { CONTEXT_WINDOW_EXCEEDED_CODE, INVALID_CREDENTIAL_CODE } from './error.ts'
import { LlmError } from './index.ts'
import type { LlmFailure, StreamChunk } from './types.ts'

/**
 * Decide whether a failed attempt before any output starts should automatically
 * fall over to the next configured backup API key.
 *
 * Different keys frequently have different model permissions (404/400), billing
 * balances (402/400), rate limits (429), auth status (401/403), or upstream
 * gateway pools (5xx). Only caller cancellation, local unsupported-content
 * rejection, and prompt context-window overflow stop key rotation.
 * @param failure - provider failure facts.
 * @returns whether trying another configured credential is appropriate.
 */
export function mayTryNextApiKey(failure: LlmFailure): boolean {
  if (
    failure.code === 'ABORTED'
    || failure.code === 'UNSUPPORTED_CONTENT'
    || failure.code === CONTEXT_WINDOW_EXCEEDED_CODE
  ) {
    return false
  }
  return true
}

/**
 * Try the supplied credentials in order. Discard a rejected attempt's usage only
 * before output starts, so a partially received tool call or answer cannot be replayed.
 * @param candidates - unique credentials in request order.
 * @param signal - caller cancellation.
 * @param request - one provider attempt.
 * @returns the chosen attempt's stream, or the last provider rejection.
 */
export async function* streamWithApiKeyFallback<T>(
  candidates: readonly T[],
  signal: AbortSignal | undefined,
  request: (candidate: T) => AsyncIterable<StreamChunk>,
): AsyncGenerator<StreamChunk> {
  for (const [index, candidate] of candidates.entries()) {
    const canSwitch = index + 1 < candidates.length
    let rejected = false
    let outputStarted = false
    let usage: Extract<StreamChunk, { type: 'usage' }> | undefined
    try {
      if (index > 0 && signal?.aborted) throw new LlmError('Model request aborted', 'ABORTED')
      for await (const chunk of request(candidate)) {
        if (canSwitch && !outputStarted && chunk.type === 'usage') {
          usage = chunk
          continue
        }
        if (canSwitch && !outputStarted && !signal?.aborted
          && chunk.type === 'finish' && chunk.reason.kind === 'error'
          && mayTryNextApiKey(chunk.reason.failure)) {
          rejected = true
          break
        }
        if (usage !== undefined) {
          yield usage
          usage = undefined
        }
        yield chunk
        outputStarted = true
      }
      if (!rejected) {
        if (usage !== undefined) yield usage
        return
      }
    } catch (error) {
      if (!canSwitch || outputStarted || signal?.aborted) throw error
      if (error instanceof LlmError && !mayTryNextApiKey(error.failure)) throw error
    }
  }
}

/**
 * Resolve configured keys, keeping order and dropping duplicate literals. A
 * malformed key can be bypassed only when another configured key is usable.
 * @param refs - credential references from one route configuration.
 * @param resolve - read and validate one reference.
 * @returns unique usable keys, or an empty list when none is configured.
 */
export async function collectApiKeys<Ref>(
  refs: readonly Ref[],
  resolve: (ref: Ref) => Promise<string | undefined>,
): Promise<readonly string[]> {
  const keys = new Set<string>()
  let invalid: LlmError | undefined
  for (const ref of new Set(refs)) {
    try {
      const key = await resolve(ref)
      if (key !== undefined) keys.add(key)
    } catch (error) {
      if (!(error instanceof LlmError) || error.code !== INVALID_CREDENTIAL_CODE) throw error
      invalid ??= error
    }
  }
  if (keys.size === 0 && invalid !== undefined) throw invalid
  return [...keys]
}
