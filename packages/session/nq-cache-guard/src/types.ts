/**
 * Public vocabulary for NQ prompt-prefix cache diagnostics.
 * @module @deepseek-ai/dsh-nq-cache-guard/types
 */

/** One prompt contribution fingerprinted between assemblies. */
export interface PromptEntry {
  /** Unique contribution name, prefixed by `section:` or `context:`. */
  readonly name: string
  /** Resolved text at assembly time. */
  readonly text: string
}

/** Which prompt contributions changed between two consecutive assemblies. */
export interface PrefixDiff {
  readonly changed: readonly string[]
  readonly added: readonly string[]
  readonly removed: readonly string[]
}

/** One observed prompt-prefix break with its attribution. */
export interface PrefixBreak extends PrefixDiff {
  /** Unix milliseconds when the change was observed. */
  readonly at: number
  /** Latest known turn number, or null before the first usage report. */
  readonly turn: number | null
}

/** Disjoint provider usage buckets for one step or one session total. */
export interface CacheUsage {
  readonly uncachedInputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
}

/** Model-facing cache diagnostics for one session. */
export interface CacheReport {
  readonly sessionId: string
  /** Number of prompt assemblies observed for this session. */
  readonly assemblies: number
  /** Number of retained prefix breaks. */
  readonly prefixBreaks: number
  /** Most recent prefix break, or null when none was observed. */
  readonly lastBreak: PrefixBreak | null
  /** Number of assistant settlements that reported usage. */
  readonly steps: number
  /** Summed usage buckets across the session. */
  readonly totals: CacheUsage
  /** Cache-read share of prompt tokens on steps that reported a cache-read count. */
  readonly hitRate: number | null
  /** Cache-read share of the latest step, or null without a cache-read count. */
  readonly lastStepHitRate: number | null
  /** Steps where a warm prefix collapsed to zero cache reads. */
  readonly cacheDrops: number
}

/** Read-only diagnostics boundary provided on the host context. */
export interface NqCacheGuardController {
  /**
   * Build the current report for one session id.
   * @param sessionId - Session whose diagnostics are reported.
   * @returns The current cache report, or an empty report for an unknown session.
   */
  report(sessionId: string): CacheReport
  /**
   * Drop all retained diagnostics for one session id.
   * @param sessionId - Session whose diagnostics are discarded.
   */
  reset(sessionId: string): void
}
