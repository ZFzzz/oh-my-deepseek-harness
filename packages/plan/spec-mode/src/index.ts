/**
 * Spec mode is logged per-Session collaboration state for Spec-driven workflows:
 * while active, `/speckit-*` skills — from bundled defaults or the project's
 * `.nqh/skills/speckit-<command>/SKILL.md` trees — take part in the skill
 * catalog, the `skill` loader tool, and a user-explicit `/speckit-*` invocation. While
 * inactive (the default, including every Session logged before this package
 * existed) those three paths reject the same names at their decision points:
 * the catalog omits them, the loader reports an unknown skill, and an explicit
 * `/speckit-*` line stays ordinary prose. Other skills and ordinary chat are
 * unaffected, and the project files are never touched.
 *
 * State lives in one log-only whole-value `spec/mode` event; the `spec`
 * projection folds the Session log, so resume, fork, and restart restore it
 * without a live mirror. A Session that never logged the event folds to
 * inactive.
 *
 * See packages/plan/spec-mode/README.md.
 *
 * @module @deepseek-ai/dsh-spec-mode
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { readFileSync } from 'node:fs'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z as zod } from 'zod'
import type { ZodType } from 'zod'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { SkillSummary, SkillViewOptions } from '@deepseek-ai/dsh-skill'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-user-questions'
import type {} from '@deepseek-ai/dsh-subagent'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { PonytailLevel, SpecProjection, SpecUnitState } from './types.ts'
export type * from './types.ts'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Whether Spec mode is in force from this point on: log-only, non-surface,
     * whole-value replace. The last `spec/mode` wins; a log with none folds to
     * inactive through the projection unit's fold.
     */
    'spec/mode': { active: boolean }
    /** Per-Session Grill-me toggle, proposed structured consensus, Host confirmation, and review identity. */
    'grill/state': { active: boolean; consensus: string | null; confirmed: boolean; proposalId: string | null }
    /** Composable per-Session Ponytail lazy-senior-dev toggle (orthogonal to Standard / Grill-me / Spec). */
    'ponytail/state': { active: boolean; level: PonytailLevel }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    specMode: SpecModeController
  }
}

/** The skill-name prefix Spec Kit's `dsh` integration installs. */
export const SPECKIT_SKILL_PREFIX = 'speckit-'
const GRILL_SKILL = readFileSync(new URL('../skills/grill-me/SKILL.md', import.meta.url), 'utf8')
const PONYTAIL_SKILL = readFileSync(new URL('../skills/ponytail/SKILL.md', import.meta.url), 'utf8')

/** Explicitly read-only tools admitted for research while the Grill gate is closed. */
const GRILL_READ_ONLY_TOOLS = new Set([
  'read', 'read_image', 'glob', 'grep', 'web_search', 'web_fetch', 'docs_read',
  'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
  'agent_browser_snapshot', 'agent_browser_get', 'agent_browser_tabs',
  'desktop_status', 'desktop_permissions', 'desktop_snapshot', 'desktop_screenshot',
])

interface GrillConsensusProposal {
  goal: string
  users: string
  constraints: string[]
  acceptance: string[]
  outOfScope: string[]
}

/**
 * Setup guidance shown when an enabled Session finds no Spec Kit skills.
 * Spec mode displays these steps and never runs an installer.
 */
export const SPEC_KIT_SETUP_STEPS = [
  `Add custom project Spec skills under ${'`.nqh/skills/speckit-<command>/SKILL.md`'}; Spec mode picks them up without a restart.`,
  'To use the external Spec Kit CLI, install `uv tool install specify-cli` and place generated `speckit-*` skills in `.nqh/skills/`.',
].join('\n')

/**
 * Return whether a skill name belongs to the Spec Kit command family.
 * @param name - kebab-case skill name.
 * @returns whether Spec mode owns the admission decision for this name.
 */
export function isSpecKitSkill(name: string): boolean {
  return name.startsWith(SPECKIT_SKILL_PREFIX) && name.length > SPECKIT_SKILL_PREFIX.length
}

const ponytailLevelSchema = zod.union([zod.literal('lite'), zod.literal('full'), zod.literal('ultra')])

const specUnitStateSchema: ZodType<SpecUnitState> = zod.object({
  active: zod.boolean(),
  grillActive: zod.boolean(),
  consensus: zod.string().nullable(),
  consensusConfirmed: zod.boolean(),
  proposalId: zod.string().nullable(),
  ponytailActive: zod.boolean().optional(),
  ponytailLevel: ponytailLevelSchema.optional(),
}).strict()

/** Wire payload schema of the `spec` projection. */
const specProjectionSchema: ZodType<SpecProjection> = zod.object({
  active: zod.boolean(),
  grillActive: zod.boolean(),
  consensus: zod.string().nullable(),
  consensusConfirmed: zod.boolean(),
  proposalId: zod.string().nullable(),
  ponytailActive: zod.boolean().optional(),
  ponytailLevel: ponytailLevelSchema.optional(),
})

function projectSpecView(state: SpecUnitState): SpecProjection {
  return {
    active: state.active,
    grillActive: state.grillActive,
    consensus: state.consensus,
    consensusConfirmed: state.consensusConfirmed,
    proposalId: state.proposalId,
    ...(state.ponytailActive === true
      ? { ponytailActive: true, ponytailLevel: state.ponytailLevel ?? 'full' }
      : {}),
  }
}

/** Projection of the committed Spec mode. */
export const specProjectionDefinition = {
  key: 'spec',
  stateVersion: 1,
  stateSchema: specUnitStateSchema,
  init: () => ({ active: false, grillActive: false, consensus: null, consensusConfirmed: false, proposalId: null }),
  apply: (state, event) => event.type === 'spec/mode'
    ? { ...state, active: event.data.active }
    : event.type === 'grill/state'
      ? { ...state, grillActive: event.data.active, consensus: event.data.consensus, consensusConfirmed: event.data.confirmed, proposalId: event.data.proposalId }
      : event.type === 'ponytail/state'
        ? (() => {
          const { ponytailActive: _pa, ponytailLevel: _pl, ...rest } = state
          return event.data.active
            ? { ...rest, ponytailActive: true, ponytailLevel: event.data.level }
            : rest
        })()
        : state,
  wire: {
    viewSchema: specProjectionSchema,
    view: projectSpecView,
  },
} satisfies ProjectionDefinition<'spec', SpecUnitState>

/** What one `set()` call did. */
export type SpecModeOutcome =
  /** The change was appended to the Session log now. */
  | 'committed'
  /** The requested state was already in force. */
  | 'noop'

/**
 * `ctx.specMode`: owns logged Spec mode, the `spec` projection, the `/spec`
 * command, and the admission gate that keeps `speckit-*` skills out of every
 * skill read while the Session's mode is inactive. Client carriers expose the
 * projection's `{ active }` view.
 */
export class SpecModeController extends Service {
  static inject = ['sessionProjections', 'skills', 'systemPrompt', 'tools']

  private specProjectionHandle: ProjectionHandle<SpecUnitState> | undefined

  constructor(ctx: Context) {
    super(ctx, 'specMode')
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    this.specProjectionHandle = await ctx.sessionProjections.register(specProjectionDefinition)
    ctx.effect(() => ctx.skills.registerGate({
      name: 'spec-mode',
      admits: (skill, options) => this.admits(skill, options),
    }), 'dsh-spec-mode: Spec Kit admission gate')
    ctx.effect(() => ctx.tools.guard((call) => {
      const agent = call.agent
      if (agent === undefined) return undefined
      const state = this.state(agent.session)
      if (!state.grillActive || state.consensusConfirmed) return undefined
      if (call.name === 'ask_user_question' || call.name === 'grill_propose_consensus' || GRILL_READ_ONLY_TOOLS.has(call.name)) return undefined
      return 'Grill-me requires an explicitly confirmed consensus before tools with effects can run.'
    }), 'dsh-spec-mode: Grill-me tool execution gate')
    ctx.on('subagent/activation-admission', async ({ parent }, next) => {
      const state = this.state(parent.session)
      if (state.grillActive && !state.consensusConfirmed) {
        throw new SubagentError('Grill-me requires a Host-confirmed consensus before delegated work can start.', 'ACTIVATION_DENIED')
      }
      return next()
    }, { global: true })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message' || event.data.source.kind !== 'user') return
      const state = this.state(session)
      if (state.grillActive && state.consensusConfirmed) {
        queueMicrotask(() => {
          try {
            const current = this.state(session)
            if (current.grillActive && current.consensusConfirmed) {
              session.append('grill/state', { active: true, consensus: null, confirmed: false, proposalId: null })
            }
          } catch {
            // The Session may be deleted while the event callback unwinds.
          }
        })
      }
    }, { global: true })
    ctx.inject(['commands'], (commandCtx) => {
      commandCtx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-spec-mode'),
        name: 'spec',
        description: 'Enter or leave Spec mode for this project\'s Spec Kit skills',
        input: { hint: '[on|off]' },
        handler: async ({ agent, rawInput, signal }) => {
          const message = rawInput.trim()
          if (message !== '' && message !== 'on' && message !== 'off') {
            return { kind: 'error', text: `Unknown /spec argument "${message}". Use /spec on or /spec off.` }
          }
          if (message === 'off') {
            return {
              kind: 'success',
              text: this.set(agent, false) === 'committed'
                ? 'Spec mode off. Spec Kit skills are hidden from the catalog, the skill tool, and explicit invocation; the project files stay in place.'
                : 'Spec mode is already off.',
            }
          }
          const committed = this.set(agent, true) === 'committed'
          // The mode is logged before the check, so the gate admits the names
          // this lookup is about to read.
          const names = await this.projectSkillNames(agent, signal)
          if (names === undefined) {
            return {
              kind: 'success',
              text: `${committed ? 'Spec mode on.' : 'Spec mode is already on.'} This Session has no project directory to check for Spec Kit skills.\n${SPEC_KIT_SETUP_STEPS}`,
            }
          }
          return {
            kind: 'success',
            text: names.length > 0
              ? `${committed ? 'Spec mode on.' : 'Spec mode is already on.'} Available Spec Kit skills: ${names.join(', ')}.`
              : `${committed ? 'Spec mode on.' : 'Spec mode is already on.'} No Spec Kit skills were found for this project yet.\n${SPEC_KIT_SETUP_STEPS}`,
          }
        },
      })
      commandCtx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-spec-mode:grill'),
        name: 'grill',
        description: 'Clarify a decision through Grill-me and confirm its consensus',
        input: { hint: '[on|off]' },
        handler: async ({ agent, rawInput }) => {
          const message = rawInput.trim()
          if (message === 'off') {
            this.setGrill(agent, false)
            return { kind: 'success', text: 'Grill-me off for this Session.' }
          }
          if (message !== '' && message !== 'on') return { kind: 'error', text: 'Use /grill on or /grill off.' }
          this.setGrill(agent, true)
          return { kind: 'success', text: 'Grill-me enabled for this Session. I will clarify your current task one decision at a time, then present a structured consensus for your confirmation.' }
        },
      })
      commandCtx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-spec-mode:ponytail'),
        name: 'ponytail',
        description: 'Toggle Ponytail lazy-senior-dev mode (composable with Standard / Grill-me / Spec)',
        input: { hint: '[on|off|lite|full|ultra]' },
        handler: async ({ agent, rawInput }) => {
          const message = rawInput.trim().toLowerCase()
          if (message === 'off') {
            this.setPonytail(agent, false)
            return { kind: 'success', text: 'Ponytail mode off for this Session.' }
          }
          if (message === '' || message === 'on' || message === 'full') {
            this.setPonytail(agent, true, 'full')
            return { kind: 'success', text: 'Ponytail mode enabled (level: full). Smallest complete change only; no unnecessary abstractions or bloat.' }
          }
          if (message === 'lite' || message === 'ultra') {
            this.setPonytail(agent, true, message)
            return { kind: 'success', text: `Ponytail mode enabled (level: ${message}). Smallest complete change only; no unnecessary abstractions or bloat.` }
          }
          return { kind: 'error', text: 'Use /ponytail on, /ponytail off, or /ponytail lite|full|ultra.' }
        },
      })
    })

    ctx.tools.register(defineTool({
      name: 'grill_propose_consensus',
      description: 'Present a structured consensus after task-driven clarification. Call only when the user answers leave no material ambiguity; Host asks the user to confirm it.',
      parameters: {
        goal: { type: 'string', required: true },
        users: { type: 'string', required: true },
        constraints: { type: 'array', required: true, items: { type: 'string' } },
        acceptance: { type: 'array', required: true, items: { type: 'string' } },
        outOfScope: { type: 'array', required: true, items: { type: 'string' } },
      },
      output: { schema: { type: 'object', additionalProperties: false, properties: { confirmed: { type: 'boolean', required: true }, feedback: { type: 'string', required: true } } }, render: (_args, result) => [{ type: 'text', text: result.confirmed ? 'Consensus confirmed by the user.' : `Consensus was not confirmed. Continue clarification or revise it. ${result.feedback}` }] },
        execute: async (args: GrillConsensusProposal, exec: ToolRunContext) => {
        const agent = exec.agent
        if (agent === undefined || !this.get(agent).grillActive) throw new Error('Grill-me is not active for this Session')
        const consensus = JSON.stringify(args, null, 2)
        const proposalId = String(exec.callId)
        this.setGrill(agent, true, consensus, false, proposalId)
        const interaction = ctx.get('userQuestions')
        if (interaction === undefined) throw new Error('No user question channel is available to confirm Grill-me consensus')
        const answer = await interaction.ask({ agent, signal: exec.signal, questions: [{
          id: 'grill-consensus-review', header: 'Grill-me consensus', question: 'Is this structured consensus accurate and complete?', detail: consensus,
          options: [{ label: 'Confirm consensus', description: 'Approve this consensus and allow the next phase.' }, { label: 'Revise consensus', description: 'Return feedback and continue clarifying.' }],
        }] })
        const selected = answer.answers.find(item => item.id === 'grill-consensus-review')?.selected[0]
        const current = this.get(agent)
        const confirmed = selected === 'Confirm consensus' && current.consensus === consensus && current.proposalId === proposalId && !exec.signal.aborted
        if (current.consensus === consensus && current.proposalId === proposalId) this.setGrill(agent, true, consensus, confirmed, proposalId)
        else return { confirmed: false, feedback: 'The proposal changed during review; submit the latest consensus again.' }
        return { confirmed, feedback: confirmed ? 'Proceed using this confirmed structure.' : 'User has not approved; do not start Spec Kit work.' }
      },
    }))

    ctx.effect(() => ctx.systemPrompt.section({
      name: 'grill-me',
      order: 25,
      text: ({ agent }) => {
        if (agent === undefined) return ''
        const state = this.get(agent)
        if (!state.grillActive) return ''
        return `## Grill-me clarification\n${GRILL_SKILL}\n\nNous·Quest integration: use the ask_user_question tool for every user question. After the source skill's concise summary, call grill_propose_consensus; Host confirmation is mandatory, and only its confirmed response unlocks effects. ${state.consensusConfirmed ? `Host-confirmed consensus for this task:\n${state.consensus}` : 'No confirmed consensus exists yet.'}`
      },
    }), 'dsh-spec-mode: Grill-me prompt section')

    ctx.effect(() => ctx.systemPrompt.section({
      name: 'ponytail',
      order: 26,
      text: ({ agent }) => {
        if (agent === undefined) return ''
        const active = this.effectivePonytailState(agent)
        if (active === undefined) return ''
        return `## Ponytail mode (active level: ${active.level})\n${PONYTAIL_SKILL}\n\nNous·Quest integration: Ponytail is active at level \`${active.level}\` for this session and composes alongside Standard, Grill-me, Spec, and Team modes. When a Spec workflow or Host-confirmed Grill-me consensus is active, fulfill every confirmed requirement while keeping the code and diff strictly minimal.`
      },
    }), 'dsh-spec-mode: Ponytail prompt section')
  }

  /**
   * Read the logged Spec mode.
   * @param agent - the agent whose Session is read.
   * @returns the committed state; a Session that never logged `spec/mode` is inactive.
   */
  get(agent: Agent): SpecProjection {
    return projectSpecView(this.state(agent.session))
  }

  /**
   * Select whether Spec mode is in force. The change is appended to the
   * Session log immediately — also during an open turn, where the next step's
   * catalog assembly already reads the new state.
   *
   * @param agent - the agent to switch.
   * @param active - whether Spec mode should be in force.
   * @returns `committed` when the log changed now, `noop` when the state already matched.
   */
  set(agent: Agent, active: boolean): SpecModeOutcome {
    const session = agent.session
    if (this.state(session).active === active) return 'noop'
    session.append('spec/mode', { active })
    return 'committed'
  }

  /** Persist Grill-me state and invalidate any prior confirmation when content changes. */
  setGrill(agent: Agent, active: boolean, consensus: string | null = null, confirmed: boolean = false, proposalId: string | null = null): SpecModeOutcome {
    const old = this.state(agent.session)
    const next = { active, consensus, confirmed: active && consensus !== null && confirmed, proposalId: active ? proposalId : null }
    if (old.grillActive === next.active && old.consensus === next.consensus && old.consensusConfirmed === next.confirmed && old.proposalId === next.proposalId) return 'noop'
    agent.session.append('grill/state', next)
    return 'committed'
  }

  /** Persist composable Ponytail mode without altering Spec or Grill-me state. */
  setPonytail(agent: Agent, active: boolean, level: PonytailLevel = 'full'): SpecModeOutcome {
    const old = this.state(agent.session)
    const oldActive = old.ponytailActive === true
    const oldLevel = old.ponytailLevel ?? 'full'
    if (oldActive === active && (!active || oldLevel === level)) return 'noop'
    agent.session.append('ponytail/state', { active, level })
    return 'committed'
  }

  /** Resolve Ponytail state on this Session, or inherit from the root Session for subagents. */
  private effectivePonytailState(agent: Agent): { readonly level: PonytailLevel } | undefined {
    const own = this.state(agent.session)
    if (own.ponytailActive === true) return { level: own.ponytailLevel ?? 'full' }
    const subagents = this.ctx.get('subagents')
    const root = subagents?.rootOf(agent)
    if (root !== undefined && root !== agent) {
      const rootState = this.state(root.session)
      if (rootState.ponytailActive === true) return { level: rootState.ponytailLevel ?? 'full' }
    }
    return undefined
  }

  private state(session: Session): SpecUnitState {
    if (this.specProjectionHandle === undefined) {
      throw new Error('spec mode is not ready; await plugin activation before running an agent')
    }
    return this.specProjectionHandle.stateOf(session)
  }

  /**
   * The admission decision every skill read consults. A name outside the Spec
   * Kit family is never Spec mode's business; a Spec Kit name needs an active
   * Session, and a lookup with no live agent cannot resolve one, so it stays
   * hidden — the default is off.
   */
  private admits(skill: SkillSummary, options: SkillViewOptions): boolean {
    if (!isSpecKitSkill(skill.name)) return true
    const session = sessionOf(options.scope)
    if (session === undefined) return false
    const state = this.state(session)
    return state.active && (!state.grillActive || state.consensusConfirmed)
  }

  /**
   * Project Spec Kit skills the catalog would now report, or `undefined` when
   * this Session has no project directory to inspect.
   */
  private async projectSkillNames(agent: Agent, signal: AbortSignal): Promise<string[] | undefined> {
    const workingDirectory = this.ctx.get('workingDirectory')
    // The durable Session cwd is the project the skills are discovered under when
    // no working-directory service is composed.
    const cwd = workingDirectory === undefined
      ? agent.session.header.cwd
      : await workingDirectory.ensure(agent, signal)
    if (cwd === undefined) return undefined
    const skills = await this.ctx.skills.list({ cwd, signal, scope: agent })
    return skills.filter(skill => isSpecKitSkill(skill.name)).map(skill => skill.name)
  }
}

/**
 * The Session behind a lookup's viewing scope, when that scope is a live
 * agent. A preset scope (a Session without a running agent) has no logged
 * state to read here.
 */
function sessionOf(scope: ScopeKey | undefined): Session | undefined {
  if (scope === undefined || !('session' in scope)) return undefined
  return (scope as Agent).session
}

export default SpecModeController
