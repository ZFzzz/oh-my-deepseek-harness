/**
 * Minimal ClawHub REST client: search, detail, and zip download. The client
 * only reads; it never executes fetched content. Every failure is typed so
 * tools and the panel can render a stable reason.
 * @module @deepseek-ai/dsh-nq-skill-store/clawhub
 */

import type { SkillStoreDetail, SkillStoreSummary } from './types.ts'

/** Typed registry failure. */
export class ClawHubError extends Error {
  /** Stable failure code. */
  readonly code: 'not-found' | 'network' | 'too-large' | 'bad-response'

  /**
   * @param code - stable failure code.
   * @param message - human-readable detail.
   */
  constructor(code: 'not-found' | 'network' | 'too-large' | 'bad-response', message: string) {
    super(message)
    this.name = 'ClawHubError'
    this.code = code
  }
}

/** Options the client forwards to the fetch call. */
export interface FetchInit {
  /** Abort signal bounding one request; the client always passes a timeout signal. */
  readonly signal?: AbortSignal
}

/** Fetch shape the client depends on; injectable for offline tests. */
export type FetchLike = (url: string, init?: FetchInit) => Promise<Response>

/** Client construction options. */
export interface ClawHubClientOptions {
  /** Registry base URL without a trailing slash. */
  readonly baseUrl: string
  /** Per-request timeout in milliseconds. */
  readonly timeoutMs: number
  /** Maximum accepted archive size in bytes. */
  readonly maxArchiveBytes: number
  /** Fetch implementation; defaults to the global fetch. */
  readonly fetchImpl?: FetchLike
}

/** Read-only ClawHub client. */
export interface ClawHubClient {
  /** Search skills; an empty query lists the registry default ordering. */
  search(query: string, limit: number): Promise<SkillStoreSummary[]>
  /** Read one skill detail including the published SKILL.md body. */
  detail(slug: string): Promise<SkillStoreDetail>
  /** Download the latest skill archive as raw bytes. */
  download(slug: string): Promise<Uint8Array>
  /** Registry base URL for provenance. */
  readonly baseUrl: string
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function summaryOf(item: unknown): SkillStoreSummary {
  const record = asRecord(item)
  const stats = asRecord(record['stats'])
  const latest = asRecord(record['latestVersion'])
  const version = asString(latest['version'])
  const updatedAt = asString(record['updatedAt'])
  return {
    slug: asString(record['slug']),
    displayName: asString(record['displayName']) || asString(record['slug']),
    summary: asString(record['summary']),
    ownerHandle: asString(record['ownerHandle']),
    latestVersion: version === '' ? null : version,
    downloads: asNumber(stats['downloads']),
    installs: asNumber(stats['installs']),
    stars: asNumber(stats['stars']),
    updatedAt: updatedAt === '' ? null : updatedAt,
    topics: asStringArray(record['topics']),
  }
}

/**
 * Create a bounded read-only ClawHub client.
 * @param options - registry endpoint, timeout, archive cap, and optional fetch.
 * @returns the client used by the store capability.
 */
export function createClawHubClient(options: ClawHubClientOptions): ClawHubClient {
  const baseUrl = options.baseUrl.replace(/\/+$/u, '')
  const doFetch: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init))

  const request = async (path: string): Promise<Response> => {
    let response: Response
    try {
      response = await doFetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(options.timeoutMs) })
    } catch (error: unknown) {
      throw new ClawHubError('network', `ClawHub request failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (response.status === 404) throw new ClawHubError('not-found', `ClawHub returned 404 for ${path}`)
    if (!response.ok) throw new ClawHubError('network', `ClawHub returned HTTP ${String(response.status)} for ${path}`)
    return response
  }

  const json = async (path: string): Promise<unknown> => {
    const response = await request(path)
    try {
      return await response.json()
    } catch (error: unknown) {
      throw new ClawHubError('bad-response', `ClawHub returned malformed JSON: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return {
    baseUrl,
    async search(query, limit) {
      const payload = asRecord(await json(`/skills?q=${encodeURIComponent(query)}&limit=${String(limit)}`))
      const items = payload['items']
      if (!Array.isArray(items)) throw new ClawHubError('bad-response', 'ClawHub search response has no items array')
      return items.map(summaryOf).filter(item => item.slug !== '')
    },
    async detail(slug) {
      const payload = asRecord(await json(`/skills/${encodeURIComponent(slug)}`))
      const skill = asRecord(payload['skill'])
      if (asString(skill['slug']) === '') throw new ClawHubError('bad-response', 'ClawHub detail response has no skill')
      const summary = summaryOf(skill)
      const latest = asRecord(skill['latestVersion'])
      const changelog = asString(latest['changelog'])
      const license = asString(latest['license'])
      return {
        ...summary,
        description: asString(skill['description']),
        changelog: changelog === '' ? null : changelog,
        license: license === '' ? null : license,
      }
    },
    async download(slug) {
      const response = await request(`/download?slug=${encodeURIComponent(slug)}`)
      const declared = Number(response.headers.get('content-length') ?? '')
      if (Number.isFinite(declared) && declared > options.maxArchiveBytes) {
        throw new ClawHubError('too-large', `ClawHub archive declares ${String(declared)} bytes, above the ${String(options.maxArchiveBytes)} byte cap`)
      }
      if (response.body !== null) {
        const reader = response.body.getReader()
        const chunks: Uint8Array[] = []
        let total = 0
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            total += value.byteLength
            if (total > options.maxArchiveBytes) {
              await reader.cancel().catch(() => undefined)
              throw new ClawHubError('too-large', `ClawHub archive exceeds the ${String(options.maxArchiveBytes)} byte cap`)
            }
            chunks.push(value)
          }
        } catch (error: unknown) {
          if (error instanceof ClawHubError) throw error
          throw new ClawHubError('network', `ClawHub archive download failed: ${error instanceof Error ? error.message : String(error)}`)
        }
        const combined = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
          combined.set(chunk, offset)
          offset += chunk.byteLength
        }
        return combined
      }
      let buffer: ArrayBuffer
      try {
        buffer = await response.arrayBuffer()
      } catch (error: unknown) {
        throw new ClawHubError('network', `ClawHub archive download failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (buffer.byteLength > options.maxArchiveBytes) {
        throw new ClawHubError('too-large', `ClawHub archive is ${String(buffer.byteLength)} bytes, above the ${String(options.maxArchiveBytes)} byte cap`)
      }
      return new Uint8Array(buffer)
    },
  }
}
