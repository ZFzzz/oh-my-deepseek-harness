/**
 * Exclusive named registration for the browser-use capability.
 * @module @deepseek-ai/dsh-browser-use
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { BrowserUseProviderName } from './brand.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    browserUse: BrowserUseRegistry
  }
}

/** Registration options for a browser-use provider. */
export interface BrowserUseRegisterOptions {
  /** Allow multiple distinct named browser providers to coexist (e.g. agent-browser + playwright-mcp). */
  readonly allowMultiple?: boolean
}

/** Owns optional provider registration(s) in the shared browser-use service. */
export class BrowserUseRegistry extends Service {
  private readonly registrations = new Set<BrowserUseProviderName>()
  private exclusiveOwner: BrowserUseProviderName | undefined

  constructor(ctx: Context) {
    super(ctx, 'browserUse')
  }

  /** Primary registered provider name (first registered), including while resources are closing. */
  get providerName(): BrowserUseProviderName | undefined {
    for (const name of this.registrations) return name
    return undefined
  }

  /** Every currently registered browser-use provider name in registration order. */
  get providerNames(): readonly BrowserUseProviderName[] {
    return [...this.registrations]
  }

  /**
   * Reserve a browser-use provider slot until the contribution is disposed.
   * By default (`allowMultiple !== true`), enforces exclusive single-provider ownership.
   * With `allowMultiple: true`, multiple distinct named providers may coexist for dual-engine collaboration.
   * @param name - provider-owned name used in registration diagnostics.
   * @param options - optional coexistence settings.
   * @returns the effect disposer for this exact registration.
   */
  register(name: BrowserUseProviderName, options?: BrowserUseRegisterOptions): () => Promise<void> {
    if (this.registrations.has(name)) {
      throw new Error(`browser use provider "${name}" is already registered`)
    }
    const allowMultiple = options?.allowMultiple === true
    if (!allowMultiple && this.registrations.size > 0) {
      throw new Error(`browser use provider "${this.providerName}" is already registered`)
    }
    if (this.exclusiveOwner !== undefined) {
      throw new Error(`browser use provider "${this.exclusiveOwner}" is already registered`)
    }
    return this.ctx.effect(() => {
      this.registrations.add(name)
      if (!allowMultiple) this.exclusiveOwner = name
      return () => {
        this.registrations.delete(name)
        if (this.exclusiveOwner === name) this.exclusiveOwner = undefined
      }
    }, 'browserUse.register()')
  }
}

export default BrowserUseRegistry
