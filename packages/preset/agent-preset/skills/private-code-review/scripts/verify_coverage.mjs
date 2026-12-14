/**
 * Node.js twin of verify_coverage.py — zero external dependencies.
 * Reconciles a review ledger (report.json) against independently enumerated snapshot ranges (targets.json).
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const STATUSES = ['reviewed', 'read_only', 'unreviewed']
const PLACEHOLDER_NOTE_RE = /^\s*(?:待填写|待补充|todo\b|tbd\b|placeholder\b|fill\s*in\b|n\/?a\s*$)/iu

export function parseRange(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('invalid coverage entry')
  }
  const { path, side, from: start, to: end } = entry
  if (
    typeof path !== 'string'
    || !path.trim()
    || path.includes('\\')
    || path.slice(1, 2) === ':'
    || path.split('/').some(part => part === '' || part === '.' || part === '..')
    || (side !== 'old' && side !== 'new')
  ) {
    throw new Error('invalid coverage path or side')
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || start > end) {
    throw new Error('invalid coverage range')
  }
  return [path, side, start, end]
}

function compareRanges(a, b) {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1
  if (a[2] !== b[2]) return a[2] - b[2]
  return a[3] - b[3]
}

export function mergeRanges(ranges) {
  const sorted = [...ranges].sort(compareRanges)
  const merged = []
  for (const [path, side, start, end] of sorted) {
    const prev = merged[merged.length - 1]
    if (prev && prev[0] === path && prev[1] === side) {
      const [prevStart, prevEnd] = [prev[2], prev[3]]
      if (start <= prevEnd) {
        throw new Error(`duplicate coverage line: ${path} ${side} ${start}`)
      }
      if (start === prevEnd + 1) {
        merged[merged.length - 1] = [path, side, prevStart, end]
        continue
      }
    }
    merged.push([path, side, start, end])
  }
  return merged
}

export function reconcile(coverage, targets) {
  if (!coverage || typeof coverage !== 'object' || !Array.isArray(coverage.lines)) {
    throw new Error('missing coverage.lines array')
  }
  const counts = { reviewed: 0, read_only: 0, unreviewed: 0 }
  const spans = []
  for (const entry of coverage.lines) {
    const [path, side, start, end] = parseRange(entry)
    const { status, note } = entry
    if (!STATUSES.includes(status) || typeof note !== 'string' || !note.trim()) {
      throw new Error('invalid coverage status or missing check note')
    }
    if (status === 'reviewed' && (note.includes('待填写') || PLACEHOLDER_NOTE_RE.test(note))) {
      throw new Error(`placeholder coverage note not replaced: ${path} ${side} ${start}-${end}`)
    }
    spans.push([path, side, start, end])
    counts[status] += end - start + 1
  }

  const expected = mergeRanges(targets)
  const actual = mergeRanges(spans)
  const maxLen = Math.max(expected.length, actual.length)
  for (let i = 0; i < maxLen; i++) {
    const left = expected[i]
    const right = actual[i]
    if (!left || !right || left[0] !== right[0] || left[1] !== right[1] || left[2] !== right[2] || left[3] !== right[3]) {
      throw new Error(`missing or off-target coverage lines: expected ${JSON.stringify(left ?? null)}, got ${JSON.stringify(right ?? null)}`)
    }
  }

  const state = coverage.state
  if (!['complete', 'partial', 'unavailable', 'stale'].includes(state)) {
    throw new Error('invalid coverage state')
  }
  const total = counts.reviewed + counts.read_only + counts.unreviewed
  const skipped = Array.isArray(coverage.skipped) ? coverage.skipped : []
  if (state === 'complete' && (!total || counts.reviewed !== total || skipped.length > 0)) {
    throw new Error('complete coverage requires reviewed targets with no unchecked lines or skipped files')
  }
  if (state === 'unavailable' && counts.reviewed > 0) {
    throw new Error('unavailable coverage has reviewed lines')
  }
  return { state, known_target_lines: total, ...counts }
}

export function verify(manifest, report) {
  if (
    !manifest || typeof manifest !== 'object'
    || !Array.isArray(manifest.ranges)
    || typeof manifest.exhaustive !== 'boolean'
    || typeof manifest.target !== 'string'
    || !manifest.target.trim()
  ) {
    throw new Error('invalid coverage manifest')
  }
  const coverage = report && typeof report === 'object' ? report.coverage : null
  if (!coverage || typeof coverage !== 'object' || coverage.target !== manifest.target) {
    throw new Error('report target does not match manifest')
  }
  const result = reconcile(coverage, manifest.ranges.map(parseRange))
  if (result.state === 'complete' && !manifest.exhaustive) {
    throw new Error('complete coverage requires an exhaustive target inventory')
  }
  return result
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const [, , manifestPath, reportPath] = process.argv
  if (!manifestPath || !reportPath) {
    process.stderr.write('Usage: node verify_coverage.mjs <manifest.json> <report.json>\n')
    process.exit(1)
  }
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const report = JSON.parse(readFileSync(reportPath, 'utf8'))
    process.stdout.write(`${JSON.stringify(verify(manifest, report))}\n`)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
