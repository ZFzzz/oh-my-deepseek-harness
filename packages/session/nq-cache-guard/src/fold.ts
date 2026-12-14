/**
 * Pure folds for prompt-prefix fingerprints and provider usage accounting.
 * Kept free of Cordis so the ranking and diff rules stay unit-testable.
 * @module @deepseek-ai/dsh-nq-cache-guard/fold
 */

import { createHash } from 'node:crypto'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { CacheUsage, PrefixDiff, PromptEntry } from './types.ts'

/** Empty usage buckets. */
export const zeroUsage: CacheUsage = {
  uncachedInputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
}

/** Hash each contribution independently so a break can name its cause. */
export function fingerprint(entries: readonly PromptEntry[]): Map<string, string> {
  const hashes = new Map<string, string>()
  for (const entry of entries) {
    hashes.set(entry.name, createHash('sha256').update(entry.name).update('\u0000').update(entry.text).digest('hex'))
  }
  return hashes
}

/** Compare two fingerprint sets; results are sorted for stable rendering. */
export function diffFingerprints(previous: ReadonlyMap<string, string>, next: ReadonlyMap<string, string>): PrefixDiff {
  const changed: string[] = []
  const added: string[] = []
  const removed: string[] = []
  for (const [name, hash] of next) {
    const before = previous.get(name)
    if (before === undefined) added.push(name)
    else if (before !== hash) changed.push(name)
  }
  for (const name of previous.keys()) {
    if (!next.has(name)) removed.push(name)
  }
  changed.sort()
  added.sort()
  removed.sort()
  return { changed, added, removed }
}

/** Whether a diff contains any change at all. */
export function hasChange(diff: PrefixDiff): boolean {
  return diff.changed.length + diff.added.length + diff.removed.length > 0
}

/** Provider usage fields accepted by the bucket projection. */
export interface RawUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
}

/** Normalize one provider usage report into disjoint buckets. */
export function usageBuckets(usage: RawUsage): CacheUsage {
  return {
    uncachedInputTokens: usage.inputTokens,
    cacheReadTokens: usage.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.cacheWriteTokens ?? 0,
    outputTokens: usage.outputTokens,
  }
}

/** Sum two bucket sets. */
export function addUsage(total: CacheUsage, delta: CacheUsage): CacheUsage {
  return {
    uncachedInputTokens: total.uncachedInputTokens + delta.uncachedInputTokens,
    cacheReadTokens: total.cacheReadTokens + delta.cacheReadTokens,
    cacheWriteTokens: total.cacheWriteTokens + delta.cacheWriteTokens,
    outputTokens: total.outputTokens + delta.outputTokens,
  }
}

/** Prompt-side tokens: uncached input plus cache traffic, excluding output. */
export function promptTokens(usage: CacheUsage): number {
  return usage.uncachedInputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
}

/** Cache-read share of prompt tokens, or null when there was no prompt input. */
export function hitRate(usage: CacheUsage): number | null {
  const prompt = promptTokens(usage)
  return prompt === 0 ? null : usage.cacheReadTokens / prompt
}

/** One assistant settlement that reported usage. */
export interface StepUsage {
  readonly turn: number
  readonly step: number
  readonly usage: CacheUsage
  readonly cacheReadsReported: boolean
  readonly provider?: string
  readonly model?: string
}

/**
 * Extract usage from a committed assistant message. Only `assistant/message`
 * counts: retried attempts settle as `assistant/attempt` and never commit a
 * second surface message, so this fold cannot double-count a retry.
 */
export function stepUsageOf(event: SessionEvent): StepUsage | undefined {
  if (event.type !== 'assistant/message') return undefined
  const usage = event.data.usage
  if (usage === undefined) return undefined
  const { source } = event.data.message
  return {
    turn: event.data.turn, step: event.data.step, usage: usageBuckets(usage),
    cacheReadsReported: usage.cacheReadTokens !== undefined, provider: source.provider, model: source.model,
  }
}
