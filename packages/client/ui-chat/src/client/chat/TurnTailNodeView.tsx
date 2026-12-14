import { memo, useMemo, useState, type MouseEvent } from 'react'
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { DisclosureRow, IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatNodeViewProps, PerformanceUsageInjected, TurnTailOwnerProps } from '../contract/slots.ts'
import { MessageIconActions } from './MessageIconActions.tsx'
import { TurnUsagePanel } from './TurnUsagePanel.tsx'
import { assistantText } from './turn-assistant.ts'
import { distinctRecalledMemories, turnMemoryText } from './memory-recall.ts'
import { hasAssistantReplyContent } from '../contract/assistant-content.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatSnapshot } from '../contract/snapshot.ts'
import css from './TurnTailNodeView.module.css'

type TurnTailNodeViewProps = ChatNodeViewProps<'turn-tail'>
  & PropsRenderSlots<'conversation.chat.turnTail' | 'conversation.chat.assistant-actions'>
  & InjectFace<PerformanceUsageInjected>

function lastContent(snapshot: ChatSnapshot, turn: number, skipWarning: boolean): ChatNode | undefined {
  const keys = snapshot.locations.getTurn(turn)
  for (let index = keys.length - 1; index >= 0; index--) {
    const node = snapshot.nodes.get(keys[index] as string) as ChatNode | undefined
    if (node === undefined || node.kind === 'turn-tail' || node.kind === 'turn-process'
      || (skipWarning && node.kind === 'turn-max-tokens')) continue
    return node
  }
  return undefined
}

function firstTurnUserNodeKey(snapshot: ChatSnapshot, turn: number): string | undefined {
  for (const key of snapshot.locations.getTurn(turn)) {
    const node = snapshot.nodes.get(key) as ChatNode | undefined
    if (node !== undefined && (node.kind === 'user' || node.kind === 'steering')) return node.key
  }
  return undefined
}

function hasRewindPlugin(): boolean {
  return typeof document !== 'undefined' && document.head.querySelector('style[data-plugin="dsh-rewind-plugin"]') !== null
}

function escapeAttrValue(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : value.replace(/["\\]/g, '\\$&')
}

function triggerUserRowRewind(userNodeKey: string, event: MouseEvent<HTMLButtonElement>): void {
  const root = event.currentTarget.closest('[data-conversation-session]') ?? document
  const selector = `[data-chat-node-key="${escapeAttrValue(userNodeKey)}"] .dsh-rewind-action`
  const target = root.querySelector<HTMLButtonElement>(selector)
  if (target === null) return
  const rect = target.getBoundingClientRect()
  if ((rect.top < 48 || rect.bottom > window.innerHeight - 48) && typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ behavior: 'instant', block: 'center' })
  }
  target.click()
}

/** Turn-local actions and feature tail over the Location index, independent of Assistant placement. */
export const TurnTailNodeView = memo(function TurnTailNodeView({
  node, openFile, forkAt, renderSlot, t, useAccess, useChat, usePerformanceUsage,
}: TurnTailNodeViewProps) {
  const detailed = usePerformanceUsage(mode => mode) === 'detailed'
  const forkAllowed = useAccess('session/fork')
  const data = node.data
  const turnUserKey = useChat(snapshot => firstTurnUserNodeKey(snapshot, data.turn))
  const rewindAvailable = turnUserKey !== undefined && hasRewindPlugin()
  const hasLaterChatNode = useChat(snapshot =>
    (lastContent(snapshot, data.turn, true)?.anchorSeq ?? -1) > (data.closing?.finalNode.seq ?? data.seq))
  const endsWithResponse = useChat((snapshot) => {
    if (snapshot.timeline.turnOrder.at(-1) !== data.turn) return false
    const last = lastContent(snapshot, data.turn, false)
    const block = last?.kind === 'assistant-step' ? last.data.blocks.findLast(candidate =>
      (candidate.kind !== 'text' && candidate.kind !== 'reasoning') || candidate.text.trim() !== '') : undefined
    return block !== undefined && hasAssistantReplyContent([block])
  })
  // The recall row reads only the turn's logged context snapshots; the joined
  // text is value-stable, so unchanged recall does not re-render the tail.
  const memoryText = useChat(snapshot => turnMemoryText(snapshot, data.turn))
  const memories = useMemo(() => distinctRecalledMemories(memoryText), [memoryText])
  const [memoriesOpen, setMemoriesOpen] = useState(false)
  const turn = node.location.kind === 'turn' || node.location.kind === 'step'
    ? node.location.turn
    : undefined
  if (turn === undefined) return null
  const memoryRow = memories.length === 0 ? null : (
    <DisclosureRow
      className={css.memories}
      icon={<IconDatabaseOutlineRegular size={14} />}
      title={t('message.memoriesUsed', { count: memories.length })}
      open={memoriesOpen}
      expandable
      expandOnRowClick
      onToggle={() => { setMemoriesOpen(value => !value) }}
    >
      <ul className={css.memoryList} data-memory-recall-sources>
        {memories.map(memory => (
          <li key={memory.id} className={css.memoryItem}>
            <span className={css.memoryTitle}>{memory.title}</span>
            <span className={css.memoryMeta}>{t('message.memorySource', { channel: memory.sourceChannel })} · {memory.id}</span>
          </li>
        ))}
      </ul>
    </DisclosureRow>
  )
  const closing = data.closing
  const owner: TurnTailOwnerProps = { turn, seq: closing?.finalNode.seq ?? data.seq, openFile }
  const tail = renderSlot('conversation.chat.turnTail', owner)
  if (closing === null) {
    return tail === null && memoryRow === null ? null : <div className={css.root} data-turn-tail={data.turn}>{tail}{memoryRow}</div>
  }
  // Interruption-frozen partials carry no messageId, so they address no
  // durable message and contribute no per-message actions.
  const messageId = closing.finalNode.messageId
  const closingText = assistantText(closing.blocks)
  const assistantActions = messageId === undefined
    ? null
    : renderSlot('conversation.chat.assistant-actions', { messageId, text: closingText })
  return (
    <div
      className={css.root}
      data-turn-tail={data.turn}
      data-actions-reveal={endsWithResponse ? 'always' : 'hover'}
    >
      {tail}
      {memoryRow}
      <MessageIconActions
        text={closingText}
        time={closing.time}
        clock="end"
        // The branch action owns boundary resolution: it sends the real
        // turn/end seq it already has, and the Host cuts exactly there.
        onBranch={forkAllowed ? () => { forkAt(data.seq) } : undefined}
        onUndoToHere={rewindAvailable && turnUserKey !== undefined
          ? (event) => { triggerUserRowRewind(turnUserKey, event) }
          : undefined}
        branchUnavailable={data.branchUnavailable || hasLaterChatNode}
        className={css.actions}
        extraActions={assistantActions}
        usageAction={detailed && data.tokenUsage !== undefined
          ? <TurnUsagePanel usage={data.tokenUsage} t={t} />
          : null}
        t={t}
      />
    </div>
  )
})
