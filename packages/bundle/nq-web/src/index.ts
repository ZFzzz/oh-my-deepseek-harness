/**
 * @deepseek-ai/dsh-nq-web — NQ Web customization layer and safe self-configuration host plugin.
 * The bundle mounts layered memory, knowledge base, peer chat, and `nq_self_config`
 * (with strict whitelist, automatic pre-write snapshots, health checks, and one-click rollback).
 * @module @deepseek-ai/dsh-nq-web
 */

import type { Context } from '@deepseek-ai/cordis'
import { registerSelfConfig, type SelfConfigOptions } from './self-config.ts'

export {
  registerSelfConfig,
  SAFE_FEATURE_MODULES,
  SelfConfigSnapshotStore,
  type SafeFeatureModule,
  type SafeModuleKey,
  type SelfConfigOptions,
  type SelfConfigSnapshot,
} from './self-config.ts'

/** Cordis plugin name for the `nq-self-config` host entry. */
export const name = 'nq-self-config'

/** Mount `nq_self_config` tool, LKG baseline capture, and owner-only recovery HTTP routes. */
export function apply(ctx: Context, config: SelfConfigOptions = {}): void {
  registerSelfConfig(ctx, config)
}
