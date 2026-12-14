/**
 * Comparison of one extraction candidate with the records already retained for
 * its project. `duplicate` means the candidate states nothing the retained
 * record does not already say; `conflict` means both records cover the same
 * subject with different text, which review must resolve. The classification
 * only decides what review and confirmation do; it never rewrites a record.
 * @module @deepseek-ai/dsh-nq-memory/automation/reconcile
 */

import { scoreRecord, terms } from '../search.ts'
import type { MemoryRecord, MemoryRelation } from '../types.ts'

/** Share of a candidate's terms an unrelated record must cover to share its subject. */
const SUBJECT_OVERLAP = 0.5

/** Text of a queued candidate or a stored record, as compared by {@link classify}. */
export interface CandidateText {
  readonly title: string
  readonly content: string
  readonly tags?: readonly string[] | undefined
}

/** One classified overlap and the retained record it concerns. */
export interface CandidateClassification {
  /** `duplicate` and `conflict` name a retained record; `new` has none. */
  readonly relation: MemoryRelation
  /** Retained record the candidate duplicates or contradicts. */
  readonly recordId?: string | undefined
}

/** Comparison form of one text: one space between words, no terminal punctuation. */
function normalized(text: string): string {
  return text.replace(/\s+/gu, ' ').trim().toLowerCase().replace(/[.!。！?？;；]+$/u, '').trim()
}

function overlap(left: readonly string[], right: ReadonlySet<string>): number {
  if (left.length === 0) return 0
  return left.filter(term => right.has(term)).length / left.length
}

/** Every retrieval term of one record or candidate body. */
function textTerms(text: CandidateText): ReadonlySet<string> {
  return new Set(terms([text.title, text.content, ...(text.tags ?? [])].join(' ')))
}

/**
 * Compare one candidate with the retained records of its project.
 * @param records - records visible to the candidate's project, already filtered for deletion and status.
 * @param candidate - title, content, and tags to classify.
 * @param now - current Unix milliseconds, used by the reused retrieval score that orders competing records.
 * @returns the relation plus the record it concerns, absent only for `new`.
 */
export function classify(
  records: readonly MemoryRecord[],
  candidate: CandidateText,
  now: number,
): CandidateClassification {
  const title = normalized(candidate.title)
  const content = normalized(candidate.content)
  const ordered = [...records].sort((left, right) => left.id.localeCompare(right.id))
  const identical = ordered.find(record => normalized(record.content) === content)
  if (identical !== undefined) return { relation: 'duplicate', recordId: identical.id }

  const candidateTerms = [...textTerms(candidate)]
  const competing = ordered.filter(record => normalized(record.title) === title
    || overlap(candidateTerms, textTerms(record)) >= SUBJECT_OVERLAP)
  const best = competing.sort((left, right) =>
    scoreRecord(right, candidate.content, now) - scoreRecord(left, candidate.content, now)
    || left.id.localeCompare(right.id))[0]
  return best === undefined ? { relation: 'new' } : { relation: 'conflict', recordId: best.id }
}
