/**
 * Turn reviewer output into evidence-checked findings. A finding survives only
 * when its path is part of the frozen change set, its line range exists in the
 * head source, and any claimed source excerpt matches that source within a
 * small line window. Rejections and duplicates become report gaps instead of
 * silently disappearing.
 * @module @deepseek-ai/dsh-nq-code-review/verify
 */

import { createHash } from 'node:crypto'
import type { OcrFinding } from './ocr.ts'
import type {
  ReviewCategory, ReviewCheck, ReviewFinding, ReviewGap, ReviewSeverity, ReviewTarget, ReviewVerification, ReviewVerdict,
} from './types.ts'

/** Maximum title length derived from reviewer text. */
export const MAX_TITLE_CHARS = 120
/** Lines of slack allowed on either side of a reported range when matching an excerpt. */
export const EVIDENCE_WINDOW = 5
/** Highest confidence assigned to a source-confirmed finding. */
const CONFIRMED_CONFIDENCE = 0.9
/** Confidence assigned to a plausible finding without confirmed source matching. */
const PLAUSIBLE_CONFIDENCE = 0.5

/** Input for one verification pass. */
export interface VerifyInput {
  /** Raw reviewer findings. */
  readonly findings: readonly OcrFinding[]
  /** Frozen target the reviewer examined. */
  readonly target: ReviewTarget
  /** Head source per path; undefined means the path has no readable head version. */
  readonly sources: ReadonlyMap<string, string | undefined>
}

/** Verification outcome: surviving findings plus every rejection reason. */
export interface VerifyResult {
  /** Sorted, deduplicated findings. */
  readonly findings: readonly ReviewFinding[]
  /** Rejected findings and coverage notes. */
  readonly gaps: readonly ReviewGap[]
}

const SEVERITY_ORDER: Readonly<Record<ReviewSeverity, number>> = { blocker: 0, high: 1, medium: 2, low: 3 }

/** Map a raw reviewer severity onto the report vocabulary. */
function severityOf(raw: string | undefined): ReviewSeverity {
  switch (raw?.trim().toLowerCase()) {
    case 'critical':
    case 'blocker': return 'blocker'
    case 'high': return 'high'
    case 'medium': return 'medium'
    case 'low': return 'low'
    default: return 'medium'
  }
}

/** Map a raw reviewer category onto the report vocabulary. */
function categoryOf(raw: string | undefined): ReviewCategory {
  switch (raw?.trim().toLowerCase()) {
    case 'bug':
    case 'correctness': return 'correctness'
    case 'security': return 'security'
    case 'performance': return 'performance'
    case 'maintainability': return 'maintainability'
    case 'test':
    case 'tests': return 'test'
    case 'style': return 'style'
    case 'documentation':
    case 'docs': return 'documentation'
    default: return 'other'
  }
}

/** Count physical lines, ignoring the empty tail after a trailing newline. */
function lineCountOf(content: string): number {
  if (content === '') return 0
  const lines = content.split(/\r?\n/u)
  if (lines[lines.length - 1] === '') lines.pop()
  return lines.length
}

/** Split reviewer text into trimmed lines. */
function linesOf(text: string): readonly string[] {
  return text.split(/\r?\n/u).map(line => line.trim())
}

/** MATCH one excerpt's non-empty lines consecutively inside the reported window. */
function excerptMatches(content: string, excerpt: string, startLine: number, endLine: number): boolean {
  const source = linesOf(content)
  const needle = linesOf(excerpt).filter(line => line !== '')
  if (needle.length === 0) return false
  const first = Math.max(1, startLine - EVIDENCE_WINDOW)
  const last = Math.min(source.length, endLine + EVIDENCE_WINDOW)
  for (let candidate = first; candidate <= last; candidate += 1) {
    if (candidate - 1 + needle.length > source.length) break
    let matched = true
    for (const [offset, expected] of needle.entries()) {
      if (source[candidate - 1 + offset] !== expected) {
        matched = false
        break
      }
    }
    if (matched) return true
  }
  return false
}

/** Find the earliest label match, whether it opens a line or follows a sentence. */
function findLabel(content: string, labels: readonly RegExp[]): RegExpExecArray | undefined {
  let best: RegExpExecArray | undefined
  for (const label of labels) {
    const match = label.exec(content)
    if (match === null) continue
    if (best === undefined || match.index < best.index) best = match
  }
  return best
}

/** Extract a labeled section such as `影响:` or `Trigger:`. */
function labeledSection(content: string, labels: readonly RegExp[]): string | undefined {
  const match = findLabel(content, labels)
  if (match === undefined) return undefined
  const rest = content.slice(match.index + match[0].length)
  const next = findLabel(rest, [...IMPACT_LABELS, ...TRIGGER_LABELS])
  let section = next === undefined ? rest : rest.slice(0, next.index)
  const blank = section.search(/\n\s*\n/u)
  if (blank !== -1) section = section.slice(0, blank)
  const value = section.replace(/\s+/gu, ' ').trim()
  return value === '' ? undefined : value
}

const IMPACT_LABELS: readonly RegExp[] = [/(?:^|[\s.!?。！？;；])影响(?:分析)?\s*[:：]\s*/u, /(?:^|[\s.!?;])impact\s*[:：]\s*/iu]
const TRIGGER_LABELS: readonly RegExp[] = [/(?:^|[\s.!?。！？;；])触发(?:条件)?\s*[:：]\s*/u, /(?:^|[\s.!?;])trigger(?:s)?\s*[:：]\s*/iu]

/**
 * Derive a one-line title from the first sentence of the reviewer text.
 * @param problem - reviewer text.
 * @returns the first sentence, stripped of markup and capped at 120 characters.
 */
export function titleOf(problem: string): string {
  const firstLine = problem.split(/\r?\n/u).map(line => line.trim()).find(line => line !== '') ?? 'Reviewer finding'
  const sentenceEnd = firstLine.search(/[.!?。！？]/u)
  const sentence = sentenceEnd === -1 ? firstLine : firstLine.slice(0, sentenceEnd)
  const cleaned = sentence.replace(/^[#>*\-\s]+/u, '').replace(/\*\*/gu, '').trim()
  const value = cleaned === '' ? firstLine : cleaned
  return value.length <= MAX_TITLE_CHARS ? value : value.slice(0, MAX_TITLE_CHARS)
}

/** Normalized title used by the fingerprint. */
function normalizedTitle(title: string): string {
  return title.toLowerCase().replace(/\s+/gu, ' ').trim()
}

/** Build one candidate finding before deduplication. */
function candidateOf(raw: OcrFinding, verification: ReviewVerification, evidence: string): ReviewFinding {
  const title = titleOf(raw.problem)
  const severity = severityOf(raw.severity)
  const category = categoryOf(raw.category)
  const hasImpact = labeledSection(raw.problem, IMPACT_LABELS) !== undefined
  const hasTrigger = labeledSection(raw.problem, TRIGGER_LABELS) !== undefined
  const finalVerification: ReviewVerification = hasImpact && hasTrigger ? verification : (verification === 'unverified' ? 'unverified' : 'plausible')
  const fingerprint = createHash('sha256')
    .update([raw.path, String(raw.startLine), String(raw.endLine), category, normalizedTitle(title)].join('|'))
    .digest('hex')
  return {
    id: fingerprint.slice(0, 16),
    fingerprint,
    severity,
    category,
    path: raw.path,
    startLine: raw.startLine,
    endLine: raw.endLine,
    title,
    problem: raw.problem,
    impact: labeledSection(raw.problem, IMPACT_LABELS) ?? `No explicit impact was supplied; the defect can change behavior in ${raw.path}.`,
    evidence,
    trigger: labeledSection(raw.problem, TRIGGER_LABELS) ?? `Reached when the code at ${raw.path}:${String(raw.startLine)}-${String(raw.endLine)} executes.`,
    ...(raw.suggestionCode === undefined ? {} : { suggestion: raw.suggestionCode }),
    confidence: finalVerification === 'confirmed' ? CONFIRMED_CONFIDENCE : finalVerification === 'plausible' ? PLAUSIBLE_CONFIDENCE : 0.2,
    verification: finalVerification,
    origin: 'reviewer',
  }
}

/** Compare findings by severity, then path, then line. */
function compareFindings(left: ReviewFinding, right: ReviewFinding): number {
  const severity = SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity]
  if (severity !== 0) return severity
  const path = left.path.localeCompare(right.path)
  if (path !== 0) return path
  return left.startLine - right.startLine
}

/**
 * Validate reviewer findings against the frozen target and head sources.
 * @param input - raw findings, frozen target, and readable head sources.
 * @returns sorted, deduplicated findings plus rejection gaps.
 */
export function verifyFindings(input: VerifyInput): VerifyResult {
  const changed = new Set(input.target.changedFiles)
  const gaps: ReviewGap[] = []
  const candidates: ReviewFinding[] = []
  for (const raw of input.findings) {
    if (!changed.has(raw.path)) {
      gaps.push({ code: 'file-missing', message: `Reviewer reported ${raw.path}, which is not part of the frozen change set.`, path: raw.path })
      continue
    }
    const content = input.sources.get(raw.path)
    if (content === undefined) {
      gaps.push({ code: 'file-missing', message: `No head source is available for ${raw.path}; the finding cannot be verified.`, path: raw.path })
      continue
    }
    const lines = lineCountOf(content)
    if (raw.startLine < 1 || raw.endLine < raw.startLine || raw.endLine > lines) {
      gaps.push({ code: 'line-out-of-range', message: `Lines ${String(raw.startLine)}-${String(raw.endLine)} are outside ${raw.path} (${String(lines)} lines).`, path: raw.path })
      continue
    }
    if (raw.existingCode !== undefined) {
      if (!excerptMatches(content, raw.existingCode, raw.startLine, raw.endLine)) {
        gaps.push({ code: 'evidence-not-found', message: `The claimed source excerpt for ${raw.path}:${String(raw.startLine)}-${String(raw.endLine)} does not appear in the head source.`, path: raw.path })
        continue
      }
      candidates.push(candidateOf(raw, 'confirmed', raw.existingCode))
    } else {
      const evidence = content.split(/\r?\n/u).slice(raw.startLine - 1, raw.endLine).join('\n')
      candidates.push(candidateOf(raw, 'plausible', evidence))
    }
  }
  candidates.sort(compareFindings)
  const seen = new Set<string>()
  const findings: ReviewFinding[] = []
  for (const finding of candidates) {
    if (seen.has(finding.fingerprint)) {
      gaps.push({ code: 'duplicate-finding', message: `Duplicate of ${finding.path}:${String(finding.startLine)}-${String(finding.endLine)}: ${finding.title}`, path: finding.path })
      continue
    }
    seen.add(finding.fingerprint)
    findings.push(finding)
  }
  return { findings, gaps }
}

/** Inputs for the overall verdict. */
export interface VerdictInput {
  /** Evidence-checked findings. */
  readonly findings: readonly ReviewFinding[]
  /** Executed checks. */
  readonly checks: readonly ReviewCheck[]
  /** Whether the frozen target moved before reporting finished. */
  readonly stale: boolean
}

/**
 * Compute the reader-facing verdict. A stale target always lacks evidence;
 * otherwise a confirmed blocker blocks, confirmed high/medium findings and
 * failed checks require changes, and plausible-only output confirms nothing.
 * @param input - findings, checks, and staleness.
 * @returns the report verdict.
 */
export function computeVerdict(input: VerdictInput): ReviewVerdict {
  if (input.stale) return 'insufficient-evidence'
  if (input.findings.some(finding => finding.verification === 'confirmed' && finding.severity === 'blocker')) return 'block'
  if (input.findings.some(finding => finding.verification === 'confirmed' && (finding.severity === 'high' || finding.severity === 'medium'))) return 'needs-changes'
  if (input.checks.some(check => check.status === 'failed' || check.status === 'error')) return 'needs-changes'
  if (input.findings.length > 0 || input.checks.length > 0) return 'no-confirmed-issue'
  return 'insufficient-evidence'
}
