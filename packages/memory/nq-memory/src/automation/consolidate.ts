/**
 * Full-automatic background memory consolidation and lifecycle engine:
 * - Automatically grades extracted candidates into short-term vs long-term
 *   layers with appropriate importance (1..5) and canonical type tags.
 * - Promotes frequently recalled short-term memories to long-term.
 * - Progressively decays untouched unpinned long-term memories after the
 *   configurable `decayDays` window (default 60 days), stepping down importance
 *   one grade per `decayStepDays` (30 days) and finally demoting to short-term
 *   with a grace TTL before expiry.
 * - Permanently purges expired short-term memories after `purgeExpiredDays`
 *   (7 days) and archived/superseded records after `purgeArchivedDays` (30 days).
 * - Distills active project memories into a compact, KV-cache-friendly L1
 *   project summary (`<= 2000` chars) with `(mem_xxx)` anchors.
 *
 * @module @deepseek-ai/dsh-nq-memory/automation/consolidate
 */

import type { MemoryLayer, MemoryRecord } from '../types.ts'
import { isRecallable, stableOrder } from '../search.ts'

export const MAX_PROJECT_SUMMARY_CHARS = 2_000
export const MAX_CONSOLIDATE_INPUT_CHARS = 12_000
export const MAX_CONSOLIDATE_OUTPUT_TOKENS = 768

export const DAY_MS = 86_400_000
export const DEFAULT_DECAY_DAYS = 60
export const DEFAULT_DECAY_STEP_DAYS = 30
export const DEFAULT_DEMOTED_SHORT_TTL_DAYS = 14
export const DEFAULT_PURGE_EXPIRED_DAYS = 7
export const DEFAULT_PURGE_ARCHIVED_DAYS = 30
export const PROMOTE_USE_COUNT = 3
export const CONFLICT_AUTO_APPLY_CONFIDENCE = 0.85

const LOW_SIGNAL_ACK_RE = /^(?:ok|okay|yes|no|yep|nope|sure|thanks|thank you|thx|got it|done|continue|go|go ahead|好的|好|行|可以|继续|收到|明白|了解|知道了|谢谢|打包|编译|测试|运行|确认|没问题|嗯+|哦+)[.!?。！？~～\s]*$/iu

/**
 * Detect trivial acknowledgement / one-word command turns with zero tool results
 * so background extraction skips wasting LLM tokens when no durable memory could exist.
 */
export function isLowSignalExtractionTurn(userTexts: readonly string[], toolResultCount: number): boolean {
  if (toolResultCount > 0 || userTexts.length === 0) return false
  const joined = userTexts.map(text => text.trim()).filter(Boolean).join('\n')
  if (joined.length === 0) return true
  if (LOW_SIGNAL_ACK_RE.test(joined)) return true
  const nonWsLen = joined.replace(/\s+/gu, '').length
  return userTexts.length === 1 && nonWsLen <= 3
}

/**
 * Render a compact list of existing active project memories to give the extraction
 * model context so it avoids re-extracting already-known facts.
 */
export function buildExistingMemoryHint(
  records: readonly MemoryRecord[],
  maxItems = 25,
  maxChars = 1_500,
): string {
  const ordered = stableOrder(records)
  if (ordered.length === 0) return ''
  const lines: string[] = []
  let chars = 0
  for (const record of ordered) {
    if (lines.length >= maxItems) break
    const tag = record.tags[0] ? `[${record.tags[0]}] ` : ''
    const line = `- ${tag}${record.title} (${record.id})`
    if (chars + line.length + 1 > maxChars) break
    lines.push(line)
    chars += line.length + 1
  }
  return lines.join('\n')
}

const KNOWN_TYPE_TAGS = new Set(['preference', 'project', 'ops-lesson', 'finance', 'correction', 'task-state'])

/** Policy governing automatic promotion, progressive decay, and permanent purge. */
export interface MemoryLifecyclePolicy {
  /** Days untouched before an unpinned long-term memory begins decaying (0 disables decay). */
  readonly decayDays: number
  /** Days between consecutive importance step-downs after `decayDays` is reached. */
  readonly decayStepDays: number
  /** Grace TTL (days) granted when an importance-1 long-term record demotes to short-term. */
  readonly demotedShortTtlDays: number
  /** Grace period (days) after short-term expiry before permanent removal when autoDeleteTrash is enabled (0 disables). */
  readonly purgeExpiredDays: number
  /** Grace period (days) after archival or supersession before trash/removal (0 disables). */
  readonly purgeArchivedDays: number
  /** When true, forgotten memories are permanently deleted automatically; when false (default), they enter the trash bin for human review. */
  readonly autoDeleteTrash?: boolean
}

/** Deterministic lifecycle action computed for one stored record. */
export type LifecycleTransition =
  | { readonly action: 'keep' }
  | {
    readonly action: 'promote'
    readonly nextLayer: 'long'
    readonly nextImportance: 1 | 2 | 3 | 4 | 5
    readonly expiresAt: null
  }
  | {
    readonly action: 'demote'
    readonly nextLayer: MemoryLayer
    readonly nextImportance: 1 | 2 | 3 | 4 | 5
    readonly expiresAt: number | null
  }
  | { readonly action: 'trash'; readonly reason: 'expired' | 'archived' }
  | { readonly action: 'purge'; readonly reason: 'expired' | 'archived' }

/** Compact L1 project summary persisted in `project_summaries`. */
export interface ProjectMemorySummary {
  readonly ownerId: string
  readonly projectKey: string
  readonly summaryText: string
  readonly sourceRecordIds: readonly string[]
  readonly recordDigest: string
  readonly generatedAt: number
  readonly model: string
}

/**
 * Automatically grade one extracted memory into its target layer, importance (1..5),
 * and canonical leading type tag so working context stays short-term while durable
 * preferences and project decisions enter long-term memory with calibrated priority.
 */
export function classifyExtractedMemory(input: {
  readonly tags: readonly string[]
  readonly confidence: number
  readonly layer?: MemoryLayer | undefined
  readonly importance?: number | undefined
}): { readonly layer: MemoryLayer; readonly importance: 1 | 2 | 3 | 4 | 5; readonly tags: readonly string[] } {
  const cleanedTags = input.tags.map(t => t.trim().toLowerCase()).filter(Boolean)
  const firstTag = cleanedTags[0]
  const rawImp = input.importance !== undefined && Number.isFinite(input.importance)
    ? Math.max(1, Math.min(5, Math.round(input.importance)))
    : Math.max(1, Math.min(5, Math.round(input.confidence * 5)))

  const isShort = firstTag === 'task-state'
    || input.layer === 'short'
    || (input.layer === undefined && input.confidence < 0.65 && firstTag !== 'preference' && firstTag !== 'correction')

  if (isShort) {
    const importance = Math.min(2, Math.max(1, rawImp)) as 1 | 2
    const tags = firstTag !== undefined && KNOWN_TYPE_TAGS.has(firstTag)
      ? cleanedTags
      : ['task-state', ...cleanedTags].slice(0, 8)
    return { layer: 'short', importance, tags }
  }

  let importance = rawImp
  if ((firstTag === 'preference' || firstTag === 'correction') && input.confidence >= 0.85) {
    importance = Math.max(4, importance)
  } else if (firstTag === 'project' || firstTag === 'ops-lesson' || firstTag === 'finance') {
    importance = Math.max(3, importance)
  } else {
    importance = Math.max(2, importance)
  }
  const tags = firstTag !== undefined && KNOWN_TYPE_TAGS.has(firstTag)
    ? cleanedTags
    : ['project', ...cleanedTags].slice(0, 8)
  return {
    layer: 'long',
    importance: Math.max(1, Math.min(5, importance)) as 1 | 2 | 3 | 4 | 5,
    tags,
  }
}

/**
 * Evaluate one stored memory record against the automatic lifecycle policy:
 * 1. Pinned records are always protected from automatic demotion or removal.
 * 2. Expired short-term records past `purgeExpiredDays`, and archived/superseded
 *    records past `purgeArchivedDays`, are scheduled for permanent purge.
 * 3. Frequently recalled short-term records (`useCount >= 3`) auto-promote to long-term.
 * 4. Untouched long-term records past `decayDays` step down importance by 1 every
 *    `decayStepDays`, then demote from `long` to `short` with a grace TTL before expiry.
 */
export function planLifecycleTransition(
  record: MemoryRecord,
  now: number,
  policy: MemoryLifecyclePolicy,
): LifecycleTransition {
  if (record.pinned === true) return { action: 'keep' }

  const autoDelete = policy.autoDeleteTrash === true

  if (record.status === 'trashed') {
    return autoDelete
      ? { action: 'purge', reason: record.trashReason === 'archived' ? 'archived' : 'expired' }
      : { action: 'keep' }
  }

  if (record.layer === 'short' && record.expiresAt !== null) {
    if (autoDelete) {
      if (policy.purgeExpiredDays > 0 && now - record.expiresAt >= policy.purgeExpiredDays * DAY_MS) {
        return { action: 'purge', reason: 'expired' }
      }
    } else if (now >= record.expiresAt) {
      return { action: 'trash', reason: 'expired' }
    }
  }

  if (policy.purgeArchivedDays > 0
    && (record.status === 'archived' || record.supersededBy !== undefined)
    && now - record.updatedAt >= policy.purgeArchivedDays * DAY_MS) {
    return autoDelete
      ? { action: 'purge', reason: 'archived' }
      : { action: 'trash', reason: 'archived' }
  }

  if (!isRecallable(record, now)) return { action: 'keep' }

  if (record.layer === 'short' && (record.useCount ?? 0) >= PROMOTE_USE_COUNT) {
    return {
      action: 'promote',
      nextLayer: 'long',
      nextImportance: Math.max(3, record.importance) as 1 | 2 | 3 | 4 | 5,
      expiresAt: null,
    }
  }

  if (record.layer === 'long' && policy.decayDays > 0) {
    const activityAt = Math.max(record.accessedAt, record.lastVerifiedAt ?? record.createdAt)
    if (now - activityAt >= policy.decayDays * DAY_MS) {
      const stepMs = Math.max(1, policy.decayStepDays) * DAY_MS
      // Allow the first demotion right when `decayDays` is crossed (`updatedAt <= activityAt`),
      // then pace subsequent step-downs by `decayStepDays` to prevent rapid cascading.
      if (record.updatedAt <= activityAt || now - record.updatedAt >= stepMs) {
        if (record.importance > 1) {
          return {
            action: 'demote',
            nextLayer: 'long',
            nextImportance: (record.importance - 1) as 1 | 2 | 3 | 4 | 5,
            expiresAt: null,
          }
        }
        return {
          action: 'demote',
          nextLayer: 'short',
          nextImportance: 1,
          expiresAt: now + Math.max(1, policy.demotedShortTtlDays) * DAY_MS,
        }
      }
    }
  }

  return { action: 'keep' }
}

/** Build a deterministic compact summary when LLM distillation is skipped or over budget. */
export function buildFallbackProjectSummary(records: readonly MemoryRecord[], maxChars = MAX_PROJECT_SUMMARY_CHARS): string {
  const ordered = stableOrder(records)
  if (ordered.length === 0) return ''
  const lines: string[] = []
  let used = 0
  for (const record of ordered) {
    const tag = record.tags[0] ? `[${record.tags[0]}] ` : ''
    const snippet = record.content.replace(/\s+/gu, ' ').trim().slice(0, 180)
    const line = `- ${tag}**${record.title}** (${record.id}): ${snippet}`
    if (used + line.length + 1 > maxChars) break
    lines.push(line)
    used += line.length + 1
  }
  return lines.join('\n')
}

/** Build the LLM prompt that distills active project memories into a Codex-style L1 summary. */
export function buildConsolidationPrompt(records: readonly MemoryRecord[]): string {
  const ordered = stableOrder(records)
  const items: string[] = []
  let chars = 0
  for (const record of ordered) {
    const line = `- [id=${record.id}] [tags=${record.tags.join(',') || 'general'}] [imp=${record.importance}] ${record.title}: ${record.content.replace(/\s+/gu, ' ').trim()}`
    if (chars + line.length + 1 > MAX_CONSOLIDATE_INPUT_CHARS) break
    items.push(line)
    chars += line.length + 1
  }
  return [
    'You are a background memory consolidation agent (Phase 2).',
    'Synthesize the active project memories below into a compact, high-signal Markdown handbook (<= 1800 characters).',
    'Rules:',
    '1. Merge semantically duplicate facts into a single crisp bullet; keep the newest/highest-importance truth if facts overlap.',
    '2. Group into short sections only where relevant (e.g. Preferences, Project Decisions, Conventions, Lessons).',
    '3. Preserve the exact record id in parentheses like (mem_xxx) on key bullets so the agent can call memory_read for full details.',
    '4. Never invent facts, never include credentials/secrets, and omit transient task status.',
    '5. Output plain Markdown bullets only (no outer code fences, no preamble).',
    '',
    ...items,
  ].join('\n')
}

/** Select active, non-superseded, unpinned long-term records untouched past `staleArchiveDays`. */
export function selectStaleRecords(
  records: readonly MemoryRecord[],
  now: number,
  staleArchiveDays: number,
): readonly MemoryRecord[] {
  if (staleArchiveDays <= 0) return []
  const cutoff = now - staleArchiveDays * DAY_MS
  return records.filter((record) => {
    if (!isRecallable(record, now)) return false
    if (record.pinned === true || record.layer !== 'long' || record.importance >= 5) return false
    const lastTouched = Math.max(record.updatedAt, record.accessedAt, record.lastVerifiedAt ?? 0)
    return lastTouched < cutoff
  })
}
