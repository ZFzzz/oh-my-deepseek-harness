/**
 * Model-facing delegation through one configured `ctx.subagents` provider.
 * Provider lifecycle controls tool registration and context-sensitive schema
 * wording. Every delegation starts a managed activation and returns its child
 * id; the subagent runtime owns result delivery and resource cleanup.
 * @module @deepseek-ai/dsh-tool-subagent
 */

import type { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-user-questions'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Agent, AgentOptions } from '@deepseek-ai/dsh-agent'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import { ReasoningEffortId, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import {
  assertSubagentMaxDepth,
  delegationDepthOf,
  parentAgentOptionsForDelegation,
} from '@deepseek-ai/dsh-subagent'
import type { SubagentProvider } from '@deepseek-ai/dsh-subagent'
import {
  hasConfiguredLlmSelection,
  hasDelegationModelRequest,
  preflightChildLlmRoute,
  requestedAgentOptions,
} from './model-selection.ts'
import type { DelegationModelRequest } from './model-selection.ts'
import { registerListSubagentModels } from './list-models.ts'
import { SubagentPresetSelection, type PresetSelectionConfig, type PresetSelectionRequest } from './preset-selection.ts'
import {
  subagentModelSelectionProjectionDefinition,
  subagentModelSelectionPolicy,
} from './model-selection-state.ts'
import type {} from './model-selection-settings.ts'

export const name = 'tool-subagent'
export const inject = ['tools', 'subagents', 'systemPrompt', 'sessionProjections']

// Definition identity keeps shared guidance scoped to the actual visible tools,
// including scoped overrides and independently loaded tool registries.
/**
 * Whether this agent may use delegation tools: team mode when a team service
 * exists, and unconditionally for profiles that ship no team plugin.
 * @param ctx - plugin context that may carry the team service.
 * @param agent - the agent preparing the step.
 * @returns whether delegation is admitted.
 */
function teamAllowsDelegation(ctx: Context, agent: Agent): boolean {
  const teams = ctx.get('agentTeams')
  return teams === undefined || teams.isEnabled(agent)
}

const delegationTools = new Set<ToolDefinition>()

/** Stable per-task, per-role identity for replay-safe automatic dispatches. */
function automaticDispatchId(sessionId: string, inputKey: string, role: string): ReturnType<typeof ToolCallId> {
  const digest = createHash('sha256').update(sessionId).update('\0').update(inputKey).update('\0').update(role).digest('hex')
  return ToolCallId(`team-auto-${digest.slice(0, 32)}`)
}

/** Config: which registered provider this tool delegates to, plus child defaults. */
export interface Config extends PresetSelectionConfig {
  /** The `ctx.subagents` provider name to start runs on (e.g. `spawn`, `acp`). */
  provider: string
  /**
   * Model-facing tool name (default `subagent`). Each loaded instance must use
   * a distinct name.
   */
  toolName?: string
  /**
   * Expose optional child `provider`, `model`, and `reasoning_effort` fields.
   * Requires provider `agentOptions` support. Execution enforces the Session
   * policy, or restricts explicit selection to the current parent route.
   */
  modelSelection?: boolean
  /**
   * Register the shared `list_subagent_models` tool for this scope.
   * Enable on only one instance per scope; defaults to false and does not
   * enable model selection. Discovery is removed when this instance unloads.
   */
  modelDiscovery?: boolean
  /**
   * Agent options applied to every child; omitted fields use child-loop defaults.
   */
  agentOptions?: AgentOptions
  /**
   * Maximum child depth: a non-negative safe integer (`0` forbids delegation),
   * or `'provider-managed'` to send no cap. A numeric cap
   * requires the provider's `depthLimit` capability (mount fails loud
   * otherwise). The provider checks the calling agent's current depth at every
   * start; the tool remains model-visible so runtime policy owns rejection.
   * `'provider-managed'` is for an out-of-process provider whose recursion
   * budget belongs to the child runtime or its own deployment. Omission reads
   * the current Host subagent depth setting (default `1`) at each delegation.
   */
  maxDepth?: number | 'provider-managed'
}

export const Config: z<Config> = z.object({
  provider: z.string().required(),
  toolName: z.string().default('subagent'),
  modelSelection: z.boolean().default(false),
  modelDiscovery: z.boolean().default(false),
  // Prevent Schemastery from materializing omitted agentOptions as `{}`.
  agentOptions: z.object({
    provider: z.string() as z<string | undefined>,
    model: z.string() as z<string | undefined>,
    reasoningEffort: z.string().min(1) as z<ReturnType<typeof ReasoningEffortId> | undefined>,
    maxTokens: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER),
  }).default(undefined as unknown as {
    provider: string
    model: string
    reasoningEffort: ReturnType<typeof ReasoningEffortId>
    maxTokens: number
  }),
  agentPreset: z.string().min(1),
  allowedAgentPresets: (z.array(z.string().min(1)).min(1) as z<string[] | undefined>).default(undefined),
  maxDepth: z.union([z.natural().max(Number.MAX_SAFE_INTEGER), z.const('provider-managed' as const)]),
})

/**
 * Model-facing wording from the provider's conversation-history descriptor
 * ({@link SubagentProvider.inheritsParentContext}).
 * A fresh child needs a standalone prompt; a forked child already sees the
 * conversation's completed turns — telling the model to restate everything
 * (or, worse, that the child "does not see this conversation") would be false
 * for a fork.
 * @param inheritsConversation - whether the child's conversation is seeded
 *   with the parent's completed turns; this says nothing about tool, service,
 *   scope, or authority inheritance.
 * @returns the tool `description` and the `prompt` parameter description.
 */
function providerWording(inheritsConversation: boolean): { description: string; promptDescription: string } {
  if (inheritsConversation) {
    return {
      description:
        'Delegate a task to a subagent that inherits this conversation: a child agent seeded with all '
        + 'completed turns so far (it does not see the current in-flight turn). Use this when the subtask '
        + 'builds on this conversation\'s context — a follow-up analysis, '
        + 'a review, a continuation — without consuming this conversation\'s context for the work itself. '
        + 'You receive its result, not its intermediate steps.',
      promptDescription:
        'The task for the subagent. It already sees this conversation\'s completed turns, so build on them '
        + 'freely and state only what is new.',
    }
  }
  return {
    description:
      'Delegate a self-contained task to a subagent (a separate agent that works in its own context) '
      + 'to offload focused, independent work — research, a scoped '
      + 'implementation, an analysis — so it does not consume this conversation\'s context. The subagent '
      + 'returns its result, not its intermediate steps.',
    promptDescription:
      'The complete, self-contained task for the subagent. It does not share this '
      + 'conversation\'s context, so include everything it needs.',
  }
}

/**
 * Install one delegation-tool composition.
 * The owning composition shares its registrations across Agents; child startup resolves the selected preset.
 * @param ctx - Context that owns the registrations.
 * @param config - delegation-tool configuration.
 * @returns when the plugin is ready.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  for (const field of ['persona', 'toolFilter']) {
    if (Object.hasOwn(config, field)) {
      throw new Error(`tool-subagent: ${field} is no longer supported; configure persona and tool plugins in an Agent Preset and select it with agentPreset (spawn only)`)
    }
  }
  const presets = new SubagentPresetSelection(config)
  if (presets.configured && ctx.get('agentPresets') === undefined) {
    throw new Error('tool-subagent: agent preset selection requires the agent-presets service')
  }
  // Direct apply() bypasses Schemastery's numeric constraints. A direct-apply
  // omission stays capless (the schema default only runs through the loader).
  if (config.maxDepth !== 'provider-managed') assertSubagentMaxDepth(config.maxDepth)
  const toolName = config.toolName ?? 'subagent'

  const modelSelectionEnabled = config.modelSelection === true
  const subagentModelSelectionProjectionHandle = await ctx.sessionProjections.register(subagentModelSelectionProjectionDefinition)

  const assertSubagentProviderConfiguration = (subagentProvider: SubagentProvider): void => {
    presets.assertProvider(subagentProvider)
    if (ctx.subagents.resolveMaxDepth(config.maxDepth) !== undefined && !subagentProvider.capabilities.depthLimit) {
      throw new Error(
        `tool-subagent: provider "${subagentProvider.name}" cannot enforce maxDepth (no depthLimit capability) — `
        + 'set maxDepth: \'provider-managed\' to leave the recursion budget to the provider',
      )
    }
    if (config.agentOptions !== undefined && !subagentProvider.capabilities.agentOptions) {
      throw new Error(
        `tool-subagent: provider "${subagentProvider.name}" does not support child agentOptions`,
      )
    }
    if (modelSelectionEnabled && !subagentProvider.capabilities.agentOptions) {
      throw new Error(
        `tool-subagent: provider "${subagentProvider.name}" does not support child model selection`,
      )
    }
  }

  // Validate provider-owned config outside the optional LLM binding so an
  // invalid provider always rejects its registration or this plugin's load.
  ctx.on('subagent/provider-added', (subagentProvider) => {
    if (subagentProvider.name === config.provider) assertSubagentProviderConfiguration(subagentProvider)
  })
  const initialProvider = ctx.subagents.getProvider(config.provider)
  if (initialProvider !== undefined) assertSubagentProviderConfiguration(initialProvider)

  if (config.modelDiscovery === true) registerListSubagentModels(ctx, subagentModelSelectionProjectionHandle)

  // Load order and HMR replacement can change provider availability while
  // this fiber remains active.
  let mounted: { subagentProvider: SubagentProvider; definition: ToolDefinition; disposeTool: () => void } | undefined
  const mount = (subagentProvider: SubagentProvider): void => {
    assertSubagentProviderConfiguration(subagentProvider)
    const wording = providerWording(subagentProvider.inheritsParentContext)
    const providerRouteDefaults = subagentProvider.agentRouteDefaults
    const selectionDescription = providerRouteDefaults !== undefined
      ? ' Omit `provider`, `model`, and `reasoning_effort` to use child defaults, falling back to this backend\'s route defaults.'
      : ' Omit `provider`, `model`, and `reasoning_effort` to use child defaults, falling back to compatible parent values.'
    const start = async (parent: Agent, args: DelegationModelRequest & PresetSelectionRequest & {
      description: string
      prompt: string
      name?: string
      cwd?: string
      role?: string
      promptContent?: readonly ContentBlock[]
    }, signal: AbortSignal) => {
      const routes = subagentModelSelectionPolicy(subagentModelSelectionProjectionHandle, parent.session)
      const modelSelectionPolicy = routes === undefined ? undefined : { routes }
      const agentPreset = presets.resolve(args)
      const modelRequest = args
      const roles = ctx.get('agentTeams')?.appliedTeam(parent)?.roles ?? ctx.get('subagentModelSelection')?.roles() ?? []
      const role = args.role === undefined ? undefined : roles.find(role => role.name === args.role)
      if (args.role !== undefined && role === undefined) {
        throw new Error(`unknown subagent role "${args.role}"; choose a currently configured role or omit role`)
      }
      if ((role?.provider !== undefined || role?.reasoningEffort !== undefined) && !subagentProvider.capabilities.agentOptions) {
        throw new Error(`subagent provider "${subagentProvider.name}" does not support the selected role's model or reasoning effort`)
      }
      const defaultExecution = ctx.get('subagentModelSelection')?.routing().executionModel
      const fallbackExecutionOptions = defaultExecution === undefined
        ? config.agentOptions
        : {
          ...config.agentOptions,
          provider: defaultExecution.provider,
          model: defaultExecution.model,
          ...(defaultExecution.reasoningEffort === undefined
            ? { reasoningEffort: undefined }
            : { reasoningEffort: ReasoningEffortId(defaultExecution.reasoningEffort) }),
        }
      const roleOptions = role === undefined
        ? fallbackExecutionOptions
        : role.provider === undefined || role.model === undefined
          ? fallbackExecutionOptions
          : {
            ...config.agentOptions,
            provider: role.provider,
            model: role.model,
            ...role.reasoningEffort === undefined
              ? { reasoningEffort: undefined }
              : { reasoningEffort: ReasoningEffortId(role.reasoningEffort) },
          }
      const parentOptions = parentAgentOptionsForDelegation(parent)
      const requiresRoutePreflight = hasDelegationModelRequest(modelRequest)
        || hasConfiguredLlmSelection(roleOptions)
      const configuredChildAgentOptions = requiresRoutePreflight && providerRouteDefaults !== undefined
        ? { ...providerRouteDefaults, ...roleOptions }
        : roleOptions
      const requestedChildAgentOptions = requestedAgentOptions(
        configuredChildAgentOptions,
        modelRequest,
        modelSelectionEnabled,
        modelSelectionPolicy,
        parentOptions,
      )
      if (requiresRoutePreflight) {
        const llm = ctx.get('llm')
        if (llm === undefined) {
          throw new Error('cannot resolve the selected child LLM route because the `llm` service is unavailable')
        }
        const inheritParentReasoningEffort = role?.provider === undefined
          && providerRouteDefaults === undefined && !hasDelegationModelRequest(modelRequest)
        await preflightChildLlmRoute(
          llm,
          parentOptions,
          requestedChildAgentOptions,
          signal,
          inheritParentReasoningEffort,
        )
        if (ctx.subagents.getProvider(config.provider) !== subagentProvider) {
          throw new Error(`subagent provider "${config.provider}" changed while resolving the child LLM route; retry the delegation`)
        }
      }
      signal.throwIfAborted()
      const maxDepth = ctx.subagents.resolveMaxDepth(config.maxDepth)
      const allRoles = ctx.get('agentTeams')?.appliedTeam(parent)?.roles ?? ctx.get('subagentModelSelection')?.roles() ?? []
      const ownExclusive = role?.exclusiveScope?.trim()
      const otherExclusives = allRoles
        .filter(other => other.name !== role?.name && (other.exclusiveScope?.trim().length ?? 0) > 0)
        .map(other => `- "${other.name}" exclusively handles: ${other.exclusiveScope!.trim()}`)
      const exclusiveBlock = [
        ...(ownExclusive ? [`Exclusive Responsibility (ONLY you may perform this scope):\n${ownExclusive}`] : []),
        ...(otherExclusives.length > 0
          ? [`Do NOT perform tasks belonging to another role's exclusive scope:\n${otherExclusives.join('\n')}`]
          : []),
      ].join('\n\n')
      const exclusiveSuffix = exclusiveBlock ? `\n\n${exclusiveBlock}` : ''
      const prompt: ContentBlock[] = args.promptContent === undefined
        ? [{ type: 'text', text: role === undefined ? args.prompt
          : `Role: ${role.name}\n\nResponsibilities:\n${role.responsibilityPrompt}${exclusiveSuffix}\n\nTask:\n${args.prompt}` }]
        : [{ type: 'text', text: `Role: ${role?.name ?? 'Teammate'}\n\nResponsibilities:\n${role?.responsibilityPrompt ?? ''}${exclusiveSuffix}\n\nTask from the user follows.` }, ...args.promptContent]
      const request = {
        ...args.cwd === undefined ? {} : { cwd: args.cwd },
        prompt,
        parent,
        ...agentPreset === undefined ? {} : { agentPreset },
        ...requestedChildAgentOptions !== undefined ? { agentOptions: requestedChildAgentOptions } : {},
        ...maxDepth !== undefined ? { maxDepth } : {},
      }

      const started = await ctx.subagents.startActivation({
        provider: config.provider,
        label: role === undefined ? args.description : `${role.name} · ${args.description}`,
        ...args.name === undefined ? {} : { name: args.name },
        randomName: ctx.get('agentTeams')?.isEnabled(parent) === true,
        ...request,
        signal: signal,
        delivery: 'parent',
      })
      return { kind: 'activation' as const, name: started.name }
    }
    const definition = defineTool({
      name: toolName,
      description: wording.description
        + ' This tool starts an independently managed subagent and immediately returns its name. If you are still online when it finishes, the runtime automatically delivers its completion notice. The notice includes the final answer unless the child sent you a message just before finishing.'
        + (subagentProvider.prepareContinuable !== undefined
          ? ' Use `send_message` to steer it while running or continue its conversation after it finishes.'
          : ' This backend does not accept follow-up messages.')
        + (modelSelectionEnabled ? selectionDescription : '')
        + (modelSelectionEnabled && subagentProvider.inheritsParentContext
          ? ' Changing the route can prevent provider-side reuse of the inherited conversation prefix.'
          : ''),
      parameters: {
        cwd: {
          type: 'string',
          description: 'Initial child working directory. Relative paths use your current directory; omitted inherits it. Later directory changes in either agent are independent.',
        },
        description: {
          type: 'string',
          required: true,
          description: 'A short (3-5 word) description of the delegated task, for display. '
            + "Use the language of the user's current request.",
        },
        name: {
          type: 'string',
          description: 'Optional short name for the subagent, unique among the subagents you create: lower-case letters, '
            + 'digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved for the root agent. Omitted names default to agent-1, agent-2, and so on.',
        },
        prompt: {
          type: 'string',
          required: true,
          description: wording.promptDescription,
        },
        role: {
          type: 'string',
          description: 'Optional exact configured team role name from the current delegation context. The role adds its responsibility instructions and optional model defaults to this child.',
        },
        ...presets.choices === undefined ? {} : {
          agent_preset: {
            type: 'string' as const,
            enum: [...presets.choices],
            description: presets.description,
          },
        },
        ...modelSelectionEnabled ? {
          provider: {
            type: 'string' as const,
            description: 'Child LLM provider id; requires `model`.',
          },
          model: {
            type: 'string' as const,
            description: 'Model id within that provider; requires `provider`.',
          },
          reasoning_effort: {
            type: 'string' as const,
            description: 'Reasoning effort id; requires `provider` and `model`. Omit to use the selected model\'s default, even when it matches the parent or configured route.',
          },
        } : {},
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true, const: 'activation' },
            name: { type: 'string', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: `started subagent ${value.name}` }],
        presentationMeta: (_args, value) => ({ kind: value.kind, name: value.name }),
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const parent = exec.agent
        if (!parent) {
          // Non-agent callers provide no parent for delegation ownership.
          throw new Error('subagent tool requires a calling agent (exec.agent was undefined)')
        }
        const teams = ctx.get('agentTeams')
        if (teams !== undefined && !teams.isEnabled(parent)) {
          throw new Error('subagent delegation requires team collaboration mode; enable it first')
        }

        return start(parent, args, exec.signal)
      },
    })
    let disposeReview: (() => Promise<void>) | undefined
    if (toolName === 'subagent') {
      disposeReview = ctx.effect(() => ctx.tools.register(defineTool({
        name: 'team_review_dispatch',
        description: 'Ask the user to review a work plan and start one selected team role only after approval.',
        parameters: {
          title: { type: 'string', required: true, description: 'Short title for the work.' },
          plan: { type: 'string', required: true, description: 'Complete proposed plan for the user to review.' },
          role: { type: 'string', required: true, description: 'Exact role name from the applied team.' },
          task: { type: 'string', required: true, description: 'Complete task for the selected role.' },
        },
        output: {
          schema: { type: 'object', additionalProperties: false, properties: {
            status: { type: 'string', required: true, enum: ['declined', 'started'] },
            agentName: { type: 'string' },
          } },
          render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        },
        async execute(args, exec) {
          const agent = exec.agent
          const teams = ctx.get('agentTeams')
          const questions = ctx.get('userQuestions')
          if (agent === undefined || teams === undefined || questions === undefined) throw new Error('team review is unavailable')
          if (ctx.subagents.rootOf(agent) !== agent) throw new Error('team review requires the root agent')
          const role = teams.appliedTeam(agent)?.roles.find(item => item.name === args.role)
          if (role === undefined) throw new Error('select a role from the applied team')
          if (!args.title.trim() || !args.plan.trim() || !args.task.trim()) throw new Error('title, plan, and task must be non-empty')
          const dispatch = { callId: exec.callId, role: args.role, title: args.title }
          await teams.recordDispatch(agent, { ...dispatch, status: 'reviewing' })
          let answer
          try {
            answer = await questions.ask({ agent, signal: exec.signal, questions: [{
              id: 'team-review', header: 'Team review', question: 'Approve this work and start the selected agent?',
              detail: `# ${args.title}\n\n${args.plan}\n\nRole: ${role.name}\n\nResponsibilities: ${role.responsibilityPrompt}\n\nTask: ${args.task}`
                + (role.provider === undefined ? '' : `\n\nModel: ${role.provider}/${role.model}`),
              options: [{ label: 'Approve', description: 'Start the selected agent.' }, { label: 'Decline', description: 'Do not start the agent.' }],
              intent: { kind: 'plan-review', approve: 'Approve' },
            }] })
          } catch (error: unknown) {
            await teams.recordDispatch(agent, { ...dispatch, status: 'cancelled' })
            throw error
          }
          const item = answer.answers.length === 1 ? answer.answers[0] : undefined
          if (item?.id !== 'team-review' || item.selected.length !== 1 || item.selected[0] !== 'Approve' || item.custom !== undefined) {
            await teams.recordDispatch(agent, { ...dispatch, status: 'declined' })
            return { status: 'declined' as const }
          }
          if (exec.signal.aborted || mounted?.definition !== definition
            || ctx.tools.get(toolName, agent) !== definition || !teams.isEnabled(agent)) {
            await teams.recordDispatch(agent, { ...dispatch, status: 'cancelled' })
            exec.signal.throwIfAborted()
            throw new Error('team dispatch became unavailable during review')
          }
          await teams.recordDispatch(agent, { ...dispatch, status: 'starting' })
          try {
            const result = await start(agent, { role: args.role, description: args.title, prompt: args.task }, exec.signal)
            const activatedName: unknown = result.name
            if (typeof activatedName !== 'string') throw new Error('subagent returned an invalid activation')
            await teams.recordDispatch(agent, { ...dispatch, status: 'started', agentName: activatedName })
            return { status: 'started' as const, agentName: activatedName }
          } catch (error: unknown) {
            try { await teams.recordDispatch(agent, { ...dispatch, status: 'uncertain' }) } catch (recordError: unknown) {
              ctx.logger.warn('cannot persist uncertain team dispatch state', recordError)
            }
            throw error
          }
        },
      }), { when: ({ agent }) => {
        const teams = ctx.get('agentTeams')
        if (teams === undefined || ctx.get('userQuestions') === undefined) return false
        try {
          return ctx.subagents.rootOf(agent) === agent && teams.isEnabled(agent) && teams.appliedTeam(agent) !== undefined
            && ctx.tools.get(toolName, agent) === definition
        } catch (error: unknown) {
          // An orphaned child cannot request a root team's review.
          if (!(error instanceof SubagentError) || error.code !== 'UNAUTHORIZED') throw error
          return false
        }
      } }))
    }
    const disposeSubagent = ctx.effect(() => {
      const unregister = ctx.tools.register(definition, {
        when: ({ agent }) => agent !== undefined && teamAllowsDelegation(ctx, agent),
      })
      delegationTools.add(definition)
      return () => {
        delegationTools.delete(definition)
        unregister()
      }
    })
    const disposeAutoDispatch = ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
      const teams = ctx.get('agentTeams')
      if (teams === undefined || !teams.isEnabled(agent) || ctx.subagents.rootOf(agent) !== agent
        || messages.length === 0) return next()
      const taskMessages = messages.filter(message => message.source.kind === 'user')
      if (taskMessages.length === 0) return next()
      const roles = teams.appliedTeam(agent)?.roles ?? ctx.get('subagentModelSelection')?.roles() ?? []
      if (roles.length === 0) return next()

      const title = taskMessages.flatMap(message => message.content)
        .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
        .map(block => block.text).join(' ').trim().slice(0, 240) || 'User task'
      const inputKey = taskMessages.map(message => message.id).join('\n')
      const existingDispatches = teams.dispatchesOf(agent)
      for (const role of roles) {
        const existing = existingDispatches.find(dispatch =>
          dispatch.callId === automaticDispatchId(agent.id, inputKey, role.name))
        if (existing?.status === 'starting') {
          await teams.recordDispatch(agent, { ...existing, status: 'uncertain' })
        }
      }
      const candidates = roles.filter(role => {
        const existing = existingDispatches.find(dispatch =>
          dispatch.callId === automaticDispatchId(agent.id, inputKey, role.name))
        return existing === undefined || existing.status === 'queued'
      })
      if (candidates.length === 0) return next()

      // Do not leave a durable failed dispatch for a policy deferral such as
      // an unconfirmed Grill-me consensus. The same input is reconsidered on
      // the next agent step after the Host changes its readiness state.
      try {
        await ctx.waterfall('subagent/activation-admission', { parent: agent }, () => Promise.resolve())
      } catch (error: unknown) {
        if (!(error instanceof SubagentError) || error.code !== 'ACTIVATION_DENIED') throw error
        signal.throwIfAborted()
        return next()
      }

      const descendants = await ctx.subagents.listDescendants(agent.id, signal)
      let active = descendants.filter(entry => entry.kind === 'child' && entry.activity === 'running').length
      const available = Math.max(0, ctx.subagents.activeLimit() - active)
      const selectionService = ctx.get('subagentModelSelection')
      const vision = selectionService?.routing().visionModel
      const rawTaskContent = taskMessages.flatMap(message => [...message.content])
      const activeTaskImages = rawTaskContent.filter(
        (block): block is Extract<ContentBlock, { type: 'image' }> => block.type === 'image' && block.offloaded !== true,
      )
      let sharedVisionAnalysis: { provider: string; model: string; text: string } | undefined
      if (vision !== undefined && selectionService !== undefined && activeTaskImages.length > 0) {
        try {
          sharedVisionAnalysis = await selectionService.analyzeImages(activeTaskImages, title, signal)
        } catch (error: unknown) {
          if (signal.aborted) throw error
          ctx.logger.warn('visionModel analysis failed before automatic team dispatch', error)
        }
      }
      for (const role of candidates.slice(0, available)) {
        signal.throwIfAborted()
        const callId = automaticDispatchId(agent.id, inputKey, role.name)
        const existing = existingDispatches.find(dispatch => dispatch.callId === callId)
        const dispatch = { callId, role: role.name, title, status: 'queued' as const }
        if (existing === undefined) await teams.recordDispatch(agent, dispatch)
        await teams.recordDispatch(agent, { ...dispatch, status: 'starting' })
        const roleUsesVisionModel = vision !== undefined && role.provider === vision.provider && role.model === vision.model
        const forwardedTaskContent: ContentBlock[] = sharedVisionAnalysis !== undefined && !roleUsesVisionModel
          ? [
              ...rawTaskContent.map(block =>
                block.type === 'image' && block.offloaded !== true
                  ? { ...block, offloaded: true as const }
                  : block,
              ),
              {
                type: 'text',
                text: `\n\n[Vision Model Analysis (${sharedVisionAnalysis.provider}/${sharedVisionAnalysis.model})]\n${sharedVisionAnalysis.text}`,
              },
            ]
          : rawTaskContent
        let result: Awaited<ReturnType<typeof start>>
        try {
          result = await start(agent, {
            role: role.name,
            description: title,
            prompt: title,
            promptContent: [
              { type: 'text', text: `The user assigned this task to you as ${role.name}. Complete the task independently and report the result to the lead.` },
              ...forwardedTaskContent,
            ],
          }, signal)
          if (typeof result.name !== 'string') throw new Error('subagent returned an invalid activation')
        } catch (error: unknown) {
          try {
            await teams.recordDispatch(agent, {
              ...dispatch,
              status: 'failed',
              error: (error instanceof Error ? error.message : String(error)).slice(0, 1_200),
            })
          } catch (recordError: unknown) {
            ctx.logger.warn('cannot persist failed automatic team dispatch state', recordError)
          }
          if (signal.aborted) throw error
          continue
        }
        await teams.recordDispatch(agent, { ...dispatch, status: 'started', agentName: result.name })
      }
      return next()
    })
    const disposeTool = () => { disposeAutoDispatch(); void disposeReview?.(); void disposeSubagent() }
    mounted = { subagentProvider, definition, disposeTool }
  }

  // Register listeners before checking presence so no synchronous change is missed.
  ctx.on('subagent/provider-added', (subagentProvider) => {
    if (subagentProvider.name === config.provider && mounted === undefined) mount(subagentProvider)
  })
  ctx.on('subagent/provider-removed', (name) => {
    if (name !== config.provider || mounted === undefined) return
    mounted.disposeTool()
    mounted = undefined
  })
  const present = ctx.subagents.getProvider(config.provider)
  if (present !== undefined) {
    mount(present)
  } else {
    // A backend fiber may activate later; a misspelled provider remains visible in this log.
    ctx.logger.info(`subagent provider "${config.provider}" not registered yet; the "${config.toolName ?? 'subagent'}" tool will register when it appears`)
  }
  ctx.systemPrompt.section({
    name: `tool:${toolName}`,
    order: ctx.systemPrompt.getSectionOrder('TOOL_SUBAGENT'),
    text: (context) => {
      if (mounted === undefined) return ''
      const visible = [...delegationTools]
        .filter(tool => ctx.tools.get(tool.name, context.scope) === tool)
        .map(tool => tool.name)
        .sort()
      if (visible[0] !== toolName) return ''
      const names = visible.map(name => `\`${name}\``).join(' or ')
      const agent = context.agent
      const team = agent === undefined ? undefined : ctx.get('agentTeams')
      const configuredRoles = agent === undefined ? [] : (team?.appliedTeam(agent)?.roles ?? ctx.get('subagentModelSelection')?.roles() ?? [])
      const configuredTeamSize = configuredRoles.length
      const orchestration = agent !== undefined && team?.isEnabled(agent) === true && ctx.subagents.rootOf(agent) === agent
        ? `Team mode is on (${configuredTeamSize > 0 ? `${configuredTeamSize} configured team subagent role(s)` : 'no roles configured yet'}, concurrency cap ${ctx.subagents.activeLimit()}). New direct user tasks are automatically dispatched to the configured team subagents matching the team size (${configuredTeamSize > 0 ? Math.min(configuredTeamSize, ctx.subagents.activeLimit()) : ctx.subagents.activeLimit()}). Do not start duplicate subagents for the same task. Respect every role's exclusive scope strictly: if a task or subtask falls under a role's exclusive scope, ONLY that designated subagent may handle it — never perform it directly as lead or route it to another role. Coordinate via \`send_message\`, monitor subagent reports, and synthesize the final answer.\n\n`
        : ''
      const routing = ctx.get('subagentModelSelection')?.routing()
      const hasDivisionPolicy = routing?.thinkPlanDelegateExecute === true
        || routing?.thinkingModel !== undefined
        || routing?.executionModel !== undefined
      const divisionDirective = agent !== undefined && ctx.subagents.rootOf(agent) === agent && hasDivisionPolicy
        ? `Model division policy: As the lead agent, focus on high-level thinking, architecture, planning, task breakdown, and final verification${routing?.thinkingModel ? ` (thinking model: ${routing.thinkingModel.provider}/${routing.thinkingModel.model})` : ''}. Delegate concrete code edits, research, and execution work to subagents${routing?.executionModel ? ` (default execution model: ${routing.executionModel.provider}/${routing.executionModel.model})` : ''}.${routing?.visionModel ? ` Image inputs and \`read_image\` calls are automatically analyzed by the configured vision model (${routing.visionModel.provider}/${routing.visionModel.model}).` : ''}\n\n`
        : agent !== undefined && ctx.subagents.rootOf(agent) === agent && routing?.visionModel !== undefined
          ? `Vision routing policy: Image inputs and \`read_image\` calls are automatically analyzed by the configured vision model (${routing.visionModel.provider}/${routing.visionModel.model}).\n\n`
          : ''
      return orchestration + divisionDirective + `Start independent delegations with ${names} together in one assistant message and continue useful work while they run. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nAgents may use different working directories; changes to shared files affect other agents. Split parallel write work into disjoint file or directory scopes. Bash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.`
    },
  })
  ctx.systemPrompt.context({
    name: `tool:${toolName}:roles`,
    order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
    text: (context) => {
      if (context.agent === undefined || mounted === undefined
        || ctx.tools.get(toolName, context.scope) !== mounted.definition) return ''
      const roles = ctx.get('agentTeams')?.appliedTeam(context.agent)?.roles ?? ctx.get('subagentModelSelection')?.roles() ?? []
      if (roles.length === 0) return ''
      return `Configured team roles for \`${toolName}\` (team size: ${roles.length}; select with \`role\`):\n`
        + roles.map(role => `- ${JSON.stringify(role.name)}: ${role.responsibilityPrompt}`
          + (role.exclusiveScope?.trim() ? `\n  EXCLUSIVE SCOPE (ONLY delegate matching work to ${JSON.stringify(role.name)}; lead and other roles MUST NOT perform it): ${role.exclusiveScope.trim()}` : '')
          + (role.provider === undefined ? '' : `\n  Model default: ${role.provider}/${role.model}${role.reasoningEffort ? ` (effort: ${role.reasoningEffort})` : ''}.`)).join('\n')
    },
  })
  ctx.systemPrompt.context({
    name: `tool:${toolName}:depth`,
    order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
    text: (context) => {
      if (context.agent === undefined || mounted === undefined
        || ctx.tools.get(toolName, context.scope) !== mounted.definition) return ''
      const maxDepth = ctx.subagents.resolveMaxDepth(config.maxDepth)
      if (maxDepth === undefined) return ''
      const depth = delegationDepthOf(context.agent)
      if (depth < maxDepth) return ''
      return `Delegation depth for \`${toolName}\`: current ${depth}, maximum ${maxDepth}, remaining levels 0.`
        + ` Do not call \`${toolName}\` at this depth; carry out the work directly.`
    },
  })
}
