/** Price-table defaults and the off-peak cost estimate arithmetic. */
import { describe, expect, it } from 'vitest'
import { DEFAULT_MODEL_PRICES, estimateCostCny } from '../src/pricing.ts'

describe('estimateCostCny', () => {
  it('prices each disjoint bucket at its own rate', () => {
    const price = { input: 1, cacheHit: 0.02, output: 4 }
    expect(estimateCostCny({
      uncachedInputTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
      outputTokens: 1_000_000,
    }, price)).toBeCloseTo(5.02, 10)
  })

  it('returns zero for zero usage and for a free price table', () => {
    const usage = { uncachedInputTokens: 500, cacheReadTokens: 500, outputTokens: 500 }
    expect(estimateCostCny({ uncachedInputTokens: 0, cacheReadTokens: 0, outputTokens: 0 },
      DEFAULT_MODEL_PRICES['deepseek-flash']!)).toBe(0)
    expect(estimateCostCny(usage, { input: 0, cacheHit: 0, output: 0 })).toBe(0)
  })

  it('scales sub-million totals proportionally', () => {
    expect(estimateCostCny({ uncachedInputTokens: 1000, cacheReadTokens: 0, outputTokens: 500 },
      { input: 4.5, cacheHit: 0.15, output: 13.5 })).toBeCloseTo(0.01125, 10)
  })
})

describe('DEFAULT_MODEL_PRICES', () => {
  it('carries the verified off-peak DeepSeek list prices', () => {
    expect(DEFAULT_MODEL_PRICES).toEqual({
      'deepseek-flash': { input: 1, cacheHit: 0.02, output: 4 },
      'deepseek-v4-flash': { input: 1, cacheHit: 0.02, output: 4 },
      'deepseek-v4-pro': { input: 4.5, cacheHit: 0.15, output: 13.5 },
    })
  })
})
