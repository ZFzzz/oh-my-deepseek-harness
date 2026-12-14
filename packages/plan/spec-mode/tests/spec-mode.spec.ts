/**
 * Spec mode through the real skill, tool, command, projection, and store
 * services: two Sessions in one project, one enabled and one not, plus a
 * restart and a fork that restore the logged mode. Only the model is absent —
 * the catalog, the `skill` loader, and a user-explicit invocation are the
 * shipped consumers.
 */

import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { defineContentToolFixture, executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { provideWorkingDirectoryFixture, unsupportedInbox, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, ToolCallId, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, Session, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session'
import SystemPrompt, { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import AgentRegistry, { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import * as toolSkill from '@deepseek-ai/dsh-tool-skill'
import SpecModeController, { SPEC_KIT_SETUP_STEPS } from '@deepseek-ai/dsh-spec-mode'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import * as askUserTool from '@deepseek-ai/dsh-tool-ask-user'

const tempDirs: string[] = []
const signal = new AbortController().signal

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function writeSkill(root: string, name: string, description: string, body: string): Promise<void> {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`)
}

/** One Spec Kit project: a git marker for the project root plus two skill families. */
async function project(withSpecKit = true): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-spec-mode-'))
  tempDirs.push(root)
  await mkdir(join(root, '.git'), { recursive: true })
  await writeSkill(join(root, '.nqh/skills'), 'plain-skill', 'An ordinary project skill.', 'plain-skill body.')
  if (withSpecKit) {
    await writeSkill(join(root, '.nqh/skills'), 'speckit-specify', 'Create the feature spec from a request.', 'speckit-specify body.')
    await writeSkill(join(root, '.nqh/skills'), 'speckit-plan', 'Turn the spec into a technical plan.', 'speckit-plan body.')
  }
  return root
}

async function setup(): Promise<Context> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-spec-mode-home-'))
  tempDirs.push(home)
  const ctx = new Context()
  provideWorkingDirectoryFixture(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(askUserTool)
  await ctx.plugin(SkillFileSystem, {
    dshHome: join(home, '.dsh'),
    agentsHome: join(home, '.agents'),
    watch: false,
  })
  await ctx.plugin(toolSkill)
  await ctx.plugin(SpecModeController)
  return ctx
}

/** One detached Session in `cwd`, the shape the shipped consumers read. */
function sessionIn(cwd: string, id: string): Session {
  const sessionId = SessionId(id)
  return Session.create(sessionId, [], { version: SESSION_FORMAT_VERSION, id: sessionId, createdAt: 0, cwd, isSeeded: false })
}

/** An Agent over `session`; the shipped consumers only read ctx, id, and session. */
function agentOver(ctx: Context, session: Session): Agent {
  return {
    ctx,
    id: session.id,
    options: {},
    session,
    model: unsupportedModel(),
    inbox: unsupportedInbox(),
    status: 'running',
    send: () => {},
    followup: () => {},
    steer: () => {},
    inject: () => {},
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
}

/** Assemble one step and return the events it added, as the loop would publish them. */
async function assemble(agent: Agent, messages: UserMessage[] = []): Promise<SessionEvent[]> {
  const before = agent.session.seq
  const decision = await agentEvents(agent.ctx, agent).waterfall(
    'agent/pre-step',
    { modelSelection: { provider: 'mock', model: 'mock' }, messages, turn: 1, step: 1, signal },
    () => Promise.resolve({ kind: 'enter' as const, messages }),
  )
  if (decision.kind === 'reject') throw new Error('the step was rejected')
  for (const message of decision.messages) {
    agent.session.append('user/message', message, { surfaceOp: 'append' })
  }
  return agent.session.snapshotEvents().slice(Number(before))
}

/** Model-facing catalog entries published by one assembly. */
function catalogNames(events: readonly SessionEvent[]): string[] {
  for (const event of events) {
    if (event.type !== 'user/message' || event.data.source.kind !== 'skill-catalog') continue
    return event.data.source.entries.map(entry => entry.name)
  }
  return []
}

/** The catalog a Session's own skill reads see, sorted by name. */
async function listNames(ctx: Context, agent: Agent, cwd: string): Promise<string[]> {
  return (await ctx.skills.list({ cwd, scope: agent })).map(skill => skill.name)
}

/** Names of the skill bodies one assembly injected for an explicit invocation. */
function injectedNames(events: readonly SessionEvent[]): string[] {
  return events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'skill-invocation'
    ? [event.data.source.name]
    : [])
}

describe('spec mode over the shipped skill consumers', () => {
  it('keeps Spec Kit tool access blocked through task-specific rounds and unlocks only after Host confirmation', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, ctx.sessions.create(SessionId('grill-multi-round'), { meta: { cwd: root } }))
    ctx.agents.register(agent)
    const asked: string[] = []
    let reviewCount = 0
    ctx.on('user-questions/request', async request => {
      asked.push(...request.questions.map(question => question.question))
      const review = request.questions.some(question => question.id === 'grill-consensus-review')
      if (review) reviewCount++
      return { answers: request.questions.map(question => ({
        id: question.id,
        selected: [question.id === 'grill-consensus-review'
          ? reviewCount === 1 ? 'Revise consensus' : 'Confirm consensus'
          : question.options?.[0]?.label ?? 'answer'],
      })) }
    })
    ctx.specMode.set(agent, true)
    ctx.specMode.setGrill(agent, true)
    ctx.specMode.set(agent, true)
    ctx.tools.register(defineContentToolFixture({ name: 'subagent', description: 'Start delegated work', parameters: {}, async execute() { return [{ type: 'text', text: 'started' }] } }))
    const delegated = await executeToolFixture(ctx, { signal, callId: ToolCallId('blocked-subagent'), name: 'subagent', arguments: {}, agent })
    expect(delegated.isError).toBe(true)
    expect(JSON.stringify(delegated.content)).toContain('confirmed consensus')
    expect(await listNames(ctx, agent, root)).toEqual(['plain-skill'])

    for (const [id, question, options] of [
      ['clarify-users', 'Which users will rely on this workflow?', ['Editors', 'Reviewers']],
      ['clarify-acceptance', 'What result proves this is complete?', ['Exported project', 'Preview only']],
    ] as const) {
      const result = await executeToolFixture(ctx, {
        signal, callId: ToolCallId(id), name: 'ask_user_question', agent,
        arguments: { questions: [{ id, question, options: options.map(label => ({ label })) }] },
      })
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
    }
    const firstConsensus = { goal: 'Build a review flow', users: 'Editors', constraints: ['Preserve originals'], acceptance: ['Preview only'], outOfScope: ['Cloud sync'] }
    await executeToolFixture(ctx, {
      signal, callId: ToolCallId('grill-proposal'), name: 'grill_propose_consensus', agent,
      arguments: firstConsensus,
    })
    expect(ctx.specMode.get(agent).consensusConfirmed).toBe(false)
    const consensus = { ...firstConsensus, acceptance: ['Exported project'] }
    const proposed = await executeToolFixture(ctx, {
      signal, callId: ToolCallId('grill-proposal-revised'), name: 'grill_propose_consensus', agent,
      arguments: consensus,
    })
    expect(asked).toHaveLength(4)
    expect(asked[0]).toContain('Which users')
    expect(asked[1]).toContain('What result')
    expect(asked[2]).toContain('accurate and complete')
    expect(asked[3]).toContain('accurate and complete')
    expect(JSON.stringify(proposed.content)).toContain('confirmed')
    expect(ctx.specMode.get(agent)).toMatchObject({ grillActive: true, consensus: JSON.stringify(consensus, null, 2), consensusConfirmed: true, proposalId: "grill-proposal-revised" })
    expect(await listNames(ctx, agent, root)).toContain('speckit-specify')
    const observed: string[] = []
    ctx.on('session/event', (_session, event) => { if (event.type === 'user/message') observed.push(event.data.source.kind) }, { global: true })
    agent.session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'New independent task' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    expect(observed).toContain('user')
    await Promise.resolve()
    expect(ctx.specMode.get(agent)).toMatchObject({ grillActive: true, consensus: null, consensusConfirmed: false, proposalId: null })
    expect(await listNames(ctx, agent, root)).toEqual(['plain-skill'])
  })

  it('keeps consensus unconfirmed when the Host question is cancelled', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, sessionIn(root, 'grill-cancelled-review'))
    ctx.agents.register(agent)
    ctx.specMode.setGrill(agent, true)
    ctx.on('user-questions/request', () => { throw new Error('question cancelled') })
    const controller = new AbortController()
    const result = await executeToolFixture(ctx, {
      signal: controller.signal, callId: ToolCallId('grill-cancelled'), name: 'grill_propose_consensus', agent,
      arguments: { goal: 'Clarify', users: 'Editors', constraints: [], acceptance: ['Approved'], outOfScope: [] },
    })
    expect(result.isError).toBe(true)
    expect(ctx.specMode.get(agent)).toMatchObject({ grillActive: true, consensusConfirmed: false })
  })

  it('does not let an older concurrent proposal confirmation overwrite the latest proposal', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, sessionIn(root, 'grill-concurrent-review'))
    ctx.agents.register(agent)
    ctx.specMode.setGrill(agent, true)
    const answers = [
      Promise.withResolvers<{ answers: { id: string; selected: string[] }[] }>(),
      Promise.withResolvers<{ answers: { id: string; selected: string[] }[] }>(),
    ]
    let index = 0
    ctx.on('user-questions/request', () => answers[index++]!.promise)
    const first = executeToolFixture(ctx, {
      signal, callId: ToolCallId('grill-old'), name: 'grill_propose_consensus', agent,
      arguments: { goal: 'Old goal', users: 'Editors', constraints: [], acceptance: ['Old'], outOfScope: [] },
    })
    const second = executeToolFixture(ctx, {
      signal, callId: ToolCallId('grill-new'), name: 'grill_propose_consensus', agent,
      arguments: { goal: 'New goal', users: 'Editors', constraints: [], acceptance: ['New'], outOfScope: [] },
    })
    await Promise.resolve()
    answers[1]!.resolve({ answers: [{ id: 'grill-consensus-review', selected: ['Confirm consensus'] }] })
    const latest = await second
    expect(ctx.specMode.get(agent).consensusConfirmed).toBe(true)
    answers[0]!.resolve({ answers: [{ id: 'grill-consensus-review', selected: ['Confirm consensus'] }] })
    const stale = await first
    expect(JSON.stringify(latest.content)).toContain('confirmed')
    expect(JSON.stringify(stale.content)).toContain('not confirmed')
    expect(ctx.specMode.get(agent)).toMatchObject({ consensus: JSON.stringify({ goal: 'New goal', users: 'Editors', constraints: [], acceptance: ['New'], outOfScope: [] }, null, 2), proposalId: 'grill-new', consensusConfirmed: true })
  })
  it('hides Spec Kit skills from a disabled Session while its sibling in the same project sees them', async () => {
    const ctx = await setup()
    const root = await project()
    const disabled = agentOver(ctx, sessionIn(root, 'spec-mode-off'))
    const enabled = agentOver(ctx, sessionIn(root, 'spec-mode-on'))

    expect(ctx.specMode.get(disabled)).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    expect(catalogNames(await assemble(disabled))).toEqual(['plain-skill'])

    ctx.specMode.set(enabled, true)
    expect(ctx.specMode.get(enabled)).toEqual({ active: true, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    expect(catalogNames(await assemble(enabled))).toEqual(['plain-skill', 'speckit-plan', 'speckit-specify'])
    // The disabled sibling keeps its own catalog; the mode is per Session, not per project.
    expect(await listNames(ctx, disabled, root)).toEqual(['plain-skill'])
  })

  it('republishes the catalog when the switch turns off inside the Session', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, sessionIn(root, 'spec-mode-replacement'))

    ctx.specMode.set(agent, true)
    expect(catalogNames(await assemble(agent))).toEqual(['plain-skill', 'speckit-plan', 'speckit-specify'])
    // Off again: the next step publishes the replacement catalog without the family,
    // so the model sees the withdrawal instead of a stale list.
    ctx.specMode.set(agent, false)
    expect(catalogNames(await assemble(agent))).toEqual(['plain-skill'])
    const catalogs = agent.session.snapshotEvents().flatMap((event) => {
      if (event.type !== 'user/message') return []
      const source = event.data.source
      return source.kind === 'skill-catalog' ? [source] : []
    })
    expect(catalogs).toHaveLength(2)
    expect(catalogs[1]).toMatchObject({ update: true })
  })

  it('refuses to load a Spec Kit body while off and loads it while on', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, sessionIn(root, 'spec-mode-load'))

    const denied = await executeToolFixture(ctx, {
      signal,
      callId: ToolCallId('denied'),
      name: 'skill',
      arguments: { name: 'speckit-specify' },
      agent,
    })
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied.content)).toContain('unknown or no longer available')

    // An ordinary project skill still loads in the same disabled Session.
    const ordinary = await executeToolFixture(ctx, {
      signal,
      callId: ToolCallId('ordinary'),
      name: 'skill',
      arguments: { name: 'plain-skill' },
      agent,
    })
    expect(ordinary.isError).toBe(false)
    expect(JSON.stringify(ordinary.content)).toContain('plain-skill body.')

    ctx.specMode.set(agent, true)
    const admitted = await executeToolFixture(ctx, {
      signal,
      callId: ToolCallId('admitted'),
      name: 'skill',
      arguments: { name: 'speckit-specify' },
      agent,
    })
    expect(admitted.isError).toBe(false)
    expect(JSON.stringify(admitted.content)).toContain('speckit-specify body.')
  })

  it('treats an explicit /speckit-* line as ordinary prose while off and injects the body while on', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, sessionIn(root, 'spec-mode-gesture'))
    const line = (): UserMessage => createUserMessage({
      content: [{ type: 'text', text: '/speckit-plan the checkout flow' }],
      source: { kind: 'user' },
    })

    expect(injectedNames(await assemble(agent, [line()]))).toEqual([])

    ctx.specMode.set(agent, true)
    expect(injectedNames(await assemble(agent, [line()]))).toEqual(['speckit-plan'])
  })

  it('switches through the /spec command and reports the official setup steps in an uninitialized project', async () => {
    const ctx = await setup()
    const root = await project(false)
    const agent = agentOver(ctx, sessionIn(root, 'spec-mode-command'))

    const enable = await ctx.commands.execute(agent, '/spec on', [], signal)
    const enableText = enable?.result.kind === 'success' ? enable.result.text ?? '' : ''
    expect(enableText).toContain('No Spec Kit skills were found')
    for (const step of SPEC_KIT_SETUP_STEPS.split('\n')) expect(enableText).toContain(step)
    expect(enableText).toContain('uv tool install specify-cli')
    expect(ctx.specMode.get(agent)).toEqual({ active: true, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    expect(agent.session.snapshotEvents().filter(event => event.type === 'spec/mode')).toHaveLength(1)

    const disable = await ctx.commands.execute(agent, '/spec off', [], signal)
    expect(disable?.result).toEqual({
      kind: 'success',
      text: 'Spec mode off. Spec Kit skills are hidden from the catalog, the skill tool, and explicit invocation; the project files stay in place.',
    })
    expect(ctx.specMode.get(agent)).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    expect((await ctx.commands.execute(agent, '/spec sideways', [], signal))?.result.kind).toBe('error')
    // Repeating a selection is a no-op that reports the existing state and adds no event.
    expect((await ctx.commands.execute(agent, '/spec off', [], signal))?.result).toEqual({
      kind: 'success',
      text: 'Spec mode is already off.',
    })
    await ctx.commands.execute(agent, '/spec on', [], signal)
    const repeat = await ctx.commands.execute(agent, '/spec on', [], signal)
    expect(repeat?.result).toEqual({
      kind: 'success',
      text: `Spec mode is already on. No Spec Kit skills were found for this project yet.\n${SPEC_KIT_SETUP_STEPS}`,
    })
    expect(agent.session.snapshotEvents().filter(event => event.type === 'spec/mode')).toHaveLength(3)
  })

  it('reports the available Spec Kit skills when the project is initialized', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, sessionIn(root, 'spec-mode-ready'))

    const enable = await ctx.commands.execute(agent, '/spec on', [], signal)
    expect(enable?.result).toEqual({
      kind: 'success',
      text: 'Spec mode on. Available Spec Kit skills: speckit-plan, speckit-specify.',
    })
  })

  it('restores the logged mode after a restart and a fork, and folds an older Session to off', async () => {
    const ctx = await setup()
    const root = await project()
    const live = ctx.sessions.create(SessionId('spec-mode-live'), { meta: { cwd: root } })
    const liveAgent = agentOver(ctx, live)
    ctx.specMode.set(liveAgent, true)
    expect(catalogNames(await assemble(liveAgent))).toContain('speckit-specify')

    // Restart: the persisted log is replayed into a new Session object.
    const replayed = ctx.sessions.create(SessionId('spec-mode-replayed'), {
      seed: live.snapshotEvents(),
      meta: { cwd: root },
    })
    const replayedAgent = agentOver(ctx, replayed)
    expect(ctx.specMode.get(replayedAgent)).toEqual({ active: true, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    expect(await listNames(ctx, replayedAgent, root)).toContain('speckit-specify')

    // Fork: the child inherits the logged mode.
    const forked = ctx.sessions.fork(live, undefined, SessionId('spec-mode-forked'))
    const forkedAgent = agentOver(ctx, forked)
    expect(ctx.specMode.get(forkedAgent)).toEqual({ active: true, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    expect(await listNames(ctx, forkedAgent, root)).toContain('speckit-specify')

    // A Session logged before Spec mode existed folds to off.
    const legacy = agentOver(ctx, sessionIn(root, 'spec-mode-legacy'))
    expect(ctx.specMode.get(legacy)).toEqual({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null })
    expect(catalogNames(await assemble(legacy))).toEqual(['plain-skill'])
  })

  it('keeps ordinary chat and ordinary skills working beside the gate', async () => {
    const ctx = await setup()
    const root = await project()
    const agent = agentOver(ctx, sessionIn(root, 'spec-mode-bystander'))
    const chat = createUserMessage({ content: [{ type: 'text', text: 'hello there' }], source: { kind: 'user' } })

    const events = await assemble(agent, [chat])
    expect(catalogNames(events)).toEqual(['plain-skill'])
    expect(injectedNames(events)).toEqual([])
    expect(events.filter(event => event.type === 'user/message')).toHaveLength(2)
    expect(await ctx.skills.list({ cwd: root, scope: agent })).toEqual([
      expect.objectContaining({ name: 'plain-skill' }),
    ])
    // A lookup that names no viewing scope, or a scope that is not a live agent,
    // cannot resolve a logged mode: the default is off, so the family stays hidden.
    expect((await ctx.skills.list({ cwd: root })).map(skill => skill.name)).toEqual(['plain-skill'])
    expect((await ctx.skills.list({ cwd: root, scope: {} })).map(skill => skill.name)).toEqual(['plain-skill'])
  })

  it('composes /ponytail alongside Spec and Grill-me and injects its prompt section', async () => {
    const ctx = await setup()
    const root = await project()
    const session = ctx.sessions.create(SessionId('ponytail-compose'), { meta: { cwd: root } })
    const agent = agentOver(ctx, session)
    ctx.agents.register(agent)

    ctx.specMode.set(agent, true)
    ctx.specMode.setGrill(agent, true)
    expect(renderPrompt(await ctx.systemPrompt.assemble({ agent, scope: agent }))).not.toContain('## Ponytail mode')

    const onResult = await ctx.commands.execute(agent, '/ponytail on', [], signal)
    expect(onResult?.result.kind).toBe('success')
    expect(ctx.specMode.get(agent)).toMatchObject({
      active: true,
      grillActive: true,
      ponytailActive: true,
      ponytailLevel: 'full',
    })
    expect(renderPrompt(await ctx.systemPrompt.assemble({ agent, scope: agent }))).toContain('## Ponytail mode (active level: full)')

    const ultraResult = await ctx.commands.execute(agent, '/ponytail ultra', [], signal)
    expect(ultraResult?.result.kind).toBe('success')
    expect(ctx.specMode.get(agent)).toMatchObject({
      active: true,
      grillActive: true,
      ponytailActive: true,
      ponytailLevel: 'ultra',
    })
    expect(renderPrompt(await ctx.systemPrompt.assemble({ agent, scope: agent }))).toContain('## Ponytail mode (active level: ultra)')

    const forked = ctx.sessions.fork(session, undefined, SessionId('ponytail-forked'))
    expect(ctx.specMode.get(agentOver(ctx, forked))).toMatchObject({
      active: true,
      grillActive: true,
      ponytailActive: true,
      ponytailLevel: 'ultra',
    })

    const offResult = await ctx.commands.execute(agent, '/ponytail off', [], signal)
    expect(offResult?.result.kind).toBe('success')
    expect(ctx.specMode.get(agent)).toEqual({
      active: true,
      grillActive: true,
      consensus: null,
      consensusConfirmed: false,
      proposalId: null,
    })
    expect(renderPrompt(await ctx.systemPrompt.assemble({ agent, scope: agent }))).not.toContain('## Ponytail mode')
  })
})
