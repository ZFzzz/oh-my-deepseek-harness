/**
 * Bridge per-message Like/Dislike feedback events into NQ durable memory.
 *
 * - Dislike (negative) writes a high-priority correction memory (importance 5;
 *   pinned cross-project when the user provides an explicit note, otherwise
 *   scoped to the current project or pinned when no project directory exists).
 * - Like (positive) writes a preference/best-practice memory (importance 4;
 *   pinned cross-project when the user provides an explicit note, otherwise
 *   scoped to the current project or pinned when no project directory exists).
 * - Updating feedback on the same message overwrites the same deterministic
 *   memory record in place instead of creating duplicates.
 * - Retracting feedback (`feedback/message-delete`) forgets that record.
 *
 * @module @deepseek-ai/dsh-nq-memory/feedback-bridge
 */

import { createHash } from 'node:crypto'
import type { MemoryIdentity, SaveMemoryInput } from './types.ts'

/** Minimal structural shape of a `feedback/message-put` item payload. */
export interface FeedbackPutItem {
  readonly messageId: string
  readonly rating: 'positive' | 'negative'
  readonly note?: string | undefined
  readonly category?: string | undefined
}

/** Parsed feedback mutation derived from a session event. */
export type ParsedFeedbackMutation =
  | {
    readonly kind: 'put'
    readonly sessionId: string
    readonly item: FeedbackPutItem
    readonly seq?: number | undefined
  }
  | {
    readonly kind: 'delete'
    readonly sessionId: string
    readonly messageId: string
  }

/** Structural shape of a cold `feedback/committed` inspection payload. */
export interface FeedbackCommittedInspection {
  readonly meta: {
    readonly id: string
    readonly cwd?: string | undefined
  }
  readonly inheritedEventCount: number
  readonly events: readonly unknown[]
}

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  'task-result': '任务结果',
  'instruction-following': '指令理解与遵循',
  'product-interaction': '产品功能与交互',
  'service-stability': '稳定性和速度',
  'resource-cost': '资源使用与费用',
  'security-privacy-permission': '安全隐私与权限',
  'other': '其他',
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function extractTextBlocks(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (isObject(block) && block['type'] === 'text' && typeof block['text'] === 'string') {
      parts.push(block['text'])
    }
  }
  return parts.join('\n').trim()
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

function truncateText(text: string, maxChars: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed
  return `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

/**
 * Stable deterministic memory record id for one `(sessionId, messageId)` feedback item.
 * Keeps edits idempotent and lets retractions remove the exact record.
 */
export function feedbackMemoryId(sessionId: string, messageId: string): string {
  const digest = createHash('sha256').update(`${sessionId}\u0000${messageId}`).digest('hex').slice(0, 24)
  return `mem_fb_${digest}`
}

/** Parse a raw SessionEvent if it is a canonical message feedback mutation. */
export function parseFeedbackEvent(event: unknown): ParsedFeedbackMutation | null {
  if (!isObject(event) || typeof event['type'] !== 'string' || !isObject(event['data'])) return null
  const data = event['data']
  const seq = typeof event['seq'] === 'number' && Number.isInteger(event['seq']) && event['seq'] >= 0
    ? event['seq'] : undefined
  if (event['type'] === 'feedback/message-put') {
    const sessionId = data['sessionId']
    const item = data['item']
    if (typeof sessionId !== 'string' || !sessionId || !isObject(item)) return null
    const messageId = item['messageId']
    const rating = item['rating']
    if (typeof messageId !== 'string' || !messageId) return null
    if (rating !== 'positive' && rating !== 'negative') return null
    const note = typeof item['note'] === 'string' && item['note'].trim().length > 0 ? item['note'].trim() : undefined
    const category = typeof item['category'] === 'string' && item['category'].trim().length > 0
      ? item['category'].trim() : undefined
    return {
      kind: 'put',
      sessionId,
      item: { messageId, rating, ...(note === undefined ? {} : { note }), ...(category === undefined ? {} : { category }) },
      ...(seq === undefined ? {} : { seq }),
    }
  }
  if (event['type'] === 'feedback/message-delete') {
    const sessionId = data['sessionId']
    const messageId = data['messageId']
    if (typeof sessionId !== 'string' || !sessionId || typeof messageId !== 'string' || !messageId) return null
    return { kind: 'delete', sessionId, messageId }
  }
  return null
}

/** Locate the rated assistant message and its preceding user question in a session log. */
export function extractFeedbackTurnContext(
  events: readonly unknown[],
  messageId: string,
): { readonly userText: string; readonly assistantText: string; readonly sourceSeq?: number | undefined } {
  let targetIndex = -1
  let assistantText = ''
  let sourceSeq: number | undefined
  for (let i = 0; i < events.length; i++) {
    const event = events[i]
    if (!isObject(event) || event['type'] !== 'assistant/message' || !isObject(event['data'])) continue
    const message = event['data']['message']
    if (!isObject(message) || message['id'] !== messageId) continue
    targetIndex = i
    assistantText = extractTextBlocks(message['content'])
    if (typeof event['seq'] === 'number' && Number.isInteger(event['seq']) && event['seq'] >= 0) {
      sourceSeq = event['seq']
    }
    break
  }
  let userText = ''
  if (targetIndex > 0) {
    for (let i = targetIndex - 1; i >= 0; i--) {
      const event = events[i]
      if (!isObject(event) || event['type'] !== 'user/message' || !isObject(event['data'])) continue
      const source = event['data']['source']
      if (!isObject(source) || source['kind'] !== 'user') continue
      const text = extractTextBlocks(event['data']['content'])
      if (text.length > 0) {
        userText = text
        break
      }
    }
  }
  return { userText, assistantText, ...(sourceSeq === undefined ? {} : { sourceSeq }) }
}

/** Build the durable {@link SaveMemoryInput} representing one Like/Dislike submission. */
export function buildFeedbackMemoryInput(params: {
  readonly identity: MemoryIdentity
  readonly item: FeedbackPutItem
  readonly userText: string
  readonly assistantText: string
  readonly sourceSeq?: number | undefined
}): SaveMemoryInput {
  const { identity, item, userText, assistantText, sourceSeq } = params
  const isDislike = item.rating === 'negative'
  const note = item.note?.trim() ?? ''
  const category = item.category?.trim() ?? ''
  const categoryLabel = category ? (CATEGORY_LABELS[category] ?? category) : ''

  // Explicit user notes express a durable preference/correction that should apply
  // across sessions; bare clicks without notes stay scoped to the current project
  // (or pinned only when the session has no project directory).
  const pinned = note.length > 0 || identity.projectKey === undefined

  const titleBasis = collapseWhitespace(note || userText || assistantText || (isDislike ? '回答不符合预期' : '高质量回答'))
  const titlePrefix = isDislike
    ? (note.length > 0 ? '纠偏偏好：' : categoryLabel ? `避坑反馈（${categoryLabel}）：` : '避坑反馈：')
    : (note.length > 0 ? '认可偏好：' : categoryLabel ? `认可回答（${categoryLabel}）：` : '认可回答：')
  const title = truncateText(`${titlePrefix}${titleBasis}`, 160)

  const lines: string[] = []
  const header = isDislike
    ? (categoryLabel ? `【用户点踩纠偏 · ${categoryLabel}】` : '【用户点踩纠偏】')
    : (categoryLabel ? `【用户点赞认可 · ${categoryLabel}】` : '【用户点赞认可】')
  lines.push(header)
  if (note.length > 0) {
    lines.push(`${isDislike ? '用户纠偏要求' : '用户认可要点'}：${truncateText(note, 1_200)}`)
  } else {
    lines.push(isDislike
      ? '用户对该条回答点踩，后续处理类似问题时应避免此类回答方式或错误。'
      : '用户对该条回答点赞，后续处理类似问题时可延续此类回答结构与深度。')
  }
  if (userText.length > 0) {
    lines.push(`对应提问摘要：${truncateText(collapseWhitespace(userText), 400)}`)
  }
  if (assistantText.length > 0) {
    lines.push(`${isDislike ? '原回答摘要（应避免）' : '认可回答摘要'}：${truncateText(collapseWhitespace(assistantText), 600)}`)
  }

  const tags: string[] = isDislike
    ? ['correction', 'feedback', 'disliked']
    : ['preference', 'feedback', 'liked']
  if (category && /^[a-z0-9-]+$/iu.test(category)) {
    tags.push(category.toLowerCase())
  }

  return {
    ...identity,
    id: feedbackMemoryId(identity.sessionId, item.messageId),
    layer: 'long',
    importance: isDislike ? 5 : 4,
    pinned,
    assignment: {
      pinned,
      ...(pinned ? {} : { projectKey: identity.projectKey }),
    },
    title,
    content: truncateText(lines.join('\n'), 3_800),
    tags,
    confidence: note.length > 0 ? 1 : 0.85,
    extractor: isDislike ? 'message_feedback_dislike' : 'message_feedback_like',
    ...(sourceSeq === undefined ? {} : { sourceSeqFrom: sourceSeq, sourceSeqTo: sourceSeq }),
  }
}
