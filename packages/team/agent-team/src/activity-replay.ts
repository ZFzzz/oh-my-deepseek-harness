/** Browser-safe replay of committed team-room activity. */
import { z } from 'zod'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { TeamActivityItem, TeamActivityProjection } from './types.ts'

const MAX_ITEMS = 60
const MAX_TEXT = 1_200
const senderId = z.string().min(1).transform(value => brandString<SessionId>(value))
const activitySourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent-message'), senderSessionId: senderId }),
  z.object({ kind: z.literal('subagent-settled'), senderSessionId: senderId }),
  z.object({ kind: z.literal('team-message'), senderId }),
])
const wireContentSchema = z.array(z.unknown())
const userMessageWireSchema = z.object({ source: z.unknown(), content: wireContentSchema }).passthrough()
const assistantMessageWireSchema = z.object({ message: z.object({ content: wireContentSchema }).passthrough() }).passthrough()
const toolCallWireSchema = z.object({ name: z.string(), callId: z.string().min(1) }).passthrough()
const toolResultWireSchema = z.object({ message: z.object({ toolCallId: z.string(), isError: z.boolean().optional() }).passthrough() }).passthrough()

/** Checkpoint value with a fork's inherited prefix excluded from activity. */
export interface TeamActivityState {
  readonly inheritedEventCount: number
  readonly view: TeamActivityProjection
}

function textOf(content: readonly ContentBlock[]): string {
  return content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim().slice(0, MAX_TEXT)
}

function textOfWire(content: readonly unknown[]): string {
  return content.flatMap(block => {
    if (typeof block !== 'object' || block === null || Array.isArray(block)) return []
    const row = block as Record<string, unknown>
    return row.type === 'text' && typeof row.text === 'string' ? [row.text] : []
  }).join('\n').trim().slice(0, MAX_TEXT)
}

function append(state: TeamActivityState, item: TeamActivityItem, limit: number): TeamActivityState {
  const items = [...state.view.items, item]
  const removed = Math.max(0, items.length - limit)
  return { ...state, view: { items: items.slice(removed), dropped: state.view.dropped + removed } }
}

/** Fold one committed event into bounded room activity.
 * @param state - Previously folded activity and inherited prefix.
 * @param event - Committed Session event to inspect.
 * @param limit - Maximum excerpts retained in the result.
 * @returns Updated activity, preserving the previous reference for unrelated events.
 */
export function applyTeamActivity(state: TeamActivityState, event: SessionEvent, limit = MAX_ITEMS): TeamActivityState {
  if (event.seq < state.inheritedEventCount) return state
  const push = (item: TeamActivityItem) => append(state, item, limit)
  const common = { seq: event.seq, at: event.time }
  switch (event.type) {
    case 'user/message': {
      const parsed = activitySourceSchema.safeParse(event.data.source)
      if (!parsed.success) return state
      const source = parsed.data
      if (source.kind === 'agent-message') {
        return push({ ...common, kind: 'message', senderId: source.senderSessionId, text: textOf(event.data.content) })
      }
      if (source.kind === 'subagent-settled') {
        return push({ ...common, kind: 'notice', senderId: source.senderSessionId, text: textOf(event.data.content) })
      }
      if (source.kind === 'team-message') {
        return push({ ...common, kind: 'message', senderId: source.senderId, text: textOf(event.data.content) })
      }
      return state
    }
    case 'assistant/message': {
      const text = textOf(event.data.message.content)
      return text === '' ? state : push({ ...common, kind: 'update', text })
    }
    case 'tool/call':
      return push({ ...common, kind: 'tool', text: event.data.name.slice(0, MAX_TEXT), callId: event.data.callId, status: 'running' })
    case 'tool/result': {
      const callId = event.data.message.toolCallId
      const index = state.view.items.findIndex(item => item.kind === 'tool' && item.callId === callId)
      const item = state.view.items[index]
      if (item?.kind !== 'tool') return state
      const items = [...state.view.items]
      items[index] = { ...item, status: event.data.message.isError === true ? 'error' : 'done' }
      return { ...state, view: { ...state.view, items } }
    }
    case 'turn/end': {
      if (!state.view.items.some(item => item.kind === 'tool' && item.status === 'running')) return state
      return { ...state, view: { ...state.view, items: state.view.items.map(item => item.kind === 'tool' && item.status === 'running' ? { ...item, status: 'interrupted' } : item) } }
    }
    default:
      // Other merge-extensible Session events do not contribute room excerpts.
      return state
  }
}

/** Replay a finite committed history window using the live activity mapping.
 * @param events - Committed events in sequence order.
 * @param inheritedEventCount - Prefix excluded from this Session's activity.
 * @returns Room excerpts represented by this history window.
 */
export function replayTeamActivity(events: readonly SessionEvent[], inheritedEventCount = 0): readonly TeamActivityItem[] {
  let state: TeamActivityState = { inheritedEventCount, view: { items: [], dropped: 0 } }
  for (const event of events) state = applyTeamActivity(state, event, events.length)
  return state.view.items
}

/** Replay browser wire records without importing Host SessionEvent declarations.
 * @param events - untrusted history records received from the Session page Remote.
 * @param inheritedEventCount - Prefix excluded from this Session's activity.
 * @returns Room excerpts represented by the validated wire window.
 */
export function replayTeamActivityWire(
  events: readonly { readonly type: string; readonly seq: number; readonly time: number; readonly data: unknown }[],
  inheritedEventCount = 0,
): readonly TeamActivityItem[] {
  const state: TeamActivityState = { inheritedEventCount, view: { items: [], dropped: 0 } }
  const limit = events.length
  let view = state.view
  for (const event of events) {
    if (!Number.isSafeInteger(event.seq) || event.seq < inheritedEventCount || !Number.isFinite(event.time)) continue
    const common = { seq: event.seq as TeamActivityItem['seq'], at: event.time }
    if (event.type === 'user/message') {
      const parsed = userMessageWireSchema.safeParse(event.data)
      if (!parsed.success) continue
      const source = activitySourceSchema.safeParse(parsed.data.source)
      if (!source.success) continue
      const text = textOfWire(parsed.data.content)
      const item = source.data.kind === 'team-message'
        ? { ...common, kind: 'message' as const, senderId: source.data.senderId, text }
        : source.data.kind === 'agent-message'
          ? { ...common, kind: 'message' as const, senderId: source.data.senderSessionId, text }
          : { ...common, kind: 'notice' as const, senderId: source.data.senderSessionId, text }
      view = append({ inheritedEventCount, view }, item, limit).view
    } else if (event.type === 'assistant/message') {
      const parsed = assistantMessageWireSchema.safeParse(event.data)
      if (!parsed.success) continue
      const text = textOfWire(parsed.data.message.content)
      if (text !== '') view = append({ inheritedEventCount, view }, { ...common, kind: 'update', text }, limit).view
    } else if (event.type === 'tool/call') {
      const parsed = toolCallWireSchema.safeParse(event.data)
      if (!parsed.success) continue
      view = append({ inheritedEventCount, view }, {
        ...common, kind: 'tool', text: parsed.data.name.slice(0, MAX_TEXT),
        callId: brandString<ToolCallId>(parsed.data.callId), status: 'running',
      }, limit).view
    } else if (event.type === 'tool/result') {
      const parsed = toolResultWireSchema.safeParse(event.data)
      if (!parsed.success) continue
      const callId = brandString<ToolCallId>(parsed.data.message.toolCallId)
      const index = view.items.findIndex(item => item.kind === 'tool' && item.callId === callId)
      const item = view.items[index]
      if (item?.kind !== 'tool') continue
      const items = [...view.items]
      items[index] = { ...item, status: parsed.data.message.isError === true ? 'error' : 'done' }
      view = { ...view, items }
    } else if (event.type === 'turn/end'
      && view.items.some(item => item.kind === 'tool' && item.status === 'running')) {
      view = {
        ...view,
        items: view.items.map(item => item.kind === 'tool' && item.status === 'running'
          ? { ...item, status: 'interrupted' as const } : item),
      }
    }
  }
  return view.items
}

