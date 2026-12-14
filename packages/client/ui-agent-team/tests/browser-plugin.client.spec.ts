import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { TeamBoard } from '../src/client/TeamBoard.tsx'
import { TeamRoom, type TeamRoomInjected } from '../src/client/TeamRoom.tsx'
import { TeamRoomEntry, type TeamRoomEntryInjected } from '../src/client/TeamRoomEntry.tsx'
import { TeamCommandRow } from '../src/client/TeamCommandRow.tsx'
import { TeamDisableConfirmation, type TeamDisableConfirmationInjected } from '../src/client/TeamDisableConfirmation.tsx'
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'

async function bench() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('locale', new LocaleRuntime(ctx))
  await ctx.plugin(SlotRegistry).await()
  const collapseHeader = ctx.slots.register({
    name: 'root',
    children: {
      'conversation.session.header.actions.subagent.footer': { kind: 'list', scope: 'session' },
      'conversation.input.model': { kind: 'single', scope: 'session' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  const entry = () => ctx.slots.entries('conversation.session.header.actions.subagent.footer')
    .find(candidate => candidate.component === TeamBoard)
  return { ctx, fiber, entry, collapseHeader }
}

describe('task-board browser plugin', () => {
  it('registers a disposable root task-board section without navigation or Team Remote services', async () => {
    const b = await bench()
    expect(inject).toEqual(['slots', 'locale'])
    expect(b.entry()).toMatchObject({
      options: { id: 'agent-team' },
      locale: 'agent-team',
    })
    expect(b.entry()!.inject).toBeUndefined()
    expect(b.ctx.slots.entries('conversation.session.header.actions')).toHaveLength(0)
    const t = b.ctx.locale.bind('agent-team')
    expect(t('trigger')).toBe('Task board')
    await b.fiber.dispose()
    expect(b.entry()).toBeUndefined()
    expect(t('empty')).toBe('empty')
  })

  it('re-registers when the conversation header slot is declared again', async () => {
    const b = await bench()
    expect(b.entry()).toBeDefined()
    b.collapseHeader()
    expect(b.entry()).toBeUndefined()
    b.ctx.slots.register({
      name: 'root',
      children: { 'conversation.session.header.actions.subagent.footer': { kind: 'list', scope: 'session' } },
    } as never, () => null)
    await Promise.resolve()
    expect(b.entry()).toBeDefined()
    await b.fiber.dispose()
  })

  it('registers the disable confirmation overlay when Agent Teams arrives without duplicating a model-menu toggle', async () => {
    const b = await bench()
    b.ctx.slots.register({
      name: 'conversation.input.model',
      children: { 'conversation.input.model.options': { kind: 'list', scope: 'session' } },
    } as never, () => null)
    const setEnabled = vi.fn<Context['remote']['agentTeams']['setEnabled']>()
    new TestRemote(b.ctx, { agentTeams: { setEnabled } })
    const overlayEntry = () => b.ctx.slots.entries('shell.overlay').find(candidate => candidate.component === TeamDisableConfirmation)
    await vi.waitFor(() => { expect(overlayEntry()).toBeDefined() })
    expect(b.ctx.slots.entries('conversation.input.model.options')).toHaveLength(0)
    const overlayValue: object = overlayEntry()!.inject!()
    const overlay = overlayValue as TeamDisableConfirmationInjected
    const request = overlay.hooks.disableRequest
    expect(request.getSnapshot()).toBeNull()
    setEnabled.mockResolvedValueOnce({ ok: true, value: undefined })
    await expect(overlay.disableTeam(SessionId('chosen-session'))).resolves.toBeNull()
    expect(setEnabled).toHaveBeenLastCalledWith('chosen-session', false)
    overlay.cancelDisable(SessionId('chosen-session'))
    expect(request.getSnapshot()).toBeNull()
    await b.fiber.dispose()
    expect(overlayEntry()).toBeUndefined()
  })

  it('binds Team command receipts to the command slot lifetime without Remote services', async () => {
    const b = await bench()
    const entry = () => b.ctx.slots.entries('conversation.chat.commandview').find(value => value.component === TeamCommandRow)
    expect(entry()).toBeUndefined()
    b.collapseHeader()
    const registerParent = () => b.ctx.slots.register({
      name: 'root',
      children: { 'conversation.chat.commandview': { kind: 'keyed', scope: 'session' } },
    } as never, () => null)
    const collapse = registerParent()
    await vi.waitFor(() => { expect(entry()).toBeDefined() })
    expect(entry()).toMatchObject({ options: { key: 'team' }, locale: 'agent-team' })
    expect(entry()!.inject).toBeUndefined()
    collapse()
    expect(entry()).toBeUndefined()
    registerParent()
    await vi.waitFor(() => { expect(entry()).toBeDefined() })
    await b.fiber.dispose()
    expect(entry()).toBeUndefined()
  })

  it('keeps the node half inert', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })

  it('owns room subscriptions through cancellation, reports acquisition failures, and releases registrations', async () => {
    const b = await bench()
    b.collapseHeader()
    b.ctx.slots.register({ name: 'root', children: {
      'conversation.session.header.actions': { kind: 'list', scope: 'session' },
      'conversation.session.header.actions.subagent.footer': { kind: 'list', scope: 'session' },
      'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
    } } as never, () => null)
    let settle!: () => void
    const release = vi.fn()
    const ready = new Promise<void>((resolve) => { settle = resolve })
    const retain = vi.fn(() => ({ sessionId: SessionId('child'), ready, release }))
    const refreshProjections = vi.fn(async () => {})
    const unregister = vi.fn()
    const register = vi.fn(() => unregister)
    const openTabIn = vi.fn()
    const openSession = vi.fn()
    b.ctx.provide('sessions', { retain, refreshProjections } as never)
    b.ctx.provide('uiWorkspace', { openSession } as never)
    b.ctx.provide('sidebarRight', { openTabIn } as never)
    b.ctx.provide('sidebarRightTabs', { register } as never)
    const body = () => b.ctx.slots.entries('sidebar.right.pane.tab').find(entry => entry.component === TeamRoom)
    await vi.waitFor(() => { expect(body()).toBeDefined() })
    const bodyValue: object = body()!.inject!()
    const injected = bodyValue as TeamRoomInjected
    const onError = vi.fn()
    const stop = injected.watchMembers([SessionId('child')], onError)
    expect(retain).toHaveBeenCalledWith('child', expect.objectContaining({ source: 'teamRoom' }))
    stop()
    settle()
    await ready
    expect(release).toHaveBeenCalledOnce()
    expect(refreshProjections).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    // Team mode reaches the room through the unified subagent catalog footer,
    // never through a separate header action.
    expect(b.ctx.slots.entries('conversation.session.header.actions')).toHaveLength(0)
    const roomEntry = b.ctx.slots.entries('conversation.session.header.actions.subagent.footer')
      .find(entry => entry.component === TeamRoomEntry)!
    expect(roomEntry.options).toMatchObject({ id: 'agent-team.room' })
    const injectAction = roomEntry.inject as (id: SessionId) => object
    const action = injectAction(SessionId('origin')) as TeamRoomEntryInjected
    action.openRoom()
    expect(openTabIn).toHaveBeenCalledWith('origin', 'agent-team')
    injected.openMember(SessionId('child'))
    expect(openSession).toHaveBeenCalledWith('child')
    retain.mockImplementationOnce(() => { throw new Error('load rejected') })
    injected.watchMembers([SessionId('failed')], onError)()
    expect(onError).toHaveBeenCalledWith('load rejected')
    await b.fiber.dispose()
    expect(unregister).toHaveBeenCalledOnce()
    expect(body()).toBeUndefined()
    expect(b.ctx.slots.entries('conversation.session.header.actions.subagent.footer')
      .find(entry => entry.component === TeamRoomEntry)).toBeUndefined()
  })
})
