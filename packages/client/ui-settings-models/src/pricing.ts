/**
 * Model price table and cost estimation shared by the Host configuration and
 * the browser cost card. Prices are CNY per one million tokens; the estimate
 * is a planning aid, never a billing statement.
 */

/** One model's billed buckets, in CNY per 1M tokens. */
export interface ModelPrice {
  /** Uncached input tokens. */
  input: number
  /** Cache-hit input tokens (DeepSeek context-caching reads). */
  cacheHit: number
  /** Output tokens; provider-reported output already includes reasoning tokens. */
  output: number
}

/**
 * DeepSeek official list prices, off-peak, verified against
 * https://api-docs.deepseek.com/zh-cn/quick_start/pricing on 2026-11-14.
 * Peak hours (Beijing Mon-Fri 9:00-12:00 and 14:00-18:00, excluding Chinese
 * public holidays) cost twice the off-peak figures. `deepseek-v4-flash` is the
 * documented legacy alias served by DeepSeek-V4.1-Flash at Flash prices.
 * Deployments override the whole table through the `modelPrices` config field
 * (a schemastery dict override replaces, never merges, the default table).
 */
export const DEFAULT_MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'deepseek-flash': { input: 1, cacheHit: 0.02, output: 4 },
  'deepseek-v4-flash': { input: 1, cacheHit: 0.02, output: 4 },
  'deepseek-v4-pro': { input: 4.5, cacheHit: 0.15, output: 13.5 },
}

/** Token buckets the estimate consumes; a structural subset of the durable usage projection. */
export interface CostUsage {
  /** Input tokens served without a cache hit. */
  uncachedInputTokens: number
  /** Output tokens, reasoning included. */
  outputTokens: number
  /** Input tokens served from the context cache. */
  cacheReadTokens: number
}

/**
 * Estimate one usage total at one model's off-peak list prices. Cache writes
 * are not priced: DeepSeek cache storage is free, so the durable
 * `cacheWriteTokens` bucket contributes nothing.
 * @param usage - accumulated provider-reported token buckets.
 * @param price - the model's CNY-per-1M-token bucket prices.
 * @returns the estimated cost in CNY (0 for zero usage).
 */
export function estimateCostCny(usage: CostUsage, price: ModelPrice): number {
  return (
    usage.uncachedInputTokens * price.input
    + usage.cacheReadTokens * price.cacheHit
    + usage.outputTokens * price.output
  ) / 1_000_000
}
