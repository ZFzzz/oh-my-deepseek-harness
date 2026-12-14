/**
 * Curated releases for the built-in Discover source and its index parser.
 * @module @deepseek-ai/dsh-plugin-market/dsh-market
 */

import { DSH_MARKET_INDEX } from './dsh-market-index.ts'

/**
 * Encode the built-in index as the UTF-8 JSON body the parser reads.
 * @returns the complete index document bytes.
 */
export function dshMarketIndexBytes(): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(DSH_MARKET_INDEX))
}
