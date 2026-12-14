/** User-configured responsibilities and optional LLM defaults for delegation. */

import z from '@deepseek-ai/schemastery'

/** One reusable delegation role configured by the user. */
export interface SubagentRole {
  /** Unique role name offered to the calling model. */
  name: string
  /** Instructions included in the child's recorded task prompt. */
  responsibilityPrompt: string
  /** Optional exclusive task scope: tasks matching this rule must ONLY be delegated to this role. */
  exclusiveScope?: string
  /** Optional LLM provider; requires a model. */
  provider?: string
  /** Optional exact model id; requires a provider. */
  model?: string
  /** Optional effort passed to the resolved child model. */
  reasoningEffort?: string
}

/** Configuration parser for one delegation role. */
export const SubagentRoleSchema: z<SubagentRole> = z.object({
  name: z.string().min(1).required(),
  responsibilityPrompt: z.string().min(1).required(),
  exclusiveScope: z.string().max(1_000),
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().min(1),
})

/** A reusable team selecting named roles. */
export interface SavedSubagentTeam {
  id: string
  name: string
  roleNames: string[]
}

/** Configuration parser for a reusable team. */
export const SavedSubagentTeamSchema: z<SavedSubagentTeam> = z.object({
  id: z.string().min(1).required(),
  name: z.string().min(1).required(),
  roleNames: z.array(z.string().min(1)).min(1).required(),
})

/** One optional provider/model route for role-based model routing. */
export interface ModelRouteTarget {
  provider: string
  model: string
  reasoningEffort?: string
}

/** Role-based model routing: lead thinking/planning, default subagent execution, and dedicated vision analysis. */
export interface ModelRoutingSettings {
  /** When enabled, the main agent focuses on thinking/planning/review and delegates execution to subagents. */
  thinkPlanDelegateExecute?: boolean
  /** Main agent thinking / planning model applied to new root sessions when set. */
  thinkingModel?: ModelRouteTarget
  /** Default execution model used by delegated subagents when a role does not override its model. */
  executionModel?: ModelRouteTarget
  /** Dedicated vision model used to analyze images attached to user prompts. */
  visionModel?: ModelRouteTarget
}

export const ModelRouteTargetSchema: z<ModelRouteTarget> = z.object({
  provider: z.string().min(1).required(),
  model: z.string().min(1).required(),
  reasoningEffort: z.string().min(1),
})

const OptionalModelRouteTargetSchema = ModelRouteTargetSchema
  .default(undefined as unknown as ModelRouteTarget)

export const ModelRoutingSettingsSchema: z<ModelRoutingSettings> = z.object({
  thinkPlanDelegateExecute: z.boolean(),
  thinkingModel: OptionalModelRouteTargetSchema,
  executionModel: OptionalModelRouteTargetSchema,
  visionModel: OptionalModelRouteTargetSchema,
})

/** Validate optional routing targets so partial provider/model pairs are rejected. */
export function assertModelRouting(routing: ModelRoutingSettings | undefined): void {
  if (routing === undefined) return
  for (const [label, target] of [
    ['thinkingModel', routing.thinkingModel],
    ['executionModel', routing.executionModel],
    ['visionModel', routing.visionModel],
  ] as const) {
    if (target === undefined) continue
    if (!target.provider.trim() || !target.model.trim()) {
      throw new Error(`model routing "${label}" requires non-empty provider and model`)
    }
  }
}

/**
 * Validate team identities and their references to current roles.
 * @param teams - Teams to validate.
 * @param roles - Roles available for selection.
 */
export function assertSavedSubagentTeams(
  teams: readonly { readonly id: string; readonly name: string; readonly roleNames: readonly string[] }[],
  roles: readonly SubagentRole[],
): void {
  const ids = new Set<string>()
  const names = new Set<string>()
  const roleNames = new Set(roles.map(role => role.name))
  for (const team of teams) {
    if (!team.id.trim() || team.id !== team.id.trim() || ids.has(team.id)) throw new Error('team ids must be unique and have no surrounding whitespace')
    if (!team.name.trim() || team.name !== team.name.trim() || names.has(team.name)) throw new Error('team names must be unique and have no surrounding whitespace')
    if (team.roleNames.length === 0 || new Set(team.roleNames).size !== team.roleNames.length
      || team.roleNames.some(name => !roleNames.has(name))) {
      throw new Error(`team "${team.name}" requires distinct existing roles`)
    }
    ids.add(team.id)
    names.add(team.name)
  }
}

/**
 * Reject incomplete or duplicate roles at the settings parser.
 * @param roles - Parsed role configuration to validate.
 */
export function assertSubagentRoles(roles: readonly SubagentRole[]): void {
  const names = new Set<string>()
  for (const role of roles) {
    if (role.name.trim().length === 0 || role.responsibilityPrompt.trim().length === 0) {
      throw new Error('subagent roles require a name and responsibility prompt')
    }
    if (role.name !== role.name.trim() || names.has(role.name)) {
      throw new Error(`subagent role name "${role.name}" must be unique and have no surrounding whitespace`)
    }
    if ((role.provider === undefined) !== (role.model === undefined)
      || role.provider?.trim().length === 0 || role.model?.trim().length === 0
      || (role.reasoningEffort !== undefined && role.provider === undefined)) {
      throw new Error(`subagent role "${role.name}" requires provider and model together`)
    }
    names.add(role.name)
  }
}
