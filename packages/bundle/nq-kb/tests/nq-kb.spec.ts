import { existsSync } from 'node:fs'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NqKnowledgeBaseStore } from '../src/store.ts'
import { buildFtsMatchQuery, isSensitiveFilename, scrubSensitiveLines, tokenizeForFts } from '../src/tokenizer.ts'

const cleanupDirs: string[] = []
const activeStores: NqKnowledgeBaseStore[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const s of activeStores.splice(0)) s.dispose()
  for (const d of cleanupDirs.splice(0)) {
    await rm(d, { recursive: true, force: true })
  }
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  cleanupDirs.push(dir)
  return dir
}

describe('nq-kb tokenizer & sensitive screening', () => {
  it('tokenizes bilingual Chinese bigrams and technical English identifiers', () => {
    const tokens = tokenizeForFts('订单幂等性校验 OrderSettleService api/v1/pay-callback')
    expect(tokens).toContain('订单')
    expect(tokens).toContain('幂等')
    expect(tokens).toContain('ordersettleservice')
    expect(tokens).toContain('settle')
    expect(tokens).toContain('callback')
    expect(buildFtsMatchQuery('订单幂等')).toContain('"订单"')
  })

  it('screens sensitive files and credential assignments', () => {
    expect(isSensitiveFilename('.env')).toBe(true)
    expect(isSensitiveFilename('keys/server.pem')).toBe(true)
    expect(isSensitiveFilename('docs/api-guide.md')).toBe(false)
    const scrubbed = scrubSensitiveLines('正常说明\napi_key: sk-1234567890abcdef\n第二行')
    expect(scrubbed).toContain('正常说明')
    expect(scrubbed).toContain('第二行')
    expect(scrubbed).not.toContain('sk-1234567890abcdef')
  })
})

describe('NqKnowledgeBaseStore', () => {
  it('indexes Markdown and SQL files, supports FTS5 Chinese/English search, incremental sync, and safe index removal', async () => {
    const root = await makeTempDir('nq-kb-docs-')
    const dbDir = await makeTempDir('nq-kb-db-')
    await writeFile(join(root, 'payment-spec.md'), [
      '# 支付系统规范',
      '',
      '## 3.2 退款幂等校验',
      '所有退款回调必须基于 refund_request_id 进行唯一键去重，防止重复扣款或双倍退款。',
      '',
      '## 3.3 超时重试',
      '外部支付网关超时后采用指数退避重试，最多 3 次。',
    ].join('\n'), 'utf8')
    await writeFile(join(root, 'schema.sql'), 'CREATE TABLE order_settle_log (id BIGINT PRIMARY KEY, refund_request_id VARCHAR(64));', 'utf8')
    await writeFile(join(root, '.env'), 'API_KEY=sk-should-never-be-indexed-123456', 'utf8')

    const store = new NqKnowledgeBaseStore({ dbPath: join(dbDir, 'kb.sqlite') })
    activeStores.push(store)

    const col = await store.addCollection({
      name: '支付研发规范',
      rootPath: root,
      scope: 'global',
      description: '支付接口与数据库规范',
      autoWatch: false,
    })

    const sync1 = await store.syncCollection(col.id)
    expect(sync1.phase).toBe('done')
    expect(sync1.added).toBe(2)
    expect(sync1.errors).toBe(0)

    // Unchanged files are skipped on second sync
    const sync2 = await store.syncCollection(col.id)
    expect(sync2.added).toBe(0)
    expect(sync2.skipped).toBe(2)

    // Chinese & technical English search
    const zhHits = await store.search({ query: '退款幂等' })
    expect(zhHits.length).toBeGreaterThan(0)
    expect(zhHits[0]!.relPath).toBe('payment-spec.md')
    expect(zhHits[0]!.heading).toContain('退款幂等校验')
    expect(zhHits[0]!.matchMode).toBe('lexical')

    const sqlHits = await store.search({ query: 'order_settle_log' })
    expect(sqlHits.length).toBe(1)
    expect(sqlHits[0]!.relPath).toBe('schema.sql')

    // Read chunk window
    const readRes = await store.readChunks(zhHits[0]!.docId, zhHits[0]!.chunkIndex, 1)
    expect(readRes).not.toBeNull()
    expect(readRes!.chunks.length).toBeGreaterThanOrEqual(1)

    // L1 prompt catalog renders cleanly
    const catalog = await store.renderPromptCatalog(null)
    expect(catalog).toContain('支付研发规范')
    expect(catalog).toContain('kb_search')

    // Deleting a file on disk cleans up its index on sync
    await unlink(join(root, 'schema.sql'))
    const sync3 = await store.syncCollection(col.id)
    expect(sync3.removed).toBe(1)
    expect((await store.search({ query: 'order_settle_log' })).length).toBe(0)

    // Removing the KB deletes ONLY index data, NEVER original files
    expect(await store.removeCollection(col.id)).toBe(true)
    expect(existsSync(join(root, 'payment-spec.md'))).toBe(true)
  })

  it('auto-watches mounted directory and incrementally indexes newly created files', async () => {
    const root = await makeTempDir('nq-kb-watch-')
    const dbDir = await makeTempDir('nq-kb-watch-db-')
    await writeFile(join(root, 'init.md'), '# 初始化\n初始文档内容。', 'utf8')

    const store = new NqKnowledgeBaseStore({ dbPath: join(dbDir, 'kb.sqlite'), watchDebounceMs: 120 })
    activeStores.push(store)

    const col = await store.addCollection({
      name: '监听测试库',
      rootPath: root,
      autoWatch: true,
    })
    await store.syncCollection(col.id)
    expect(col.watching).toBe(true)

    // Create a new file while watcher is active
    await writeFile(join(root, 'deploy-sop.md'), '# 发布巡检手册\n上线前必须验证灰度集群健康检查接口。', 'utf8')

    // Wait up to 3s for debounced fs.watch auto-sync to index the new file
    let found = false
    for (let i = 0; i < 30; i++) {
      const hits = await store.search({ query: '灰度集群健康检查' })
      if (hits.some(h => h.relPath === 'deploy-sop.md')) {
        found = true
        break
      }
      await new Promise(r => setTimeout(r, 100))
    }
    expect(found).toBe(true)
  })

  it('supports optional Embedding RRF hybrid search and falls back to FTS5 if endpoint fails', async () => {
    const root = await makeTempDir('nq-kb-embed-')
    const dbDir = await makeTempDir('nq-kb-embed-db-')
    await writeFile(join(root, 'idempotency.md'), '# 交易幂等性校验方案\n通过分布式锁与唯一请求号保证交易不重复执行。', 'utf8')
    await writeFile(join(root, 'cache.md'), '# 缓存策略\n热点商品采用多级缓存架构。', 'utf8')

    const store = new NqKnowledgeBaseStore({ dbPath: join(dbDir, 'kb.sqlite') })
    activeStores.push(store)

    // Mock OpenAI-compatible /embeddings endpoint
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[] }
      const data = body.input.map((text, index) => {
        const isPay = text.includes('幂等') || text.includes('重复付钱')
        const vec = isPay ? [0.95, 0.05, 0.0] : [0.05, 0.95, 0.0]
        return { index, embedding: vec }
      })
      return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } })
    })

    await store.saveEmbeddingConfig({
      enabled: true,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'bge-m3',
      apiKey: '',
    })

    const col = await store.addCollection({ name: '架构库', rootPath: root, autoWatch: false })
    await store.syncCollection(col.id)
    expect(fetchMock).toHaveBeenCalled()

    // Semantic query with zero overlapping characters hits idempotency.md via hybrid RRF!
    const hybridHits = await store.search({ query: '怎么防止用户重复付钱' })
    expect(hybridHits.length).toBeGreaterThan(0)
    expect(hybridHits[0]!.relPath).toBe('idempotency.md')
    expect(hybridHits[0]!.matchMode).toBe('hybrid')

    // Graceful offline fallback when embedding endpoint is unreachable
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    const fallbackHits = await store.search({ query: '多级缓存' })
    expect(fallbackHits.length).toBe(1)
    expect(fallbackHits[0]!.relPath).toBe('cache.md')
    expect(fallbackHits[0]!.matchMode).toBe('lexical')
  })

  it('supports optional Reranker (/rerank) second-stage reordering with graceful fallback', async () => {
    const root = await makeTempDir('nq-kb-rerank-')
    const dbDir = await makeTempDir('nq-kb-rerank-db-')
    await writeFile(join(root, 'a-general.md'), '# 订单系统概览\n订单系统包含下单、支付与回调处理模块。', 'utf8')
    await writeFile(join(root, 'b-callback.md'), '# 订单支付回调验签细节\n支付回调处理必须校验 RSA 签名并核对订单金额。', 'utf8')

    const store = new NqKnowledgeBaseStore({ dbPath: join(dbDir, 'kb.sqlite') })
    activeStores.push(store)

    const col = await store.addCollection({ name: '重排测试库', rootPath: root, autoWatch: false })
    await store.syncCollection(col.id)

    await store.saveRerankConfig({
      enabled: true,
      baseUrl: 'http://127.0.0.1:8000/v1',
      model: 'bgereranker_v2',
      apiKey: 'secret-key',
    })

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { documents: string[] }
      const results = body.documents.map((doc, index) => ({
        index,
        relevance_score: doc.includes('RSA 签名') ? 0.98 : 0.21,
      }))
      return new Response(JSON.stringify({ results }), { status: 200, headers: { 'content-type': 'application/json' } })
    })

    const rerankedHits = await store.search({ query: '订单支付回调' })
    expect(fetchMock).toHaveBeenCalled()
    expect(rerankedHits.length).toBe(2)
    expect(rerankedHits[0]!.relPath).toBe('b-callback.md')
    expect(rerankedHits[0]!.matchMode).toBe('reranked')
    expect(rerankedHits[0]!.score).toBe(0.98)

    // Graceful fallback if rerank service goes offline
    fetchMock.mockRejectedValueOnce(new Error('ETIMEDOUT'))
    const fallbackHits = await store.search({ query: '订单支付回调' })
    expect(fallbackHits.length).toBe(2)
    expect(fallbackHits[0]!.matchMode).toBe('lexical')
  })

  it('removes indexed documents and vectorized collections cleanly without touching original files on disk', async () => {
    const root = await makeTempDir('nq-kb-unlink-')
    const dbDir = await makeTempDir('nq-kb-unlink-db-')
    const docA = join(root, 'a.md')
    const docB = join(root, 'b.md')
    await writeFile(docA, '# 文件 A\n核心接口与架构说明。', 'utf8')
    await writeFile(docB, '# 文件 B\n部署手册与监控告警。', 'utf8')

    const store = new NqKnowledgeBaseStore({ dbPath: join(dbDir, 'kb.sqlite') })
    activeStores.push(store)

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[] }
      return new Response(
        JSON.stringify({ data: body.input.map((_t, index) => ({ index, embedding: [0.5, 0.5, 0.0] })) }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    await store.saveEmbeddingConfig({
      enabled: true,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'bge-m3',
      apiKey: '',
    })

    const col = await store.addCollection({ name: '仓库知识库', rootPath: root, autoWatch: false })
    await store.syncCollection(col.id)
    const docs = await store.listDocuments(col.id)
    expect(docs).toHaveLength(2)

    // Remove single document from index only
    const removedDoc = await store.removeDocument(col.id, docs[0]!.id)
    expect(removedDoc).toBe(true)
    expect(await store.listDocuments(col.id)).toHaveLength(1)

    // Remove entire vectorized collection — clears all SQLite tables, never touches repo files
    const removedCol = await store.removeCollection(col.id)
    expect(removedCol).toBe(true)
    expect((await store.getState()).collections).toHaveLength(0)
    expect(await store.listDocuments(col.id)).toHaveLength(0)
    expect(await store.search({ query: '架构说明' })).toHaveLength(0)

    // Original files on disk remain completely intact
    const { readFile } = await import('node:fs/promises')
    expect(await readFile(docA, 'utf8')).toContain('核心接口与架构说明')
    expect(await readFile(docB, 'utf8')).toContain('部署手册与监控告警')
  })
})
