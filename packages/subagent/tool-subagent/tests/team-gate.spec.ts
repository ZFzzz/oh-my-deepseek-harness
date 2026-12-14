import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import type { AgentOptions } from '@deepseek-ai/dsh-agent'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import type { SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import type { TeamDispatch, TeamRole } from '@deepseek-ai/dsh-agent-team'
import TeamService from '@deepseek-ai/dsh-agent-team'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { setup, modelSelectionSetupAgent, callSubagent, text } from './harness.ts'
import { MockAdapter } from '../../../core/agent-loop/tests/mock-adapter.ts'

describe('subagent delegation team gate', () => {
  const signal = new AbortController().signal

  it('admits the tool only while team mode is on', async () => {
    const ctx = await setup({ provider: 'mock' })
    const agent = modelSelectionSetupAgent(ctx)
    const gate = { enabled: false }
    ctx.provide('agentTeams', { isEnabled: () => gate.enabled } as never)
    const off = await ctx.tools.resolve({ agent, modelSelection: { provider: 'mock', model: 'mock' }, signal })
    expect(off.view(agent).has('subagent')).toBe(false)
    off.dispose()
    gate.enabled = true
    const on = await ctx.tools.resolve({ agent, modelSelection: { provider: 'mock', model: 'mock' }, signal })
    expect(on.view(agent).has('subagent')).toBe(true)
    on.dispose()
  })

  it('fails a call with no admitted set as an unknown tool while team mode is off', async () => {
    const ctx = await setup({ provider: 'mock' })
    const agent = modelSelectionSetupAgent(ctx)
    ctx.provide('agentTeams', { isEnabled: () => false } as never)
    const result = await callSubagent(ctx, { description: 'do a thing', prompt: 'go research X' }, { agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('unknown tool')
  })

  it('automatically dispatches direct user input to every configured role without dropping images', async () => {
    const starts: SubagentStartRequest[] = []
    const ctx = await setup({ provider: 'mock', maxActiveSubagents: 3 }, { onStart: request => { starts.push(request) } })
    expect(ctx.subagents.activeLimit()).toBe(3)
    const agent = modelSelectionSetupAgent(ctx)
    const roles: TeamRole[] = [
      { name: 'researcher', responsibilityPrompt: 'Find the relevant facts.' },
      { name: 'reviewer', responsibilityPrompt: 'Check the likely risks.' },
      { name: 'implementer', responsibilityPrompt: 'Prepare an implementation.' },
    ]
    const dispatches: TeamDispatch[] = []
    ctx.provide('agentTeams', {
      isEnabled: () => true,
      appliedTeam: () => ({ id: 'team', name: 'Review team', roles }),
      dispatchesOf: () => [...dispatches],
      recordDispatch: async (_agent: unknown, dispatch: TeamDispatch) => {
        const index = dispatches.findIndex(item => item.callId === dispatch.callId)
        if (index < 0) dispatches.push(dispatch)
        else dispatches[index] = dispatch
      },
    } as never)
    ctx.provide('sessionQuery', {
      observeSession: async () => ({
        projections: { values: { subagentCatalog: [] } },
        [Symbol.dispose]() {},
      }),
    } as never)

    const image: ImageAttachmentRef = {
      attachmentId: 'automatic-task-image' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png', bytes: 1, width: 1, height: 1,
    }
    const message = createUserMessage({
      content: [{ type: 'text', text: 'Inspect this screenshot.' }, { type: 'image', attachment: image }],
      source: { kind: 'user' },
    })
    const signal = new AbortController().signal
    const decision = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )

    expect(decision).toMatchObject({ kind: 'enter', messages: [message] })
    expect(starts).toHaveLength(3)
    expect(starts.every(request => request.prompt.some(block => block.type === 'image'
      && JSON.stringify(block.attachment) === JSON.stringify(image)))).toBe(true)
    expect(dispatches.map(dispatch => dispatch.status)).toEqual(['started', 'started', 'started'])
    expect(new Set(dispatches.map(dispatch => dispatch.callId)).size).toBe(3)
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(starts).toHaveLength(3)
  })

  it('stops automatic dispatch when the root team is disabled', async () => {
    const starts: unknown[] = []
    const ctx = await setup({ provider: 'mock' }, { onStart: request => { starts.push(request) } })
    const agent = modelSelectionSetupAgent(ctx)
    ctx.provide('agentTeams', {
      isEnabled: () => false,
      appliedTeam: () => ({ roles: [{ name: 'reviewer', responsibilityPrompt: 'Review.' }] }),
      dispatchesOf: () => [], recordDispatch: async () => {},
    } as never)
    const message = createUserMessage({ content: [{ type: 'text', text: 'Review this.' }], source: { kind: 'user' } })
    const signal = new AbortController().signal
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(starts).toEqual([])
  })

  it('runs activation admission before automatic team children start', async () => {
    const starts: unknown[] = []
    const ctx = await setup({ provider: 'mock' }, { onStart: request => { starts.push(request) } })
    const agent = modelSelectionSetupAgent(ctx)
    const dispatches: TeamDispatch[] = []
    ctx.provide('agentTeams', {
      isEnabled: () => true,
      appliedTeam: () => ({ id: 'team', name: 'Review team', roles: [{ name: 'reviewer', responsibilityPrompt: 'Review the task.' }] }),
      dispatchesOf: () => [...dispatches],
      recordDispatch: async (_agent: unknown, dispatch: TeamDispatch) => {
        const index = dispatches.findIndex(item => item.callId === dispatch.callId)
        if (index < 0) dispatches.push(dispatch)
        else dispatches[index] = dispatch
      },
    } as never)
    ctx.provide('sessionQuery', {
      observeSession: async () => ({ projections: { values: { subagentCatalog: [] } }, [Symbol.dispose]() {} }),
    } as never)
    let consensusConfirmed = false
    ctx.on('subagent/activation-admission', async (_request, next) => {
      if (!consensusConfirmed) throw new SubagentError('Grill-me requires a Host-confirmed consensus before delegated work can start.', 'ACTIVATION_DENIED')
      return next()
    }, { global: true })
    await expect(ctx.subagents.startActivation({
      provider: 'mock', label: 'direct gate probe', parent: agent,
      prompt: [{ type: 'text', text: 'This must not start.' }],
      signal: new AbortController().signal, delivery: 'parent',
    })).rejects.toThrow('Host-confirmed consensus')
    const message = createUserMessage({ content: [{ type: 'text', text: 'Implement this task.' }], source: { kind: 'user' } })
    const signal = new AbortController().signal
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(starts.length).toBe(0)
    expect(dispatches.length).toBe(0)

    consensusConfirmed = true
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 2, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 3, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(starts.length).toBe(1)
    expect(dispatches.map(dispatch => dispatch.status)).toEqual(['started'])
  })

  it('limits automatic starts to the configured active-subagent capacity', async () => {
    const starts: unknown[] = []
    const ctx = await setup({ provider: 'mock', maxActiveSubagents: 2 }, { onStart: request => { starts.push(request) } })
    const agent = modelSelectionSetupAgent(ctx)
    const roles = ['researcher', 'reviewer', 'implementer'].map(name => ({ name, responsibilityPrompt: 'Work on the task.' }))
    const dispatches: TeamDispatch[] = []
    ctx.provide('agentTeams', {
      isEnabled: () => true,
      appliedTeam: () => ({ id: 'team', name: 'Team', roles }),
      dispatchesOf: () => [...dispatches],
      recordDispatch: async (_agent: unknown, dispatch: TeamDispatch) => {
        const index = dispatches.findIndex(item => item.callId === dispatch.callId)
        if (index < 0) dispatches.push(dispatch)
        else dispatches[index] = dispatch
      },
    } as never)
    ctx.provide('sessionQuery', {
      observeSession: async () => ({ projections: { values: { subagentCatalog: [] } }, [Symbol.dispose]() {} }),
    } as never)
    const message = createUserMessage({ content: [{ type: 'text', text: 'Handle the task.' }], source: { kind: 'user' } })
    const signal = new AbortController().signal
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(starts).toHaveLength(2)
    expect(dispatches).toHaveLength(2)
  })

  it('preflights the model configured on an automatically selected role', async () => {
    let selected: AgentOptions | undefined
    const role = { name: 'vision-reviewer', responsibilityPrompt: 'Inspect the image.', provider: 'alpha', model: 'allowed-model' }
    const ctx = await setup({
      provider: 'mock', withModelSelection: true, rolesForTest: [role],
    }, { onStart: request => { selected = request.agentOptions } })
    ctx.llm.registerAdapter(['alpha'], new MockAdapter([]))
    const agent = modelSelectionSetupAgent(ctx)
    ctx.provide('agentTeams', {
      isEnabled: () => true,
      appliedTeam: () => ({ id: 'vision', name: 'Vision', roles: [role] }),
      dispatchesOf: () => [], recordDispatch: async () => {},
    } as never)
    ctx.provide('sessionQuery', {
      observeSession: async () => ({ projections: { values: { subagentCatalog: [] } }, [Symbol.dispose]() {} }),
    } as never)
    const message = createUserMessage({ content: [{ type: 'text', text: 'Inspect the image.' }], source: { kind: 'user' } })
    const signal = new AbortController().signal
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(selected).toMatchObject({ provider: 'alpha', model: 'allowed-model' })
  })

  it('records route preflight failure without starting a child', async () => {
    const role = { name: 'unavailable-model-role', responsibilityPrompt: 'Review.', provider: 'alpha', model: 'allowed-model' }
    const ctx = await setup({ provider: 'mock', withModelSelection: true, rolesForTest: [role] })
    const agent = modelSelectionSetupAgent(ctx)
    const dispatches: TeamDispatch[] = []
    ctx.provide('agentTeams', {
      isEnabled: () => true,
      appliedTeam: () => ({ id: 'review', name: 'Review', roles: [role] }),
      dispatchesOf: () => [...dispatches],
      recordDispatch: async (_agent: unknown, dispatch: TeamDispatch) => {
        const index = dispatches.findIndex(item => item.callId === dispatch.callId)
        if (index < 0) dispatches.push(dispatch)
        else dispatches[index] = dispatch
      },
    } as never)
    ctx.provide('sessionQuery', {
      observeSession: async () => ({ projections: { values: { subagentCatalog: [] } }, [Symbol.dispose]() {} }),
    } as never)
    const message = createUserMessage({ content: [{ type: 'text', text: 'Review this.' }], source: { kind: 'user' } })
    const signal = new AbortController().signal
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(dispatches).toMatchObject([{ status: 'failed', error: expect.any(String) }])
    expect(agent.session.ownEvents().filter(event => event.type === 'subagent/catalog')).toHaveLength(0)
  })

  it('marks a persisted starting dispatch uncertain after restart and does not repeat it', async () => {
    const started: unknown[] = []
    const role = { name: 'reviewer', responsibilityPrompt: 'Review.' }
    const ctx = await setup({ provider: 'mock' }, { onStart: request => { started.push(request) } })
    const agent = modelSelectionSetupAgent(ctx)
    const message = createUserMessage({ content: [{ type: 'text', text: 'Review this.' }], source: { kind: 'user' } })
    const digest = createHash('sha256').update(agent.id).update('\0').update(message.id).update('\0').update(role.name).digest('hex')
    const dispatches: TeamDispatch[] = [{
      callId: ToolCallId(`team-auto-${digest.slice(0, 32)}`), role: role.name, title: 'Review this.', status: 'starting',
    }]
    ctx.provide('agentTeams', {
      isEnabled: () => true,
      appliedTeam: () => ({ id: 'review', name: 'Review', roles: [role] }),
      dispatchesOf: () => [...dispatches],
      recordDispatch: async (_agent: unknown, dispatch: TeamDispatch) => { dispatches[0] = dispatch },
    } as never)
    const signal = new AbortController().signal
    await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    expect(dispatches[0]?.status).toBe('uncertain')
    expect(started).toEqual([])
  })

  it('persists automatic dispatch transitions through Agent Teams before publishing activations', async () => {
    const storageRoot = mkdtempSync(join(tmpdir(), 'dsh-auto-team-dispatch-'))
    const starts: string[] = []
    const ctx = await setup({ provider: 'mock' }, { onStart: request => { starts.push(request.label ?? '') } })
    try {
      await ctx.plugin(JsonlSessionPersistence, { root: storageRoot, compression: 'none' })
      await ctx.plugin(TeamService)
      ctx.provide('sessionQuery', {
        observeSession: async () => ({
          projections: { values: { subagentCatalog: [] } },
          [Symbol.dispose]() {},
        }),
      } as never)
      const agent = modelSelectionSetupAgent(ctx)
      const roles = [{ name: 'reviewer', responsibilityPrompt: 'Find material risks.' }]
      ctx.agentTeams.registerCatalog(() => ({ teams: [{ id: 'review', name: 'Review', roleNames: ['reviewer'] }], roles }))
      await ctx.agentTeams.setEnabled(agent, true)
      await ctx.agentTeams.applySavedTeam(agent, 'review')
      const message = createUserMessage({ content: [{ type: 'text', text: 'Review this change.' }], source: { kind: 'user' } })
      const signal = new AbortController().signal
      await agentEvents(ctx, agent).waterfall(
        'agent/pre-step',
        { modelSelection: { provider: 'mock', model: 'mock' }, messages: [message], turn: 1, step: 1, signal },
        () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
      )

      expect(starts).toEqual(['reviewer · Review this change.'])
      expect(ctx.agentTeams.dispatchesOf(agent)).toMatchObject([
        { role: 'reviewer', title: 'Review this change.', status: 'started' },
      ])
      expect(agent.session.ownEvents().filter(event => event.type === 'team/dispatch')).toHaveLength(3)
    } finally {
      await ctx.fiber.dispose()
      rmSync(storageRoot, { recursive: true, force: true })
    }
  })
})
