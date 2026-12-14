/** Spec projection and registration lifecycle. */

import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionStore, { type Session } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import SpecModeController from '@deepseek-ai/dsh-spec-mode'
import type { Agent } from '@deepseek-ai/dsh-agent'

async function harness(): Promise<Context> {
  const ctx = new Context()
  provideWorkingDirectoryFixture(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SkillRegistry)
  return ctx
}

describe('spec projection unit', () => {
  it('serves an inactive value for the empty log and the last logged mode afterwards', async () => {
    const ctx = await harness()
    await ctx.plugin(SpecModeController)
    const session = ctx.sessions.create()
    expect(ctx.sessionProjections.snapshot(session).values.spec).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })

    session.append('spec/mode', { active: true })
    expect(ctx.sessionProjections.snapshot(session).values.spec).toEqual({ active: true, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    session.append('spec/mode', { active: false })
    expect(ctx.sessionProjections.snapshot(session).values.spec).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
  })

  it('fails explicitly while activation still awaits the projection registration', async () => {
    const ctx = await harness()
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    onTestFinished(async () => {
      release.resolve(undefined)
      await ctx.fiber.dispose()
    })
    const register = ctx.sessionProjections.register.bind(ctx.sessionProjections)
    const spy = vi.spyOn(ctx.sessionProjections, 'register').mockImplementation(async (definition) => {
      const handle = await register(definition)
      if (definition.key === 'spec') {
        entered.resolve(undefined)
        await release.promise
      }
      return handle
    })
    onTestFinished(() => { spy.mockRestore() })
    const fiber = ctx.plugin(SpecModeController)
    await entered.promise
    const session = ctx.sessions.create()
    expect(() => ctx.specMode.get(agentOver(ctx, session))).toThrow('spec mode is not ready')
    release.resolve(undefined)
    await fiber
    expect(ctx.specMode.get(agentOver(ctx, session))).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
  })

  it('unregisters the projection key and the admission gate with the plugin fiber', async () => {
    const ctx = await harness()
    const fiber = await ctx.plugin(SpecModeController)
    const session = ctx.sessions.create()
    expect(ctx.sessionProjections.snapshot(session).values.spec).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })

    await fiber.dispose()
    expect(ctx.sessionProjections.snapshot(session).values.spec).toBeUndefined()
    // The unmounted plugin no longer decides admissions: the next mount owns it again.
    await ctx.plugin(SpecModeController)
    expect(ctx.sessionProjections.snapshot(session).values.spec).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
  })
})

/** An Agent over `session`; only the Session is read here. */
function agentOver(ctx: Context, session: Session): Agent {
  return { ctx, id: session.id, session } as Agent
}
