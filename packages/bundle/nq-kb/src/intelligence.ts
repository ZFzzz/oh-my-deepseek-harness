/**
 * LLM-powered intelligence layer for the Nous·Quest local Knowledge Base:
 * 1. Grounded RAG Q&A (`askKnowledgeBase`) with streaming output & `[n]` citations.
 * 2. Cached per-document AI summary, key points, and tags (`summarizeDocument`).
 * 3. Collection-wide AI Wiki organization & quality check (`organizeCollectionWiki`).
 */

import type { Context } from '@deepseek-ai/cordis'
import type { NqKnowledgeBaseStore } from './store.ts'
import type {
  KbAvailableModelOption,
  KbCollectionDigest,
  KbDocSummary,
  KbLlmModelRef,
  KbSearchHit,
} from './types.ts'

interface LlmStreamChunkLike {
  readonly type: string
  readonly text?: string
  readonly error?: { readonly message?: string }
}

interface LlmServiceLike {
  listProviders?(): readonly { readonly id: string; readonly name?: string }[]
  listModels?(provider: string): Promise<readonly { readonly id: string; readonly name?: string }[]>
  stream(options: {
    readonly provider: string
    readonly model: string
    readonly system?: string
    readonly maxTokens?: number
    readonly signal?: AbortSignal
    readonly messages: readonly {
      readonly role: 'user' | 'assistant'
      readonly content: readonly { readonly type: 'text'; readonly text: string }[]
    }[]
  }): AsyncIterable<LlmStreamChunkLike>
}

interface DefaultModelLike {
  defaultSelection?(): { readonly provider: string; readonly model: string } | undefined
}

async function listAvailableModels(ctx: Context): Promise<{
  readonly defaultModel: KbLlmModelRef | null
  readonly available: readonly KbAvailableModelOption[]
}> {
  const defaultSel = (ctx.get('agentDefaultModel') as DefaultModelLike | undefined)?.defaultSelection?.()
  const defaultModel = defaultSel ? { provider: defaultSel.provider, model: defaultSel.model } : null
  const llm = ctx.get('llm') as LlmServiceLike | undefined
  if (!llm?.listProviders || !llm.listModels) return { defaultModel, available: [] }

  const providers = llm.listProviders()
  const available: KbAvailableModelOption[] = []
  for (const provider of providers) {
    try {
      const models = await llm.listModels(provider.id)
      for (const m of models) {
        available.push({
          provider: provider.id,
          providerName: provider.name || provider.id,
          model: m.id,
          label: `${provider.name || provider.id} / ${m.name || m.id}`,
        })
      }
    } catch {
      // Skip providers whose model listing fails.
    }
  }
  return { defaultModel, available }
}

export async function getKbModelsState(ctx: Context, store: NqKnowledgeBaseStore): Promise<{
  readonly current: KbLlmModelRef | null
  readonly defaultModel: KbLlmModelRef | null
  readonly available: readonly KbAvailableModelOption[]
}> {
  const [current, listed] = await Promise.all([
    store.getLlmModelConfig(),
    listAvailableModels(ctx),
  ])
  return { current, ...listed }
}

export async function resolveKbModel(ctx: Context, store: NqKnowledgeBaseStore): Promise<{
  readonly llm: LlmServiceLike
  readonly selection: KbLlmModelRef
}> {
  const llm = ctx.get('llm') as LlmServiceLike | undefined
  if (!llm?.stream) {
    throw new Error('当前环境未加载大模型服务，请先在「设置 → 模型」中配置模型供应商。')
  }
  const saved = await store.getLlmModelConfig()
  if (saved) return { llm, selection: saved }
  const defaultSel = (ctx.get('agentDefaultModel') as DefaultModelLike | undefined)?.defaultSelection?.()
  if (defaultSel) return { llm, selection: { provider: defaultSel.provider, model: defaultSel.model } }
  const listed = await listAvailableModels(ctx)
  if (listed.available.length > 0) {
    const first = listed.available[0]!
    return { llm, selection: { provider: first.provider, model: first.model } }
  }
  throw new Error('尚未配置可用大模型。请先在「设置 → 模型」添加至少一个模型后，即可使用知识库 AI 问答与智能规整。')
}

async function runLlmStream(
  llm: LlmServiceLike,
  selection: KbLlmModelRef,
  system: string,
  userPrompt: string,
  maxTokens: number,
  signal?: AbortSignal,
  onDelta?: (chunk: string) => void,
): Promise<string> {
  let out = ''
  for await (const chunk of llm.stream({
    provider: selection.provider,
    model: selection.model,
    system,
    maxTokens,
    ...(signal === undefined ? {} : { signal }),
    messages: [{ role: 'user', content: [{ type: 'text', text: userPrompt }] }],
  })) {
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string' && chunk.text.length > 0) {
      out += chunk.text
      onDelta?.(chunk.text)
    } else if (chunk.type === 'error') {
      throw new Error(chunk.error?.message || '大模型调用失败')
    }
  }
  return out.trim()
}

/**
 * Grounded RAG Q&A over local knowledge base hits with streaming deltas and `[1]` citations.
 */
export async function askKnowledgeBase(
  ctx: Context,
  store: NqKnowledgeBaseStore,
  input: {
    readonly query: string
    readonly collectionId?: string | undefined
    readonly topK?: number | undefined
    readonly signal?: AbortSignal | undefined
    readonly onHits?: (hits: readonly KbSearchHit[]) => void
    readonly onDelta?: (delta: string) => void
  },
): Promise<{
  readonly answer: string
  readonly model: string
  readonly hits: readonly KbSearchHit[]
}> {
  const query = input.query.trim()
  if (!query) throw new Error('请输入要查询的问题')

  const hits = await store.search({
    query,
    collectionId: input.collectionId || undefined,
    topK: input.topK ?? 8,
  })
  input.onHits?.(hits)

  if (hits.length === 0) {
    const emptyMsg = '在当前知识库中未检索到与该问题直接相关的文档片段。建议换用更具体的关键词，或确认相关文件已完成同步。'
    input.onDelta?.(emptyMsg)
    return { answer: emptyMsg, model: 'none', hits: [] }
  }

  const { llm, selection } = await resolveKbModel(ctx, store)
  const evidenceBlocks = hits.map((hit, idx) => {
    const body = hit.content.slice(0, 2200)
    return `[${idx + 1}] 文件: ${hit.relPath} | 位置: ${hit.location}${hit.heading ? ` | 标题: ${hit.heading}` : ''}\n${body}`
  }).join('\n\n---\n\n')

  const system = [
    '你是 Nous·Quest 本地知识库智能问答助手。',
    '请严格基于下方提供的知识库检索片段回答用户问题：',
    '1. 先给出清晰、结构化的直接结论，再用分点说明关键细节、步骤、接口或注意事项；',
    '2. 在引用具体事实的句尾标注来源编号，例如 [1]、[2]；',
    '3. 如果文档片段信息不足或未提及某部分内容，必须明确说明“当前检索文档未提及”，绝不臆测编造；',
    '4. 默认使用简洁专业的简体中文输出，保留代码、接口名、字段名原文。',
  ].join('\n')

  const userPrompt = `用户问题：\n${query}\n\n知识库检索证据：\n${evidenceBlocks}`
  const answer = await runLlmStream(llm, selection, system, userPrompt, 2048, input.signal, input.onDelta)
  return {
    answer: answer || '模型未返回有效回答。',
    model: `${selection.provider}/${selection.model}`,
    hits,
  }
}

function parseDocSummaryJson(raw: string): { summary: string; keyPoints: string[]; tags: string[] } {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '').trim()
  try {
    const parsed = JSON.parse(stripped) as { summary?: unknown; keyPoints?: unknown; tags?: unknown }
    const summary = typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : stripped.slice(0, 400)
    const keyPoints = Array.isArray(parsed.keyPoints)
      ? parsed.keyPoints.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x => x.trim()).slice(0, 8)
      : []
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x => x.trim()).slice(0, 8)
      : []
    return { summary, keyPoints, tags }
  } catch {
    return {
      summary: stripped.slice(0, 500) || '已生成文档摘要。',
      keyPoints: [],
      tags: [],
    }
  }
}

/**
 * Generate (or return cached) structured AI summary, key points, and tags for a single indexed document.
 */
export async function summarizeDocument(
  ctx: Context,
  store: NqKnowledgeBaseStore,
  input: {
    readonly docId: string
    readonly force?: boolean | undefined
    readonly signal?: AbortSignal | undefined
  },
): Promise<{ readonly summary: KbDocSummary; readonly cached: boolean }> {
  const detail = await store.getDocumentDetail(input.docId, 32)
  if (!detail) throw new Error('未找到对应的知识库文档')
  if (!input.force && detail.summary) {
    return { summary: detail.summary, cached: true }
  }

  const { llm, selection } = await resolveKbModel(ctx, store)
  let body = ''
  for (const chunk of detail.chunks) {
    const piece = `[${chunk.location}${chunk.heading ? ` · ${chunk.heading}` : ''}]\n${chunk.content}\n\n`
    if (body.length + piece.length > 16_000) {
      body += piece.slice(0, Math.max(0, 16_000 - body.length))
      break
    }
    body += piece
  }
  if (!body.trim()) {
    throw new Error('该文档暂无可分析的文本切片')
  }

  const system = [
    '你是技术与业务文档知识整理助手。',
    '请分析给定文档内容，并只输出一个合法 JSON 对象（不要包含 Markdown 代码块之外的多余解释）：',
    '{"summary":"2~3句话精准概括文档主题与核心结论","keyPoints":["核心要点1","核心要点2","...（最多6条）"],"tags":["关键词/模块/技术标签（最多6个）"]}',
  ].join('\n')

  const raw = await runLlmStream(
    llm,
    selection,
    system,
    `文档路径：${detail.document.relPath}\n\n文档内容：\n${body}`,
    1200,
    input.signal,
  )
  const parsed = parseDocSummaryJson(raw)
  const saved = await store.saveDocumentSummary({
    docId: detail.document.id,
    contentHash: detail.contentHash,
    summary: parsed.summary,
    keyPoints: parsed.keyPoints,
    tags: parsed.tags,
    model: `${selection.provider}/${selection.model}`,
    updatedAt: Date.now(),
  })
  return { summary: saved, cached: false }
}

/**
 * Organize an entire knowledge base collection into a structured Markdown Wiki overview + quality check.
 */
export async function organizeCollectionWiki(
  ctx: Context,
  store: NqKnowledgeBaseStore,
  input: {
    readonly collectionId: string
    readonly force?: boolean | undefined
    readonly signal?: AbortSignal | undefined
  },
): Promise<{ readonly digest: KbCollectionDigest; readonly cached: boolean }> {
  const { collection, sourceDigest, documents } = await store.getCollectionDigestInputs(input.collectionId)
  if (!collection) throw new Error('未找到对应的知识库')
  if (documents.length === 0) throw new Error('该知识库尚未索引有效文档，请先点击「立即同步」。')

  const existing = await store.getCollectionDigest(collection.id)
  if (!input.force && existing && existing.sourceDigest === sourceDigest) {
    return { digest: existing, cached: true }
  }

  const { llm, selection } = await resolveKbModel(ctx, store)
  let catalogText = ''
  for (const doc of documents) {
    const entry = `- **${doc.relPath}** (${doc.chunkCount} 切片)\n  ${doc.preview.replace(/\s+/gu, ' ').slice(0, 320)}\n`
    if (catalogText.length + entry.length > 24_000) break
    catalogText += entry
  }

  const system = [
    '你是资深知识管理与技术架构专家。',
    '请根据该知识库下的文档清单与内容摘要，生成一份清晰、可落地的「知识库总览与规整说明」（简体中文 Markdown），严格包含以下 4 个章节：',
    '## 1. 知识库定位与覆盖范围（2-4句总览）',
    '## 2. 主题分类与文档导航地图（按主题归类文档路径并附一句话说明）',
    '## 3. 核心规范、关键结论与高频术语（提炼跨文档的关键约定、接口或业务规则）',
    '## 4. 文档规整建议（指出可能重复、过时、命名混乱或缺失补充说明的地方，若整体良好则如实说明）',
    '禁止编造未出现的文件名或内容。',
  ].join('\n')

  const userPrompt = `知识库名称：${collection.name}\n目录路径：${collection.rootPath}\n文档总数：${documents.length}\n\n文档摘要清单：\n${catalogText}`
  const overviewMarkdown = await runLlmStream(llm, selection, system, userPrompt, 2600, input.signal)
  const digest = await store.saveCollectionDigest({
    collectionId: collection.id,
    sourceDigest,
    overviewMarkdown: overviewMarkdown || '未能生成知识库总览。',
    docCount: documents.length,
    model: `${selection.provider}/${selection.model}`,
    updatedAt: Date.now(),
  })

  // If collection has no manual description yet, populate a concise 1-line summary so main chat Agent knows its purpose!
  if (!collection.description.trim()) {
    const firstLine = overviewMarkdown
      .split('\n')
      .map(line => line.trim())
      .find(line => line.length > 8 && !line.startsWith('#') && !line.startsWith('-') && !line.startsWith('*'))
    if (firstLine) {
      await store.updateCollection(collection.id, { description: firstLine.slice(0, 140) }).catch(() => undefined)
    }
  }

  return { digest, cached: false }
}
