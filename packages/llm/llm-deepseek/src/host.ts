/** Shared Host wiring for the DeepSeek protocol adapter. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-fs'
import { LlmError, resolveImageAttachmentAccess } from '@deepseek-ai/dsh-llm'
import { getOrCreateAnonymousUserId, type AnonymousUserId } from '@deepseek-ai/dsh-anonymous-user-id'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { DeepSeekAdapter } from './adapter.ts'
import type { DeepSeekAdapterOptions, DeepSeekConnectionOptions } from './types.ts'
import { ModelListingCache, type ListingCacheDependencies } from './listing-cache.ts'

/**
 * Own a route's listing refreshes, stderr diagnostics, and catalog-change notifications.
 * @param ctx - provider plugin lifetime.
 * @param owner - plugin name used in diagnostics.
 * @param provider - route whose catalog changes.
 * @param dependencies - current configuration, credentials, and listing transport.
 * @returns the cache, disposed with the provider after its active work settles.
 */
export function createModelListingCache<Credential extends string | readonly string[]>(
  ctx: Context, owner: string, provider: string,
  dependencies: Pick<ListingCacheDependencies<Credential>, 'settings' | 'credential' | 'load'>,
): ModelListingCache<Credential> {
  const tag = `[${owner}]`
  const cache = new ModelListingCache({
    ...dependencies,
    now: () => Date.now(),
    // ACP reserves stdout for protocol messages, including during successful catalog loads.
    info: (message) => { console.error(tag, message) },
    warn: (message) => { console.warn(tag, message) },
    changed: () => { ctx.emit('llm/models-updated', provider) },
  })
  ctx.effect(() => () => cache.dispose(), `${owner}: model listing`)
  return cache
}

/**
 * Register one provider with request-local transport services and live retry policy.
 * @param ctx - provider plugin lifetime with the LLM registry injected.
 * @param provider - exact route owned by this plugin.
 * @param owner - plugin name; the settings-namespace fallback when the loader entry has no id.
 * @param dependencies - provider-owned discovery, credential, and configuration callbacks.
 */
export function registerDeepSeekProvider<C extends DeepSeekConnectionOptions>(
  ctx: Context, provider: string, owner: string, dependencies: Pick<DeepSeekAdapterOptions<C>,
  'options' | 'resolveAuth' | 'providerName' | 'discoverModels' | 'connect' | 'admit'> & {
    /** Optional live gate for deployments that must not expose a route before credentials exist. */
    routeAvailable?: () => Promise<boolean>
    /** Credential references whose committed changes should re-evaluate the route gate. */
    routeCredentialRefs?: () => readonly string[]
  }): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  let userId: AnonymousUserId | undefined
  // These conditions repeat on every request of a route; log each first occurrence only.
  const degradedReplays = new Set<string>()
  const omittedRoutes = new Set<string>()
  const unacceptedRoutes = new Set<string>()
  const adapter = new DeepSeekAdapter({
    ...dependencies,
    resolveUserId: () => userId ??= getOrCreateAnonymousUserId(),
    onReplayDegrade: ({ provider, model, reason }) => {
      const key = `${provider}/${model}\u0000${reason}`
      if (degradedReplays.has(key)) return
      degradedReplays.add(key)
      ctx.logger.warn(`llm-deepseek: unusable Messages replay state on assistant history for route "${provider}/${model}"; sending provider-neutral content (${reason})`)
    },
    onExtensionsOmitted: ({ provider, model, fields, error }) => {
      const route = `${provider}/${model}`
      if (omittedRoutes.has(route)) return
      omittedRoutes.add(route)
      ctx.logger.warn(`llm-deepseek: sending route "${route}" without request extension fields ${fields.join(', ')} because they failed to serialize: %o`, error)
    },
    onExtensionsUnaccepted: ({ provider, model, error }) => {
      const route = `${provider}/${model}`
      if (unacceptedRoutes.has(route)) return
      unacceptedRoutes.add(route)
      ctx.logger.warn(`llm-deepseek: route "${route}" request extension acceptance failed; contributors resend on a later request: %o`, error)
    },
    resolveAttachments: () => ctx.get('attachments'),
    resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
      attachments, hostPath => ctx.get('fs')?.processPathFromHostPath(hostPath), ref,
    ),
    prepareExtensions: request => ctx.get('deepseekLlmApiExtensions')?.prepare(request)
      ?? Promise.resolve({ fields: {}, accept: () => Promise.resolve() }),
  })
  // Configuration surfaces interrogate this route through the namespace key
  // the configurable-provider directory advertises. Bridge that discovery to
  // the adapter-owned catalog so diagnostics read the same models the
  // selector offers, without a separate Remote. Disposed with the fiber.
  const settingsNs = ctx.fiber.entry?.options.id ?? owner
  ctx.llm.registerModelDiscovery(settingsNs, async (request) => {
    if (request.provider !== provider) {
      throw new LlmError(`llm-deepseek: model discovery serves only the "${provider}" route`, 'INVALID_DISCOVERY')
    }
    const models = await dependencies.discoverModels?.(provider) ?? []
    return models.map(model => ({
      id: model.id,
      name: model.name,
      ...model.inputModalities === undefined ? {} : { inputModalities: model.inputModalities },
    }))
  })
  let registration: ReturnType<typeof ctx.llm.registerAdapter> | undefined
  let routeGeneration = 0
  let routeEnabled = false
  let disposed = false
  const syncRoute = async (): Promise<void> => {
    const available = dependencies.routeAvailable
    if (available === undefined) return
    const generation = ++routeGeneration
    let enabled: boolean
    try { enabled = await available() }
    catch (error) {
      if (disposed || generation !== routeGeneration) return
      ctx.logger.warn(`llm-deepseek: could not check route credentials for "${provider}"`)
      ctx.logger.warn(error)
      try {
        registration?.replace([])
        routeEnabled = false
      } catch (registrationError) {
        ctx.logger.warn(`llm-deepseek: could not close route "${provider}" after credential lookup failed`)
        ctx.logger.warn(registrationError)
      }
      return
    }
    if (disposed || generation !== routeGeneration || enabled === routeEnabled) return
    try {
      if (enabled) {
        if (registration === undefined) registration = ctx.llm.registerAdapter([provider], adapter)
        else registration.replace([provider])
      } else {
        registration?.replace([])
      }
      routeEnabled = enabled
    } catch (error) {
      ctx.logger.warn(`llm-deepseek: could not update route registration for "${provider}"`)
      ctx.logger.warn(error)
    }
  }
  if (dependencies.routeAvailable === undefined) {
    registration = ctx.llm.registerAdapter([provider], adapter)
    routeEnabled = true
  } else {
    void syncRoute()
    ctx.on('credentials/reference-updated', (ref) => {
      if (dependencies.routeCredentialRefs?.().includes(ref) === true) void syncRoute()
    })
  }
  let registeredPolicy = dependencies.options().retryPolicy
  ctx.on('loader/volatile-update', () => {
    void syncRoute()
    let policy: typeof registeredPolicy
    try { policy = dependencies.options().retryPolicy }
    catch (error) { ctx.logger.warn(error); return }
    if (deepEqualJson(policy, registeredPolicy)) return
    if (routeEnabled) registration?.replace([provider])
    registeredPolicy = policy
  })
  if (dependencies.routeAvailable !== undefined) {
    ctx.effect(() => () => {
      disposed = true
      routeGeneration++
    }, `${owner}: credential-gated route`)
  }
}
