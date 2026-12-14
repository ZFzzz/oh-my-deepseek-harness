/** Configured roles affect recorded child instructions and validated model routing. */

import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { ReasoningEffortId, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import TeamService from '@deepseek-ai/dsh-agent-team'
import { MockAdapter } from '../../../core/agent-loop/tests/mock-adapter.ts'
import SubagentModelSelectionConfig from '../src/model-selection-settings.ts'
import { assertSavedSubagentTeams, assertSubagentRoles } from '../src/roles.ts'
import { callSubagent, modelSelectionSetupAgent, setup, text } from './harness.ts'

describe('configured subagent roles', () => {
  it('reviews a plan and dispatches once only after explicit approval', async () => {
    let starts = 0
    const ctx = await setup({ provider: 'mock' }, { onStart: () => { starts++ } })
    const storageRoot = mkdtempSync(join(tmpdir(), 'dsh-team-review-'))
    try {
      await ctx.plugin(JsonlSessionPersistence, { root: storageRoot })
      await ctx.plugin(TeamService)
      await ctx.plugin(UserQuestionService)
      await ctx.plugin(SubagentModelSelectionConfig, {
        roles: [{ name: 'Reviewer', responsibilityPrompt: 'Review changes.' }],
        teams: [{ id: 'review', name: 'Review', roleNames: ['Reviewer'] }],
      })
      const agent = modelSelectionSetupAgent(ctx)
      await ctx.agentTeams.applySavedTeam(agent, 'review')
      let choice = 'Decline'
      ctx.on('user-questions/request', (request) => {
        expect(request.questions[0]?.intent?.kind).toBe('plan-review')
        return Promise.resolve({ answers: [{ id: 'team-review', selected: [choice] }] })
      })
      const signal = new AbortController().signal
      const toolSet = await ctx.tools.resolve({ agent, modelSelection: { provider: 'mock', model: 'mock' }, signal })
      const call = (id: string) => executeToolFixture(ctx, {
        callId: ToolCallId(id), name: 'team_review_dispatch', signal, agent, toolSet,
        arguments: { title: 'Review change', plan: 'Inspect the patch.', role: 'Reviewer', task: 'Review the diff.' },
      })
      const declined = await call('declined-review')
      expect(declined.isError).toBe(false)
      expect(starts).toBe(0)
      choice = 'Approve'
      const approved = await call('approved-review')
      expect(approved.isError).toBe(false)
      expect(starts).toBe(1)
      expect((await call('approved-review')).isError).toBe(true)
      expect(starts).toBe(1)
      expect(ctx.sessionProjections.snapshot(agent.session).values.agentTeam?.dispatches).toMatchObject([
        { status: 'declined', role: 'Reviewer' }, { status: 'started', role: 'Reviewer' },
      ])
      toolSet.dispose()
    } finally {
      await ctx.fiber.dispose()
      rmSync(storageRoot, { recursive: true, force: true })
    }
  })
  it('validates saved team identities and role references', () => {
    const roles = [{ name: 'Reviewer', responsibilityPrompt: 'Review.' }]
    const team = { id: 'review', name: 'Review', roleNames: ['Reviewer'] }
    expect(() => { assertSavedSubagentTeams([team], roles) }).not.toThrow()
    expect(() => { assertSavedSubagentTeams([team, team], roles) }).toThrow('team ids')
    expect(() => { assertSavedSubagentTeams([{ ...team, roleNames: ['missing'] }], roles) }).toThrow('existing roles')
    expect(() => { assertSavedSubagentTeams([{ ...team, roleNames: [] }], roles) }).toThrow('existing roles')
  })

  it('uses the applied team snapshot for both prompt guidance and delegation', async () => {
    let child: SubagentStartRequest | undefined
    const ctx = await setup({ provider: 'mock' }, { onStart: (request) => { child = request } })
    const storageRoot = mkdtempSync(join(tmpdir(), 'dsh-team-role-'))
    try {
      await ctx.plugin(JsonlSessionPersistence, { root: storageRoot })
      await ctx.plugin(TeamService)
      await ctx.plugin(SubagentModelSelectionConfig, {
        roles: [
          { name: 'Reviewer', responsibilityPrompt: 'Review original instructions.', provider: 'alpha', model: 'original-model', reasoningEffort: 'low' },
          { name: 'Coder', responsibilityPrompt: 'Implement.' },
        ],
        teams: [{ id: 'review', name: 'Review team', roleNames: ['Reviewer'] }],
      })
      ctx.llm.registerAdapter(['alpha'], new MockAdapter([], {
        efforts: [{ id: ReasoningEffortId('low'), name: 'Low' }],
      }))
      const agent = modelSelectionSetupAgent(ctx)
      await ctx.agentTeams.applySavedTeam(agent, 'review')
      vi.spyOn(ctx.subagentModelSelection, 'roles').mockReturnValue([
        { name: 'Reviewer', responsibilityPrompt: 'Changed instructions.', provider: 'alpha', model: 'changed-model', reasoningEffort: 'low' },
        { name: 'Coder', responsibilityPrompt: 'Implement.' },
      ])
      const result = await callSubagent(ctx, { role: 'Reviewer', description: 'Review change', prompt: 'Inspect it.' })
      expect(result.isError).toBe(false)
      expect(child?.prompt).toEqual([{ type: 'text', text: 'Role: Reviewer\n\nResponsibilities:\nReview original instructions.\n\nTask:\nInspect it.' }])
      expect(child?.agentOptions).toMatchObject({ provider: 'alpha', model: 'original-model', reasoningEffort: 'low' })
      const excluded = await callSubagent(ctx, { role: 'Coder', description: 'Code', prompt: 'Implement.' })
      expect(excluded.isError).toBe(true)
      expect(text(excluded)).toContain('unknown subagent role')
      const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
      const guidance = assembly.contexts.map(section => section.text).join('\n')
      expect(guidance).toContain('Review original instructions.')
      expect(guidance).not.toContain('Changed instructions.')
      expect(guidance).not.toContain('Implement.')
    } finally {
      await ctx.fiber.dispose()
      rmSync(storageRoot, { recursive: true, force: true })
    }
  })
  it('rejects duplicate names, empty responsibilities, and partial model routes', () => {
    const role = { name: 'Reviewer', responsibilityPrompt: 'Review changes.' }
    expect(() => { assertSubagentRoles([role, role]) }).toThrow('must be unique')
    expect(() => { assertSubagentRoles([{ ...role, name: ' Reviewer' }]) }).toThrow('surrounding whitespace')
    expect(() => { assertSubagentRoles([{ ...role, responsibilityPrompt: '  ' }]) }).toThrow('responsibility prompt')
    expect(() => { assertSubagentRoles([{ ...role, provider: 'alpha' }]) }).toThrow('provider and model together')
    expect(() => { assertSubagentRoles([{ ...role, provider: '', model: 'fast' }]) }).toThrow('provider and model together')
    expect(() => { assertSubagentRoles([{ ...role, reasoningEffort: 'low' }]) }).toThrow('provider and model together')
  })

  it('rejects a saved role effort without an exact provider and model before startup', async () => {
    let starts = 0
    const ctx = await setup({ provider: 'mock' }, {
      capabilities: { agentOptions: false }, onStart: () => { starts++ },
    })
    await ctx.plugin(SubagentModelSelectionConfig, {
      roles: [{ name: 'Worker', responsibilityPrompt: 'Work.' }],
    })
    vi.spyOn(ctx.subagentModelSelection, 'roles').mockReturnValue([
      { name: 'Worker', responsibilityPrompt: 'Work.', reasoningEffort: 'low' },
    ])

    const result = await callSubagent(ctx, { role: 'Worker', description: 'Work', prompt: 'Do the task.' })

    expect(result.isError).toBe(true)
    expect(text(result)).toContain('does not support the selected role')
    expect(starts).toBe(0)
  })

  it('records selected responsibilities in the child prompt and labels the activation', async () => {
    let child: SubagentStartRequest | undefined
    const ctx = await setup({ provider: 'mock' }, { onStart: (request) => { child = request } })
    await ctx.plugin(SubagentModelSelectionConfig, {
      roles: [{ name: 'Reviewer', responsibilityPrompt: 'Find reproducible defects.' }],
    })
    const start = vi.spyOn(ctx.subagents, 'startActivation')

    const result = await callSubagent(ctx, { role: 'Reviewer', description: 'Review auth changes', prompt: 'Check the diff.' })

    expect(result.isError).toBe(false)
    expect(child?.prompt).toEqual([{ type: 'text', text: 'Role: Reviewer\n\nResponsibilities:\nFind reproducible defects.\n\nTask:\nCheck the diff.' }])
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ label: 'Reviewer · Review auth changes' }))
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(modelSelectionSetupAgent(ctx)))
    expect(assembly.contexts.map(section => section.text).join('\n')).toContain('Find reproducible defects.')
  })

  it('uses a role model without enabling arbitrary model overrides', async () => {
    let child: SubagentStartRequest | undefined
    const ctx = await setup({ provider: 'mock' }, { onStart: (request) => { child = request } })
    ctx.llm.registerAdapter(['alpha'], new MockAdapter([]))
    await ctx.plugin(SubagentModelSelectionConfig, {
      roles: [{ name: 'Coder', responsibilityPrompt: 'Implement the task.', provider: 'alpha', model: 'role-model' }],
    })
    const resolve = vi.spyOn(ctx.llm, 'resolveCallConfig')

    const result = await callSubagent(ctx, { role: 'Coder', description: 'Implement change', prompt: 'Do it.' })

    expect(result.isError).toBe(false)
    expect(child?.agentOptions).toMatchObject({ provider: 'alpha', model: 'role-model' })
    expect(resolve).toHaveBeenCalledWith({ provider: 'alpha', model: 'role-model' }, expect.any(AbortSignal))
    const override = await callSubagent(ctx, { role: 'Coder', description: 'Other model', prompt: 'Do it.', provider: 'alpha', model: 'other' })
    expect(override.isError).toBe(true)
    expect(text(override)).toContain('child model selection is disabled')
  })

  it('rejects unknown roles, unavailable role models, and incapable backends before starting', async () => {
    const ctx = await setup({ provider: 'mock' })
    const start = vi.spyOn(ctx.subagents, 'startActivation')
    await ctx.plugin(SubagentModelSelectionConfig, {
      roles: [{ name: 'Coder', responsibilityPrompt: 'Implement.', provider: 'missing', model: 'model' }],
    })
    const unknown = await callSubagent(ctx, { role: 'Missing', description: 'Check role', prompt: 'Do it.' })
    expect(unknown.isError).toBe(true)
    expect(text(unknown)).toContain('unknown subagent role')
    const missing = await callSubagent(ctx, { role: 'Coder', description: 'Check model', prompt: 'Do it.' })
    expect(missing.isError).toBe(true)
    expect(start).not.toHaveBeenCalled()

    const incapable = await setup({ provider: 'mock' }, { capabilities: { agentOptions: false } })
    await incapable.plugin(SubagentModelSelectionConfig, {
      roles: [{ name: 'Coder', responsibilityPrompt: 'Implement.', provider: 'alpha', model: 'fast' }],
    })
    const unsupported = await callSubagent(incapable, { role: 'Coder', description: 'Check backend', prompt: 'Do it.' })
    expect(unsupported.isError).toBe(true)
    expect(text(unsupported)).toContain("does not support the selected role's model")
  })
})
