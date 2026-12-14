/** Staged editor for Host-owned subagent model authorization and team roles. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SettingsFormScope, SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'

/** Namespace of the Host-owned subagent model-selection preference. */
export const SUBAGENT_MODEL_SELECTION_NS = 'subagent-model-selection-settings'

/** One exact provider/model route stored as user authorization. */
export interface AllowedSubagentModel {
  provider: string
  model: string
}

/** Reusable child instructions and an optional user-selected model. */
export interface SubagentRoleSettings {
  /** Unique role name passed to the delegation tool. */
  name: string
  /** Responsibility instructions included in the child's task. */
  responsibilityPrompt: string
  /** Optional exclusive task scope: tasks matching this rule must ONLY be delegated to this role. */
  exclusiveScope?: string
  /** Optional exact provider id, paired with model. */
  provider?: string
  /** Optional exact model id, paired with provider. */
  model?: string
  /** Optional reasoning effort supported by the selected model. */
  reasoningEffort?: string
}

/** A saved team and its role references. */
export interface SubagentTeamSettings {
  id: string
  name: string
  roleNames: string[]
}

/** One exact provider/model target for role-based model routing. */
export interface ModelRouteTarget {
  provider: string
  model: string
  reasoningEffort?: string
}

/** Role-based model routing (thinking / execution / vision). */
export interface ModelRoutingSettings {
  thinkPlanDelegateExecute?: boolean
  thinkingModel?: ModelRouteTarget
  executionModel?: ModelRouteTarget
  visionModel?: ModelRouteTarget
}

/** Settings fields stored for subagent model selection. */
export interface SubagentModelSelectionSettings {
  /** Whether model-facing child route selection applies to new Sessions. */
  enabled: boolean
  /** Exact child routes offered to newly composed top-level Sessions. */
  allowedModels: AllowedSubagentModel[]
  /** Reusable roles; absent values from older Hosts are read as an empty list. */
  roles?: SubagentRoleSettings[]
  /** Saved team templates. */
  teams?: SubagentTeamSettings[]
  /** Role-based model routing: lead thinking, default subagent execution, and dedicated vision analysis. */
  routing?: ModelRoutingSettings
}

/** One catalog row joined with a stored route that may no longer be advertised. */
export interface SubagentModelCandidate extends AllowedSubagentModel {
  /** Stable opaque identity used only for lookup. */
  key: string
  /** Adapter-owned provider display name. */
  providerName: string
  /** Adapter-owned model display name. */
  modelName: string
  /** Whether the current adapter catalog advertises this exact route. */
  available: boolean
  /** Whether the current draft authorizes this route. */
  selected: boolean
  /** Adapter-advertised reasoning levels and default for this exact route. */
  reasoning?: ModelProviderGroup['models'][number]['reasoning']
}

/** State rendered by the staged allowlist card. */
export interface SubagentModelSelectionCardState extends SettingsFormShell {
  /** Whether the draft enables model-facing child route selection. */
  enabled: boolean
  /** Live catalog joined with stored routes. */
  candidates: readonly SubagentModelCandidate[]
  /** Adapter-directory request state. */
  catalogStatus: 'idle' | 'loading' | 'ready' | 'error'
  /** Whether any provider-local catalog request failed. */
  catalogPartial: boolean
  /** Whether a newer Host revision invalidated the current draft. */
  conflicted: boolean
  /** Staged reusable team roles. */
  roles: readonly SubagentRoleSettings[]
  /** Whether a role lacks required fields or repeats a name. */
  rolesInvalid: boolean
  teams: readonly SubagentTeamSettings[]
  teamsInvalid: boolean
  /** Staged role-based model routing (thinking / execution / vision). */
  routing?: ModelRoutingSettings
}

/** Registration-side face for the subagent model-selection card. */
export interface SubagentModelSelectionCardFace {
  hooks: {
    /** Card snapshot bound by the renderer as useSubagentModelSelectionCard. */
    subagentModelSelectionCard: SnapshotStore<SubagentModelSelectionCardState>
  }
  /** Stage the enabled state; enabling also loads the adapter directory. */
  toggleEnabled: () => void
  /** Stage one exact route as allowed or denied. */
  toggleModel: (key: string) => void
  /** Retry the adapter directory. */
  retryCatalog: () => void
  /** Ensure the adapter directory is loaded when the configuration page opens. */
  ensureCatalog?: () => void
  /** Stage a new role and load model choices. */
  addRole: () => void
  /** Stage a role's name, responsibility instructions, or exclusive scope rule. */
  editRole: (index: number, field: 'name' | 'responsibilityPrompt' | 'exclusiveScope', value: string) => void
  /** Stage a role's model; an empty key restores inherited defaults. */
  setRoleModel: (index: number, key: string) => void
  /** Stage a model-advertised reasoning effort, or clear it to use the model default. */
  setRoleReasoningEffort: (index: number, value: string) => void
  /** Remove one staged role. */
  removeRole: (index: number) => void
  addExample: (example: 1 | 2) => void
  addLunaWorkflow: (copy: { teamName: string; roleName: string; responsibilityPrompt: string }) => Promise<void>
  addTeam: () => void
  editTeam: (index: number, name: string) => void
  toggleTeamRole: (index: number, roleName: string) => void
  removeTeam: (index: number) => void
  /** Toggle lead-thinking / subagent-execution separation directive. */
  toggleThinkExecuteMode?: () => void
  /** Set or clear thinkingModel / executionModel / visionModel. */
  setRoutingModel?: (slot: 'thinkingModel' | 'executionModel' | 'visionModel', key: string) => void
  /** Persist the switch and exact routes as one revision-fenced mutation. */
  save: () => void
  /** Drop the staged enabled state and route choices. */
  discard: () => void
}

/**
 * Stable identity for one exact route; callers resolve it by lookup and never parse it.
 * @param route - Provider/model route to identify.
 * @returns Opaque key for lookup within the card.
 */
export function subagentModelKey(route: AllowedSubagentModel): string {
  return `${route.provider}\0${route.model}`
}

/**
 * Join live adapter metadata with stored routes that remain removable after disappearance.
 * @param groups - Current model directory grouped by provider.
 * @param stored - Routes in the effective settings value.
 * @param selected - Opaque route keys selected in the current draft.
 * @returns Candidate rows for the card.
 */
export function subagentModelCandidates(
  groups: readonly ModelProviderGroup[],
  stored: readonly AllowedSubagentModel[],
  selected: ReadonlySet<string>,
): SubagentModelCandidate[] {
  const storedByKey = new Map(stored.map(route => [subagentModelKey(route), route]))
  const candidates = groups.flatMap(group => group.models.map((model): SubagentModelCandidate => {
    const route = { provider: group.id, model: model.id }
    const key = subagentModelKey(route)
    storedByKey.delete(key)
    return {
      ...route,
      key,
      providerName: group.name,
      modelName: model.name,
      available: true,
      selected: selected.has(key),
      ...model.reasoning === undefined ? {} : { reasoning: model.reasoning },
    }
  }))
  for (const route of storedByKey.values()) {
    const key = subagentModelKey(route)
    candidates.push({
      ...route,
      key,
      providerName: route.provider,
      modelName: route.model,
      available: false,
      selected: selected.has(key),
    })
  }
  return candidates
}

function sameRoutes(left: readonly AllowedSubagentModel[], right: readonly AllowedSubagentModel[]): boolean {
  if (left.length !== right.length) return false
  const rightKeys = new Set(right.map(subagentModelKey))
  return left.every(route => rightKeys.has(subagentModelKey(route)))
}

function sameRoles(left: readonly SubagentRoleSettings[], right: readonly SubagentRoleSettings[]): boolean {
  return left.length === right.length && left.every((role, index) => {
    const other = right[index]
    return other !== undefined && role.name === other.name && role.responsibilityPrompt === other.responsibilityPrompt
      && (role.exclusiveScope ?? '') === (other.exclusiveScope ?? '')
      && role.provider === other.provider && role.model === other.model
      && role.reasoningEffort === other.reasoningEffort
  })
}

function sameTeams(left: readonly SubagentTeamSettings[], right: readonly SubagentTeamSettings[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function normalizeRouting(raw: ModelRoutingSettings | undefined): ModelRoutingSettings {
  if (raw === undefined) return {}
  return {
    ...(raw.thinkPlanDelegateExecute === true ? { thinkPlanDelegateExecute: true } : {}),
    ...(raw.thinkingModel === undefined ? {} : { thinkingModel: { ...raw.thinkingModel } }),
    ...(raw.executionModel === undefined ? {} : { executionModel: { ...raw.executionModel } }),
    ...(raw.visionModel === undefined ? {} : { visionModel: { ...raw.visionModel } }),
  }
}

function sameRouting(left: ModelRoutingSettings, right: ModelRoutingSettings): boolean {
  return JSON.stringify(normalizeRouting(left)) === JSON.stringify(normalizeRouting(right))
}

function invalidTeams(teams: readonly SubagentTeamSettings[], roles: readonly SubagentRoleSettings[]): boolean {
  const ids = new Set<string>()
  const names = new Set<string>()
  const roleNames = new Set(roles.map(role => role.name))
  return teams.some((team) => {
    if (!team.id || ids.has(team.id) || !team.name.trim() || team.name !== team.name.trim() || names.has(team.name)
      || team.roleNames.length === 0 || new Set(team.roleNames).size !== team.roleNames.length
      || team.roleNames.some(name => !roleNames.has(name))) return true
    ids.add(team.id)
    names.add(team.name)
    return false
  })
}

function invalidRoles(roles: readonly SubagentRoleSettings[], candidates: readonly SubagentModelCandidate[] = []): boolean {
  const names = new Set<string>()
  return roles.some((role) => {
    if (!role.name.trim() || role.name !== role.name.trim() || !role.responsibilityPrompt.trim()
      || names.has(role.name) || (role.provider === undefined) !== (role.model === undefined)
      || (role.reasoningEffort !== undefined && role.provider === undefined)) return true
    if (role.reasoningEffort !== undefined) {
      const candidate = candidates.find(item => item.provider === role.provider && item.model === role.model)
      if (candidate?.available === true && !candidate.reasoning?.efforts.some(effort => effort.id === role.reasoningEffort)) return true
    }
    names.add(role.name)
    return false
  })
}

/** Bridges one configuration form and the live adapter directory onto a staged card. */
export class SubagentModelSelectionCardController {
  private catalogGroups: readonly ModelProviderGroup[] = []
  private catalogPartial = false
  private catalogStatus: SubagentModelSelectionCardState['catalogStatus'] = 'idle'
  private draftEnabled: boolean | undefined
  private draftRoutes: Map<string, AllowedSubagentModel> | undefined
  private draftRoles: SubagentRoleSettings[] | undefined
  private draftTeams: SubagentTeamSettings[] | undefined
  private draftRouting: ModelRoutingSettings | undefined
  private draftRevision: number | undefined
  private saving = false
  private failed = false
  private conflicted = false
  private disposed = false
  private saveGeneration = 0
  private catalogGeneration = 0
  private catalogRequest: Promise<void> | undefined
  private readonly store: SnapshotStore<SubagentModelSelectionCardState>
  private readonly unsubscribe: () => void

  /**
   * @param scope - bound `subagent-model-selection-settings` configuration form.
   * @param ctx - the card plugin's context, whose `remote.session` namespace
   * answers the Host model catalog.
   */
  constructor(
    private readonly scope: SettingsFormScope<SubagentModelSelectionSettings>,
    private readonly ctx: ClientContext,
  ) {
    this.store = createSnapshotStore(this.projection())
    this.unsubscribe = scope.subscribe(() => {
      if (!this.saving && this.draftRoutes !== undefined
        && this.scope.getSnapshot().revision !== this.draftRevision) {
        if (this.currentEnabled() === this.enabled()
          && sameRoutes(this.currentRoutes(), this.desiredRoutes())
          && sameRoles(this.currentRoles(), this.desiredRoles())
          && sameTeams(this.currentTeams(), this.desiredTeams())
          && sameRouting(this.currentRouting(), this.desiredRouting())) this.clearDraft()
        else this.conflicted = true
      }
      if (this.needsCatalog() && this.catalogStatus === 'idle') void this.loadCatalog()
      this.publish()
    })
    if (this.needsCatalog() && this.catalogStatus === 'idle') void this.loadCatalog()
  }

  /** Stop observing settings and suppress late directory/write settlements. */
  dispose(): void {
    this.disposed = true
    this.saveGeneration += 1
    this.catalogGeneration += 1
    this.unsubscribe()
  }

  /**
   * Build the renderer face for this card.
   * @returns The snapshot and staged card actions injected into the renderer.
   */
  inject(): SubagentModelSelectionCardFace {
    return {
      hooks: { subagentModelSelectionCard: this.store },
      toggleEnabled: () => { this.toggleEnabled() },
      toggleModel: (key) => { this.toggleModel(key) },
      retryCatalog: () => { void this.loadCatalog() },
      ensureCatalog: () => { this.ensureCatalog() },
      addRole: () => { this.addRole() },
      editRole: (index, field, value) => { this.editRole(index, field, value) },
      setRoleModel: (index, key) => { this.setRoleModel(index, key) },
      setRoleReasoningEffort: (index, value) => { this.setRoleReasoningEffort(index, value) },
      removeRole: (index) => { this.removeRole(index) },
      addExample: (example) => { this.addExample(example) },
      addLunaWorkflow: copy => this.addLunaWorkflow(copy),
      addTeam: () => { this.addTeam() },
      editTeam: (index, name) => { this.editTeam(index, name) },
      toggleTeamRole: (index, name) => { this.toggleTeamRole(index, name) },
      removeTeam: (index) => { this.removeTeam(index) },
      toggleThinkExecuteMode: () => { this.toggleThinkExecuteMode() },
      setRoutingModel: (slot, key) => { this.setRoutingModel(slot, key) },
      save: () => { void this.save() },
      discard: () => { this.discard() },
    }
  }

  private currentRoutes(): AllowedSubagentModel[] {
    return this.scope.getSnapshot().value?.allowedModels.map(route => ({ ...route })) ?? []
  }

  private currentEnabled(): boolean {
    return this.scope.getSnapshot().value?.enabled ?? false
  }

  private currentRoles(): SubagentRoleSettings[] {
    return this.scope.getSnapshot().value?.roles?.map(role => ({ ...role })) ?? []
  }

  private desiredRoles(): SubagentRoleSettings[] {
    return (this.draftRoles ?? this.currentRoles()).map(role => ({ ...role }))
  }

  private currentTeams(): SubagentTeamSettings[] {
    return this.scope.getSnapshot().value?.teams?.map(team => ({ ...team, roleNames: [...team.roleNames] })) ?? []
  }

  private desiredTeams(): SubagentTeamSettings[] {
    return (this.draftTeams ?? this.currentTeams()).map(team => ({ ...team, roleNames: [...team.roleNames] }))
  }

  private currentRouting(): ModelRoutingSettings {
    return normalizeRouting(this.scope.getSnapshot().value?.routing)
  }

  private desiredRouting(): ModelRoutingSettings {
    return normalizeRouting(this.draftRouting ?? this.currentRouting())
  }

  private needsCatalog(): boolean {
    return this.scope.getSnapshot().status === 'ready' || this.enabled() || this.desiredRoles().length > 0
  }

  private selected(): Set<string> {
    return new Set(this.draftRoutes?.keys() ?? this.currentRoutes().map(subagentModelKey))
  }

  private enabled(): boolean {
    return this.draftEnabled ?? this.currentEnabled()
  }

  private beginDraft(): { routes: Map<string, AllowedSubagentModel>; roles: SubagentRoleSettings[] } {
    if (this.draftRoutes === undefined || this.draftRoles === undefined) {
      const snapshot = this.scope.getSnapshot()
      this.draftEnabled = snapshot.value?.enabled ?? false
      this.draftRoles = this.currentRoles()
      this.draftTeams = this.currentTeams()
      this.draftRouting = this.currentRouting()
      this.draftRoutes = new Map(
        snapshot.value?.allowedModels.map(route => [subagentModelKey(route), { ...route }]) ?? [],
      )
      this.draftRevision = snapshot.revision
    }
    return { routes: this.draftRoutes, roles: this.draftRoles }
  }

  private toggleEnabled(): void {
    const snapshot = this.scope.getSnapshot()
    if (this.disposed || snapshot.status !== 'ready' || !snapshot.writable || this.saving) return
    this.beginDraft()
    this.draftEnabled = !this.draftEnabled
    this.failed = false
    if (this.draftEnabled && this.catalogStatus === 'idle') void this.loadCatalog()
    this.publish()
  }

  private toggleModel(key: string): void {
    if (!this.enabled() || this.saving || !this.scope.getSnapshot().writable) return
    const candidate = this.candidates().find(candidate => candidate.key === key)
    if (candidate === undefined) return
    const routes = this.beginDraft().routes
    if (routes.has(key)) routes.delete(key)
    else routes.set(key, { provider: candidate.provider, model: candidate.model })
    this.failed = false
    this.publish()
  }

  private clearDraft(): void {
    this.draftEnabled = undefined
    this.draftRoutes = undefined
    this.draftRoles = undefined
    this.draftTeams = undefined
    this.draftRouting = undefined
    this.draftRevision = undefined
    this.failed = false
    this.conflicted = false
  }

  private discard(): void {
    if (this.saving) return
    this.clearDraft()
    this.publish()
  }

  private candidates(): SubagentModelCandidate[] {
    const retained = new Map(this.currentRoutes().map(route => [subagentModelKey(route), route]))
    for (const [key, route] of this.draftRoutes ?? []) retained.set(key, route)
    for (const role of this.desiredRoles()) {
      if (role.provider === undefined || role.model === undefined) continue
      const route = { provider: role.provider, model: role.model }
      retained.set(subagentModelKey(route), route)
    }
    const routing = this.desiredRouting()
    for (const target of [routing.thinkingModel, routing.executionModel, routing.visionModel]) {
      if (target === undefined) continue
      const route = { provider: target.provider, model: target.model }
      retained.set(subagentModelKey(route), route)
    }
    return subagentModelCandidates(this.catalogGroups, [...retained.values()], this.selected())
  }

  private desiredRoutes(): AllowedSubagentModel[] {
    return [...this.draftRoutes?.values() ?? this.currentRoutes()].map(route => ({ ...route }))
  }

  private canEdit(): boolean {
    const snapshot = this.scope.getSnapshot()
    return !this.disposed && snapshot.status === 'ready' && snapshot.writable && !this.saving
  }

  private addRole(): void {
    if (!this.canEdit()) return
    this.beginDraft().roles.push({ name: '', responsibilityPrompt: '' })
    this.failed = false
    if (this.catalogStatus === 'idle') void this.loadCatalog()
    this.publish()
  }

  private editRole(index: number, field: 'name' | 'responsibilityPrompt' | 'exclusiveScope', value: string): void {
    const role = this.desiredRoles()[index]
    if (!this.canEdit() || role === undefined) return
    if (field === 'exclusiveScope') {
      const { exclusiveScope: _prev, ...rest } = role
      this.beginDraft().roles[index] = value.trim().length === 0 ? rest : { ...rest, exclusiveScope: value }
    } else {
      this.beginDraft().roles[index] = { ...role, [field]: value }
    }
    if (field === 'name') {
      for (const team of this.draftTeams ?? []) team.roleNames = team.roleNames.map(name => name === role.name ? value : name)
    }
    this.failed = false
    this.publish()
  }

  private setRoleModel(index: number, key: string): void {
    const role = this.desiredRoles()[index]
    if (!this.canEdit() || role === undefined) return
    const candidate = this.candidates().find(candidate => candidate.key === key)
    if (key !== '' && candidate === undefined) return
    const keepPendingEffort = key !== '' || role.provider === undefined
    this.beginDraft().roles[index] = {
      name: role.name,
      responsibilityPrompt: role.responsibilityPrompt,
      ...(role.exclusiveScope !== undefined && role.exclusiveScope.trim().length > 0 ? { exclusiveScope: role.exclusiveScope } : {}),
      ...candidate === undefined ? {} : { provider: candidate.provider, model: candidate.model },
      ...keepPendingEffort && role.reasoningEffort !== undefined ? { reasoningEffort: role.reasoningEffort } : {},
    }
    this.failed = false
    this.publish()
  }

  private setRoleReasoningEffort(index: number, value: string): void {
    const role = this.desiredRoles()[index]
    if (!this.canEdit() || role === undefined || role.provider === undefined || role.model === undefined) return
    const candidate = this.candidates().find(item => item.provider === role.provider && item.model === role.model)
    if (value !== '' && !candidate?.reasoning?.efforts.some(effort => effort.id === value)) return
    const { reasoningEffort: _previous, ...withoutPrevious } = role
    this.beginDraft().roles[index] = {
      ...withoutPrevious,
      ...value === '' ? {} : { reasoningEffort: value },
    }
    this.failed = false
    this.publish()
  }

  private removeRole(index: number): void {
    const role = this.desiredRoles()[index]
    if (!this.canEdit() || role === undefined) return
    this.beginDraft().roles.splice(index, 1)
    for (const team of this.draftTeams ?? []) team.roleNames = team.roleNames.filter(name => name !== role.name)
    this.failed = false
    this.publish()
  }

  private addExample(example: 1 | 2): void {
    if (!this.canEdit()) return
    const roles = example === 1
      ? [{ name: '开发', responsibilityPrompt: '根据任务要求实现功能并运行相关验证。' }, { name: '审查', responsibilityPrompt: '审查实现，指出可复现的问题和风险。' }]
      : [{ name: '规划', responsibilityPrompt: '分析目标并制定可执行的工作计划。' }, { name: '审核', responsibilityPrompt: '审核计划和结果，指出遗漏与风险。' }, { name: '执行', responsibilityPrompt: '按照计划执行任务并验证结果。' }]
    const teamName = example === 1 ? '开发+审查' : '规划+审核+执行'
    const draft = this.beginDraft()
    const draftTeams = this.draftTeams
    if (draftTeams === undefined) return
    for (const role of roles) if (!draft.roles.some(existing => existing.name === role.name)) draft.roles.push(role)
    if (!draftTeams.some(team => team.name === teamName)) {
      draftTeams.push({ id: randomUUID(), name: teamName, roleNames: roles.map(role => role.name) })
    }
    this.failed = false
    if (this.catalogStatus === 'idle') void this.loadCatalog()
    this.publish()
  }

  private async addLunaWorkflow(copy: { teamName: string; roleName: string; responsibilityPrompt: string }): Promise<void> {
    if (!this.canEdit() || !copy.teamName.trim() || !copy.roleName.trim() || !copy.responsibilityPrompt.trim()) return
    if (this.catalogStatus !== 'ready' && this.catalogStatus !== 'error') await this.loadCatalog()
    if (!this.canEdit()) return
    const lunaCandidates = this.candidates().filter(candidate => candidate.available
      && /(?:luna[\s._-]+6(?:\.0)?|6(?:\.0)?[\s._-]+luna)/iu.test(`${candidate.model} ${candidate.modelName}`)
      && candidate.reasoning?.efforts.some(effort => effort.id === 'low'))
    const luna = lunaCandidates.length === 1 ? lunaCandidates[0] : undefined
    const draft = this.beginDraft()
    const draftTeams = this.draftTeams
    if (draftTeams === undefined) return
    let roleName = copy.roleName
    let roleSuffix = 2
    while (draft.roles.some(role => role.name === roleName)) roleName = `${copy.roleName} ${roleSuffix++}`
    const role = {
      name: roleName,
      responsibilityPrompt: copy.responsibilityPrompt,
      ...luna === undefined ? { reasoningEffort: 'low' } : { provider: luna.provider, model: luna.model, reasoningEffort: 'low' },
    }
    draft.roles.push(role)
    let teamName = copy.teamName
    let teamSuffix = 2
    while (draftTeams.some(team => team.name === teamName)) teamName = `${copy.teamName} ${teamSuffix++}`
    draftTeams.push({ id: randomUUID(), name: teamName, roleNames: [roleName] })
    this.failed = false
    this.publish()
  }

  private addTeam(): void {
    if (!this.canEdit()) return
    this.beginDraft()
    const teams = this.draftTeams
    if (teams === undefined) return
    teams.push({ id: randomUUID(), name: '', roleNames: [] })
    this.failed = false
    this.publish()
  }

  private editTeam(index: number, name: string): void {
    if (!this.canEdit() || this.desiredTeams()[index] === undefined) return
    this.beginDraft()
    const team = this.draftTeams?.[index]
    if (team === undefined) return
    team.name = name
    this.failed = false
    this.publish()
  }

  private toggleTeamRole(index: number, roleName: string): void {
    if (!this.canEdit() || this.desiredTeams()[index] === undefined) return
    this.beginDraft()
    const team = this.draftTeams?.[index]
    if (team === undefined) return
    team.roleNames = team.roleNames.includes(roleName)
      ? team.roleNames.filter(name => name !== roleName) : [...team.roleNames, roleName]
    this.failed = false
    this.publish()
  }

  private removeTeam(index: number): void {
    if (!this.canEdit() || this.desiredTeams()[index] === undefined) return
    this.beginDraft()
    const teams = this.draftTeams
    if (teams === undefined) return
    teams.splice(index, 1)
    this.failed = false
    this.publish()
  }

  private toggleThinkExecuteMode(): void {
    if (!this.canEdit()) return
    this.beginDraft()
    const current = this.draftRouting ?? this.currentRouting()
    this.draftRouting = normalizeRouting({
      ...current,
      thinkPlanDelegateExecute: current.thinkPlanDelegateExecute !== true,
    })
    this.failed = false
    this.publish()
  }

  private setRoutingModel(slot: 'thinkingModel' | 'executionModel' | 'visionModel', key: string): void {
    if (!this.canEdit()) return
    const candidate = this.candidates().find(item => item.key === key)
    if (key !== '' && candidate === undefined) return
    this.beginDraft()
    const current = { ...(this.draftRouting ?? this.currentRouting()) }
    if (candidate === undefined) {
      delete current[slot]
    } else {
      current[slot] = { provider: candidate.provider, model: candidate.model }
    }
    this.draftRouting = normalizeRouting(current)
    this.failed = false
    if (this.catalogStatus === 'idle') void this.loadCatalog()
    this.publish()
  }

  private async save(): Promise<void> {
    const snapshot = this.scope.getSnapshot()
    const desiredEnabled = this.enabled()
    const desired = this.desiredRoutes()
    const roles = this.desiredRoles()
    const rolesChanged = !sameRoles(this.currentRoles(), roles)
    const teams = this.desiredTeams()
    const teamsChanged = !sameTeams(this.currentTeams(), teams)
    const routing = this.desiredRouting()
    const routingChanged = !sameRouting(this.currentRouting(), routing)
    if (this.disposed || snapshot.status !== 'ready' || !snapshot.writable || this.saving
      || (this.currentEnabled() === desiredEnabled && sameRoutes(this.currentRoutes(), desired) && !rolesChanged && !teamsChanged && !routingChanged)
      || (desiredEnabled && desired.length === 0) || invalidRoles(roles, this.candidates()) || invalidTeams(teams, roles)) return
    if (this.draftRoutes !== undefined && snapshot.revision !== this.draftRevision) {
      this.conflicted = true
      this.publish()
      return
    }
    const generation = this.saveGeneration
    this.saving = true
    this.failed = false
    this.conflicted = false
    this.publish()
    await this.scope.mutate([
      { op: 'set', path: ['enabled'], value: desiredEnabled },
      {
        op: 'set',
        path: ['allowedModels'],
        value: desired.map(route => ({ provider: route.provider, model: route.model })),
      },
      ...rolesChanged ? [{ op: 'set' as const, path: ['roles'], value: roles }] : [],
      ...teamsChanged ? [{ op: 'set' as const, path: ['teams'], value: teams }] : [],
      ...routingChanged ? [{ op: 'set' as const, path: ['routing'], value: routing }] : [],
    ], this.draftRevision)
    if (generation !== this.saveGeneration) return
    const landed = this.currentEnabled() === desiredEnabled && sameRoutes(this.currentRoutes(), desired)
      && sameRoles(this.currentRoles(), roles) && sameTeams(this.currentTeams(), teams)
      && sameRouting(this.currentRouting(), routing)
    this.saving = false
    this.failed = !landed
    if (landed) this.clearDraft()
    this.publish()
  }

  /** Ensure the catalog is loaded when the configuration view mounts or still holds no live groups. */
  ensureCatalog(): void {
    if (this.disposed || this.catalogStatus === 'loading') return
    if (this.catalogStatus !== 'ready' || this.catalogGroups.length === 0) void this.loadCatalog()
  }

  /** Invalidate and reload model candidates after a Host model input changes. */
  refreshCatalog(): void {
    if (this.disposed) return
    this.catalogGeneration += 1
    this.catalogRequest = undefined
    this.catalogStatus = 'idle'
    this.catalogPartial = false
    if (this.needsCatalog()) void this.loadCatalog()
    else this.publish()
  }

  /** Drop Host-specific candidates and drafts, then reload after reconnecting. */
  resetConnection(): void {
    if (this.disposed) return
    this.saveGeneration += 1
    this.saving = false
    this.clearDraft()
    this.catalogGroups = []
    this.refreshCatalog()
  }

  private loadCatalog(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.catalogRequest !== undefined) return this.catalogRequest
    const generation = this.catalogGeneration
    this.catalogStatus = 'loading'
    this.catalogPartial = false
    this.publish()
    const request = (async () => {
      try {
        const response = await this.ctx.remote.session.modelCatalog()
        if (generation !== this.catalogGeneration) return
        if (response.ok) {
          this.catalogGroups = response.value.groups
          this.catalogPartial = response.value.failures.length > 0
          this.catalogStatus = 'ready'
        } else {
          this.catalogStatus = 'error'
        }
      } catch {
        if (generation !== this.catalogGeneration) return
        this.catalogStatus = 'error'
      }
      this.publish()
    })()
    this.catalogRequest = request
    void request.finally(() => {
      if (this.catalogRequest === request) this.catalogRequest = undefined
    })
    return request
  }

  private projection(): SubagentModelSelectionCardState {
    const snapshot = this.scope.getSnapshot()
    const current = this.currentRoutes()
    const desired = this.desiredRoutes()
    const enabled = this.enabled()
    const roles = this.desiredRoles()
    const candidates = this.candidates()
    const rolesInvalid = invalidRoles(roles, candidates)
    const teams = this.desiredTeams()
    const teamsInvalid = invalidTeams(teams, roles)
    const routing = this.desiredRouting()
    return {
      available: snapshot.status === 'ready',
      writable: snapshot.writable,
      dirty: this.currentEnabled() !== enabled || !sameRoutes(current, desired)
        || !sameRoles(this.currentRoles(), roles) || !sameTeams(this.currentTeams(), teams)
        || !sameRouting(this.currentRouting(), routing),
      invalid: (enabled && desired.length === 0) || rolesInvalid || teamsInvalid,
      saving: this.saving,
      failed: this.failed,
      enabled,
      candidates,
      catalogStatus: this.catalogStatus,
      catalogPartial: this.catalogPartial,
      conflicted: this.conflicted,
      roles,
      rolesInvalid,
      teams,
      teamsInvalid,
      routing,
    }
  }

  private publish(): void {
    this.store.set(this.projection())
  }
}
