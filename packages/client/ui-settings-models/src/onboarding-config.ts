/** Public page-bootstrap options shared by the Host and Client halves. */

import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_MODEL_PRICES, type ModelPrice } from './pricing.ts'

/** Onboarding options after schema defaults are applied. */
export interface Config {
  /** Show the first-run welcome notice in browsers. */
  welcomeNotice: boolean
  /** Offer the browser API-key step when no native shell owns credential onboarding. */
  credentialOnboarding: boolean
  /** Register the three-step setup wizard instead of the credential-only dialog. */
  setupWizard: boolean
  /** Last setup-wizard version the user acknowledged; live-updatable without a remount. */
  setupWizardVersion: Volatile<string | undefined>
  /** Cost-estimate price table in CNY per 1M tokens; an override replaces the whole default table. */
  modelPrices: Record<string, ModelPrice>
}

/** Validate Host configuration and its public page-bootstrap payload. */
export const Config = z.object({
  welcomeNotice: z.boolean().default(true),
  credentialOnboarding: z.boolean().default(true),
  setupWizard: z.boolean().default(true),
  setupWizardVersion: z.string().volatile(),
  modelPrices: z.dict(z.object({
    input: z.number().min(0),
    cacheHit: z.number().min(0),
    output: z.number().min(0),
  })).default(DEFAULT_MODEL_PRICES),
})

/** Page-global key carrying only the public onboarding options. */
export const ONBOARDING_CONFIG_GLOBAL = '__DSH_MODELS_ONBOARDING__'
