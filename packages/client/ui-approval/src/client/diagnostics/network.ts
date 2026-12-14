/**
 * Provider and model diagnostics over the existing Connection state and
 * Host-mediated reads: the browser never sends raw requests to third-party
 * endpoints; the provider directory, conversation model catalog, and every latency probe
 * use Host Remotes. Only providers the user actually configured are
 * listed: the session model catalog's routable routes filter the directory,
 * and Host catalog events re-read it so Settings edits appear immediately.
 */
import type {
  RemoteResult, SettingsDescribeValue, SettingsNamespaceView, SettingsPathOpView,
} from '@deepseek-ai/dsh-api-remotes/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConnectionState, ConnectionStateSource } from '@deepseek-ai/dsh-client-connection/client'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type {
  LlmConfigurableProvider,
  LlmDiscoveredModel,
  LlmModelProbeResult,
} from '@deepseek-ai/dsh-llm/types'

/** Failure family reported for a latency probe. */
export type ProbeFailureKind = 'key' | 'proxy' | 'model' | 'unknown'

/**
 * Classify one Host-reported failure message.
 * @param message - error text returned by a discovery or probe Remote.
 * @param code - the LLM failure code when reported by the Host.
 * @returns the most specific known failure family, or unknown.
 */
export function classifyProbeFailure(message: string, code?: string): ProbeFailureKind {
  if (code === 'UNKNOWN_MODEL' || code === 'NO_ADAPTER'
    || /has no configured model|\bUNKNOWN_MODEL\b|no adapter registered for provider/i.test(message)) return 'model'
  if (code === 'AUTH' || code === 'INVALID_CREDENTIAL' || code === 'MISSING_CREDENTIAL') return 'key'
  if (code === 'PROBE_TIMEOUT') return 'proxy'
  if (/401|403|unauthorized|forbidden|api[ _-]?key|authentication|invalid.*credential|鉴权/i.test(message)) return 'key'
  if (/timeout|timed?\s*out|econnrefused|enotfound|eai_again|fetch failed|network|proxy|socket|econnreset|etimedout|certificate/i.test(message)) return 'proxy'
  return 'unknown'
}

/** One model's latency probe state; absent means never probed. */
export interface ModelProbe {
  /** Whether the probe is in flight or how it settled. */
  readonly status: 'running' | 'ok' | 'failed'
  /** Milliseconds to the first text or reasoning content, when the probe succeeded. */
  readonly ttftMs?: number
  /** Milliseconds to the terminal finish chunk, when the probe succeeded. */
  readonly totalMs?: number
  /** Output tokens the endpoint reported, when disclosed. */
  readonly outputTokens?: number
  /** Failure family, when the probe failed. */
  readonly failure?: ProbeFailureKind
  /** Host-reported error text, when the probe failed. */
  readonly message?: string
}

/** One provider row: the directory entry plus lazily loaded models and probes. */
export interface ProviderRow {
  /** The configurable-provider directory entry. */
  readonly provider: LlmConfigurableProvider
  /** Whether the model list is expanded. */
  readonly expanded: boolean
  /** Models currently callable through this route. */
  readonly models: readonly LlmDiscoveredModel[]
  /** Per-model probe states keyed by model id. */
  readonly probes: Readonly<Record<string, ModelProbe>>
  /** Whether a sequential probe of every loaded model is in flight. */
  readonly probingAll: boolean
}

/** Diagnostics query state exposed to the panel. */
export interface NetworkSnapshot {
  /** Current Host connection state, undefined before the first outcome. */
  readonly state: ConnectionState | undefined
  /** Provider rows in directory order. */
  readonly providers: readonly ProviderRow[]
  /** Whether the provider directory read is in flight. */
  readonly listLoading: boolean
  /** Whether the provider directory read failed. */
  readonly listFailed: boolean
  /** When the directory last loaded, absent before the first success. */
  readonly loadedAt?: number
}

/** Connection reads and Host-mediated probes scoped by the registering entry. */
export interface NetworkDependencies {
  /** Observable Host connection state. */
  readonly connectionState: ConnectionStateSource
  /** Read the configurable provider directory. */
  readonly listProviders: () => Promise<RemoteResult<LlmConfigurableProvider[]>>
  /** Read the session model catalog; its routable routes mark configured providers. */
  readonly modelCatalog: () => Promise<RemoteResult<ModelCatalog>>
  /** Measure one exact model route's latency through the Host. */
  readonly probe: (provider: string, model: string) => Promise<RemoteResult<LlmModelProbeResult>>
  readonly openEditor: (route: string | null) => void
  /** Ask the Connection service to reconnect. */
  readonly reconnect: () => void
  /** Subscribe to connection generations; each reset clears the rows. */
  readonly subscribeReset: (listener: () => void) => () => void
  /** Subscribe to Host catalog changes (settings edits, adapter swaps, credential writes). */
  readonly subscribeCatalog: (listener: () => void) => () => void
  /** Read every settings namespace, for provider profiles the dialog edits. */
  readonly describeSettings: () => Promise<RemoteResult<SettingsDescribeValue>>
  /** Apply path operations to one settings namespace. */
  readonly mutateSettings: (ns: string, ops: SettingsPathOpView[]) => Promise<RemoteResult<SettingsNamespaceView>>
  /** Remove one credential reference. */
  readonly removeCredential: (ref: string) => Promise<RemoteResult<void>>
}

/** What one provider-profile read answered. */
export type ProviderProfileRead =
  | {
    readonly kind: 'read'
    /** Effective profile at the settings path, catalog defaults included. */
    readonly profile: Record<string, JsonValue> | undefined
    /** Whether the user stored a profile at the path (a removable route). */
    readonly stored: boolean
    /** Top-level user keys for whole-section namespaces (e.g. llm-deepseek). */
    readonly userKeys: readonly string[]
  }
  | { readonly kind: 'failed'; readonly message: string }

/** Props injected through the network diagnostics slot. */
export interface NetworkInjected {
  /** Observable diagnostics state. */
  readonly hooks: { readonly network: HostObservable<NetworkSnapshot> }
  /** Reload the provider directory, keeping expanded rows and settled probes. */
  readonly onReload: () => Promise<void>
  /** Expand or collapse the provider's models from the current catalog. */
  readonly onToggle: (provider: string) => void
  /** Probe one exact model route through the Host. */
  readonly onProbeModel: (provider: string, model: string) => Promise<void>
  /** Probe every loaded model of one provider, sequentially. */
  readonly onProbeProvider: (provider: string) => Promise<void>
  /** Request a Host reconnection through the Connection service. */
  readonly onReconnect: () => void
  /** Open the settings form for this route, or add a provider. */
  readonly onOpenEditor: (route: string | null) => void
  /** Remove one provider route and the credential its profile names; returns a failure message. */
  readonly onDeleteProvider: (settingsNs: string, settingsPath: readonly string[]) => Promise<string | undefined>
}

/**
 * Walk one settings path over a JSON object value.
 * @param value - the namespace value or any nested node.
 * @param path - keys to descend through.
 * @returns the addressed node, or undefined when the path leaves the object.
 */
function atPath(value: JsonValue | undefined, path: readonly string[]): JsonValue | undefined {
  let current: JsonValue | undefined = value
  for (const key of path) {
    if (current === null || current === undefined || typeof current !== 'object' || Array.isArray(current)) return undefined
    current = (current as Record<string, JsonValue>)[key]
  }
  return current
}

/**
 * Read a JSON node as a plain object when it is one.
 * @param value - the candidate node.
 * @returns the object view, or undefined for any other JSON kind.
 */
function asRecord(value: JsonValue | undefined): Record<string, JsonValue> | undefined {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, JsonValue>
    : undefined
}

/**
 * Create the diagnostics source whose subscriptions follow its subscribers.
 * @param deps - connection state, Host-mediated reads and probes, and reset invalidation.
 * @returns the observable diagnostics state and the panel's actions.
 */
export function createNetworkSource(deps: NetworkDependencies): NetworkInjected {
  let snapshot: NetworkSnapshot = {
    state: deps.connectionState.getSnapshot(),
    providers: [],
    listLoading: false,
    listFailed: false,
  }
  const listeners = new Set<() => void>()
  let disposers: readonly (() => void)[] = []
  let epoch = 0
  const publish = (next: NetworkSnapshot): void => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const rowOf = (provider: string): ProviderRow | undefined =>
    snapshot.providers.find(row => row.provider.provider === provider)
  const updateRow = (provider: string, patch: (row: ProviderRow) => ProviderRow): void => {
    publish({
      ...snapshot,
      providers: snapshot.providers.map(row => row.provider.provider === provider ? patch(row) : row),
    })
  }
  const onState = (): void => {
    publish({ ...snapshot, state: deps.connectionState.getSnapshot() })
  }
  let reloadQueued = false
  const loadOnce = async (): Promise<void> => {
    const current = epoch
    publish({ ...snapshot, listLoading: true, listFailed: false })
    let list: RemoteResult<LlmConfigurableProvider[]>
    let catalog: RemoteResult<ModelCatalog>
    try {
      ;[list, catalog] = await Promise.all([deps.listProviders(), deps.modelCatalog()])
    } catch (_error: unknown) {
      if (current === epoch) publish({ ...snapshot, listLoading: false, listFailed: true })
      return
    }
    if (current !== epoch) return
    if (!list.ok || !catalog.ok) {
      publish({ ...snapshot, listLoading: false, listFailed: true })
      return
    }
    // Only configured providers: a route is listed when the session catalog
    // currently advertises at least one usable model for it.
    const routable = new Set(catalog.value.routableProviders)
    // Preserve expansion and results only for models still present in the session catalog.
    const previous = new Map(snapshot.providers.map(row => [row.provider.provider, row]))
    const providers = list.value
      .filter(entry => routable.has(entry.provider))
      .map((entry) => {
        const prior = previous.get(entry.provider)
        const models = catalog.value.groups.find(group => group.id === entry.provider)?.models ?? []
        const ids = new Set(models.map(model => model.id))
        const probes = Object.fromEntries(Object.entries(prior?.probes ?? {}).filter(([id]) => ids.has(id)))
        return { provider: entry, models, probes, expanded: prior?.expanded ?? false, probingAll: prior?.probingAll ?? false }
      })
    publish({ ...snapshot, providers, listLoading: false, listFailed: false, loadedAt: Date.now() })
  }
  // Settings edits and adapter swaps queue one follow-up read instead of being
  // dropped while a read is in flight; a reset or unsubscribe ends the loop.
  const load = async (): Promise<void> => {
    if (snapshot.listLoading) {
      reloadQueued = true
      return
    }
    const generation = epoch
    do {
      reloadQueued = false
      await loadOnce()
    } while (reloadQueued && listeners.size > 0 && epoch === generation)
  }
  const onCatalogChanged = (): void => {
    void load()
  }
  const probeModel = async (provider: string, model: string): Promise<void> => {
    const row = rowOf(provider)
    if (!row?.models.some(entry => entry.id === model) || row.probes[model]?.status === 'running') return
    const current = epoch
    updateRow(provider, target => ({ ...target, probes: { ...target.probes, [model]: { status: 'running' } } }))
    let result: RemoteResult<LlmModelProbeResult>
    try {
      result = await deps.probe(provider, model)
    } catch (error: unknown) {
      if (current !== epoch || rowOf(provider)?.probes[model]?.status !== 'running') return
      const message = error instanceof Error ? error.message : String(error)
      updateRow(provider, target => ({
        ...target,
        probes: { ...target.probes, [model]: { status: 'failed', failure: classifyProbeFailure(message), message } },
      }))
      return
    }
    if (current !== epoch || rowOf(provider)?.probes[model]?.status !== 'running') return
    if (result.ok) {
      const { ttftMs, totalMs, outputTokens } = result.value
      updateRow(provider, target => ({
        ...target,
        probes: {
          ...target.probes,
          [model]: { status: 'ok', ttftMs, totalMs, ...outputTokens === undefined ? {} : { outputTokens } },
        },
      }))
    } else {
      const message = result.error.message
      const failureCode = result.error.code === 'llm/model-probe-failed' ? result.error.details.failureCode : undefined
      const failure = classifyProbeFailure(message, failureCode)
      updateRow(provider, target => ({
        ...target,
        probes: { ...target.probes, [model]: { status: 'failed', failure, message } },
      }))
      if (failure === 'model') await load()
    }
  }
  const probeProvider = async (provider: string): Promise<void> => {
    const row = rowOf(provider)
    if (row === undefined || row.probingAll || row.models.length === 0) return
    const current = epoch
    updateRow(provider, target => ({ ...target, probingAll: true }))
    for (const model of row.models) {
      if (current !== epoch) return
      await probeModel(provider, model.id)
    }
    if (current !== epoch) return
    updateRow(provider, target => ({ ...target, probingAll: false }))
  }
  const readProvider = async (
    settingsNs: string,
    settingsPath: readonly string[],
  ): Promise<ProviderProfileRead> => {
    try {
      const response = await deps.describeSettings()
      if (!response.ok) return { kind: 'failed', message: response.error.message }
      const namespace = response.value.namespaces.find(view => view.ns === settingsNs)
      if (namespace === undefined) return { kind: 'read', profile: undefined, stored: false, userKeys: [] }
      const userObj = asRecord(namespace.user)
      return {
        kind: 'read',
        profile: asRecord(atPath(namespace.value, settingsPath)),
        stored: atPath(namespace.user, settingsPath) !== undefined,
        userKeys: userObj === undefined ? [] : Object.keys(userObj),
      }
    } catch (error: unknown) {
      return { kind: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  }
  const deleteProvider = async (
    settingsNs: string,
    settingsPath: readonly string[],
  ): Promise<string | undefined> => {
    const read = await readProvider(settingsNs, settingsPath)
    if (read.kind === 'failed') return read.message
    const ref = typeof read.profile?.apiKeyEnv === 'string' && read.profile.apiKeyEnv.length > 0
      ? read.profile.apiKeyEnv
      : settingsNs === 'llm-deepseek' ? 'DEEPSEEK_API_KEY' : undefined
    const backupRefs: unknown = read.profile?.apiKeyFallbackEnvs
    const refs = [...new Set([
      ...ref === undefined ? [] : [ref],
      ...Array.isArray(backupRefs)
        ? backupRefs.filter((candidate): candidate is string => typeof candidate === 'string' && /^NQ_MODEL_KEY_[0-9a-f]{32}$/.test(candidate))
        : [],
    ])]
    if (settingsPath.length === 0) {
      const ops: SettingsPathOpView[] = read.userKeys.map(key => ({ op: 'unset', path: [key] }))
      if (ops.length > 0) {
        try {
          const written = await deps.mutateSettings(settingsNs, ops)
          if (!written.ok) return written.error.message
        } catch (error: unknown) {
          return error instanceof Error ? error.message : String(error)
        }
      }
    } else {
      try {
        const written = await deps.mutateSettings(settingsNs, [{ op: 'unset', path: [...settingsPath] }])
        if (!written.ok) return written.error.message
      } catch (error: unknown) {
        return error instanceof Error ? error.message : String(error)
      }
    }
    for (const credentialRef of refs) {
      try {
        const removed = await deps.removeCredential(credentialRef)
        if (!removed.ok) return removed.error.message
      } catch (error: unknown) {
        return error instanceof Error ? error.message : String(error)
      }
    }
    void load()
    setTimeout(() => { void load() }, 400)
    return undefined
  }
  const onReset = (): void => {
    epoch += 1
    publish({
      state: deps.connectionState.getSnapshot(),
      providers: [],
      listLoading: false,
      listFailed: false,
    })
    void load()
  }
  return {
    hooks: {
      network: {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          if (listeners.size === 1) {
            disposers = [
              deps.connectionState.subscribe(onState),
              deps.subscribeReset(onReset),
              deps.subscribeCatalog(onCatalogChanged),
            ]
            onState()
            void load()
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size !== 0) return
            for (const dispose of disposers) dispose()
            disposers = []
            epoch += 1
            reloadQueued = false
            snapshot = {
              ...snapshot,
              listLoading: false,
              providers: snapshot.providers.map(row => ({
                ...row,
                probingAll: false,
                probes: Object.fromEntries(Object.entries(row.probes).filter(([, probe]) => probe.status !== 'running')),
              })),
            }
          }
        },
      },
    },
    onReload: load,
    onToggle: (provider) => {
      const row = rowOf(provider)
      if (row === undefined) return
      const expanded = !row.expanded
      updateRow(provider, target => ({ ...target, expanded }))
    },
    onProbeModel: probeModel,
    onProbeProvider: probeProvider,
    onReconnect: () => { deps.reconnect() },
    onOpenEditor: deps.openEditor,
    onDeleteProvider: deleteProvider,
  }
}
