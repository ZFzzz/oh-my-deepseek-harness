// @vitest-environment jsdom
/**
 * The turn-tail memory recall row: it derives only from the turn's logged
 * runtime-context snapshots, shows the count with expandable sources when
 * recall happened, and stays absent otherwise. The assistant-actions seat
 * receives the finalized message text for quote-based actions.
 */
import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import {
  ConversationNodeAssembler, inspectRequestPrompt,
  type ConversationNodeDefinition, type ConversationViewDefinition,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { inspectSystemPrompt } from '../../ui-conversation/src/client/contract/system-prompt.ts'
import { zh } from '../src/client/locale.ts'
import { TurnTailNodeView } from '../src/client/chat/TurnTailNodeView.tsx'
import { distinctRecalledMemories, turnMemoryText } from '../src/client/chat/memory-recall.ts'
import { assistantDefinition } from '../src/client/conversation-nodes/assistant.ts'
import { chatViewDefinition } from '../src/client/conversation-nodes/chat-snapshot-builder.ts'
import { commandDefinition } from '../src/client/conversation-nodes/command.ts'
import { compactionDefinition } from '../src/client/conversation-nodes/compaction.ts'
import { unknownFallbackDefinition } from '../src/client/conversation-nodes/fallback.ts'
import { nextStepInboxDefinition, nextTurnInboxDefinition } from '../src/client/conversation-nodes/inbox.ts'
import { developerMessageDefinition, messageDefinition } from '../src/client/conversation-nodes/message.ts'
import { requestPromptDefinition, systemMessageDefinition } from '../src/client/conversation-nodes/request-prompt.ts'
import { retryDefinition } from '../src/client/conversation-nodes/retry.ts'
import { toolDefinition } from '../src/client/conversation-nodes/tool.ts'
import { turnErrorDefinition } from '../src/client/conversation-nodes/turn-error.ts'
import { turnMaxTokensDefinition } from '../src/client/conversation-nodes/turn-max-tokens.ts'
import { turnTailDefinition } from '../src/client/conversation-nodes/turn-tail.ts'
import { processEvidenceDefinition, turnProcessDefinition } from '../src/client/conversation-nodes/turn-process.ts'
import { chatSnapshotFixture } from './chat-snapshot-fixture.client.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)

const DEFINITIONS: readonly ConversationNodeDefinition[] = [
  nextStepInboxDefinition,
  nextTurnInboxDefinition,
  messageDefinition,
  developerMessageDefinition,
  systemMessageDefinition(inspectSystemPrompt),
  requestPromptDefinition(inspectRequestPrompt),
  assistantDefinition,
  turnProcessDefinition,
  processEvidenceDefinition,
  toolDefinition,
  commandDefinition,
  compactionDefinition,
  retryDefinition,
  turnErrorDefinition,
  turnMaxTokensDefinition,
  turnTailDefinition,
]

class TestEventDefinitions {
  entries(): readonly ConversationNodeDefinition[] {
    return DEFINITIONS
  }
  fallbackEntry(): ConversationNodeDefinition {
    return unknownFallbackDefinition
  }
}

class TestViewDefinitions {
  entries(): readonly ConversationViewDefinition[] {
    return [chatViewDefinition]
  }
}

function entry(event: SessionEvent): SessionEventLikeEntry {
  return { type: 'event', event }
}

/** One logged runtime-context snapshot carrying the given memory section text. */
function contextEvent(seq: number, text: string): SessionEventLikeEntry {
  return entry({
    type: 'user/message', seq: SessionSeq(seq), time: seq * 1000, surfaceOp: 'append',
    data: Object.assign({}, createUserMessage({ content: [], source: { kind: 'user' } }), {
      source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'nq:durable-memory', text }] },
    }),
  })
}

const memoryLine = (id: string, title: string): string =>
  `- ${JSON.stringify({ id, title, sourceChannel: 'web', layer: 'long', content: `${title}的内容` })}`

function assemble(entries: readonly SessionEventLikeEntry[]): ChatSnapshot {
  const assembler = new ConversationNodeAssembler(new TestEventDefinitions(), new TestViewDefinitions())
  assembler.replaceWindow(entries, false)
  assembler.activateTarget('chat')
  const snapshot = assembler.snapshot('chat') as ChatSnapshot | undefined
  if (snapshot === undefined) throw new Error('chat view was not registered')
  return snapshot
}

const turnStart = entry({ type: 'turn/start', seq: SessionSeq(1), time: 1000, data: { turn: 1 } })
const turnEnd = entry({ type: 'turn/end', seq: SessionSeq(9), time: 9000, data: { turn: 1, reason: { kind: 'completed' } } })

function tailNode(snapshot: ChatSnapshot) {
  const node = snapshot.nodes.values().find(candidate => candidate.kind === 'turn-tail')
  if (node === undefined) throw new Error('turn-tail node missing')
  return node
}

function renderTail(snapshot: ChatSnapshot, renderSlot: ComponentProps<typeof TurnTailNodeView>['renderSlot'] = () => null) {
  const props = {
    node: tailNode(snapshot),
    t,
    renderSlot,
    useAccess: () => true,
    useChat: bindSnapshotSelector({ getSnapshot: () => snapshot, subscribe: () => () => {} }),
    usePerformanceUsage: selector => selector('compact'),
    openFile: vi.fn(),
    forkAt: vi.fn(),
  } as ComponentProps<typeof TurnTailNodeView>
  return render(<TurnTailNodeView {...props} />)
}

describe('turn memory recall row', () => {
  it('derives the turn records from logged snapshots and deduplicates across steps', () => {
    const snapshot = assemble([
      turnStart,
      contextEvent(2, memoryLine('mem_pref', '回复语言')),
      contextEvent(4, `${memoryLine('mem_pref', '回复语言')}\n${memoryLine('mem_rule', '发版冒烟约定')}`),
      turnEnd,
    ])
    const text = turnMemoryText(snapshot, 1)
    expect(text).toContain('mem_pref')
    expect(text).toContain('mem_rule')
    expect(distinctRecalledMemories(text)).toEqual([
      { id: 'mem_pref', title: '回复语言', sourceChannel: 'web' },
      { id: 'mem_rule', title: '发版冒烟约定', sourceChannel: 'web' },
    ])
    expect(turnMemoryText(snapshot, 2)).toBe('')
  })

  it('shows the count with expandable sources only when the turn recalled memory', () => {
    const recalled = assemble([turnStart, contextEvent(2, memoryLine('mem_pref', '回复语言')), turnEnd])
    const view = renderTail(recalled)
    const row = screen.getByRole('button', { name: /本轮使用了 1 条记忆/ })
    expect(screen.queryByText('回复语言')).toBeNull()
    fireEvent.click(row)
    expect(screen.getByText('回复语言')).toBeTruthy()
    expect(screen.getByText(/来源：web/)).toBeTruthy()
    expect(screen.getByText(/mem_pref/)).toBeTruthy()
    cleanup()

    // An empty memory section is not a recall: the row stays absent.
    const empty = assemble([turnStart, contextEvent(2, ''), turnEnd])
    renderTail(empty)
    expect(screen.queryByText(/本轮使用了/)).toBeNull()
    cleanup()

    // No runtime-context snapshot at all: still no row.
    const bare = assemble([turnStart, turnEnd])
    renderTail(bare)
    expect(screen.queryByText(/本轮使用了/)).toBeNull()
    expect(view.container).toBeTruthy()
  })

  it('passes the finalized assistant text to the assistant-actions seat', () => {
    const snapshot = chatSnapshotFixture({
      nodes: [{
        kind: 'assistant', seq: 2, time: 2000, turn: 1, step: 1,
        messageId: MessageId('msg-final'),
        blocks: [{ kind: 'text', text: '最终回答正文' }],
      }],
      turnEnds: new Map([[1, 3]]),
    })
    const calls: { key: string; owner: unknown }[] = []
    const renderSlot = ((key: string, owner: unknown) => {
      calls.push({ key, owner })
      return null
    }) as ComponentProps<typeof TurnTailNodeView>['renderSlot']
    renderTail(snapshot, renderSlot)
    const action = calls.find(call => call.key === 'conversation.chat.assistant-actions')
    expect(action?.owner).toEqual({ messageId: MessageId('msg-final'), text: '最终回答正文' })
  })
})
