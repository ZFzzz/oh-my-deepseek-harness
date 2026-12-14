/**
 * ui-spec-mode browser half on a real SlotRegistry:
 * - occupies `conversation.input.left` with the unified Mode selector
 * - occupies `conversation.chat.commandview` for localized `/spec` and `/grill` rows
 * - unregisters cleanly on teardown (HMR safety).
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { SpecCommandRow } from '../src/client/SpecCommandRow.tsx'
import { SpecModeSwitch } from '../src/client/SpecModeControl.tsx'
import type { SpecSwitchInjected } from '../src/client/index.ts'
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'

const SID = 's-spec' as SessionId

async function bench() {
  const ctx = new Context()
  const command = vi.fn((_line: string) => Promise.resolve({ ok: true, value: { matched: true } }))
  const binding = vi.fn((_id: SessionId) => ({ session: { command } }))
  ctx.provide('sessions', { binding })
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({
    name: 'root',
    children: {
      'conversation.input.left': { kind: 'list', scope: 'session' },
      'conversation.chat.commandview': { kind: 'keyed', scope: 'session' },
    },
  } as never, () => null)
  ctx.provide('locale', new LocaleRuntime(ctx))
  return { ctx, slots, command, binding }
}

describe('ui-spec-mode browser apply', () => {
  it('node-half apply is an intentional no-op', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })

  it('waits until conversation declares the input.left seat', async () => {
    const ctx = new Context()
    ctx.provide('sessions', { binding: vi.fn() })
    await ctx.plugin(SlotRegistry).await()
    ctx.provide('locale', new LocaleRuntime(ctx))
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    ctx.slots.register({
      name: 'root', children: { 'conversation.input.left': { kind: 'list', scope: 'session' } },
    } as never, () => null)
    await Promise.resolve()
    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(1)
    await fiber.dispose()
  })

  it('registers the unified mode selector, localized command rows, and unregisters on teardown', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const entry = b.slots.entries('conversation.input.left')[0]!
    expect(entry.component).toBe(SpecModeSwitch)
    const cmdEntries = b.slots.entries('conversation.chat.commandview')
    expect(cmdEntries.map(e => e.options.key).sort()).toEqual(['grill', 'ponytail', 'spec'])
    expect(cmdEntries.every(e => e.component === SpecCommandRow)).toBe(true)

    const injected = (entry.inject as unknown as (id: SessionId) => SpecSwitchInjected)(SID)
    expect(b.binding).toHaveBeenCalledWith(SID)

    await expect(injected.dispatch('/spec on')).resolves.toBeNull()
    expect(b.command).toHaveBeenLastCalledWith('/spec on')

    b.command.mockResolvedValueOnce({ ok: false, error: new RemoteError('session/not-found', 'gone', { sessionId: SID }) } as never)
    await expect(injected.dispatch('/spec off')).resolves.toBe('gone (session/not-found)')

    b.command.mockResolvedValueOnce({ ok: true, value: { matched: false } } as never)
    await expect(injected.dispatch('/spec on')).resolves.toBe('unknown command: /spec on')

    await fiber.dispose()
    expect(b.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(b.slots.entries('conversation.chat.commandview')).toHaveLength(0)
  })

  it('reports an unknown binding instead of publishing a dead control', async () => {
    const b = await bench()
    b.binding.mockReturnValue(undefined as never)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const entry = b.slots.entries('conversation.input.left')[0]!
    const resolve = entry.inject as unknown as (id: SessionId) => SpecSwitchInjected
    expect(() => resolve(SID)).toThrow('ui-spec-mode: unknown session "s-spec"')
    await fiber.dispose()
  })
})
