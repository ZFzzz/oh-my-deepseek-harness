/**
 * Optional OpenAI-compatible & Ollama Embedding client + cosine similarity + RRF fusion.
 * When disabled or unconfigured, the knowledge base runs 100% offline using SQLite FTS5.
 */

export interface StoredEmbeddingConfig {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
}

export interface StoredRerankConfig {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
}

export const DEFAULT_EMBEDDING_CONFIG: StoredEmbeddingConfig = {
  enabled: false,
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'bge-m3',
  apiKey: '',
}

export const DEFAULT_RERANK_CONFIG: StoredRerankConfig = {
  enabled: false,
  baseUrl: '',
  model: 'bgereranker_v2',
  apiKey: '',
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 8) return '••••'
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
}

function resolveEmbeddingsEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/u, '')
  if (!clean) throw new Error('Embedding Base URL is empty')
  if (clean.endsWith('/embeddings') || clean.endsWith('/api/embed')) return clean
  return `${clean}/embeddings`
}

/**
 * Call an OpenAI-compatible `/embeddings` endpoint (supported by Ollama `/v1`,
 * vLLM, Xinference, OpenAI, SiliconFlow, DashScope, etc.).
 */
export async function fetchEmbeddings(
  config: StoredEmbeddingConfig,
  inputs: readonly string[],
  signal?: AbortSignal,
): Promise<number[][]> {
  if (inputs.length === 0) return []
  const endpoint = resolveEmbeddingsEndpoint(config.baseUrl)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (config.apiKey.trim()) {
    headers['authorization'] = `Bearer ${config.apiKey.trim()}`
  }

  const timeoutController = new AbortController()
  const timer = setTimeout(() => timeoutController.abort(), 30_000)
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutController.signal])
    : timeoutController.signal

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model.trim(),
        input: inputs.map(item => item.slice(0, 6_000)),
      }),
      signal: combinedSignal,
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
    }
    const payload = await response.json() as {
      data?: Array<{ embedding?: number[]; index?: number }>
      embeddings?: number[][]
      embedding?: number[]
    }

    if (Array.isArray(payload.data) && payload.data.length > 0) {
      const sorted = [...payload.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      const vectors = sorted.map(row => row.embedding)
      if (vectors.every((v): v is number[] => Array.isArray(v) && v.length > 0)) {
        return vectors
      }
    }
    if (Array.isArray(payload.embeddings) && payload.embeddings.length === inputs.length) {
      return payload.embeddings
    }
    if (Array.isArray(payload.embedding) && inputs.length === 1) {
      return [payload.embedding]
    }
    throw new Error('Unexpected embedding response format')
  } finally {
    clearTimeout(timer)
  }
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    const av = a[i]!
    const bv = b[i]!
    dot += av * bv
    normA += av * av
    normB += bv * bv
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 0 ? dot / denom : 0
}

/**
 * Reciprocal Rank Fusion (RRF): combines lexical FTS5 ranks and vector similarity ranks
 * without needing fragile score scale calibration.
 */
export function fuseRrf(
  lexicalIds: readonly string[],
  vectorIds: readonly string[],
  k = 60,
): Map<string, number> {
  const fused = new Map<string, number>()
  for (let i = 0; i < lexicalIds.length; i++) {
    const id = lexicalIds[i]!
    fused.set(id, (fused.get(id) ?? 0) + 1 / (k + i + 1))
  }
  for (let i = 0; i < vectorIds.length; i++) {
    const id = vectorIds[i]!
    fused.set(id, (fused.get(id) ?? 0) + 1 / (k + i + 1))
  }
  return fused
}

export async function testEmbeddingConnection(
  config: StoredEmbeddingConfig,
): Promise<{ ok: true; dimensions: number; latencyMs: number } | { ok: false; error: string }> {
  const started = Date.now()
  try {
    const [vec] = await fetchEmbeddings(config, ['Nous·Quest knowledge base connectivity test'])
    if (!vec || vec.length === 0) return { ok: false, error: 'Empty vector returned' }
    return { ok: true, dimensions: vec.length, latencyMs: Date.now() - started }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function resolveRerankEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/u, '')
  if (!clean) throw new Error('Rerank Base URL is empty')
  if (/\/reranks?$/iu.test(clean)) return clean
  return `${clean}/rerank`
}

export interface RerankScoreItem {
  readonly index: number
  readonly score: number
}

/**
 * Call a standard `/rerank` endpoint (vLLM, Xinference, Jina, Cohere, SiliconFlow, DashScope, etc.).
 */
export async function fetchRerank(
  config: StoredRerankConfig,
  query: string,
  documents: readonly string[],
  topN: number,
  fallbackApiKey = '',
  signal?: AbortSignal,
): Promise<readonly RerankScoreItem[]> {
  if (documents.length === 0) return []
  const endpoint = resolveRerankEndpoint(config.baseUrl)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const effectiveKey = config.apiKey.trim() || fallbackApiKey.trim()
  if (effectiveKey) {
    headers['authorization'] = `Bearer ${effectiveKey}`
  }

  const timeoutController = new AbortController()
  const timer = setTimeout(() => timeoutController.abort(), 25_000)
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutController.signal])
    : timeoutController.signal

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model.trim(),
        query: query.slice(0, 2_000),
        documents: documents.map(doc => doc.slice(0, 4_000)),
        top_n: Math.min(topN, documents.length),
        return_documents: false,
      }),
      signal: combinedSignal,
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
    }
    const payload = await response.json() as {
      results?: Array<{ index?: number; relevance_score?: number; score?: number }>
      data?: Array<{ index?: number; relevance_score?: number; score?: number }>
      output?: { results?: Array<{ index?: number; relevance_score?: number; score?: number }> }
    }
    const rawList = payload.results ?? payload.data ?? payload.output?.results
    if (!Array.isArray(rawList)) {
      throw new Error('Unexpected rerank response format')
    }
    const items: RerankScoreItem[] = []
    for (const row of rawList) {
      if (typeof row.index !== 'number' || row.index < 0 || row.index >= documents.length) continue
      const score = typeof row.relevance_score === 'number'
        ? row.relevance_score
        : typeof row.score === 'number'
          ? row.score
          : 0
      items.push({ index: row.index, score })
    }
    return items.sort((a, b) => b.score - a.score)
  } finally {
    clearTimeout(timer)
  }
}

export async function testRerankConnection(
  config: StoredRerankConfig,
  fallbackApiKey = '',
): Promise<{ ok: true; topScore: number; latencyMs: number } | { ok: false; error: string }> {
  const started = Date.now()
  try {
    const ranked = await fetchRerank(
      config,
      '订单支付幂等校验',
      ['支付回调必须根据唯一请求号做幂等去重。', '今日天气晴朗适合户外运动。'],
      2,
      fallbackApiKey,
    )
    if (ranked.length === 0) return { ok: false, error: 'Empty rerank results returned' }
    return { ok: true, topScore: Math.round(ranked[0]!.score * 1000) / 1000, latencyMs: Date.now() - started }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
