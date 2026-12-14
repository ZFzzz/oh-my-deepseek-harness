/** Configured-only provider filtering and Host-mediated probes in network diagnostics. */
import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type { LlmConfigurableProvider } from '@deepseek-ai/dsh-llm/types'
import type { SettingsDescribeValue, SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { classifyProbeFailure, createNetworkSource } from '../src/client/diagnostics/network.ts'
import type { NetworkDependencies, NetworkInjected } from '../src/client/diagnostics/network.ts'

/** One successful Remote result. */
const ok = <T>(value: T): RemoteResult<T> => ({ ok: true, value })

/** One failed Remote result carrying a gateway failure. */
const fail = (message: string): RemoteResult<never> =>
  ({ ok: false, error: new RemoteError('gateway/internal', message, {}) })

/** One directory entry for a configurable provider route. */
const entry = (provider: string): LlmConfigurableProvider =>
  ({ provider, displayName: provider, settingsNs: `ns-${provider}`, settingsPath: [] })

/** One settings namespace view for the provider-dialog reads. */
const namespaceView = (ns: string, value: JsonValue, user?: JsonValue): SettingsNamespaceView => ({
  autoGenerate: false,
  ns,
  schema: {},
  value,
  ...user === undefined ? {} : { user },
  applies: 'live',
  secrets: [],
  revision: 0,
})

/** One catalog whose routable routes mark the configured providers. */
const catalog = (routableProviders: readonly string[]): ModelCatalog => ({
  default: { provider: routableProviders[0] ?? 'none', model: 'model-a' },
  routableProviders,
  groups: routableProviders.map(id => ({ id, name: id, models: [{ id: 'model-a', name: 'Model A' }] })),
  failures: [],
})

interface Bench {
  readonly source: NetworkInjected
  readonly deps: NetworkDependencies
  /** Fire the Host catalog-change subscription the source installed. */
  catalogChanged(): void
  /** Subscribe once so the first directory load runs, then wait for it to settle. */
  loaded(): Promise<() => void>
}

/** Assemble one diagnostics source over mocked Host reads. */
function bench(overrides: Partial<NetworkDependencies> = {}): Bench {
  let catalogListener: (() => void) | undefined
  const deps = {
    connectionState: { getSnapshot: () => 'connected' as const, subscribe: () => () => {} },
    listProviders: vi.fn<NetworkDependencies['listProviders']>()
      .mockResolvedValue(ok([entry('configured'), entry('unconfigured')])),
    modelCatalog: vi.fn<NetworkDependencies['modelCatalog']>().mockResolvedValue(ok(catalog(['configured']))),
    probe: vi.fn<NetworkDependencies['probe']>().mockResolvedValue(ok({ ttftMs: 120, totalMs: 900 })),
    reconnect: vi.fn(),
    openEditor: vi.fn(),
    describeSettings: vi.fn<NetworkDependencies['describeSettings']>()
      .mockResolvedValue(ok({ writable: true, hasDocument: true, namespaces: [] } satisfies SettingsDescribeValue)),
    mutateSettings: vi.fn<NetworkDependencies['mutateSettings']>()
      .mockImplementation(async ns => ok(namespaceView(ns, {}))),
    removeCredential: vi.fn<NetworkDependencies['removeCredential']>().mockResolvedValue(ok(undefined)),
    subscribeReset: () => () => {},
    subscribeCatalog: (listener: () => void) => {
      catalogListener = listener
      return () => { catalogListener = undefined }
    },
    ...overrides,
  }
  const source = createNetworkSource(deps)
  return {
    source,
    deps,
    catalogChanged: () => { catalogListener?.() },
    loaded: async () => {
      const unsubscribe = source.hooks.network.subscribe(() => {})
      await vi.waitFor(() => {
        expect(source.hooks.network.getSnapshot().listLoading).toBe(false)
      })
      return unsubscribe
    },
  }
}

describe('network diagnostics configured-only directory', () => {
  it('lists only providers the session catalog currently routes', async () => {
    const { source, loaded } = bench()
    await loaded()
    const snapshot = source.hooks.network.getSnapshot()
    expect(snapshot.listFailed).toBe(false)
    expect(snapshot.providers.map(row => row.provider.provider)).toEqual(['configured'])
    expect(snapshot.state).toBe('connected')
  })

  it('lists nothing when no provider is configured', async () => {
    const { source, loaded } = bench({
      modelCatalog: vi.fn<NetworkDependencies['modelCatalog']>().mockResolvedValue(ok(catalog([]))),
    })
    await loaded()
    expect(source.hooks.network.getSnapshot().providers).toEqual([])
  })

  it('fails the directory read when the catalog read rejects', async () => {
    const { source, loaded } = bench({
      modelCatalog: vi.fn<NetworkDependencies['modelCatalog']>().mockRejectedValue(new Error('gateway down')),
    })
    await loaded()
    const snapshot = source.hooks.network.getSnapshot()
    expect(snapshot.listFailed).toBe(true)
    expect(snapshot.providers).toEqual([])
  })

  it('fails the directory read when the catalog returns a Remote failure', async () => {
    const { source, loaded } = bench({
      modelCatalog: vi.fn<NetworkDependencies['modelCatalog']>().mockResolvedValue(fail('catalog unavailable')),
    })
    await loaded()
    expect(source.hooks.network.getSnapshot().listFailed).toBe(true)
  })

  it('only probes models present in the conversation catalog', async () => {
    const { source, deps, loaded } = bench()
    await loaded()
    source.onToggle('configured')
    await vi.waitFor(() => {
      expect(source.hooks.network.getSnapshot().providers[0]?.models).toBeDefined()
    })
    await source.onProbeModel('configured', 'discovered-only')
    expect(deps.probe).not.toHaveBeenCalled()
    await source.onProbeModel('configured', 'model-a')
    const probe = source.hooks.network.getSnapshot().providers[0]?.probes['model-a']
    expect(probe).toMatchObject({ status: 'ok', ttftMs: 120, totalMs: 900 })
  })

  it('adds a provider configured in Settings as soon as the Host catalog changes', async () => {
    const { source, deps, loaded, catalogChanged } = bench()
    await loaded()
    expect(source.hooks.network.getSnapshot().providers.map(row => row.provider.provider)).toEqual(['configured'])
    vi.mocked(deps.listProviders).mockResolvedValue(ok([entry('configured'), entry('added'), entry('unconfigured')]))
    vi.mocked(deps.modelCatalog).mockResolvedValue(ok(catalog(['configured', 'added'])))
    catalogChanged()
    await vi.waitFor(() => {
      expect(source.hooks.network.getSnapshot().providers.map(row => row.provider.provider)).toEqual(['configured', 'added'])
    })
    expect(source.hooks.network.getSnapshot().listFailed).toBe(false)
  })

  it('keeps expanded rows and settled probes across a catalog refresh', async () => {
    const { source, deps, loaded, catalogChanged } = bench()
    await loaded()
    source.onToggle('configured')
    await vi.waitFor(() => {
      expect(source.hooks.network.getSnapshot().providers[0]?.models).toBeDefined()
    })
    await source.onProbeModel('configured', 'model-a')
    catalogChanged()
    await vi.waitFor(() => {
      expect(deps.listProviders).toHaveBeenCalledTimes(2)
      expect(source.hooks.network.getSnapshot().listLoading).toBe(false)
    })
    const row = source.hooks.network.getSnapshot().providers[0]
    expect(row?.expanded).toBe(true)
    expect(row?.models).toBeDefined()
    expect(row?.probes['model-a']).toMatchObject({ status: 'ok', ttftMs: 120 })
  })

  it('coalesces catalog changes that arrive while a directory read is in flight', async () => {
    const resolvers: Array<(value: RemoteResult<LlmConfigurableProvider[]>) => void> = []
    const listProviders = vi.fn<NetworkDependencies['listProviders']>()
      .mockImplementation(() => new Promise((resolve) => { resolvers.push(resolve) }))
    const { source, deps, catalogChanged } = bench({ listProviders })
    const unsubscribe = source.hooks.network.subscribe(() => {})
    expect(source.hooks.network.getSnapshot().listLoading).toBe(true)
    catalogChanged()
    catalogChanged()
    vi.mocked(deps.modelCatalog).mockResolvedValue(ok(catalog(['configured', 'added'])))
    resolvers[0]?.(ok([entry('configured'), entry('unconfigured')]))
    await vi.waitFor(() => { expect(resolvers.length).toBe(2) })
    resolvers[1]?.(ok([entry('configured'), entry('added'), entry('unconfigured')]))
    await vi.waitFor(() => {
      expect(source.hooks.network.getSnapshot().providers.map(row => row.provider.provider)).toEqual(['configured', 'added'])
    })
    expect(listProviders).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('stops refreshing from catalog events once the panel unsubscribes', async () => {
    const { source, deps, loaded, catalogChanged } = bench()
    const unsubscribe = await loaded()
    unsubscribe()
    catalogChanged()
    await Promise.resolve()
    expect(deps.listProviders).toHaveBeenCalledTimes(1)
    expect(source.hooks.network.getSnapshot().listLoading).toBe(false)
  })

  it('loads the current catalog when reopened before an abandoned read finishes', async () => {
    const staleRead = Promise.withResolvers<RemoteResult<ModelCatalog>>()
    const modelCatalog = vi.fn<NetworkDependencies['modelCatalog']>()
      .mockReturnValueOnce(staleRead.promise)
      .mockResolvedValueOnce(ok(catalog(['configured'])))
    const { source, loaded } = bench({ modelCatalog })
    const close = source.hooks.network.subscribe(() => {})
    close()
    const closeReopened = await loaded()
    expect(source.hooks.network.getSnapshot().providers.map(row => row.provider.provider)).toEqual(['configured'])
    staleRead.resolve(ok(catalog([])))
    await staleRead.promise
    expect(modelCatalog).toHaveBeenCalledTimes(2)
    expect(source.hooks.network.getSnapshot().providers.map(row => row.provider.provider)).toEqual(['configured'])
    closeReopened()
  })

  it('refreshes a stale model row without retrying its probe', async () => {
    const { source, deps, loaded } = bench({
      probe: vi.fn<NetworkDependencies['probe']>().mockResolvedValue({
        ok: false,
        error: new RemoteError('llm/model-probe-failed', 'Missing route descriptor', {
          provider: 'configured', model: 'model-a', failureCode: 'UNKNOWN_MODEL',
        }),
      }),
    })
    const close = await loaded()
    vi.mocked(deps.modelCatalog).mockResolvedValue(ok(catalog([])))
    await source.onProbeModel('configured', 'model-a')
    expect(deps.probe).toHaveBeenCalledExactlyOnceWith('configured', 'model-a')
    expect(deps.modelCatalog).toHaveBeenCalledTimes(2)
    expect(source.hooks.network.getSnapshot().providers).toEqual([])
    close()
  })

  it('classifies a credential failure from the Host probe message', async () => {
    const { source, loaded } = bench({
      probe: vi.fn<NetworkDependencies['probe']>().mockResolvedValue(fail('401 unauthorized: bad api key')),
    })
    await loaded()
    source.onToggle('configured')
    await vi.waitFor(() => {
      expect(source.hooks.network.getSnapshot().providers[0]?.models).toBeDefined()
    })
    await source.onProbeModel('configured', 'model-a')
    expect(source.hooks.network.getSnapshot().providers[0]?.probes['model-a'])
      .toMatchObject({ status: 'failed', failure: 'key' })
  })
})

describe('network diagnostics provider writes', () => {
  it('deletes a route and the credential its profile names', async () => {
    const writes: SettingsPathOpView[][] = []
    const removed = vi.fn<NetworkDependencies['removeCredential']>().mockResolvedValue(ok(undefined))
    const { source } = bench({
      describeSettings: vi.fn<NetworkDependencies['describeSettings']>().mockResolvedValue(ok({
        writable: true, hasDocument: true,
        namespaces: [namespaceView('llm-pi-ai', { providers: { mine: { apiKeyEnv: 'MINE_API_KEY' } } }, { providers: { mine: {} } })],
      } satisfies SettingsDescribeValue)),
      mutateSettings: vi.fn<NetworkDependencies['mutateSettings']>(async (ns, ops) => {
        writes.push(ops)
        return ok(namespaceView(ns, {}))
      }),
      removeCredential: removed,
    })
    const failure = await source.onDeleteProvider('llm-pi-ai', ['providers', 'mine'])
    expect(failure).toBeUndefined()
    expect(writes[0]).toEqual([{ op: 'unset', path: ['providers', 'mine'] }])
    expect(removed).toHaveBeenCalledWith('MINE_API_KEY')
  })

})

describe('classifyProbeFailure', () => {
  it('separates credential, network, and unknown families', () => {
    expect(classifyProbeFailure('403 forbidden')).toBe('key')
    expect(classifyProbeFailure('fetch failed: ECONNREFUSED')).toBe('proxy')
    expect(classifyProbeFailure('pi-ai provider "tq-ds" has no configured model "m"')).toBe('model')
    expect(classifyProbeFailure('pi-ai provider "proxy-route" has no configured model "m"')).toBe('model')
    expect(classifyProbeFailure('model not found', 'UNKNOWN_MODEL')).toBe('model')
    expect(classifyProbeFailure('route disappeared', 'NO_ADAPTER')).toBe('model')
    expect(classifyProbeFailure('probe expired', 'PROBE_TIMEOUT')).toBe('proxy')
    expect(classifyProbeFailure('missing credentials', 'MISSING_CREDENTIAL')).toBe('key')
    expect(classifyProbeFailure('model not found')).toBe('unknown')
  })
})
