// @vitest-environment jsdom
/** Antigravity-style "Undo to here" action wiring on user rows and assistant turn tails. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MessageIconActions } from '../src/client/chat/MessageIconActions.tsx'
import { TurnTailNodeView } from '../src/client/chat/TurnTailNodeView.tsx'
import { zh } from '../src/client/locale.ts'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import type { ChatSnapshot } from '../src/client/contract/snapshot.ts'

afterEach(() => {
  cleanup()
  document.head.querySelectorAll('style[data-plugin="dsh-rewind-plugin"]').forEach(el => el.remove())
})

const t = ((key: keyof typeof zh) => zh[key] ?? String(key)) as ComponentProps<typeof MessageIconActions>['t']

function makeTurnSnapshot(turn: number, userKey: string): ChatSnapshot {
  const userNode: ChatNode = {
    key: userKey,
    kind: 'user',
    anchorSeq: 1,
    visibility: 'visible',
    location: { kind: 'turn', turn: { turn, seq: 1 } },
    data: { seq: 1, time: 1000, content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } },
  } as unknown as ChatNode
  const tailNode: ChatNode = {
    key: `turn-tail:${turn}`,
    kind: 'turn-tail',
    anchorSeq: 2,
    visibility: 'visible',
    location: { kind: 'turn', turn: { turn, seq: 1 } },
    data: {
      turn,
      seq: 2,
      branchUnavailable: false,
      closing: {
        time: 2000,
        finalNode: { seq: 2, messageId: 'm1' },
        blocks: [{ kind: 'text', text: 'done' }],
      },
    },
  } as unknown as ChatNode
  const map = new Map<string, ChatNode>([
    [userKey, userNode],
    [tailNode.key, tailNode],
  ])
  return {
    order: [userKey, tailNode.key],
    nodes: map,
    timeline: { turnOrder: [turn] },
    locations: { getTurn: (candidate: number) => (candidate === turn ? [userKey, tailNode.key] : []) },
  } as unknown as ChatSnapshot
}

describe('undo to here action', () => {
  it('exposes localized Undo-to-here CSS custom properties on MessageIconActions', () => {
    const view = render(<MessageIconActions text="hi" clock="start" t={t} />)
    const actions = view.container.querySelector('[data-clock="start"]') as HTMLElement
    expect(actions.style.getPropertyValue('--nq-undo-label')).toBe('"撤回到此处"')
    expect(actions.style.getPropertyValue('--nq-retract-label')).toBe('"撤回排队消息"')
  })

  it('hides TurnTailNodeView Undo-to-here button when dsh-rewind-plugin is absent, and triggers user rewind when present', () => {
    const snapshot = makeTurnSnapshot(1, 'user:1')
    const tailNode = snapshot.nodes.get('turn-tail:1')!
    const props = {
      node: tailNode,
      openFile: vi.fn(),
      forkAt: vi.fn(),
      renderSlot: () => null,
      t,
      useAccess: () => true,
      useChat: (sel: (s: ChatSnapshot) => unknown) => sel(snapshot),
      usePerformanceUsage: () => 'summary',
    } as unknown as ComponentProps<typeof TurnTailNodeView>

    // Without dsh-rewind-plugin installed: no extra undo button rendered
    const withoutPlugin = render(<TurnTailNodeView {...props} />)
    expect(withoutPlugin.queryByRole('button', { name: '撤回到此处' })).toBeNull()
    withoutPlugin.unmount()

    // With dsh-rewind-plugin installed: TurnTail renders "撤回到此处" and clicks the turn's user rewind button
    const marker = document.createElement('style')
    marker.dataset.plugin = 'dsh-rewind-plugin'
    document.head.appendChild(marker)

    const onUserRewindClick = vi.fn()
    const withPlugin = render(
      <div data-conversation-session="s1">
        <div data-chat-node-key="user:1">
          <button type="button" className="dsh-rewind-action" onClick={onUserRewindClick} />
        </div>
        <TurnTailNodeView {...props} />
      </div>,
    )
    const undoBtn = withPlugin.getByRole('button', { name: '撤回到此处' })
    expect(undoBtn.textContent?.trim()).toBe('')
    expect(undoBtn.querySelector('svg')).not.toBeNull()
    fireEvent.click(undoBtn)
    expect(onUserRewindClick).toHaveBeenCalledOnce()
  })
})
