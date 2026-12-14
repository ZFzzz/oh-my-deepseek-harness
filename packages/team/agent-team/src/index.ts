/** Shared task boards owned by subagent tree roots. */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { TeamError } from './error.ts'
import { TeamJournal } from './journal.ts'
import { teamProjectionDefinition, type TeamProjectionState } from './projection.ts'
import { teamActivityProjectionDefinition } from './activity-projection.ts'
import { replayTeamActivity } from './activity-projection.ts'
import { TeamTaskBoard } from './task-board.ts'
import { TeamTaskId } from './types.ts'
import type {
  Config,
  AppliedTeam,
  SavedTeam,
  TeamRole,
  TeamDispatch,
  CreateTeamTaskRequest,
  TeamTaskView,
  UpdateTeamTaskRequest,
  TeamActivityDeletionRequest,
  TeamActivityReference,
} from './types.ts'

export type * from './types.ts'
export { TeamId, TeamMessageId, TeamTaskId } from './types.ts'
export { TeamError } from './error.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentTeams: TeamService
  }
}

const DEFAULT_MAX_TASKS = 256

/** Configuration keys removed when Team reused subagent creation and messaging. */
const REMOVED_CONFIG_KEYS = ['maxMembers', 'maxMessageBytes', 'disposalTimeoutMs'] as const

/** Validate one positive safe-integer deployment limit. */
function positiveLimit(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TeamError(`${name} must be a positive safe integer`, 'TEAM_INVALID_CONFIG')
  }
  return value
}

/** Agent Teams service backed by the exact live Lead Session log. */
export class TeamService extends TypertRemoteService {
  static inject = ['agents', 'sessions', 'sessionPersistence', 'sessionProjections', 'subagents']

  static Config: z<Config> = z.object({
    maxTasks: z.number().step(1).min(1).default(DEFAULT_MAX_TASKS),
    defaultEnabled: z.boolean().default(false),
  })

  private projection!: ProjectionHandle<TeamProjectionState>
  private readonly maxTasks: number
  private readonly defaultEnabled: boolean
  private journal!: TeamJournal
  private tasks!: TeamTaskBoard
  private catalog: (() => { teams: SavedTeam[]; roles: TeamRole[] }) | undefined

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'agentTeams')
    for (const key of REMOVED_CONFIG_KEYS) {
      if (Object.hasOwn(config, key)) {
        throw new TeamError(
          `agent-team: ${key} is no longer supported; teammates are subagents, so subagent limits and inbox delivery apply`,
          'TEAM_INVALID_CONFIG',
        )
      }
    }
    this.maxTasks = positiveLimit('maxTasks', config.maxTasks ?? DEFAULT_MAX_TASKS)
    this.defaultEnabled = config.defaultEnabled ?? false
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    this.projection = await ctx.sessionProjections.register(teamProjectionDefinition)
    await ctx.sessionProjections.register(teamActivityProjectionDefinition)
    this.journal = new TeamJournal(ctx, this.projection)
    this.tasks = new TeamTaskBoard(ctx, this.journal, this.maxTasks)
    if (this.defaultEnabled) {
      ctx.on('agent/created', async ({ agent, source, signal }) => {
        // Child activation ownership is registered after agent/created settles.
        if (source !== 'startup' || agent.session.header.origin === 'subagent') return
        if (this.projection.stateOf(agent.session).enabled !== undefined) return
        await this.setEnabled(agent, true, signal)
      })
    }
  }

  /**
   * Read the Team selection shared by the caller's subagent tree.
   * @param caller - exact live root or descendant.
   * @returns whether Team tools and guidance are enabled.
   */
  isEnabled(caller: Agent): boolean {
    const root = this.ctx.subagents.rootOf(caller)
    return this.projection.stateOf(root.session).enabled === true
  }

  /**
   * Register the settings owner's live team catalog.
   * @param read - Reads validated, detached settings.
   * @returns A disposer for the registration.
   */
  registerCatalog(read: () => { teams: SavedTeam[]; roles: TeamRole[] }): () => void {
    if (this.catalog !== undefined) throw new TeamError('team catalog already registered', 'TEAM_CATALOG_CONFLICT')
    this.catalog = read
    return () => { if (this.catalog === read) this.catalog = undefined }
  }

  /**
   * List saved team identities.
   * @returns Saved team identifiers and names.
   */
  @Remote
  listSavedTeams(): { id: string; name: string }[] {
    return (this.catalog?.().teams ?? []).map(({ id, name }) => ({ id, name }))
  }

  /**
   * Read the captured team for a live root or descendant.
   * @param caller - A live agent in the selected tree.
   * @returns The team's Session snapshot, or undefined if no team was applied.
   */
  appliedTeam(caller: Agent): AppliedTeam | undefined {
    const root = this.ctx.subagents.rootOf(caller)
    const state = this.projection.stateOf(root.session)
    if (state.failure !== undefined) throw new TeamError(state.failure, 'TEAM_PROJECTION_FAILED')
    const team = state.appliedTeam
    return team === undefined ? undefined : { ...team, roles: team.roles.map(role => ({ ...role })) }
  }

  /**
   * Capture a saved team before the root's first model step and flush it.
   * @param agent - The live root agent.
   * @param teamId - The saved team's identifier.
   * @returns When the Session durability listener confirms the selection.
   * @throws TEAM_APPLY_PERSISTENCE_UNCONFIRMED when the selection is visible but durability is unknown.
   */
  @Remote
  async applySavedTeam(agent: Agent, teamId: string): Promise<void> {
    const root = this.ctx.subagents.rootOf(agent)
    if (root !== agent) throw new TeamError('select a team from the root Session', 'TEAM_LEAD_REQUIRED')
    const state = this.projection.stateOf(root.session)
    if (state.failure !== undefined) throw new TeamError(state.failure, 'TEAM_PROJECTION_FAILED')
    if (state.started || root.status !== 'idle') throw new TeamError('select a team before the first run', 'TEAM_ALREADY_STARTED')
    const catalog = this.catalog?.()
    if (catalog === undefined) throw new TeamError('saved team settings are unavailable', 'TEAM_CATALOG_UNAVAILABLE')
    const selected = catalog.teams.find(team => team.id === teamId)
    if (selected === undefined) throw new TeamError('saved team does not exist', 'TEAM_NOT_FOUND')
    const roles = selected.roleNames.map((name) => {
      const role = catalog.roles.find(candidate => candidate.name === name)
      if (role === undefined) throw new TeamError(`saved team role "${name}" does not exist`, 'TEAM_ROLE_NOT_FOUND')
      return { ...role }
    })
    root.session.append('team/applied', { id: selected.id, name: selected.name, roles })
    try {
      if (!await this.ctx.sessions.flush(root.session)) throw new Error('No session durability listener participated')
    } catch (error: unknown) {
      throw new TeamError('team selection is visible, but persistence was not confirmed; inspect the session before retrying',
        'TEAM_APPLY_PERSISTENCE_UNCONFIRMED', { cause: error })
    }
  }

  /**
   * Save a human-review or dispatch transition before proceeding.
   * @param agent - The exact live root agent.
   * @param dispatch - The complete review and dispatch state.
   * @returns When persistence confirms the transition.
   */
  async recordDispatch(agent: Agent, dispatch: TeamDispatch): Promise<void> {
    const root = this.ctx.subagents.rootOf(agent)
    if (root !== agent) throw new TeamError('dispatch review requires the root Session', 'TEAM_LEAD_REQUIRED')
    await this.journal.transact(root.id, async () => {
      const state = this.projection.stateOf(root.session)
      if (state.failure !== undefined) throw new TeamError(state.failure, 'TEAM_PROJECTION_FAILED')
      const existing = state.dispatches?.find(item => item.callId === dispatch.callId)
      const transitions: Partial<Record<TeamDispatch['status'], TeamDispatch['status'][]>> = {
        reviewing: ['declined', 'cancelled', 'starting'],
        queued: ['starting', 'cancelled'],
        starting: ['started', 'failed', 'uncertain'],
      }
      if ((existing === undefined && dispatch.status !== 'reviewing' && dispatch.status !== 'queued')
        || (existing !== undefined && (!transitions[existing.status]?.includes(dispatch.status)
          || existing.role !== dispatch.role || existing.title !== dispatch.title))
        || (dispatch.status === 'started') !== (dispatch.agentName !== undefined)
        || (dispatch.status === 'failed') !== (dispatch.error !== undefined)) {
        throw new TeamError('invalid or repeated team dispatch transition', 'TEAM_DISPATCH_CONFLICT')
      }
      if (state.appliedTeam?.roles.every(role => role.name !== dispatch.role) !== false) {
        throw new TeamError('select a role from the applied team', 'TEAM_ROLE_NOT_FOUND')
      }
      root.session.append('team/dispatch', dispatch)
      try {
        if (!await this.ctx.sessions.flush(root.session)) throw new Error('No session durability listener participated')
      } catch (error: unknown) {
        throw new TeamError('dispatch state is visible, but persistence was not confirmed', 'TEAM_DISPATCH_PERSISTENCE_UNCONFIRMED', { cause: error })
      }
    })
  }

  /** Read dispatch receipts for retry-safe orchestration. */
  dispatchesOf(caller: Agent): TeamDispatch[] {
    const root = this.ctx.subagents.rootOf(caller)
    const state = this.projection.stateOf(root.session)
    if (state.failure !== undefined) throw new TeamError(state.failure, 'TEAM_PROJECTION_FAILED')
    return (state.dispatches ?? []).map(dispatch => ({ ...dispatch }))
  }

  /** Permanently hide selected committed excerpts from the Team room. */
  @Remote
  async deleteActivity(agent: Agent, request: TeamActivityDeletionRequest): Promise<TeamActivityReference[]> {
    const root = this.ctx.subagents.rootOf(agent)
    if (root !== agent) throw new TeamError('delete Team-room history from the root Session', 'TEAM_LEAD_REQUIRED')
    const requested = [...new Map(request.items.map(item => [`${item.sessionId}:${item.seq}`, item])).values()]
    if (requested.length === 0 || requested.length > 100) {
      throw new TeamError('select between 1 and 100 Team-room items', 'TEAM_ACTIVITY_DELETE_INVALID')
    }
    const descendants = await this.ctx.subagents.listDescendants(root.id)
    const members = new Set<SessionId>([root.id, ...descendants.flatMap(entry =>
      entry.kind === 'child' && entry.mode !== 'external' ? [entry.id] : [])])
    if (requested.some(item => !members.has(item.sessionId))) {
      throw new TeamError('one or more selected items are outside this Team', 'TEAM_ACTIVITY_DELETE_INVALID')
    }
    for (const item of requested) {
      const handle = await this.ctx.sessionPersistence.open(item.sessionId, 'read')
      try {
        const { events } = await handle.read(Number(item.seq), 1)
        const event = events[0]
        if (event?.seq !== item.seq || replayTeamActivity([event], Number(handle.inheritedEventCount)).length === 0) {
          throw new TeamError('one or more selected items are no longer available', 'TEAM_ACTIVITY_DELETE_INVALID')
        }
      } finally {
        await handle.close()
      }
    }
    return await this.journal.transact(root.id, async () => {
      const state = this.journal.state(root)
      const deleted = new Map((state.deletedActivity ?? []).map(item => [`${item.sessionId}:${item.seq}`, item]))
      const added = requested.filter(item => !deleted.has(`${item.sessionId}:${item.seq}`))
      if (added.length === 0) return [...deleted.values()]
      root.session.append('team/activity-deleted', { items: added })
      try {
        if (!await this.ctx.sessions.flush(root.session)) throw new Error('No session durability listener participated')
      } catch (error: unknown) {
        throw new TeamError('history deletion is visible, but persistence was not confirmed; inspect the room before retrying',
          'TEAM_ACTIVITY_DELETE_PERSISTENCE_UNCONFIRMED', { cause: error })
      }
      for (const item of added) deleted.set(`${item.sessionId}:${item.seq}`, item)
      return [...deleted.values()]
    })
  }

  /**
   * Save a root Session's Team selection without stopping children or deleting tasks.
   * The selection takes effect before awaiting persistence. Tools resolve availability at
   * step preparation; prompt providers read the selection when evaluated. Task mutations
   * check the current mode when their queued operation starts; admitted operations finish.
   * @param agent - exact live root whose tree receives the selection.
   * @param enabled - selected Team mode.
   * @param signal - cancellation checked before changing the selection.
   * @returns fulfillment after the selection flushes.
   * @throws when called by a descendant or persistence fails. An appended selection remains active;
   * retrying the same selection flushes without a duplicate event.
   */
  @Remote
  async setEnabled(agent: Agent, enabled: boolean, signal?: AbortSignal): Promise<void> {
    const root = this.ctx.subagents.rootOf(agent)
    if (root !== agent) throw new TeamError('change Team mode from the root Session', 'TEAM_LEAD_REQUIRED')
    signal?.throwIfAborted()
    if (this.isEnabled(root) !== enabled) root.session.append('team/mode', { enabled })
    await this.ctx.sessions.flush(root.session)
  }

  /**
   * Create one unowned pending task in the Team Lead log.
   * @param caller - exact live Team member creating the task.
   * @param request - task text, blockers, and advisory write scopes.
   * @param signal - cancellation before the task event is appended; omitted means no cancellation.
   * @returns the revision-one task view.
   * @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when the task is visible but durability is unknown; read it before retrying.
   */
  async createTask(caller: Agent, request: CreateTeamTaskRequest, signal?: AbortSignal): Promise<TeamTaskView> {
    return await this.tasks.create(caller, this.ctx.subagents.rootOf(caller), request, signal)
  }

  /**
   * Return one task, including a deleted tombstone.
   * @param caller - exact live Team member reading the task.
   * @param id - Team-local task identity.
   * @returns the latest task value and derived readiness diagnostics.
   */
  getTask(caller: Agent, id: TeamTaskId): TeamTaskView {
    return this.tasks.get(this.ctx.subagents.rootOf(caller), id)
  }

  /**
   * List current non-deleted tasks in numeric creation order.
   * @param caller - exact live Team member reading the board.
   * @returns detached current task views.
   */
  listTasks(caller: Agent): TeamTaskView[] {
    return this.tasks.list(this.ctx.subagents.rootOf(caller))
  }

  /**
   * Compare-and-set one authorized task transition.
   * @param caller - exact live Team member authorizing the mutation.
   * @param request - task identity, expected revision, action, and action fields.
   * @param signal - cancellation before the task event is appended; omitted means no cancellation.
   * @returns the committed next task revision.
   * @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when the task is visible but durability is unknown; read it before retrying.
   */
  async updateTask(caller: Agent, request: UpdateTeamTaskRequest, signal?: AbortSignal): Promise<TeamTaskView> {
    return await this.tasks.update(caller, this.ctx.subagents.rootOf(caller), request, signal)
  }

}

export default TeamService
