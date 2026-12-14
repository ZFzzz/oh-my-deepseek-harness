/**
 * The Host reads and writes the Models cards perform, as callbacks built in the
 * plugin body. Cards receive these instead of a context: the outcomes name what
 * a card renders — a stored view, a stale revision, a refusal message — so the
 * failure codes and Remote namespaces stay in the apply world.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {
  LlmDiscoveredModel, LlmModelDiscoveryRequest,
  SettingsNamespaceView, SettingsPathOpView,
} from '@deepseek-ai/dsh-api-remotes/client'
import type { LlmModelProbeResult } from '@deepseek-ai/dsh-llm/types'

/** What one namespace write answered. */
export type SettingsWriteOutcome =
  /** Committed; the view carries the stored user subtree and the new revision. */
  | { readonly kind: 'written'; readonly view: SettingsNamespaceView }
  /**
   * The stored revision moved after the card read it, so the draft is stale.
   * The message stays for callers that report the Host diagnostic as it is.
   */
  | { readonly kind: 'conflict'; readonly message: string }
  /** Any other refusal, with the Host's own diagnostic. */
  | { readonly kind: 'refused'; readonly message: string }

/** What one endpoint interrogation answered. */
export type ModelDiscoveryOutcome =
  /** The candidates the provider disclosed, in its own order. */
  | { readonly kind: 'found'; readonly models: readonly LlmDiscoveredModel[] }
  /** The interrogation was refused, with the Host's own diagnostic. */
  | { readonly kind: 'refused'; readonly message: string }

/** Result of a user-requested test through the configured model route. */
export type ModelProbeOutcome =
  | { readonly kind: 'ok'; readonly result: LlmModelProbeResult }
  | { readonly kind: 'refused'; readonly category: 'address' | 'authentication' | 'model' | 'overloaded' | 'other' }

/** The Host operations the Models page and its cards invoke. */
export interface ModelsOperations {
  /**
   * Read one stored credential only when the owner chooses to reveal it.
   * @param ref - credential reference name.
   * @returns the value, an absent credential, or a refusal.
   */
  revealCredential?(ref: string): Promise<
    { readonly ok: true; readonly value: string | null } | { readonly ok: false }
  >
  /**
   * Store one credential literal under its reference.
   * @param ref - credential reference name.
   * @param value - the literal to store.
   * @returns the refusal message, or undefined once stored.
   */
  storeCredential(ref: string, value: string): Promise<string | undefined>
  /**
   * Remove one credential reference (idempotent).
   * @param ref - credential reference name.
   * @returns the refusal message, or undefined once removed.
   */
  removeCredential(ref: string): Promise<string | undefined>
  /**
   * Apply path operations to one settings namespace.
   * @param ns - settings namespace identity.
   * @param ops - ordered path operations against the stored section, as the
   * wire takes them (the Remote signature owns the array).
   * @param expectedRevision - revision the draft was opened at, or undefined to write unfenced.
   * @returns the write outcome the card renders from.
   */
  writeSettings(
    ns: string,
    ops: SettingsPathOpView[],
    expectedRevision: number | undefined,
  ): Promise<SettingsWriteOutcome>
  /**
   * Ask a provider endpoint what models it serves.
   * @param settingsNs - namespace whose adapter family answers.
   * @param request - endpoint facts as the form currently shows them.
   * @returns the candidates, or the refusal.
   */
  discoverModels(settingsNs: string, request: LlmModelDiscoveryRequest): Promise<ModelDiscoveryOutcome>
  /** Exercise one exact configured model through the ordinary stream route. */
  probeModel(provider: string, model: string): Promise<ModelProbeOutcome>
}

function probeFailureCategory(code: string | undefined, status: number | undefined): 'address' | 'authentication' | 'model' | 'overloaded' | 'other' {
  if (code === 'AUTH' || code === 'INVALID_CREDENTIAL' || status === 401 || status === 403) return 'authentication'
  if (code === 'UNKNOWN_MODEL' || code === 'NO_ADAPTER') return 'model'
  if (code === 'RATE_LIMIT' || status === 429 || status === 503) return 'overloaded'
  if (code === 'TRANSPORT' || code === 'PROBE_TIMEOUT' || code === 'ENOTFOUND' || code === 'ECONNREFUSED') return 'address'
  return 'other'
}

/**
 * Bind the page's Host operations to the plugin's own Remote namespaces.
 * @param ctx - the page plugin's context, which declares `remote.credentials`,
 * `remote.llm`, and `remote.settings` in its own `inject`.
 * @returns the callbacks the section and its cards are injected with.
 */
export function createModelsOperations(ctx: ClientContext): ModelsOperations {
  return {
    revealCredential: async (ref) => {
      const response = await ctx.remote.credentials.revealStored(ref)
      return response.ok ? { ok: true, value: response.value } : { ok: false }
    },
    storeCredential: async (ref, value) => {
      const response = await ctx.remote.credentials.set(ref, value)
      return response.ok ? undefined : response.error.message
    },
    removeCredential: async (ref) => {
      const response = await ctx.remote.credentials.unset(ref)
      return response.ok ? undefined : response.error.message
    },
    writeSettings: async (ns, ops, expectedRevision) => {
      const response = await ctx.remote.settings.mutate(ns, ops, expectedRevision)
      if (response.ok) return { kind: 'written', view: response.value }
      const { code, message } = response.error
      return code === 'settings/conflict' ? { kind: 'conflict', message } : { kind: 'refused', message }
    },
    discoverModels: async (settingsNs, request) => {
      const response = await ctx.remote.llm.discoverModels(settingsNs, request)
      return response.ok
        ? { kind: 'found', models: response.value }
        : { kind: 'refused', message: response.error.message }
    },
    probeModel: async (provider, model) => {
      const response = await ctx.remote.llm.probeModel(provider, model)
      if (response.ok) return { kind: 'ok', result: response.value }
      const error = response.error
      const details: unknown = 'details' in error ? error.details : undefined
      const facts = typeof details === 'object' && details !== null
        ? details as Record<string, unknown>
        : undefined
      const failureCode = typeof facts?.failureCode === 'string' ? facts.failureCode : undefined
      const status = typeof facts?.status === 'number' ? facts.status : undefined
      return {
        kind: 'refused',
        category: probeFailureCategory(failureCode, status),
      }
    },
  }
}
