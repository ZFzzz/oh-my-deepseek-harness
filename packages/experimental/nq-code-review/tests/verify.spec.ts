/**
 * Evidence-validation tests: source matching, line bounds, changed-file
 * membership, title/impact/trigger derivation, severity and category mapping,
 * deduplication, sorting, and verdict rules.
 */
import { describe, expect, it } from 'vitest'
import type { OcrFinding } from '../src/ocr.ts'
import type { ReviewCheck, ReviewFinding, ReviewTarget } from '../src/types.ts'
import { computeVerdict, titleOf, verifyFindings } from '../src/verify.ts'

const content = [
  'const x = 1',
  'const y: { value: number } | null = null',
  'function run() {',
  '  return y.value',
  '}',
].join('\n')

/** One frozen target containing a single file. */
function target(paths: readonly string[] = ['src/a.ts']): ReviewTarget {
  return {
    source: 'local',
    repository: '/repo',
    baseCommit: 'base',
    headCommit: 'head',
    changedFiles: paths,
    files: paths.map(path => ({ path, status: 'modified', additions: 1, deletions: 0 })),
    diff: '',
    diffSha256: 'hash',
  }
}

/** Finding with the required fields and optional overrides. */
function finding(overrides: Partial<OcrFinding> = {}): OcrFinding {
  return { path: 'src/a.ts', problem: 'Missing guard.', startLine: 4, endLine: 4, ...overrides }
}

/** One check fixture. */
function check(status: ReviewCheck['status']): ReviewCheck {
  return { name: 'test', command: ['node', '-e', 'x'], exitCode: status === 'passed' ? 0 : 1, status, durationMs: 10, outputSummary: '' }
}

describe('verifyFindings', () => {
  it('confirms an excerpt that matches inside the reported window and keeps labeled sections', () => {
    const result = verifyFindings({
      findings: [finding({
        problem: 'Missing null guard. 影响: The process crashes. 触发: y is null.',
        existingCode: '  return y.value',
        category: 'bug',
        severity: 'critical',
      })],
      target: target(),
      sources: new Map([['src/a.ts', content]]),
    })
    expect(result.gaps).toEqual([])
    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]).toMatchObject({
      severity: 'blocker',
      category: 'correctness',
      verification: 'confirmed',
      title: 'Missing null guard',
      impact: 'The process crashes.',
      trigger: 'y is null.',
      evidence: '  return y.value',
      origin: 'reviewer',
    })
    expect(result.findings[0]?.fingerprint).toMatch(/^[a-f0-9]{64}$/u)
  })

  it('parses English and multiline labeled sections', () => {
    const result = verifyFindings({
      findings: [finding({
        problem: 'Missing guard.\nImpact:\n- crashes\n\nTrigger: null input',
        existingCode: 'return y.value',
      })],
      target: target(),
      sources: new Map([['src/a.ts', content]]),
    })
    expect(result.findings[0]).toMatchObject({
      title: 'Missing guard',
      impact: '- crashes',
      trigger: 'null input',
      verification: 'confirmed',
    })
  })

  it('rejects an excerpt that does not appear in the head source', () => {
    const result = verifyFindings({
      findings: [finding({ existingCode: 'return missing.value' })],
      target: target(),
      sources: new Map([['src/a.ts', content]]),
    })
    expect(result.findings).toEqual([])
    expect(result.gaps).toEqual([expect.objectContaining({ code: 'evidence-not-found', path: 'src/a.ts' })])
  })

  it('rejects files outside the change set, unreadable files, and out-of-range lines', () => {
    const result = verifyFindings({
      findings: [
        finding({ path: 'src/other.ts' }),
        finding({ path: 'src/missing.ts' }),
        finding({ startLine: 90, endLine: 99 }),
        finding({ startLine: 3, endLine: 2 }),
      ],
      target: target(['src/a.ts', 'src/missing.ts']),
      sources: new Map([['src/a.ts', content], ['src/missing.ts', undefined]]),
    })
    expect(result.findings).toEqual([])
    expect(result.gaps.map(gap => gap.code)).toEqual(['file-missing', 'file-missing', 'line-out-of-range', 'line-out-of-range'])
  })

  it('keeps a finding without an excerpt as plausible and synthesizes impact and trigger', () => {
    const result = verifyFindings({
      findings: [finding({ problem: 'Consider a guard. 影响: slower calls.' })],
      target: target(),
      sources: new Map([['src/a.ts', content]]),
    })
    expect(result.findings[0]).toMatchObject({ verification: 'plausible', confidence: 0.5 })
    expect(result.findings[0]?.evidence).toBe('  return y.value')
    expect(result.findings[0]?.impact).toBe('slower calls.')
    expect(result.findings[0]?.trigger).toContain('src/a.ts:4-4')
  })

  it('downgrades a confirmed excerpt when impact and trigger are not both labeled', () => {
    const result = verifyFindings({
      findings: [finding({ existingCode: 'return y.value' })],
      target: target(),
      sources: new Map([['src/a.ts', content]]),
    })
    expect(result.findings[0]?.verification).toBe('plausible')
  })

  it('maps unknown severity to medium and unknown category to other', () => {
    const result = verifyFindings({
      findings: [finding({ severity: 'urgent', category: 'mystery' })],
      target: target(),
      sources: new Map([['src/a.ts', content]]),
    })
    expect(result.findings[0]).toMatchObject({ severity: 'medium', category: 'other' })
  })

  it('deduplicates identical fingerprints and sorts by severity then path and line', () => {
    const result = verifyFindings({
      findings: [
        finding({ problem: 'Same wording.', startLine: 1, endLine: 1 }),
        finding({ problem: 'same wording.', startLine: 1, endLine: 1, severity: 'low' }),
        finding({ problem: 'Critical issue.', severity: 'critical', startLine: 4, endLine: 4 }),
        finding({ problem: 'High issue.', severity: 'high', path: 'src/a.ts', startLine: 2, endLine: 2 }),
      ],
      target: target(),
      sources: new Map([['src/a.ts', content]]),
    })
    expect(result.findings.map(entry => entry.severity)).toEqual(['blocker', 'high', 'medium'])
    expect(result.gaps).toEqual([expect.objectContaining({ code: 'duplicate-finding' })])
  })
})

describe('titleOf', () => {
  it('uses the first sentence, strips markup, and caps the length', () => {
    expect(titleOf('**Missing guard.** More text.')).toBe('Missing guard')
    expect(titleOf('x'.repeat(300))).toHaveLength(120)
    expect(titleOf('\n\n')).toBe('Reviewer finding')
  })
})

describe('computeVerdict', () => {
  const confirmed = (severity: ReviewFinding['severity']): ReviewFinding => ({
    id: 'id', fingerprint: 'f', severity, category: 'correctness', path: 'a.ts', startLine: 1, endLine: 1,
    title: 't', problem: 'p', impact: 'i', evidence: 'e', trigger: 't', confidence: 0.9, verification: 'confirmed', origin: 'reviewer',
  })

  it('blocks on a confirmed blocker and requires changes for confirmed high or medium', () => {
    expect(computeVerdict({ findings: [confirmed('blocker')], checks: [], stale: false })).toBe('block')
    expect(computeVerdict({ findings: [confirmed('high')], checks: [], stale: false })).toBe('needs-changes')
    expect(computeVerdict({ findings: [confirmed('medium')], checks: [], stale: false })).toBe('needs-changes')
    expect(computeVerdict({ findings: [confirmed('low')], checks: [], stale: false })).toBe('no-confirmed-issue')
  })

  it('requires changes after a failed check and confirms nothing when only plausible findings exist', () => {
    expect(computeVerdict({ findings: [], checks: [check('failed')], stale: false })).toBe('needs-changes')
    const plausible = { ...confirmed('high'), verification: 'plausible' as const }
    expect(computeVerdict({ findings: [plausible], checks: [check('passed')], stale: false })).toBe('no-confirmed-issue')
  })

  it('reports insufficient evidence for an empty run and for a stale target', () => {
    expect(computeVerdict({ findings: [], checks: [], stale: false })).toBe('insufficient-evidence')
    expect(computeVerdict({ findings: [confirmed('blocker')], checks: [check('passed')], stale: true })).toBe('insufficient-evidence')
  })
})
