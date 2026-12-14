/** Host-owned opt-in setting for model-selectable subagent delegation. */
import { createHash } from 'node:crypto'
import type { Volatile } from '@deepseek-ai/cordis'

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { createUserMessage, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, ImageBlock } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-team'
import {
  subagentModelSelectionPolicy,
  subagentModelSelectionProjectionDefinition,
} from './model-selection-state.ts'
import {
  AllowedModelRouteSchema,
  assertAllowedModelRoutes,
  type AllowedModelRoute,
} from './model-selection.ts'
import {
  assertModelRouting,
  assertSavedSubagentTeams,
  assertSubagentRoles,
  ModelRoutingSettingsSchema,
  SavedSubagentTeamSchema,
  SubagentRoleSchema,
  type ModelRoutingSettings,
  type SavedSubagentTeam,
  type SubagentRole,
} from './roles.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** User preference sampled during Agent creation. */
    subagentModelSelection: SubagentModelSelectionConfig
  }
}

/** Stored user preference; the shipped composition defaults it off. */
export interface SubagentModelSelectionSettings {
  /** Whether new top-level Sessions receive model selection. */
  enabled: boolean
  /** Exact child LLM routes offered to new top-level Sessions. */
  allowedModels: AllowedModelRoute[]
  /** Reusable responsibilities and user-selected child model defaults. */
  roles: SubagentRole[]
  /** Named selections of roles. */
  teams: SavedSubagentTeam[]
  /** Role-based model routing (thinking / execution / vision). */
  routing?: ModelRoutingSettings
}

/** Optional deployment base for the preference. */
export interface Config {
  /** Initial enabled state inherited when the user document does not override it. */
  enabled: Volatile<boolean>
  /** Initial route list inherited when the user document does not override it. */
  allowedModels: Volatile<AllowedModelRoute[]>
  /** Initial role list inherited when the user document does not override it. */
  roles: Volatile<SubagentRole[]>
  /** Initial team list. */
  teams: Volatile<SavedSubagentTeam[]>
  /** Role-based model routing (thinking / execution / vision). */
  routing: Volatile<ModelRoutingSettings>
}

/** Host settings owner that records Session authorization before the first model request. */
export class SubagentModelSelectionConfig extends Service {
  static inject = ['sessionProjections', 'sessions']

  static Config = z.object({
    enabled: z.boolean().default(false).volatile(),
    allowedModels: z.array(AllowedModelRouteSchema).default([]).volatile(),
    roles: z.array(SubagentRoleSchema).default([]).volatile(),
    teams: z.array(SavedSubagentTeamSchema).default([]).volatile(),
    routing: ModelRoutingSettingsSchema.default({}).volatile(),
  })

  private readonly visionCache = new Map<string, string>()

  constructor(ctx: Context, private config: Config) {
    super(ctx, 'subagentModelSelection')
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    this.catalog()
    ctx.inject(['agentTeams'], (child) => {
      child.effect(() => child.agentTeams.registerCatalog(() => this.catalog()))
    })
    const policyReady = ctx.sessionProjections.register(subagentModelSelectionProjectionDefinition)
    ctx.on('agent/created', async ({ agent }) => {
      const policy = await policyReady
      ctx.fiber.assertActive()
      const target = agent.session
      if (subagentModelSelectionPolicy(policy, target) !== undefined) return
      let allowedModels: AllowedModelRoute[] | undefined
      const parentId = target.header.origin === 'subagent' ? target.header.parentSession : undefined
      if (parentId !== undefined) {
        const parent = ctx.sessions.get(parentId)
        if (parent !== undefined) allowedModels = subagentModelSelectionPolicy(policy, parent)
      } else if (target.firstLiveSeq === 0
        // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
        && target.eventAt(SessionSeq(0))?.type !== 'session/end-seed') {
        const current = this.current()
        allowedModels = current.enabled ? current.allowedModels : undefined
        const thinkingModel = current.routing?.thinkingModel
        if (thinkingModel !== undefined) {
          try {
            agent.model.select({
              provider: thinkingModel.provider,
              model: thinkingModel.model,
              ...(thinkingModel.reasoningEffort === undefined
                ? {}
                : { reasoningEffort: ReasoningEffortId(thinkingModel.reasoningEffort) }),
            })
          } catch (error: unknown) {
            ctx.logger.warn('failed to apply configured thinkingModel on root agent', error)
          }
        }
      }
      if (allowedModels !== undefined) target.append('subagent/model-selection-policy', { allowedModels })
    })
    // Dedicated Vision Model routing: when the user configures a visionModel and sends
    // images to a different (text-only or multimodal) model, analyze the images through the
    // configured vision model, offload raw images from the main model request, and inject
    // the visual findings so the configured vision model is always used for image inspection.
    ctx.on('agent/pre-step', async ({ messages, modelSelection, signal }, next) => {
      const vision = this.routing().visionModel
      const llm = ctx.get('llm')
      if (vision === undefined || llm === undefined) return next()
      if (modelSelection.provider === vision.provider && modelSelection.model === vision.model) return next()
      const imageBlocks: ImageBlock[] = []
      for (const message of messages) {
        for (const block of message.content) {
          if (block.type === 'image' && block.offloaded !== true) imageBlocks.push(block)
        }
      }
      if (imageBlocks.length === 0) return next()
      const userText = messages
        .flatMap(message => message.content)
        .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
        .map(block => block.text)
        .join('\n')
        .trim()
      let analysisText: string | undefined
      let visionError: string | undefined
      try {
        const result = await this.analyzeImages(imageBlocks, userText, signal)
        analysisText = result?.text
      } catch (error: unknown) {
        if (signal.aborted) throw error
        visionError = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`visionModel (${vision.provider}/${vision.model}) analysis failed`, error)
      }
      if (analysisText !== undefined && analysisText.length > 0) {
        const decision = await next()
        if (decision.kind !== 'enter') return decision
        let injected = false
        const rewritten = decision.messages.map(message => {
          const hasActiveImage = message.content.some(block => block.type === 'image' && block.offloaded !== true)
          if (!hasActiveImage) return message
          const content: ContentBlock[] = message.content.map(block =>
            block.type === 'image' && block.offloaded !== true
              ? { ...block, offloaded: true as const }
              : block,
          )
          if (injected) return { ...message, content }
          injected = true
          return {
            ...message,
            content: [
              ...content,
              {
                type: 'text' as const,
                text: `\n\n[Vision Model Analysis (${vision.provider}/${vision.model})]\n${analysisText}`,
              },
            ],
          }
        })
        return { ...decision, messages: rewritten }
      }
      if (visionError !== undefined) {
        // If the active model does not support images, surface the vision model failure clearly
        // instead of silently letting the text-only model receive an omitted image placeholder.
        let activeSupportsImages = false
        try {
          const activeInfo = await llm.resolveModelInfo(modelSelection.provider, modelSelection.model, signal)
          activeSupportsImages = activeInfo.inputModalities === undefined || activeInfo.inputModalities.includes('image')
        } catch {
          activeSupportsImages = false
        }
        if (!activeSupportsImages) {
          const decision = await next()
          if (decision.kind !== 'enter') return decision
          let injected = false
          const rewritten = decision.messages.map(message => {
            const hasActiveImage = message.content.some(block => block.type === 'image' && block.offloaded !== true)
            if (!hasActiveImage || injected) return message
            injected = true
            return {
              ...message,
              content: [
                ...message.content.map(block =>
                  block.type === 'image' && block.offloaded !== true
                    ? { ...block, offloaded: true as const }
                    : block,
                ),
                {
                  type: 'text' as const,
                  text: `\n\n[Vision Model Error (${vision.provider}/${vision.model})]\nFailed to analyze the attached image(s): ${visionError}`,
                },
              ],
            }
          })
          return { ...decision, messages: rewritten }
        }
      }
      return next()
    })
    await policyReady
  }

  /**
   * Analyze one or more images through the configured dedicated `routing.visionModel`.
   * Results are short-term cached per `(visionModel, attachmentIds, prompt)` so
   * parallel team auto-dispatch and retries do not invoke the vision model twice.
   */
  async analyzeImages(
    imageBlocks: readonly ImageBlock[],
    promptText: string,
    signal?: AbortSignal,
  ): Promise<{ provider: string; model: string; text: string } | undefined> {
    const vision = this.routing().visionModel
    const llm = this.ctx.get('llm')
    if (vision === undefined || llm === undefined || imageBlocks.length === 0) return undefined
    const normalizedImages: ImageBlock[] = imageBlocks.map(block => ({
      type: 'image',
      attachment: block.attachment,
    }))
    const trimmedPrompt = promptText.trim()
    const cacheKey = createHash('sha256')
      .update(`${vision.provider}/${vision.model}:${vision.reasoningEffort ?? ''}\0`)
      .update(normalizedImages.map(b => b.attachment.attachmentId).join(','))
      .update('\0')
      .update(trimmedPrompt)
      .digest('hex')
    const cached = this.visionCache.get(cacheKey)
    if (cached !== undefined) {
      return { provider: vision.provider, model: vision.model, text: cached }
    }
    const visionPrompt = createUserMessage({
      source: { kind: 'user' },
      content: [
        {
          type: 'text',
          text: trimmedPrompt.length > 0
            ? `Analyze the attached image(s) accurately to help answer the user's request below. Extract all visible text, UI elements, code, errors, numbers, and spatial layout faithfully without guessing.\n\nUser request:\n${trimmedPrompt}`
            : 'Describe the attached image(s) accurately and concisely, extracting all visible text, UI elements, code, errors, and key visual details.',
        },
        ...normalizedImages,
      ],
    })
    let description = ''
    let streamError: string | undefined
    for await (const chunk of llm.stream({
      provider: vision.provider,
      model: vision.model,
      ...(vision.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: ReasoningEffortId(vision.reasoningEffort) }),
      messages: [visionPrompt],
      ...(signal === undefined ? {} : { signal }),
    })) {
      signal?.throwIfAborted()
      if (chunk.type === 'text-delta') {
        description += chunk.text
      } else if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
        streamError = chunk.reason.failure.message || chunk.reason.failure.code || 'vision model stream error'
      } else if (chunk.type === 'finish' && chunk.reason.kind === 'aborted') {
        signal?.throwIfAborted()
        throw new Error(chunk.reason.failure.message || 'vision model request was aborted')
      }
    }
    if (streamError !== undefined && description.trim().length === 0) {
      throw new Error(streamError)
    }
    const trimmed = description.trim()
    if (trimmed.length === 0) return undefined
    if (this.visionCache.size >= 64) {
      const oldest = this.visionCache.keys().next().value
      if (oldest !== undefined) this.visionCache.delete(oldest)
    }
    this.visionCache.set(cacheKey, trimmed)
    return { provider: vision.provider, model: vision.model, text: trimmed }
  }

  /**
   * Read a detached selection preference for the next fresh top-level Session.
   * @returns the enabled state and exact allowed routes.
   */
  private current(): SubagentModelSelectionSettings {
    const enabled = this.config.enabled.get()
    const allowedModels = this.config.allowedModels.get()
    assertAllowedModelRoutes(allowedModels)
    if (enabled && allowedModels.length === 0) {
      throw new Error('enabled subagent model selection requires at least one allowed model')
    }
    return { enabled, allowedModels: allowedModels.map(route => ({ ...route })), ...this.catalog(), routing: this.routing() }
  }

  /** Read and validate role-based model routing (thinking / execution / vision). */
  routing(): ModelRoutingSettings {
    const raw = this.config.routing.get() ?? {}
    assertModelRouting(raw)
    return {
      ...(raw.thinkPlanDelegateExecute === undefined ? {} : { thinkPlanDelegateExecute: raw.thinkPlanDelegateExecute }),
      ...(raw.thinkingModel === undefined ? {} : { thinkingModel: { ...raw.thinkingModel } }),
      ...(raw.executionModel === undefined ? {} : { executionModel: { ...raw.executionModel } }),
      ...(raw.visionModel === undefined ? {} : { visionModel: { ...raw.visionModel } }),
    }
  }

  /**
   * Read current reusable roles for the next delegation.
   * @returns Validated detached roles, including user-selected model defaults.
   */
  roles(): SubagentRole[] {
    const roles = this.config.roles.get()
    assertSubagentRoles(roles)
    return roles.map(role => ({ ...role }))
  }

  /**
   * Read and validate the current roles and saved teams.
   * @returns Detached roles and teams.
   */
  catalog(): { roles: SubagentRole[]; teams: SavedSubagentTeam[] } {
    const roles = this.roles()
    const teams = this.config.teams.get()
    assertSavedSubagentTeams(teams, roles)
    return { roles, teams: teams.map(team => ({ ...team, roleNames: [...team.roleNames] })) }
  }

}

export const name = 'subagent-model-selection-settings'
export default SubagentModelSelectionConfig
