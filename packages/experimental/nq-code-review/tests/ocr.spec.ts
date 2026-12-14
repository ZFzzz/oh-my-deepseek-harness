/**
 * Offline tests for the ocr CLI seam: literal argv construction, range
 * validation, and defensive envelope parsing. No real CLI is invoked.
 */
import { describe, expect, it } from 'vitest'
import {
  buildReviewArgv, CodeReviewOutputError, isValidReviewRange, MAX_COMMENTS, MAX_FIELD_CHARS, parseReviewEnvelope,
} from '../src/ocr.ts'

const base = {
  executable: 'ocr',
  workspacePath: '/repo',
  concurrency: 8,
  taskTimeoutMinutes: 15,
  maxTokensBudget: 0,
}

describe('isValidReviewRange', () => {
  it('accepts the working tree, one commit, and from-based ranges', () => {
    expect(isValidReviewRange({})).toBe(true)
    expect(isValidReviewRange({ commit: 'abc123' })).toBe(true)
    expect(isValidReviewRange({ from: 'main' })).toBe(true)
    expect(isValidReviewRange({ from: 'main', to: 'HEAD' })).toBe(true)
  })

  it('rejects conflicting, empty, and dangling ranges', () => {
    expect(isValidReviewRange({ commit: 'abc', from: 'main' })).toBe(false)
    expect(isValidReviewRange({ commit: 'abc', to: 'HEAD' })).toBe(false)
    expect(isValidReviewRange({ commit: '' })).toBe(false)
    expect(isValidReviewRange({ from: '' })).toBe(false)
    expect(isValidReviewRange({ to: 'HEAD' })).toBe(false)
    expect(isValidReviewRange({ from: 'main', to: '' })).toBe(false)
  })
})

describe('buildReviewArgv', () => {
  it('builds the fixed review invocation without range flags by default', () => {
    expect(buildReviewArgv(base)).toEqual([
      'ocr', 'review', '--repo', '/repo', '--format', 'json', '--audience', 'agent',
      '--concurrency', '8', '--timeout', '15',
    ])
  })

  it('passes a single commit literally', () => {
    const argv = buildReviewArgv({ ...base, commit: 'abc; rm -rf /' })
    expect(argv).toContain('--commit')
    expect(argv[argv.indexOf('--commit') + 1]).toBe('abc; rm -rf /')
    expect(argv).not.toContain('--from')
  })

  it('passes from/to ranges and omits --to when absent', () => {
    expect(buildReviewArgv({ ...base, from: 'main', to: 'feature' })).toEqual([
      'ocr', 'review', '--repo', '/repo', '--format', 'json', '--audience', 'agent',
      '--from', 'main', '--to', 'feature', '--concurrency', '8', '--timeout', '15',
    ])
    expect(buildReviewArgv({ ...base, from: 'main' })).not.toContain('--to')
  })

  it('adds background only when non-empty and budget only when positive', () => {
    const withBackground = buildReviewArgv({ ...base, background: 'review carefully', maxTokensBudget: 5000 })
    expect(withBackground[withBackground.indexOf('--background') + 1]).toBe('review carefully')
    expect(withBackground[withBackground.indexOf('--max-tokens-budget') + 1]).toBe('5000')
    const empty = buildReviewArgv({ ...base, background: '' })
    expect(empty).not.toContain('--background')
    expect(empty).not.toContain('--max-tokens-budget')
  })
})

/** One minimal valid CLI comment. */
const comment = { path: 'src/a.ts', content: 'Missing guard.', start_line: 3, end_line: 5 }

describe('parseReviewEnvelope', () => {
  it('parses the envelope into bounded internal findings without thinking', () => {
    const result = parseReviewEnvelope(JSON.stringify({
      status: 'success',
      llm: { provider: 'deepseek', model: 'chat' },
      message: 'done',
      summary: {
        files_reviewed: 2, comments: 1, total_tokens: 100, input_tokens: 80, output_tokens: 20,
        cache_read_tokens: 5, elapsed: '1m2s', budget_exceeded: true,
      },
      comments: [{ ...comment, category: 'bug', severity: 'high', suggestion_code: 'fix()', existing_code: 'old()', thinking: 'why' }],
      warnings: [{ file: 'src/a.ts', message: 'large file', type: 'size' }],
      project_summary: 'Overall solid.',
    }))
    expect(result.status).toBe('success')
    expect(result.provider).toBe('deepseek')
    expect(result.model).toBe('chat')
    expect(result.summary).toEqual({ filesReviewed: 2, totalTokens: 100, inputTokens: 80, outputTokens: 20, elapsed: '1m2s', budgetExceeded: true })
    expect(result.findings).toEqual([{
      path: 'src/a.ts', problem: 'Missing guard.', startLine: 3, endLine: 5,
      category: 'bug', severity: 'high', suggestionCode: 'fix()', existingCode: 'old()',
    }])
    expect(result.findings[0]).not.toHaveProperty('thinking')
    expect(result.warnings).toEqual([{ file: 'src/a.ts', message: 'large file', type: 'size' }])
    expect(result.projectSummary).toBe('Overall solid.')
    expect(result.findingsTruncated).toBe(false)
  })

  it('treats null and absent comments as no findings (Go nil slices)', () => {
    for (const payload of [{ status: 'success', comments: null }, { status: 'success' }]) {
      const result = parseReviewEnvelope(JSON.stringify(payload))
      expect(result.findings).toEqual([])
      expect(result.warnings).toEqual([])
      expect(result.findingsTruncated).toBe(false)
    }
  })

  it('truncates oversized text and caps retained findings', () => {
    const long = parseReviewEnvelope(JSON.stringify({ status: 'success', comments: [{ ...comment, content: 'x'.repeat(MAX_FIELD_CHARS + 100) }] }))
    expect(long.findings[0]?.problem).toHaveLength(MAX_FIELD_CHARS)
    const many = Array.from({ length: MAX_COMMENTS + 1 }, () => comment)
    const capped = parseReviewEnvelope(JSON.stringify({ status: 'success', comments: many }))
    expect(capped.findings).toHaveLength(MAX_COMMENTS)
    expect(capped.findingsTruncated).toBe(true)
  })

  it('rejects malformed envelopes and missing required finding fields', () => {
    expect(() => parseReviewEnvelope('not json')).toThrow(CodeReviewOutputError)
    expect(() => parseReviewEnvelope(JSON.stringify({ comments: [] }))).toThrow(/status/)
    expect(() => parseReviewEnvelope(JSON.stringify({ status: 'success', comments: 'nope' }))).toThrow(/comments/)
    expect(() => parseReviewEnvelope(JSON.stringify({ status: 'success', comments: [{}] }))).toThrow(/path/)
  })
})
