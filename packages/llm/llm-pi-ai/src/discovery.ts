/**
 * Answering "which models can this provider serve?" for the configuration
 * surface's "fetch available models" action.
 *
 * A route the installed pi-ai catalog ships is answered **from that catalog**,
 * with no network call at all: pi-ai's registry is the authoritative list for
 * its own providers, and it carries the capacities a listing endpoint would
 * not disclose. Only a route the catalog does not describe — a gateway, a
 * self-hosted server — is interrogated over the wire.
 *
 * Neither path is a catalog refresh. Nothing here is stored: the request
 * carries a draft the user is still editing, and the reply is candidate
 * metadata the surface offers for adoption. `cordis.patch.yml` remains the only
 * thing that decides what a route serves.
 *
 * OpenAI-compatible, Anthropic Messages and Gemini protocols are interrogated through
 * their native model-listing endpoints. Gemini uses its `models` array;
 * compatible gateways use the standard `data` array and the enriched `models` map some compatible gateways expose.
 * Every other protocol reports that it cannot be interrogated so the surface
 * falls back to hand-entry rather than guessing its response fields.
 *
 * @module dsh-llm-pi-ai/discovery
 */

import { INVALID_CREDENTIAL_CODE, LlmError, mayTryNextApiKey, normalizeApiKey } from '@deepseek-ai/dsh-llm'
import type { LlmDiscoveredModel, LlmModelDiscoveryOperation } from '@deepseek-ai/dsh-llm'
import { attributionHeaders } from '@deepseek-ai/dsh-llm'
import { catalogModels } from './catalog.ts'
import { resolveApiBaseURL } from './api-endpoint.ts'
import { PROVIDER_DATA } from './provider-data.generated.ts'

/**
 * Protocols whose model listing this module can read. OpenAI protocols use
 * bearer auth at `GET {baseURL}/models`; Anthropic Messages uses `x-api-key`
 * and `anthropic-version` at its native `GET /v1/models`. Gemini uses
 * `x-goog-api-key` at `GET {baseURL}/models`. Azure is absent
 * despite its OpenAI lineage — it authenticates with an `api-key` header and
 * requires an `api-version` query — and Codex authenticates through OAuth;
 * guessing at either would report an authentication failure as a provider
 * with no models. pi-ai's remaining protocols are absent for the same reason.
 */
const LISTABLE_PROTOCOLS: ReadonlySet<string> = new Set([
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
  'google-generative-ai',
])

/** Stable API version required by Anthropic's model-listing endpoint. */
const ANTHROPIC_VERSION = '2023-06-01'

/** Largest model-list page accepted by Anthropic's public endpoint; discovery reads one page and does not follow `has_more`. */
const ANTHROPIC_MODEL_LIMIT = 1000

/**
 * Endpoint replies larger than this are refused. The endpoint is whatever URL
 * the user typed, so the ceiling holds on the bytes actually read rather than
 * on the length the server claims — the same two-stage shape `dsh-web-fetch`
 * uses for its own caller-supplied URLs, except that a truncated model listing
 * is not parseable, so overflow rejects instead of truncating.
 */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

/** Capacity fields nested by enriched model-directory replies. */
interface ListingLimit {
  context?: unknown
  output?: unknown
}

/** Per-route capacities OpenRouter nests under each entry. */
interface ListingTopProvider {
  max_completion_tokens?: unknown
}

/** One entry of a supported `GET /models` reply. */
interface ListingEntry {
  id?: unknown
  /** Common gateway extensions; absent from the official listings. */
  name?: unknown
  display_name?: unknown
  displayName?: unknown
  inputTokenLimit?: unknown
  outputTokenLimit?: unknown
  supportedGenerationMethods?: unknown
  contextWindow?: unknown
  context_window?: unknown
  context_length?: unknown
  max_input_tokens?: unknown
  maxOutputTokens?: unknown
  max_tokens?: unknown
  max_output_tokens?: unknown
  maxTokens?: unknown
  limit?: ListingLimit | null
  top_provider?: ListingTopProvider | null
}

/** A positive integer field of a listing entry, or `undefined` when absent or unusable. */
function capacity(...candidates: readonly unknown[]): number | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) return candidate
  }
  return undefined
}

/** A non-empty string field of a listing entry, or `undefined`. */
function label(...candidates: readonly unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate
  }
  return undefined
}

/**
 * Join the endpoint base with the protocol's listing path. The base is
 * treated as a prefix rather than a URL to resolve against, so a deployment
 * path such as `https://gateway.example/openai/v1` keeps its segments instead
 * of losing them to `URL` resolution. OpenAI protocols list at
 * `{baseURL}/models`. Anthropic lists at `{root}/v1/models`, where the root is
 * the base without trailing slashes and without one trailing `/v1` segment:
 * gateway documentation publishes both spellings of the same root. Only this
 * listing URL normalizes that segment; Anthropic model requests receive the configured
 * `baseURL` unchanged. Gemini uses the same versioned endpoint as model requests.
 */
function listingUrl(baseURL: string, api: string): string {
  const base = resolveApiBaseURL(baseURL, api).replace(/\/+$/, '')
  if (api !== 'anthropic-messages') return `${base}/models`
  const root = base.endsWith('/v1') ? base.slice(0, -3) : base
  return `${root}/v1/models?limit=${String(ANTHROPIC_MODEL_LIMIT)}`
}

/**
 * Read a reply body, refusing one that outgrows the ceiling. A declared length
 * is checked first so an honest server is turned away without transferring
 * anything; the accumulated total is what actually enforces the bound, because
 * a server that under-declares (or streams) tells us nothing up front.
 */
async function readBounded(response: Response, url: string): Promise<string> {
  const oversized = (): LlmError =>
    new LlmError(`${url} answered with more than ${MAX_RESPONSE_BYTES} bytes`, 'DISCOVERY_FAILED')
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel()
    throw oversized()
  }
  /* v8 ignore next -- fetch always exposes a body stream on a 2xx Response; the null guard is defensive. */
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_RESPONSE_BYTES) throw oversized()
      chunks.push(value)
    }
  } finally {
    /* v8 ignore next 4 -- cancel() after a completed or abandoned read settles without rejecting; unobserved best-effort cleanup. */
    await reader.cancel().catch(() => {
      // Cancel after a drained read, or after this function walked away from
      // an oversized one, is cleanup; the reply is already decided either way.
    })
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}

/**
 * Read one supported model-listing reply. The standard `data` array takes
 * precedence when both supported formats are present. An enriched `models`
 * map uses each property key as the endpoint-facing id; its nested `id` is
 * only a fallback for an empty key because gateways may put a canonical model
 * identity there instead of the alias they accept on requests. Only
 * object-valued map entries are models; primitive properties are ignored
 * because they may be directory metadata rather than model records.
 *
 * Entries without a usable id are skipped rather than failing the whole
 * interrogation: a single malformed row should not deny the user the rest of
 * a working endpoint's catalog. Missing names fall back to the adopted id so
 * the Web form receives a complete human-readable row.
 */
function readListing(body: unknown, api: string): LlmDiscoveredModel[] {
  const listing = body as { data?: unknown; models?: unknown } | null
  const data = listing?.data
  let listed: { readonly key?: string; readonly raw: unknown }[]
  if (api === 'google-generative-ai' && Array.isArray(listing?.models)) {
    listed = (listing.models as readonly unknown[]).map(raw => ({ raw }))
  } else if (Array.isArray(data)) {
    const rows = data as readonly unknown[]
    listed = rows.map(raw => ({ raw }))
  } else {
    const models = listing?.models
    if (models === null || typeof models !== 'object' || Array.isArray(models)) {
      throw new LlmError(
        'the endpoint\'s model listing has neither a "data" array nor a "models" object; '
        + 'enter this provider\'s models by hand',
        'DISCOVERY_FAILED',
      )
    }
    listed = Object.entries(models as Record<string, unknown>)
      .filter(([, raw]) => raw !== null && typeof raw === 'object' && !Array.isArray(raw))
      .map(([key, raw]) => ({ key, raw }))
  }
  const models: LlmDiscoveredModel[] = []
  for (const { key, raw } of listed) {
    const entry = raw as ListingEntry | null
    const gemini = api === 'google-generative-ai'
    if (gemini && Array.isArray(entry?.supportedGenerationMethods)
      && !entry.supportedGenerationMethods.includes('generateContent')) continue
    const originalId = gemini ? label(entry?.name) : label(key, entry?.id)
    const id = gemini ? originalId?.replace(/^models\//u, '') : originalId
    if (id === undefined) continue
    const name = (gemini ? label(entry?.displayName) : label(entry?.name, entry?.display_name, entry?.displayName)) ?? id
    const contextWindow = capacity(
      entry?.contextWindow,
      entry?.context_window,
      entry?.context_length,
      entry?.max_input_tokens,
      entry?.limit?.context,
      entry?.inputTokenLimit,
    )
    const maxTokens = capacity(
      entry?.maxOutputTokens,
      entry?.max_output_tokens,
      entry?.maxTokens,
      entry?.max_tokens,
      entry?.limit?.output,
      entry?.top_provider?.max_completion_tokens,
      entry?.outputTokenLimit,
    )
    models.push({
      id,
      name,
      ...contextWindow === undefined ? {} : { contextWindow },
      ...maxTokens === undefined ? {} : { maxTokens },
    })
  }
  return models
}

/**
 * Accept one probe key, or refuse it before the header is built. Without this
 * the `fetch` below would throw a ByteString `TypeError` that this function's
 * catch reports as `could not reach <url>` — blaming the network for a local,
 * deterministic fault.
 * @param raw - the key typed into the form or read from storage.
 * @returns the trimmed, usable key.
 */
function usableProbeKey(raw: string): string {
  const checked = normalizeApiKey(raw)
  if (checked.ok) return checked.value
  throw new LlmError(
    checked.reason === 'empty'
      ? 'this provider\'s API key is blank; enter it on the Models page, or clear it to probe unauthenticated'
      : 'this provider\'s API key contains characters no HTTP header can carry; paste the raw key only',
    INVALID_CREDENTIAL_CODE,
  )
}

/** Host-owned profile inputs that a configuration draft deliberately omits. */
export interface StoredModelDiscoveryProfile {
  /** Endpoint configured on the named route, used when the draft carries none. */
  readonly baseURL: string | undefined
  /** Protocol configured on the named route, used when the draft carries none. */
  readonly api: string | undefined
  /** Deployment headers configured on the named route. */
  readonly headers: Readonly<Record<string, string>> | undefined
  /** Resolve the named route's credential only when the draft carries none. */
  readonly resolveApiKeys: () => Promise<readonly string[] | undefined>
}

/**
 * Interrogate one draft provider endpoint for the models it advertises.
 * @param request - the endpoint, protocol, and one-shot credential to use.
 * @param storedProfile - Host-owned endpoint, protocol, headers, and lazy
 *   credential resolution for the named route. It is read once the catalog
 *   check passes, so a request naming only a configured route still reaches
 *   its endpoint; the credential is resolved only when the draft carries none.
 * @returns the advertised models in endpoint order.
 * @throws LlmError when the protocol has no readable listing, the endpoint
 *   refuses or fails the request, or the reply is not a model listing.
 */
export async function discoverModels(
  request: LlmModelDiscoveryOperation,
  storedProfile?: () => StoredModelDiscoveryProfile | undefined,
): Promise<readonly LlmDiscoveredModel[]> {
  const installed = request.provider !== undefined ? catalogModels(request.provider) : undefined
  const explicitBaseURL = request.baseURL !== undefined && request.baseURL.trim().length > 0
    ? request.baseURL.trim()
    : undefined
  // Only short-circuit to the static built-in catalog when the caller did NOT
  // specify an endpoint URL. Whenever a URL is configured on the form, always
  // query its live `/models` endpoint so newly added models are discovered.
  if (explicitBaseURL === undefined && installed !== undefined && installed.size > 0) {
    return [...installed.values()].map(model => ({
      id: model.id,
      name: model.name,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      inputModalities: [...model.input],
    }))
  }
  // A configured route supplies what the draft omits: the network diagnostics
  // panel asks with the provider name alone, so the stored endpoint answers
  // for it. The profile is read past the catalog check only, and its
  // credential resolver stays lazy below.
  const stored = storedProfile?.()
  const baseURL = explicitBaseURL ?? stored?.baseURL
  if (baseURL === undefined || baseURL.length === 0) {
    throw new LlmError(
      `pi-ai ships no catalog for provider "${request.provider ?? ''}", so its models can only come from its`
      + " endpoint; set a baseURL, or enter this provider's models by hand",
      'DISCOVERY_FAILED',
    )
  }
  // A request that has not chosen a protocol falls back to the stored route's
  // protocol, then to the installed catalog's protocol, then to OpenAI Chat
  // Completions.
  const catalogApi = installed !== undefined ? [...installed.values()][0]?.api : undefined
  const api = request.api ?? stored?.api ?? catalogApi ?? 'openai-completions'
  if (!LISTABLE_PROTOCOLS.has(api)) {
    throw new LlmError(
      `pi-ai protocol "${api}" has no model listing this build can read; enter this provider's models by hand`,
      'DISCOVERY_UNSUPPORTED',
    )
  }
  const url = listingUrl(baseURL, api)
  // A key typed into the form wins: it may replace the stored key that is
  // failing. The credential resolver remains lazy so a typed key cannot fail
  // over a stored credential it supersedes. A route may still authenticate
  // through a deployment-owned Authorization header when neither key exists.
  const keys = request.apiKey === undefined
    ? await stored?.resolveApiKeys() ?? [undefined]
    : [usableProbeKey(request.apiKey)]
  let response: Response | undefined
  for (const [index, apiKey] of keys.entries()) {
    try {
      const headers = new Headers(stored?.headers === undefined ? undefined : Object.entries(stored.headers))
      headers.set('accept', 'application/json')
      if (!headers.has('cache-control')) headers.set('cache-control', 'no-cache')
      if (!headers.has('pragma')) headers.set('pragma', 'no-cache')
      if (api === 'anthropic-messages') {
        headers.set('anthropic-version', ANTHROPIC_VERSION)
        if (apiKey !== undefined) headers.set('x-api-key', apiKey)
      } else if (api === 'google-generative-ai') {
        if (apiKey !== undefined) headers.set('x-goog-api-key', apiKey)
      } else if (apiKey !== undefined) {
        headers.set('authorization', `Bearer ${apiKey}`)
      }
      for (const [name, value] of Object.entries(attributionHeaders())) headers.set(name, value)
      response = await fetch(url, {
        method: 'GET',
        headers,
        cache: 'no-store',
        ...request.signal === undefined ? {} : { signal: request.signal },
      })
    } catch (error: unknown) {
      if (request.signal?.aborted) {
        throw new LlmError('model discovery aborted by caller', 'ABORTED', { cause: error })
      }
      throw new LlmError(`could not reach ${url}`, 'DISCOVERY_FAILED', { cause: error })
    }
    if (response.ok) break
    // Some built-in provider default endpoints (e.g. coding-plan gateways) do
    // not expose a `/models` route and reply 404/405. Fall back to the installed
    // catalog only for that exact built-in default URL; custom URLs and auth
    // errors (401/403) always surface the real server failure.
    const defaultUrl = request.provider !== undefined ? PROVIDER_DATA[request.provider]?.defaultBaseURL : undefined
    const isDefaultEndpoint = defaultUrl !== undefined
      && explicitBaseURL !== undefined
      && explicitBaseURL.replace(/\/+$/u, '') === defaultUrl.replace(/\/+$/u, '')
    if (isDefaultEndpoint && (response.status === 404 || response.status === 405) && installed !== undefined && installed.size > 0) {
      await response.body?.cancel()
      return [...installed.values()].map(model => ({
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        inputModalities: [...model.input],
      }))
    }
    const error = new LlmError(
      `${url} answered ${response.status}${response.status === 401 || response.status === 403 ? '; check the API key' : ''}`,
      'DISCOVERY_FAILED',
      { status: response.status },
    )
    await response.body?.cancel()
    if (index + 1 === keys.length || request.signal?.aborted || !mayTryNextApiKey(error.failure)) throw error
  }
  if (response === undefined) throw new LlmError('no API key available for model discovery', 'MISSING_CREDENTIAL')
  let text: string
  try {
    text = await readBounded(response, url)
  } catch (error: unknown) {
    // Cancellation during the body read rejects with the abort reason, which
    // may be any value; the caller gets the same coded failure it would have
    // for a cancellation before the request went out.
    if (request.signal?.aborted) {
      throw new LlmError('model discovery aborted by caller', 'ABORTED', { cause: error })
    }
    throw error
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch (error: unknown) {
    throw new LlmError(`${url} did not answer with JSON`, 'DISCOVERY_FAILED', { cause: error })
  }
  const models = readListing(body, api)
  if (installed === undefined || installed.size === 0) return models
  return models.map((model) => {
    const known = installed.get(model.id)
    if (known === undefined) return model
    return {
      ...model,
      ...model.contextWindow === undefined ? { contextWindow: known.contextWindow } : {},
      ...model.maxTokens === undefined ? { maxTokens: known.maxTokens } : {},
      ...model.inputModalities === undefined ? { inputModalities: [...known.input] } : {},
    }
  })
}
