import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished } from 'vitest'
import SessionStore, { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { createAssistantMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import { teamActivityProjectionDefinition as definition, type TeamActivityState } from '../src/activity-projection.ts'
import { replayTeamActivity, replayTeamActivityWire } from '../src/activity-replay.ts'
import { TeamId, TeamMessageId } from '../src/types.ts'

async function bench() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  const handle = await ctx.sessionProjections.register(definition)
  const session = ctx.sessions.create(SessionId('activity'))
  return { ctx, session, view: () => handle.stateOf(session).view }
}

describe('team room activity projection', () => {
  it('replays browser wire history without SessionEvent casts and ignores malformed payloads', () => {
    const items = replayTeamActivityWire([
      { type: 'user/message', seq: 0, time: 1, data: {
        source: { kind: 'team-message', senderId: 'member-a' },
        content: [{ type: 'text', text: 'Hello' }, { type: 'image', url: 'private-image-url' }],
      } },
      { type: 'tool/call', seq: 1, time: 2, data: { name: 'bash', callId: 'tool-1' } },
      { type: 'tool/result', seq: 2, time: 3, data: { message: { toolCallId: 'tool-1', isError: true } } },
      { type: 'user/message', seq: 3, time: 4, data: { source: { kind: 'team-message' }, content: [] } },
    ])

    expect(items).toMatchObject([
      { seq: 0, kind: 'message', senderId: 'member-a', text: 'Hello' },
      { seq: 1, kind: 'tool', text: 'bash', status: 'error' },
    ])
    expect(JSON.stringify(items)).not.toContain('private-image-url')
  })

  it('distinguishes agent-authored messages, runtime notices, visible updates and real tool results', async () => {
    const { ctx, session, view } = await bench()
    const senderSessionId = SessionId('reviewer')
    const initial = view()
    session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'human input' }] }), { surfaceOp: 'append' })
    expect(view()).toBe(initial)
    session.append('user/message', createUserMessage({ source: { kind: 'agent-message', form: 'relay', senderSessionId }, content: [{ type: 'text', text: 'Found the race.' }] }), { surfaceOp: 'append' })
    session.append('user/message', createUserMessage({ source: { kind: 'subagent-settled', form: 'notice', senderSessionId, summary: 'reviewer finished' }, content: [{ type: 'text', text: 'Runtime completion notice' }] }), { surfaceOp: 'append' })
    session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({ source: { provider: 'fixture', model: 'fixture' }, content: [{ type: 'reasoning', text: 'private thought' }, { type: 'text', text: 'Applying the fix.' }] }) }, { surfaceOp: 'append' })
    const callId = ToolCallId('test-call')
    session.append('tool/call', { turn: 1, step: 1, name: 'bash', arguments: '{}', callId })
    expect(view().items.at(-1)).toMatchObject({ kind: 'tool', text: 'bash', status: 'running' })
    session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'failed' }], isError: true }) }, { surfaceOp: 'append' })
    expect(view().items.map(item => item.kind)).toEqual(['message', 'notice', 'update', 'tool'])
    expect(view().items.at(-1)).toMatchObject({ status: 'error' })
    expect(JSON.stringify(view())).not.toContain('private thought')
    expect(JSON.stringify(view())).not.toContain('human input')
    expect(ctx.sessionProjections.summaryKeys()).not.toContain('teamActivity')
    expect(definition.wire.viewSchema.parse(view())).toEqual(view())
    const committed = session.ownEvents()
    expect(replayTeamActivityWire(committed.map(({ type, seq, time, data }) => ({ type, seq, time, data }))))
      .toEqual(replayTeamActivity(committed))
  })

  it('caps excerpts and text, closes unfinished tools, and restores checkpoint suffixes identically', async () => {
    const { ctx, session, view } = await bench()
    session.append('tool/call', { turn: 1, step: 1, name: 'bash', arguments: '{}', callId: ToolCallId('unfinished') })
    session.append('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } })
    expect(view().items[0]).toMatchObject({ status: 'interrupted' })
    for (let index = 0; index < 70; index++) {
      session.append('assistant/message', { turn: 2, step: index + 1, stream: [], message: createAssistantMessage({ source: { provider: 'fixture', model: 'fixture' }, content: [{ type: 'text', text: `${index}:` + 'x'.repeat(2_000) }] }) }, { surfaceOp: 'append' })
    }
    expect(view().items).toHaveLength(60)
    expect(view().dropped).toBe(11)
    expect(view().items.every(item => item.text.length === 1_200)).toBe(true)
    const events = session.snapshotEvents()
    const restore = (checkpoint: Parameters<typeof ctx.sessionProjections.restore>[0], start = 0) =>
      ctx.sessionProjections.restore(checkpoint, events.slice(start), SessionLogOffset(start), session.header, SessionLogOffset(0))
    const prefix = ctx.sessionProjections.restore({}, events.slice(0, 25), SessionLogOffset(0), session.header, SessionLogOffset(0))
    expect(restore(prefix.checkpoint, 25)).toEqual(restore({}))
    expect(restore({ teamActivity: { ...prefix.checkpoint.teamActivity!, ver: 999 } })).toEqual(restore({}))
    expect(definition.stateSchema.parse(ctx.sessionProjections.checkpoint(session).teamActivity!.val)).toMatchObject({ view: view() })
    expect(definition.stateSchema.safeParse({
      inheritedEventCount: 0, view: { items: [...view().items, view().items[0]], dropped: 0 },
    }).success).toBe(false)
  })

  it('excludes inherited history from a fork and preserves identity for unrelated events', async () => {
    const { session } = await bench()
    session.append('user/message', createUserMessage({ source: { kind: 'agent-message', form: 'relay', senderSessionId: SessionId('parent') }, content: [{ type: 'text', text: 'ancestor exchange' }] }), { surfaceOp: 'append' })
    session.append('tool/call', { turn: 1, step: 1, name: 'bash', arguments: '{}', callId: ToolCallId('own-call') })
    let state: TeamActivityState = definition.init(session.header, SessionLogOffset(1))
    for (const event of session.snapshotEvents()) state = definition.apply(state, event)
    expect(state.view.items).toHaveLength(1)
    expect(state.view.items[0]).toMatchObject({ kind: 'tool' })
    const unrelated = session.append('step/start', { turn: 2, step: 1 })
    expect(definition.apply(state, unrelated)).toBe(state)
  })

  it('retains historical senders and settles only retained calls without interrupting completed tools', async () => {
    const { session, view } = await bench()
    session.append('user/message', createUserMessage({
      source: { kind: 'team-message', teamId: TeamId(session.id), messageId: TeamMessageId('legacy-message'),
        senderId: SessionId('legacy-reviewer'), senderName: 'historical reviewer' },
      content: [{ type: 'text', text: 'Historical review result.' }],
    }), { surfaceOp: 'append' })
    expect(view().items[0]).toMatchObject({ kind: 'message', senderId: 'legacy-reviewer', text: 'Historical review result.' })
    const unchanged = view()
    session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({
      source: { provider: 'fixture', model: 'fixture' }, content: [{ type: 'reasoning', text: 'private thought' }],
    }) }, { surfaceOp: 'append' })
    session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({
      callId: ToolCallId('not-retained'), content: [{ type: 'text', text: 'outside retained history' }], isError: false,
    }) }, { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(view()).toBe(unchanged)
    const callId = ToolCallId('completed-call')
    session.append('tool/call', { turn: 2, step: 1, name: 'check', arguments: '{}', callId })
    session.append('tool/result', { turn: 2, step: 1, message: createToolResultMessage({
      callId, content: [{ type: 'text', text: 'passed' }], isError: false,
    }) }, { surfaceOp: 'append' })
    session.append('tool/call', { turn: 2, step: 2, name: 'unfinished', arguments: '{}', callId: ToolCallId('pending-call') })
    session.append('turn/end', { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } })
    expect(view().items).toMatchObject([
      { kind: 'message' }, { kind: 'tool', status: 'done' }, { kind: 'tool', status: 'interrupted' },
    ])
  })
})
