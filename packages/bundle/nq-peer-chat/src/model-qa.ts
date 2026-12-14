/** Owner-authorized isolated model calls for peer questions. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap { 'peer-chat': true }
}

/** Deployment policy for peer questions. */
export interface ModelQaOptions {
  managed: boolean
  modelProviders?: string[]
}

const MAX_BODY = 24 * 1024
const MAX_QUESTION = 4000
const MAX_ANSWER = 4000
const MAX_REQUESTS = 128
const RETENTION_MS = 5 * 60_000
const TIMEOUT_MS = 60_000
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

type Model = { provider: string; model: string }
type Ask = Model & { requestId: string; question: string }
type Result = { status: number; body: { answer?: string; error?: string } }
type Entry = { key: string; controller: AbortController; result: Promise<Result>; expires: number }

function reply(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') return null
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) { req.resume(); return null }
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return null }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Install owner-only model catalog, inference, and cancellation routes.
 * @param ctx - Host with connection, webserver, model registry and default selection.
 * @param options - Deployment policy; managed installations do not expose models until network policy is enforceable.
 */
export function registerModelQa(ctx: Context, options: ModelQaOptions): void {
  const entries = new Map<string, Entry>()
  const allowed = options.managed ? new Set<string>() : options.modelProviders === undefined ? null : new Set(options.modelProviders)
  let disposed = false
  let running = false
  const models = async (): Promise<Model[]> => {
    const providers = ctx.llm.listProviders().filter(provider => allowed === null || allowed.has(provider.id))
    const groups = await Promise.all(providers.map(async (provider) => {
      try { return (await ctx.llm.listModels(provider.id)).map(model => ({ provider: provider.id, model: model.id })) }
      catch { return [] }
    }))
    return groups.flat()
  }
  const authorize = (req: IncomingMessage, res: ServerResponse): boolean => {
    const admission = ctx.connection.admit(req)
    if ('rejection' in admission) { reply(res, admission.rejection, { error: 'unauthorized' }); return false }
    // API peer principals include restricted callers even if this compilation sees only owner.
    // eslint-disable-next-line typescript/no-unnecessary-condition
    if (admission.peer.principal.kind !== 'owner') { reply(res, 403, { error: 'forbidden' }); return false }
    return true
  }
  const run = async (ask: Ask, controller: AbortController): Promise<Result> => {
    let answer = ''
    let finished = false
    try {
      const providerAvailable = (allowed === null || allowed.has(ask.provider))
        && ctx.llm.listProviders().some(provider => provider.id === ask.provider)
      const available = providerAvailable ? await ctx.llm.listModels(ask.provider) : []
      if (controller.signal.aborted || disposed) return { status: 409, body: { error: 'cancelled' } }
      if (!available.some(model => model.id === ask.model)) {
        return { status: 403, body: { error: 'model-unavailable' } }
      }
      for await (const chunk of ctx.llm.stream({ provider: ask.provider, model: ask.model,
        messages: [{ role: 'user', content: [{ type: 'text', text: ask.question }] }],
        maxTokens: 2048, purpose: 'peer-chat', signal: controller.signal })) {
        // Abort and disposal can occur while waiting for the next stream item.
        // eslint-disable-next-line typescript/no-unnecessary-condition
        if (controller.signal.aborted || disposed) return { status: 409, body: { error: 'cancelled' } }
        if (chunk.type === 'text-delta') {
          answer += chunk.text
          if (Buffer.byteLength(answer) > MAX_ANSWER) { controller.abort(); return { status: 502, body: { error: 'answer-too-large' } } }
        }
        if (chunk.type === 'tool-call-delta') return { status: 502, body: { error: 'invalid-model-response' } }
        if (chunk.type === 'finish') {
          if (chunk.reason.kind !== 'stop' && chunk.reason.kind !== 'max-tokens') return { status: 502, body: { error: 'model-failed' } }
          finished = true
        }
      }
      return finished ? { status: 200, body: { answer } } : { status: 502, body: { error: 'model-failed' } }
    } catch {
      return { status: controller.signal.aborted ? 409 : 502, body: { error: controller.signal.aborted ? 'cancelled' : 'model-failed' } }
    }
  }
  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({ kind: 'exact', path: '/nq-peer-chat/models', handler: async (req, res) => {
        if (!authorize(req, res)) return
        if (req.method !== 'GET') { reply(res, 405, { error: 'method-not-allowed' }); return }
        const available = await models()
        const selected = ctx.agentDefaultModel.defaultSelection()
        const defaultSelection = available.find(model => model.provider === selected?.provider && model.model === selected.model) ?? null
        reply(res, 200, { models: available, defaultSelection })
      } }),
      ctx.webServer.register({ kind: 'exact', path: '/nq-peer-chat/ask', handler: async (req, res) => {
        if (!authorize(req, res)) return
        if (req.method !== 'POST') { reply(res, 405, { error: 'method-not-allowed' }); return }
        const value = await bodyOf(req)
        if (!object(value) || typeof value.requestId !== 'string' || !requestIdPattern.test(value.requestId) ||
          typeof value.provider !== 'string' || typeof value.model !== 'string' || typeof value.question !== 'string' ||
          !value.question.trim() || Buffer.byteLength(value.question) > MAX_QUESTION ||
          value.provider.length > 256 || value.model.length > 256) {
          reply(res, 400, { error: 'invalid-request' }); return
        }
        const ask: Ask = { requestId: value.requestId, provider: value.provider, model: value.model, question: value.question }
        const key = JSON.stringify([ask.provider, ask.model, ask.question])
        const now = Date.now()
        for (const [id, entry] of entries) if (entry.expires <= now) entries.delete(id)
        let entry = entries.get(ask.requestId)
        if (entry?.key === '*cancelled*') { reply(res, 409, { error: 'cancelled' }); return }
        if (entry && entry.key !== key) { reply(res, 409, { error: 'request-conflict' }); return }
        if (!entry) {
          if (entries.size >= MAX_REQUESTS) { reply(res, 429, { error: 'too-many-requests' }); return }
          if (running) { reply(res, 429, { error: 'model-busy' }); return }
          running = true
          const controller = new AbortController()
          const result = new Promise<Result>((resolve) => {
            const timer = setTimeout(() => { controller.abort() }, TIMEOUT_MS)
            controller.signal.addEventListener('abort', () => { resolve({ status: 409, body: { error: 'cancelled' } }) }, { once: true })
            void run(ask, controller).then(resolve).finally(() => { clearTimeout(timer); running = false })
          })
          entry = { key, controller, result, expires: now + RETENTION_MS }
          entries.set(ask.requestId, entry)
        }
        const result = await entry.result
        reply(res, result.status, result.body)
      } }),
      ctx.webServer.register({ kind: 'exact', path: '/nq-peer-chat/cancel', handler: async (req, res) => {
        if (!authorize(req, res)) return
        if (req.method !== 'POST') { reply(res, 405, { error: 'method-not-allowed' }); return }
        const value = await bodyOf(req)
        if (!object(value) || typeof value.requestId !== 'string' || !requestIdPattern.test(value.requestId)) { reply(res, 400, { error: 'invalid-request' }); return }
        const existing = entries.get(value.requestId)
        if (existing) existing.controller.abort()
        else {
          const now = Date.now()
          for (const [id, entry] of entries) if (entry.expires <= now) entries.delete(id)
          if (entries.size >= MAX_REQUESTS) { reply(res, 429, { error: 'too-many-requests' }); return }
          const controller = new AbortController()
          controller.abort()
          entries.set(value.requestId, { key: '*cancelled*', controller, result: Promise.resolve({ status: 409, body: { error: 'cancelled' } }), expires: now + RETENTION_MS })
        }
        reply(res, 200, { cancelled: true })
      } }),
    ]
    return () => {
      disposed = true
      for (const entry of entries.values()) entry.controller.abort()
      entries.clear()
      for (const dispose of disposers) dispose()
    }
  })
}
