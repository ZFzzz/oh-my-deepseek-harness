import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { NqKnowledgeBaseStore } from '../src/store.ts'
import { askKnowledgeBase, organizeCollectionWiki, summarizeDocument } from '../src/intelligence.ts'

describe('nq-kb LLM intelligence (RAG Q&A, doc summary, collection Wiki digest)', () => {
  const dirs: string[] = []
  const stores: NqKnowledgeBaseStore[] = []

  afterEach(async () => {
    for (const s of stores.splice(0)) s.dispose()
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
  })

  async function setup(streamReply: (prompt: string) => string) {
    const dir = await mkdtemp(join(tmpdir(), 'nq-kb-ai-'))
    dirs.push(dir)
    const docsDir = join(dir, 'docs')
    await writeFile(join(dir, 'placeholder'), '')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(docsDir, { recursive: true })
    await writeFile(
      join(docsDir, 'order-api.md'),
      '# 订单接口规范\n\n创建订单调用 `POST /api/v2/orders`，必须传入幂等键 `Idempotency-Key`，超时时间 5 秒。\n',
      'utf8',
    )

    const store = new NqKnowledgeBaseStore({ dbPath: join(dir, 'kb.sqlite') })
    stores.push(store)
    const col = await store.addCollection({ name: '订单规范', rootPath: docsDir, autoWatch: false })
    await store.syncCollection(col.id)

    const ctx = new Context()
    let calls = 0
    ctx.provide('agentDefaultModel' as never, {
      defaultSelection: () => ({ provider: 'mock-provider', model: 'mock-flash' }),
    } as never)
    ctx.provide('llm' as never, {
      listProviders: () => [{ id: 'mock-provider', name: 'Mock' }],
      listModels: async () => [{ id: 'mock-flash', name: 'Mock Flash' }],
      async *stream(opts: { messages: readonly { content: readonly { text: string }[] }[] }) {
        calls += 1
        const text = streamReply(opts.messages[0]?.content[0]?.text ?? '')
        yield { type: 'text-delta', text: text.slice(0, 12) }
        yield { type: 'text-delta', text: text.slice(12) }
      },
    } as never)

    return { ctx, store, col, getCalls: () => calls }
  }

  it('streams grounded RAG Q&A with evidence hits and citations', async () => {
    const { ctx, store, col } = await setup(() => '创建订单需调用 POST /api/v2/orders 并传入 Idempotency-Key [1]。')
    const deltas: string[] = []
    let hitCount = 0
    const res = await askKnowledgeBase(ctx, store, {
      query: '创建订单接口和幂等键要求',
      collectionId: col.id,
      onHits: hits => { hitCount = hits.length },
      onDelta: d => { deltas.push(d) },
    })
    expect(hitCount).toBeGreaterThan(0)
    expect(res.model).toBe('mock-provider/mock-flash')
    expect(deltas.join('')).toBe(res.answer)
    expect(res.answer).toContain('Idempotency-Key')
    expect(res.answer).toContain('[1]')
  })

  it('generates and caches per-document summary and collection Wiki digest', async () => {
    const { ctx, store, col, getCalls } = await setup((prompt) => {
      if (prompt.includes('文档路径：')) {
        return JSON.stringify({
          summary: '定义订单创建接口与幂等键要求。',
          keyPoints: ['接口为 POST /api/v2/orders', '必须携带 Idempotency-Key'],
          tags: ['订单', 'API', '幂等'],
        })
      }
      return '## 1. 知识库定位与覆盖范围\n覆盖订单核心接口规范与幂等约定。\n\n## 2. 主题分类与文档导航地图\n- order-api.md：订单创建接口说明'
    })

    const docs = await store.listDocuments(col.id)
    expect(docs).toHaveLength(1)

    const firstSum = await summarizeDocument(ctx, store, { docId: docs[0]!.id })
    expect(firstSum.cached).toBe(false)
    expect(firstSum.summary.tags).toEqual(['订单', 'API', '幂等'])
    expect(getCalls()).toBe(1)

    // Second call hits SQLite cache without invoking LLM again!
    const secondSum = await summarizeDocument(ctx, store, { docId: docs[0]!.id })
    expect(secondSum.cached).toBe(true)
    expect(getCalls()).toBe(1)

    const firstDigest = await organizeCollectionWiki(ctx, store, { collectionId: col.id })
    expect(firstDigest.cached).toBe(false)
    expect(firstDigest.digest.overviewMarkdown).toContain('订单核心接口规范')
    expect(getCalls()).toBe(2)

    const secondDigest = await organizeCollectionWiki(ctx, store, { collectionId: col.id })
    expect(secondDigest.cached).toBe(true)
    expect(getCalls()).toBe(2)
  })
})
