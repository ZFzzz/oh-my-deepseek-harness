/**
 * Nous·Quest Local Document Directory Knowledge Base Host plugin:
 * - Mounts SQLite WAL + FTS5 store (`~/.nqh/storages/nq-kb.sqlite`)
 * - Watches mounted directories for live incremental updates
 * - Exposes owner-only `/nq-kb/*` HTTP routes & SSE progress events
 * - Injects a compact frozen L1 catalog into `ctx.systemPrompt`
 * - Registers read-only Agent tools: `kb_list`, `kb_search`, `kb_read`
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-working-directory'
import { NqKnowledgeBaseStore } from './store.ts'
import { askKnowledgeBase, getKbModelsState, organizeCollectionWiki, summarizeDocument } from './intelligence.ts'
import type { KbEmbeddingConfigInput, KbLlmModelRef, KbRerankConfigInput, KbScope } from './types.ts'

export type * from './types.ts'
export { NqKnowledgeBaseStore } from './store.ts'
export { parseDocumentFile } from './parser.ts'
export { tokenizeForFts, extractQueryTerms, buildFtsMatchQuery } from './tokenizer.ts'

export interface Config {
  /** Override SQLite index path (defaults to `~/.nqh/storages/nq-kb.sqlite`). */
  dbPath?: string | undefined
  /** Debounce delay in milliseconds before auto-resyncing after a directory change. */
  watchDebounceMs?: number
}

export const Config: z<Config> = z.object({
  dbPath: (z.string().min(1) as z<string | undefined>).default(undefined),
  watchDebounceMs: z.number().step(1).min(100).max(30_000).default(1_200),
}).default({})

const KB_CONTEXT_NAME = 'nq:knowledge-base'
const KB_CONTEXT_ORDER = 310

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    total += buf.byteLength
    if (total > 1_048_576) throw new Error('Request body too large')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  return (raw ? JSON.parse(raw) : {}) as T
}

export function apply(ctx: Context, config: Config = {}): void {
  const resolvedPath = config.dbPath ?? dshHomePath('storages', 'nq-kb.sqlite')
  const sseClients = new Set<ServerResponse>()
  const broadcast = (event: { type: 'state' | 'progress'; payload: unknown }): void => {
    const frame = `event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`
    for (const client of [...sseClients]) {
      try {
        client.write(frame)
      } catch {
        sseClients.delete(client)
      }
    }
  }

  const store = new NqKnowledgeBaseStore({
    dbPath: resolvedPath,
    watchDebounceMs: config.watchDebounceMs,
    onEvent: broadcast,
  })

  // Start store & directory watchers once plugin activates; dispose cleanly on unload.
  ctx.effect(() => ctx.reflect.provide('nqKb', store), 'nq-kb: service')
  ctx.effect(() => {
    void store.start().catch((err: unknown) => {
      ctx.logger('nq-kb').warn('could not start knowledge base store: %s', err)
    })
    return () => {
      for (const client of [...sseClients]) {
        try { client.end() } catch { /* ignore */ }
      }
      sseClients.clear()
      store.dispose()
    }
  }, 'nq-kb: lifecycle')

  // Owner-only HTTP API + SSE progress stream.
  ctx.inject(['connection', 'webServer'], (webCtx) => {
    const admitOwner = (req: IncomingMessage, res: ServerResponse): boolean => {
      const admission = webCtx.connection.admit(req)
      if ('rejection' in admission) {
        res.writeHead(admission.rejection, { 'cache-control': 'no-store' })
        res.end()
        return false
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition
      if (admission.peer.principal.kind !== 'owner') {
        res.writeHead(403, { 'cache-control': 'no-store' })
        res.end()
        return false
      }
      return true
    }

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'prefix',
      path: '/nq-kb',
      async handler(req, res) {
        if (!admitOwner(req, res)) return
        const url = new URL(req.url ?? '/', 'http://localhost')
        const subPath = url.pathname.replace(/^\/nq-kb\/?/u, '')
        const method = req.method ?? 'GET'

        try {
          if (subPath === 'events' && method === 'GET') {
            res.writeHead(200, {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              'connection': 'keep-alive',
            })
            sseClients.add(res)
            const initial = await store.getState()
            res.write(`event: state\ndata: ${JSON.stringify(initial)}\n\n`)
            const heartbeat = setInterval(() => {
              try { res.write(': ping\n\n') } catch { clearInterval(heartbeat) }
            }, 25_000)
            req.on('close', () => {
              clearInterval(heartbeat)
              sseClients.delete(res)
            })
            return
          }

          if (subPath === 'state' && method === 'GET') {
            sendJson(res, 200, await store.getState())
            return
          }

          if (subPath === 'collections' && method === 'POST') {
            const body = await readJsonBody<{
              name?: string
              rootPath: string
              scope?: KbScope
              projectPath?: string | null
              description?: string
              autoWatch?: boolean
            }>(req)
            if (!body.rootPath || typeof body.rootPath !== 'string') {
              sendJson(res, 400, { error: '请填写有效的本地目录路径' })
              return
            }
            const created = await store.addCollection(body)
            void store.syncCollection(created.id).catch(() => { /* reported via SSE & lastError */ })
            sendJson(res, 200, { collection: created })
            return
          }

          if (subPath === 'collections' && method === 'PATCH') {
            const body = await readJsonBody<{
              id: string
              name?: string
              description?: string
              scope?: KbScope
              projectPath?: string | null
              autoWatch?: boolean
              enabled?: boolean
            }>(req)
            if (!body.id) {
              sendJson(res, 400, { error: 'Missing collection id' })
              return
            }
            const updated = await store.updateCollection(body.id, body)
            if (!updated) {
              sendJson(res, 404, { error: 'Knowledge base not found' })
              return
            }
            sendJson(res, 200, { collection: updated })
            return
          }

          if (subPath === 'collections' && method === 'DELETE') {
            const id = url.searchParams.get('id') ?? ''
            if (!id) {
              sendJson(res, 400, { error: 'Missing collection id' })
              return
            }
            const removed = await store.removeCollection(id)
            sendJson(res, 200, { removed })
            return
          }

          if (subPath === 'sync' && method === 'POST') {
            const body = await readJsonBody<{ id: string; force?: boolean }>(req)
            if (!body.id) {
              sendJson(res, 400, { error: 'Missing collection id' })
              return
            }
            const progress = await store.syncCollection(body.id, { force: body.force })
            sendJson(res, 200, { progress })
            return
          }

          if (subPath === 'reembed-all' && method === 'POST') {
            const result = await store.reembedAllCollections()
            sendJson(res, 200, result)
            return
          }

          if (subPath === 'documents' && method === 'GET') {
            const id = url.searchParams.get('id') ?? ''
            if (!id) {
              sendJson(res, 400, { error: 'Missing collection id' })
              return
            }
            const documents = await store.listDocuments(id)
            sendJson(res, 200, { documents })
            return
          }

          if (subPath === 'documents' && method === 'DELETE') {
            const collectionId = url.searchParams.get('collectionId') ?? ''
            const docId = url.searchParams.get('docId') ?? ''
            if (!collectionId || !docId) {
              sendJson(res, 400, { error: 'Missing collectionId or docId' })
              return
            }
            const removed = await store.removeDocument(collectionId, docId)
            sendJson(res, 200, { removed })
            return
          }

          if (subPath === 'search' && method === 'POST') {
            const body = await readJsonBody<{ query: string; collectionId?: string; topK?: number }>(req)
            const hits = await store.search({
              query: body.query ?? '',
              collectionId: body.collectionId || undefined,
              topK: body.topK,
            })
            sendJson(res, 200, { hits })
            return
          }

          if (subPath === 'embedding' && method === 'POST') {
            const body = await readJsonBody<KbEmbeddingConfigInput>(req)
            const embedding = await store.saveEmbeddingConfig(body)
            sendJson(res, 200, { embedding })
            return
          }

          if (subPath === 'embedding/test' && method === 'POST') {
            const body = await readJsonBody<KbEmbeddingConfigInput | undefined>(req)
            const result = await store.testEmbedding(body)
            sendJson(res, 200, result)
            return
          }

          if (subPath === 'rerank' && method === 'POST') {
            const body = await readJsonBody<KbRerankConfigInput>(req)
            const rerank = await store.saveRerankConfig(body)
            sendJson(res, 200, { rerank })
            return
          }

          if (subPath === 'rerank/test' && method === 'POST') {
            const body = await readJsonBody<KbRerankConfigInput | undefined>(req)
            const result = await store.testRerank(body)
            sendJson(res, 200, result)
            return
          }

          if (subPath === 'models' && method === 'GET') {
            sendJson(res, 200, await getKbModelsState(ctx, store))
            return
          }

          if (subPath === 'llm-config' && method === 'POST') {
            const body = await readJsonBody<{ model?: KbLlmModelRef | null }>(req)
            const current = await store.saveLlmModelConfig(body.model ?? null)
            sendJson(res, 200, { current })
            return
          }

          if (subPath === 'ask' && method === 'POST') {
            const body = await readJsonBody<{ query: string; collectionId?: string; topK?: number }>(req)
            res.writeHead(200, {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              'connection': 'keep-alive',
            })
            const abort = new AbortController()
            req.on('close', () => { if (!res.writableEnded) abort.abort() })
            try {
              const result = await askKnowledgeBase(ctx, store, {
                query: body.query ?? '',
                collectionId: body.collectionId || undefined,
                topK: body.topK,
                signal: abort.signal,
                onHits: (hits) => {
                  if (!res.destroyed) res.write(`event: hits\ndata: ${JSON.stringify({ hits })}\n\n`)
                },
                onDelta: (delta) => {
                  if (!res.destroyed) res.write(`event: delta\ndata: ${JSON.stringify({ delta })}\n\n`)
                },
              })
              if (!res.destroyed) {
                res.write(`event: done\ndata: ${JSON.stringify({ answer: result.answer, model: result.model, hitCount: result.hits.length })}\n\n`)
              }
            } catch (err: unknown) {
              const message = err instanceof Error ? err.message : String(err)
              if (!res.destroyed) {
                res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`)
              }
            } finally {
              if (!res.writableEnded && !res.destroyed) res.end()
            }
            return
          }

          if (subPath === 'doc-detail' && method === 'GET') {
            const docId = url.searchParams.get('docId') ?? ''
            if (!docId) {
              sendJson(res, 400, { error: 'Missing docId' })
              return
            }
            const detail = await store.getDocumentDetail(docId)
            if (!detail) {
              sendJson(res, 404, { error: 'Document not found' })
              return
            }
            sendJson(res, 200, { document: detail.document, summary: detail.summary, chunks: detail.chunks })
            return
          }

          if (subPath === 'doc-summarize' && method === 'POST') {
            const body = await readJsonBody<{ docId: string; force?: boolean }>(req)
            if (!body.docId) {
              sendJson(res, 400, { error: 'Missing docId' })
              return
            }
            const result = await summarizeDocument(ctx, store, { docId: body.docId, force: body.force })
            sendJson(res, 200, result)
            return
          }

          if (subPath === 'digest' && method === 'GET') {
            const collectionId = url.searchParams.get('collectionId') ?? ''
            if (!collectionId) {
              sendJson(res, 400, { error: 'Missing collectionId' })
              return
            }
            const digest = await store.getCollectionDigest(collectionId)
            sendJson(res, 200, { digest })
            return
          }

          if (subPath === 'digest' && method === 'POST') {
            const body = await readJsonBody<{ collectionId: string; force?: boolean }>(req)
            if (!body.collectionId) {
              sendJson(res, 400, { error: 'Missing collectionId' })
              return
            }
            const result = await organizeCollectionWiki(ctx, store, { collectionId: body.collectionId, force: body.force })
            sendJson(res, 200, result)
            return
          }

          sendJson(res, 404, { error: 'Unknown nq-kb endpoint' })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
      },
    }), 'nq-kb: http api')
  })

  // Frozen per-session L1 knowledge-base directory catalog (preserves Prompt Cache).
  ctx.inject(['systemPrompt'], (promptCtx) => {
    const frozenCatalogBySession = new Map<string, string>()
    promptCtx.effect(() => promptCtx.systemPrompt.context({
      name: KB_CONTEXT_NAME,
      order: KB_CONTEXT_ORDER,
      interpolate: false,
      text: ({ agent }) => {
        if (agent === undefined) return ''
        const cached = frozenCatalogBySession.get(agent.session.id)
        if (cached !== undefined) return cached
        const cwd = ctx.get('workingDirectory')?.get(agent.session) ?? null
        const rendered = store.renderPromptCatalogSync(cwd)
        if (frozenCatalogBySession.size > 200) frozenCatalogBySession.clear()
        frozenCatalogBySession.set(agent.session.id, rendered)
        return rendered
      },
    }), 'nq-kb: prompt catalog')
  })

  // Read-only Agent tools for on-demand L2 knowledge-base retrieval.
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'kb_list',
      description: 'List mounted local document knowledge bases (and optionally list indexed files inside one knowledge base).',
      parameters: {
        collectionId: {
          type: 'string',
          description: 'Optional knowledge base id. When provided, returns the indexed files inside that knowledge base.',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            json: { type: 'string', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: value.json }],
      },
      async execute({ collectionId }, execCtx) {
        const cwd = execCtx.agent ? (ctx.get('workingDirectory')?.get(execCtx.agent.session) ?? null) : null
        if (collectionId) {
          const docs = await store.listDocuments(collectionId)
          return {
            json: JSON.stringify({
              collectionId,
              files: docs.filter(d => d.status === 'ok').slice(0, 200).map(d => ({
                docId: d.id, relPath: d.relPath, ext: d.ext, chunks: d.chunkCount,
              })),
            }),
          }
        }
        const collections = await store.listCollections(cwd)
        return {
          json: JSON.stringify({
            collections: collections.map(c => ({
              id: c.id, name: c.name, scope: c.scope, rootPath: c.rootPath,
              description: c.description, fileCount: c.fileCount, chunkCount: c.chunkCount,
            })),
          }),
        }
      },
    })), 'nq-kb: tool kb_list')

    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'kb_search',
      description:
        'Search mounted local document knowledge bases (Word, Excel, PowerPoint, PDF, Markdown, SQL, code) using offline FTS5 + optional Embedding hybrid search. '
        + 'Always cite the returned `relPath`, `heading`, and `location` when answering from knowledge base results.',
      parameters: {
        query: {
          type: 'string', required: true,
          description: 'Search keywords, technical identifier, or natural-language question.',
        },
        collectionId: {
          type: 'string',
          description: 'Optional knowledge base id to restrict search to one mounted directory.',
        },
        topK: {
          type: 'number',
          description: 'Maximum chunks to return (1..20, default 8).',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            json: { type: 'string', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: value.json }],
      },
      async execute({ query, collectionId, topK }, execCtx) {
        const cwd = execCtx.agent ? (ctx.get('workingDirectory')?.get(execCtx.agent.session) ?? null) : null
        const hits = await store.search({
          query,
          collectionId: collectionId || undefined,
          projectPath: cwd,
          topK,
        })
        return {
          json: JSON.stringify({
            query,
            count: hits.length,
            hits: hits.map(h => ({
              docId: h.docId,
              collectionName: h.collectionName,
              relPath: h.relPath,
              heading: h.heading,
              location: h.location,
              chunkIndex: h.chunkIndex,
              score: h.score,
              matchMode: h.matchMode,
              snippet: h.snippet,
            })),
          }),
        }
      },
    })), 'nq-kb: tool kb_search')

    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'kb_read',
      description: 'Read the full text of a matched knowledge base chunk and its surrounding context chunks by `docId` and `chunkIndex`.',
      parameters: {
        docId: { type: 'string', required: true, description: 'Document id returned by `kb_search` or `kb_list`.' },
        chunkIndex: { type: 'number', description: 'Zero-based chunk index to center on (default 0).' },
        window: { type: 'number', description: 'Number of neighboring chunks to include before and after (0..5, default 1).' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            json: { type: 'string', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: value.json }],
      },
      async execute({ docId, chunkIndex, window }) {
        const result = await store.readChunks(docId, chunkIndex ?? 0, window ?? 1)
        if (!result) return { json: JSON.stringify({ error: 'Document not found', docId }) }
        return { json: JSON.stringify(result) }
      },
    })), 'nq-kb: tool kb_read')
  })
}
