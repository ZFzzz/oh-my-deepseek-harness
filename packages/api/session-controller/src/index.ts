/** Session Remote owner: cold reads, explicit Agent commands, and live control state. */

import { hostname } from 'node:os'
import { resolve } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-fs'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { errorChain, ReasoningEffortId, type MessageSource } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-client-file-upload'
import { canOpenNativePath, nativeFileManager, nativeFileApplications, openNativeFileApplication, openNativeAssociatedPath, revealNativePath } from '@deepseek-ai/dsh-native-command'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionDeletionIntent, SessionPersistence } from '@deepseek-ai/dsh-session-persistence'
import type { SessionActivity, Workspace } from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-session-projection-cache'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import { Remote, RemoteError, TypertRemoteService, principalOf, type TypertResourceResolveInput } from '@deepseek-ai/dsh-typert-protocol'
import { canonicalClientTimeZone } from '@deepseek-ai/dsh-util-time'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import {
  ApiSessionDeletionAdmissionError,
  ApiSessionAgentController,
  type ApiSessionAgentResult,
} from './agent.ts'
import { SessionCommandController, hasPromptContent } from './commands.ts'
import { SessionControlController } from './control.ts'
import { HistoryController } from './history/controller.ts'
import { StateController } from './state/controller.ts'
import { WebController } from './web/controller.ts'
import { SessionFileReferences } from './file-references.ts'
import { ApiSessionList } from './list.ts'
import { buildModelCatalog, hasProviderApiKey } from './catalog.ts'
import { SessionSkillCatalog } from './skill-catalog.ts'
import { SessionMediaReferences } from './media-references.ts'
import { ArchivedSessionGate } from './archived-session-gate.ts'
import type {
  ModelCatalog,
  SessionWorkspacePathApplication,
  SessionAddress,
  SessionAttachmentRequest,
  SessionAttachmentValue,
  SessionCancelRequest,
  SessionCancelValue,
  SessionControlFrame,
  SessionCreateRequest,
  SessionCreateValue,
  SessionFollowFrame,
  SessionFollowRequest,
  SessionForkRequest,
  SessionForkValue,
  SessionListRequest,
  SessionListValue,
  SessionOpenWorkspacePathRequest,
  SessionOpenWorkspacePathValue,
  SessionEventsPage, SessionPageRequest, SessionEventFrame, SessionObserveEventRequest,
  SessionProjectionFrame, SessionStateRequest, SessionState, SessionWaitRequest, SessionWaitValue,
  SessionPromptRequest,
  SessionPromptValue,
  SessionRenameRequest,
  SessionRenameValue,
  SessionSearchRequest,
  SessionSearchValue,
  SessionSelectModelRequest,
  SessionSelectModelValue,
  SessionProjectionsRequest,
  SessionProjectionsValue,
  SessionUpdateQueueRequest,
  SessionUpdateQueueValue,
  SessionDeletionBlocker,
  SessionDeletionBatchRequest,
  SessionDeletionBatchPreviewValue,
  SessionDeletionBatchValue,
  SessionDeletionPreviewValue,
  SessionDeletionRequest,
  SessionDeletionValue,
} from './types.ts'

export type * from './types.ts'
export { ApiSessionNotFound } from './agent.ts'
export { SessionFileReferences } from './file-references.ts'
export { SessionSkillCatalog } from './skill-catalog.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host Session business API and Remote namespace owner. */
    sessionController: SessionController
  }
}

/**
 * Extract the Session resource from an ID or a history address.
 *
 * Registers as the `session` kind default, so it applies to every Remote method of
 * every namespace: a top-level `sessionId` parameter, otherwise the first object
 * parameter carrying `sessionId` or an `address`. A new request type whose first
 * object parameter has an unrelated `address` field would be read as an address.
 * @param input - validated wire arguments and their ordered parameter descriptions.
 * @returns the named Session identity, otherwise the first object's Session identity or history address.
 * @throws Error when the request object supplies both sessionId and address.
 */
function resolveSessionResource({ args, parameters }: TypertResourceResolveInput): SessionId | undefined {
  const sessionParameter = parameters.find(parameter => parameter.name === 'sessionId' || parameter.wire === 'sessionId')
  if (sessionParameter !== undefined) return args[sessionParameter.wire] as SessionId | undefined
  for (const parameter of parameters) {
    const value = args[parameter.wire]
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const request = value as { readonly sessionId?: SessionId; readonly address?: SessionAddress }
    const address = request.address
    if (request.sessionId !== undefined && address !== undefined) {
      throw new Error('Session resource request must not contain both sessionId and address')
    }
    return request.sessionId ?? (address === undefined ? undefined
      : address.kind === 'session' ? address.sessionId : address.childSessionId)
  }
  return undefined
}

/** Session Controller deployment policy. */
export interface Config {
  /** Override platform desktop-opener detection. */
  readonly nativeOpen?: boolean
  /** Positive integral milliseconds of list work before yielding between complete rows. */
  readonly listWorkSliceMs?: number
}

/** Deployment policy after schema defaults have been applied. */
type ResolvedConfig = Config & { readonly listWorkSliceMs: number }

/** Host integrations replaceable by direct unit tests. */
export interface SessionControllerInternals {
  /** Native default-application handoff. */
  readonly openPath?: (path: string, signal: AbortSignal) => Promise<void>
  /** Native file-association query. */
  readonly fileApplications?: typeof nativeFileApplications
  /** Explicit registered-application handoff. */
  readonly openFileApplication?: typeof openNativeFileApplication
  /** Native file-manager handoff. */
  readonly revealPath?: (path: string, signal: AbortSignal) => Promise<void>
  /** Native handoff availability probe. */
  readonly canOpenPath?: () => boolean
}

/** Host service backing the generated `ctx.remote.session` namespace. */
export class SessionController extends TypertRemoteService {
  static inject = [
    'agentDefaultModel',
    'agents',
    'attachments',
    'fileUploads',
    'fs',
    'llm',
    'remoteAccess',
    'sessions',
    'sessionProjections',
    'sessionQuery',
    'typert',
    'typertGateway',
    'workspaceRegistry',
  ]

  static Config: z<Config, ResolvedConfig> = z.object({
    nativeOpen: z.boolean(),
    listWorkSliceMs: z.natural().min(1).default(16),
  })

  private historyController!: HistoryController
  private stateController!: StateController
  private webController!: WebController

  private agents!: ApiSessionAgentController
  private commands!: SessionCommandController
  private controlState!: SessionControlController
  private listState!: ApiSessionList
  private readonly openPath: (path: string, signal: AbortSignal) => Promise<void>
  private readonly fileApplications: typeof nativeFileApplications
  private readonly openFileApplication: typeof openNativeFileApplication
  private readonly revealPath: (path: string, signal: AbortSignal) => Promise<void>
  private readonly canOpenPath: () => boolean
  private readonly listWorkSliceMs: number
  private readonly promotions = new Set<Promise<void>>()
  private readonly deletingSessions = new Set<SessionId>()

  /**
   * @param ctx - Host context containing the Session capability assembly.
   * @param config - native-opener and list-scheduling deployment policy.
   * @param internals - host integrations replaceable by direct unit tests.
   */
  constructor(ctx: Context, config: Config, internals: SessionControllerInternals = {}) {
    super(ctx, 'sessionController', { namespace: 'session' })
    this.listWorkSliceMs = SessionController.Config(config).listWorkSliceMs
    this.fileApplications = internals.fileApplications ?? nativeFileApplications
    this.openFileApplication = internals.openFileApplication ?? openNativeFileApplication
    this.openPath = internals.openPath ?? openNativeAssociatedPath
    this.revealPath = internals.revealPath ?? revealNativePath
    this.canOpenPath = internals.canOpenPath
      ?? (() => config.nativeOpen ?? (internals.openPath !== undefined || canOpenNativePath()))
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    ctx.typert.resources.register('session', { resolve: resolveSessionResource })
    this.agents = new ApiSessionAgentController(ctx)
    this.agents.initialize()
    this.commands = new SessionCommandController(ctx, this.agents, process.cwd())
    ctx.effect(() => ctx.fileUploads.registerAgentResolver(async (sessionId) => {
      const result = await this.agents.resolveAgent(sessionId)
      if ('error' in result) throw result.error
      return result.agent
    }), 'session-controller: file-upload Agent resolver')
    this.controlState = new SessionControlController(ctx)
    // Registered before history so reverse-order teardown closes every
    // follower before waiting for already-admitted promotions.
    ctx.effect(() => async () => {
      await Promise.allSettled([...this.promotions])
    }, 'session-controller.promotions')
    // Assistant-stream observation must be live before the list read yields: an Agent's
    // opening frame arriving during that await would otherwise have no listener.
    this.historyController = new HistoryController(ctx)
    this.stateController = new StateController(ctx, this.historyController)
    this.webController = new WebController(ctx, this.historyController, (observation) => { this.promote(observation) })
    this.listState = new ApiSessionList(ctx, this.listWorkSliceMs)
    await this.commands.initialize()
    ctx.fiber.assertActive()
    await this.listState.initialize()
    ctx.fiber.assertActive()
    await this.recoverPendingDeletions()
    ctx.plugin(SessionFileReferences)
    ctx.plugin(SessionMediaReferences)
    ctx.plugin(SessionSkillCatalog)
    // An archived Session, or a subagent descendant of one, runs no model step
    // until it is restored; what it still runs is stopped by the owners that
    // answer the Workspace registry's archive-admission events.
    ctx.plugin(ArchivedSessionGate)

    ctx.on('session/created', (session) => {
      ctx.emit('api-session/added', this.listState.summaryFor(session))
    })
    ctx.on('session/disposed', (session) => {
      if (!this.deletingSessions.has(session.id)) ctx.emit('api-session/removed', session.id)
    })
    const publishAgentAvailability = ({ agent }: { agent: Agent }): undefined => {
      if (ctx.sessions.get(agent.id) === agent.session) {
        ctx.emit('api-session/added', this.listState.summaryFor(agent.session))
      }
    }
    ctx.on('agent/created', publishAgentAvailability)
    ctx.on('agent/disposed', publishAgentAvailability)
    ctx.on('agent/status', ({ agent, status }) => {
      ctx.emit('api-session/status', agent.id, status === 'running')
    })
    ctx.on('agent/error', ({ agent, error }) => {
      ctx.emit('api-session/error', agent.id, errorChain(error))
    })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message' || event.data.source.kind !== 'user') return
      ctx.emit('api-session/activity', session.id, event.time)
    })
  }

  /**
   * Request background activation through the existing Session Agent controller.
   * @param observation - owned lease disposed by the background task; callers retain their own lease separately.
   */
  private promote(observation: SessionObservation): void {
    const sessionId = observation.header.id
    const task = (async () => {
      using ownedObservation = observation
      const result = await this.agents.resolveObservedAgent(ownedObservation)
      if ('error' in result) this.ctx.emit('api-session/error', sessionId, result.error.message)
    })().catch((error: unknown) => {
      this.ctx.logger.error(`session-controller: background activation for "${sessionId}" failed: ${errorChain(error)}`)
    })
    this.promotions.add(task)
    void task.finally(() => { this.promotions.delete(task) })
  }

  /**
   * Resolve or resume one ordinary Session for another Host API domain.
   * @param sessionId - Session identity whose Agent owns the operation.
   * @returns the live Agent or the stable Session-domain failure.
   */
  resolveAgent(sessionId: SessionId): Promise<ApiSessionAgentResult> {
    return this.agents.resolveAgent(sessionId)
  }

  /** Inspect the exact deletion scope, activity, and Host references without mutating anything. */
  private async inspectDeletion(sessionId: SessionId): Promise<SessionDeletionPreviewValue> {
    const persistence = this.requireDeletionPersistence()
    const intents = await persistence.listDeletionIntents()
    const pending = intents.find(intent => intent.sessions.some(session => session.sessionId === sessionId))
    const stored = await persistence.list()
    const byId = new Map(stored.map(snapshot => [snapshot.header.id, snapshot.header]))
    const root = byId.get(sessionId)
    if (root === undefined && pending === undefined) {
      return {
        sessionId,
        selectedSessionIds: [],
        descendantCount: 0,
        activeActivities: [],
        workspaceReferences: [],
        archived: false,
        pinned: false,
        blockers: [{ kind: 'not-found' }],
        retainedElsewhere: retainedDeletionContent(),
      }
    }

    const blockers: SessionDeletionBlocker[] = []
    const selected = new Set<SessionId>(pending?.sessions.map(session => session.sessionId) ?? [sessionId])
    if (pending === undefined) {
      const subagents = this.ctx.get('subagents')
      if (subagents === undefined) {
        const possibleChildren = stored.some(snapshot => snapshot.header.origin === 'subagent'
          && snapshot.header.parentSession === sessionId)
        if (possibleChildren || root?.origin === 'subagent') {
          blockers.push({ kind: 'unsafe-subtree', sessionId, reason: 'subagent catalog service is unavailable' })
        }
      } else {
        try {
          const descendants = await subagents.listDescendants(sessionId)
          for (const entry of descendants) {
            if (entry.kind === 'diagnostic') {
              blockers.push({ kind: 'unsafe-subtree', sessionId: entry.id, reason: `subagent catalog is ${entry.reason}` })
              continue
            }
            if (entry.mode === 'external') {
              blockers.push({ kind: 'unsafe-subtree', sessionId: entry.id, reason: `subagent mode "${entry.mode}" is not locally owned` })
              continue
            }
            if (entry.activity === 'running') {
              blockers.push({ kind: 'unsafe-subtree', sessionId: entry.id, reason: 'subagent Session is still attached to a live owner' })
              continue
            }
            if (byId.has(entry.id)) {
              selected.add(entry.id)
            }
          }
        } catch {
          blockers.push({ kind: 'unsafe-subtree', sessionId, reason: 'subagent ownership could not be verified; repair the catalog and retry' })
        }
      }
      if (root?.origin === 'subagent' && root.parentSession !== undefined) {
        blockers.push({ kind: 'shared-reference', sourceSessionId: root.parentSession, referencedSessionId: sessionId })
      }
    }
    const selectedIds = [...selected].sort((left, right) => String(left).localeCompare(String(right)))
    const activeActivities: Array<{ readonly sessionId: SessionId; readonly activity: SessionActivity }> = []
    for (const id of selectedIds) {
      const activities = await this.ctx.waterfall(
        'workspace/session-activity', { sessionId: id }, () => Promise.resolve([]),
      )
      if (activities.length > 0) {
        activeActivities.push(...activities.map(activity => ({ sessionId: id, activity })))
        blockers.push({ kind: 'activity', sessionId: id, activities })
      }
      const live = this.ctx.agents.get(id)
      if (live !== undefined && !this.agents.ownsLiveAgent(id)) {
        blockers.push({ kind: 'unsafe-subtree', sessionId: id, reason: 'a different owner holds the live Agent' })
      }
    }
    if (pending === undefined) {
      for (const snapshot of stored) {
        const parent = snapshot.header.parentSession
        if (parent !== undefined && selected.has(parent) && !selected.has(snapshot.header.id)) {
          blockers.push({ kind: 'shared-reference', sourceSessionId: snapshot.header.id, referencedSessionId: parent })
        }
      }
    }
    const workspaceReferences = this.ctx.workspaceRegistry.list().flatMap((workspace: Workspace) => {
      const references = selectedIds.filter(id => workspace.sessionIds.includes(id))
      return references.length === 0 ? [] : [{ workspaceId: workspace.id, title: workspace.title, sessionIds: references }]
    })
    const archivedIds = this.ctx.workspaceRegistry.archivedSessionIds
    const pinnedIds = this.ctx.workspaceRegistry.pinnedSessionIds
    return {
      sessionId,
      selectedSessionIds: selectedIds,
      descendantCount: Math.max(0, selectedIds.length - 1),
      activeActivities,
      workspaceReferences,
      archived: archivedIds.includes(sessionId),
      pinned: pinnedIds.includes(sessionId),
      blockers,
      retainedElsewhere: retainedDeletionContent(),
    }
  }

  private requireDeletionPersistence(): SessionPersistence {
    const persistence = this.ctx.get('sessionPersistence')
    if (persistence === undefined) {
      throw new RemoteError('gateway/internal', 'permanent Session deletion requires session persistence', {})
    }
    return persistence
  }

  private async reserveDeletion(ids: readonly SessionId[]): Promise<readonly (() => void)[]> {
    const releases: Array<() => void> = []
    try {
      for (const id of [...ids].sort((left, right) => String(left).localeCompare(String(right)))) {
        releases.push(await this.agents.reserveDeletion(id))
      }
      return releases
    } catch (error: unknown) {
      for (const release of [...releases].reverse()) release()
      if (error instanceof ApiSessionDeletionAdmissionError) {
        throw new RemoteError('session/deletion-busy', error.message, { sessionId: error.sessionId })
      }
      throw error
    }
  }

  private async cleanupDeletionReferences(ids: readonly SessionId[]): Promise<void> {
    const registry = this.ctx.workspaceRegistry
    for (const id of ids) {
      for (const workspace of registry.list()) {
        // Membership getters hide ids as soon as the durable deletion intent
        // is written, so perform the idempotent detach against every record.
        await workspace.detachSession(id)
      }
      if (registry.archivedSessionIds.includes(id)) await registry.unarchiveSession(id)
      if (registry.pinnedSessionIds.includes(id)) await registry.unpinSession(id)
    }
  }

  private async completeDeletionIntent(intent: SessionDeletionIntent, rootId: SessionId): Promise<void> {
    const ids = intent.sessions.map(session => session.sessionId)
    const releases = await this.reserveDeletion(ids)
    try {
      for (const id of ids) {
        const activities = await this.ctx.waterfall(
          'workspace/session-activity', { sessionId: id }, () => Promise.resolve([]),
        )
        if (activities.length > 0) {
          throw new RemoteError('session/deletion-pending', 'Deletion is still blocked by active work; stop it and retry', { sessionId: rootId })
        }
      }
      await this.cleanupDeletionReferences(ids)
      await this.requireDeletionPersistence().purgeDeletion(intent.id)
      for (const id of ids) this.ctx.emit('api-session/removed', id)
    } catch (error: unknown) {
      if (error instanceof RemoteError) throw error
      throw new RemoteError('session/deletion-pending', 'Deletion cleanup is pending and can be retried', { sessionId: rootId })
    } finally {
      for (const release of [...releases].reverse()) release()
    }
  }

  private async recoverPendingDeletions(): Promise<void> {
    const persistence = this.ctx.get('sessionPersistence')
    if (persistence === undefined) return
    let intents: readonly SessionDeletionIntent[]
    try { intents = await persistence.listDeletionIntents() }
    catch (error: unknown) {
      this.ctx.logger.error(`session deletion recovery could not read its journal: ${String(error)}`)
      return
    }
    for (const intent of intents.filter(candidate => !candidate.completed)) {
      const rootId = intent.sessions[0]?.sessionId
      if (rootId === undefined) continue
      try { await this.completeDeletionIntent(intent, rootId) }
      catch (error: unknown) {
        this.ctx.logger.warn(`session deletion recovery for "${rootId}" remains pending: ${String(error)}`)
      }
    }
  }

  private async withSessionAdmission<Value>(sessionId: SessionId, operation: () => Promise<Value>): Promise<Value> {
    try { return await this.agents.withDeletionAdmission(sessionId, operation) }
    catch (error: unknown) {
      if (error instanceof ApiSessionDeletionAdmissionError) {
        throw new RemoteError('session/deletion-busy', error.message, { sessionId })
      }
      throw error
    }
  }

  /**
   * Read all visible Session rows without resuming an Agent.
   * @param _request - reserved empty list request.
   * @param signal - cancellation for persistence reads and summary generation.
   * @returns visible Session summaries ordered by activity.
   */
  @Remote('list')
  async list(_request: SessionListRequest, signal: AbortSignal): Promise<SessionListValue> {
    const items = await this.listState.list(signal)
    return { items: items.filter(item => this.ctx.remoteAccess.allows({ kind: 'session', id: item.sessionId })) }
  }

  /**
   * Search visible Session content without resuming an Agent. A non-owner
   * receives only the hits whose Session `allows()` admits; `hasMore`
   * describes the bounded result before that filtering.
   * @param request - literal message-content query.
   * @param signal - cancellation for list and search reads.
   * @returns authorized bounded Session search results.
   */
  @Remote('search')
  async search(request: SessionSearchRequest, signal: AbortSignal): Promise<SessionSearchValue> {
    const result = await this.listState.search(request.query, signal)
    return { ...result, items: result.items.filter(item => this.ctx.remoteAccess.allows({ kind: 'session', id: item.sessionId })) }
  }

  /**
   * Show the current exact scope, associated activity, and references before confirmation.
   * @param request - the root Session to inspect.
   * @returns the current deletion scope and safety blockers.
   */
  @Remote('deletePreview')
  async deletePreview(request: SessionDeletionRequest): Promise<SessionDeletionPreviewValue> {
    return this.inspectDeletion(request.sessionId)
  }

  /** Inspect every selected Session before any destructive operation. */
  @Remote('deletePreviewBatch')
  async deletePreviewBatch(request: SessionDeletionBatchRequest): Promise<SessionDeletionBatchPreviewValue> {
    const ids = [...new Set(request.sessionIds)]
    if (ids.length === 0 || ids.length > 100) {
      throw new RemoteError('gateway/bad-request', 'Select between 1 and 100 Sessions.', {})
    }
    if (ids.some(id => !this.ctx.remoteAccess.allows({ kind: 'session', id }))) {
      throw new RemoteError('gateway/bad-request', 'One or more selected Sessions are unavailable.', {})
    }
    const previews = []
    for (const sessionId of ids) previews.push(await this.inspectDeletion(sessionId))
    return { previews }
  }

  /** Preflight the entire selection, then delete roots in selection order. */
  @Remote('deleteBatch')
  async deleteBatch(request: SessionDeletionBatchRequest): Promise<SessionDeletionBatchValue> {
    const { previews } = await this.deletePreviewBatch(request)
    const roots = previews.map(preview => preview.sessionId)
    const blocked = previews.filter(preview => preview.blockers.length > 0)
    if (blocked.length > 0) {
      return {
        deletedSessionIds: [], remainingSessionIds: roots,
        failure: {
          sessionId: blocked[0]!.sessionId,
          message: blocked.map(preview => `${preview.sessionId}: ${preview.blockers.map(blocker => blocker.kind).join(', ')}`).join('\n'),
        },
      }
    }
    const deleted = new Set<SessionId>()
    for (const sessionId of roots) {
      if (deleted.has(sessionId)) continue
      try {
        const result = await this.deleteSession({ sessionId })
        for (const id of result.deletedSessionIds) deleted.add(id)
      } catch (error) {
        return {
          deletedSessionIds: [...deleted],
          remainingSessionIds: roots.filter(id => !deleted.has(id)),
          failure: { sessionId, message: error instanceof Error ? error.message : String(error) },
        }
      }
    }
    return { deletedSessionIds: [...deleted], remainingSessionIds: [] }
  }

  /**
   * Recheck safety, gate new admissions, and report success only after Host refs and storage are cleared.
   * @param request - the root Session selected for permanent deletion.
   * @returns the exact set of permanently deleted Sessions.
   */
  @Remote('delete')
  async deleteSession(request: SessionDeletionRequest): Promise<SessionDeletionValue> {
    const { sessionId } = request
    const persistence = this.requireDeletionPersistence()
    const prior = (await persistence.listDeletionIntents())
      .find(intent => intent.sessions.some(session => session.sessionId === sessionId))
    if (prior !== undefined) {
      await this.completeDeletionIntent(prior, sessionId)
      return { deletedSessionIds: prior.sessions.map(session => session.sessionId) }
    }

    const first = await this.inspectDeletion(sessionId)
    if (first.blockers.length > 0) throw deletionBlocked(sessionId, first.blockers)
    const ids = first.selectedSessionIds
    const releases = await this.reserveDeletion(ids)
    for (const id of ids) this.deletingSessions.add(id)
    let intent: SessionDeletionIntent | undefined
    try {
      const checked = await this.inspectDeletion(sessionId)
      if (checked.blockers.length > 0) throw deletionBlocked(sessionId, checked.blockers)
      if (!sameSessionIds(ids, checked.selectedSessionIds)) {
        throw deletionBlocked(sessionId, [{ kind: 'unsafe-subtree', sessionId, reason: 'the owned Session tree changed; review it again' }])
      }
      for (const id of ids) await this.agents.disposeOwnedAgent(id)
      const afterClose = await this.inspectDeletion(sessionId)
      if (afterClose.blockers.length > 0) throw deletionBlocked(sessionId, afterClose.blockers)
      if (!sameSessionIds(ids, afterClose.selectedSessionIds)) {
        throw deletionBlocked(sessionId, [{ kind: 'unsafe-subtree', sessionId, reason: 'the owned Session tree changed; review it again' }])
      }
      intent = await persistence.beginDeletion(ids)
      try {
        await this.cleanupDeletionReferences(ids)
        await persistence.purgeDeletion(intent.id)
        for (const id of ids) this.ctx.emit('api-session/removed', id)
      } catch {
        throw new RemoteError(
          'session/deletion-pending',
          'Deletion cleanup is pending and can be retried',
          { sessionId },
        )
      }
      return { deletedSessionIds: ids }
    } catch (error: unknown) {
      if (intent !== undefined && !(error instanceof RemoteError)) {
        throw new RemoteError('session/deletion-pending', 'Deletion cleanup is pending and can be retried', { sessionId })
      }
      if (error instanceof ApiSessionDeletionAdmissionError) {
        throw new RemoteError('session/deletion-busy', error.message, { sessionId: error.sessionId })
      }
      if (error instanceof Error && error.name === 'SessionAlreadyOwnedError') {
        throw new RemoteError('session/deletion-blocked', 'Another owner still holds this Session; close it and retry', {
          sessionId, reason: 'unsafe-subtree',
        })
      }
      throw error
    } finally {
      for (const id of ids) this.deletingSessions.delete(id)
      for (const release of [...releases].reverse()) release()
    }
  }

  /**
   * Create one ordinary Session for a new conversation, reusing the named blank Session while it is reusable.
   * @param request - optional blank Session to reuse, location, and Agent preset.
   * @returns the created or reused Session identity and its preset when configured.
   */
  @Remote('create')
  create(request: SessionCreateRequest): Promise<SessionCreateValue> {
    return request.sessionId === undefined
      ? this.commands.create(request)
      : this.withSessionAdmission(request.sessionId, () => this.commands.create(request))
  }

  /**
   * Select one Session-local model after explicitly resuming the Session; save the default in the background.
   * @param request - Session identity and requested model selection.
   * @returns the normalized selection installed for the Session, without waiting for default persistence.
   */
  @Remote('selectModel')
  selectModel(request: SessionSelectModelRequest): Promise<SessionSelectModelValue> {
    return this.withSessionAdmission(request.sessionId, () => this.commands.selectModel(request))
  }

  /**
   * Select the first available provider model when no default model is configured yet.
   * @returns after saving the first available model or retaining the existing default.
   */
  @Remote
  async initializeDefaultModel(): Promise<void> {
    if (await hasProviderApiKey(this.ctx)) return
    const catalog = await buildModelCatalog(this.ctx)
    const group = catalog.groups.find(candidate => candidate.models.length > 0)
    const model = group?.models[0]
    if (group === undefined || model === undefined) throw new RemoteError('session/provider-models-unavailable',
      'no configured provider has available models', { provider: '' })
    const selection = { provider: group.id, model: model.id,
      ...model.reasoning?.defaultEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(model.reasoning.defaultEffort) },
    }
    await this.ctx.agentDefaultModel.saveSelection(selection)
  }

  /**
   * Describe every currently routable model for Host-generation selectors.
   * @returns provider-grouped models, the deployment default, and isolated provider failures.
   */
  @Remote('modelCatalog')
  modelCatalog(): Promise<ModelCatalog> {
    return buildModelCatalog(this.ctx)
  }

  /**
   * Report whether this deployment can hand a Session workspace path to a native desktop.
   * @returns true when the matching open operation is available.
   */
  @Remote
  canOpenWorkspacePath(): boolean {
    return this.canOpenPath()
  }

  /**
   * Describe the serving desktop for authenticated file-action routes.
   * @returns Host name, configured availability, and platform-specific file-manager behavior.
   */
  workspaceDesktop(): { name: string; available: boolean; fileManager: 'finder' | 'explorer' | 'directory' | null } {
    const fileManager = nativeFileManager()
    return { name: hostname(), available: fileManager !== null && this.canOpenPath(), fileManager }
  }

  /**
   * Verify one path through the composed filesystem and open it on the Host desktop.
   * @param request - path after best-effort Session workspace resolution.
   * @param signal - caller lifetime; abort terminates the native command.
   * @returns confirmation after the native opener accepts the path.
   * @throws RemoteError when the request is invalid, has no verified Host mapping, is cancelled, or the opener fails.
   */
  @Remote('openWorkspacePath')
  async openWorkspacePath(
    request: SessionOpenWorkspacePathRequest,
    signal: AbortSignal,
  ): Promise<SessionOpenWorkspacePathValue> {
    try {
      const path = await this.verifyDesktopPath(request.path, signal)
      if (request.action === 'reveal') await this.revealPath(path, signal)
      else if (request.application !== undefined) await this.openFileApplication(path, request.application, signal)
      else await this.openPath(path, signal)
      return { opened: true }
    } catch (error: unknown) {
      if (signal.aborted) throw new RemoteError('gateway/cancelled', 'path open was aborted', {})
      if (error instanceof RemoteError) throw error
      throw new RemoteError(
        'gateway/internal',
        'path open failed',
        {},
        { cause: error },
      )
    }
  }

  /**
   * Query current file handlers on the serving desktop without activating an Agent.
   * @param request - file path in Host filesystem syntax.
   * @param signal - caller lifetime, propagated to filesystem and desktop queries.
   * @returns OS application names, icons, and default selection; empty when desktop opening is unavailable.
   * @throws RemoteError when the path is invalid, the query is cancelled, or native discovery fails.
   */
  @Remote('workspacePathApplications')
  async workspacePathApplications(
    request: { readonly path: string }, signal: AbortSignal,
  ): Promise<readonly SessionWorkspacePathApplication[]> {
    if (!this.canOpenPath()) return []
    try {
      const path = await this.verifyDesktopPath(request.path, signal)
      return await this.fileApplications(path, signal)
    } catch (error: unknown) {
      if (signal.aborted) throw new RemoteError('gateway/cancelled', 'application query was aborted', {})
      if (error instanceof RemoteError) throw error
      throw new RemoteError('gateway/internal', 'file application query failed', {}, { cause: error })
    }
  }

  private async verifyDesktopPath(path: string, signal: AbortSignal): Promise<string> {
    if (path.length === 0) throw new RemoteError('gateway/bad-request', 'A non-empty file path is required', {})
    signal.throwIfAborted()
    const hostPath = resolve(path)
    const { fs } = this.ctx
    const mapped = fs.processPathFromHostPath(hostPath)
    if (mapped === undefined || fs.processPath(await fs.resolve(mapped, { signal })) !== hostPath) {
      throw new RemoteError('gateway/bad-request', 'Path has no verified Host path', {})
    }
    signal.throwIfAborted()
    return hostPath
  }

  /**
   * Rename one Session after explicitly resuming it.
   * @param request - Session identity and proposed title.
   * @returns the accepted title and durable event sequence.
   */
  @Remote('rename')
  rename(request: SessionRenameRequest): Promise<SessionRenameValue> {
    return this.withSessionAdmission(request.sessionId, () => this.commands.rename(request))
  }

  /**
   * Fork one cold-readable exact event prefix into a new Session. An omitted
   * boundary selects the latest completed-turn prefix; an open cut receives
   * synthetic fork closers.
   * @param request - source Session, optional exact inclusive event boundary, and migration preflight choice.
   * @returns the new Session identity.
   */
  @Remote('fork')
  async fork(request: SessionForkRequest): Promise<SessionForkValue> {
    return this.withSessionAdmission(request.sessionId, async () => {
      if (request.allowMigration === false && this.ctx.sessions.get(request.sessionId) === undefined) {
        const stored = await this.ctx.get('sessionPersistence')?.stat(request.sessionId)
        if (stored?.formatStatus === 'migration-required' && this.ctx.sessions.get(request.sessionId) === undefined) {
          throw new RemoteError('session/migration-required', 'Open the source Session to complete migration before forking', {
            sessionId: request.sessionId,
          })
        }
      }
      return this.commands.fork(request)
    })
  }

  /**
   * Admit one prompt after explicitly resuming its Session.
   * @param request - Session identity, prompt content, source metadata, and delivery mode.
   * @param signal - caller cancellation before prompt admission begins.
   * @returns acknowledgement that the Agent accepted the prompt.
   */
  @Remote('prompt')
  async prompt(request: SessionPromptRequest, signal: AbortSignal): Promise<SessionPromptValue> {
    return this.withSessionAdmission(request.sessionId, async () => {
      signal.throwIfAborted()
      if (request.failureSeq !== undefined && request.content.length !== 0) {
        throw new RemoteError('gateway/bad-request', 'failureSeq requires an empty continuation prompt', {})
      }
      if (request.content.length > 0 && !hasPromptContent(request.content)) {
        throw new RemoteError('gateway/bad-request', 'prompt content must include non-whitespace text or an attachment', {})
      }
      const clientTimeZone = request.clientTimeZone === undefined
        ? undefined
        : canonicalClientTimeZone(request.clientTimeZone)
      if (request.clientTimeZone !== undefined && clientTimeZone === undefined) {
        throw new RemoteError(
          'session/invalid-time-zone',
          'clientTimeZone must be UTC or a valid IANA Area/Location name',
          { value: request.clientTimeZone },
        )
      }
      // The caller is recorded only when it is not the owner, so owner messages keep their exact source.
      const principal = principalOf(this.ctx.invocation)
      const source: MessageSource = {
        kind: request.content.length === 0 ? 'retry' : 'user',
        rpcId: request.requestId,
        ...(clientTimeZone === undefined ? {} : { clientTimeZone }),
        ...(principal === undefined ? {} : { principal }),
      }
      return this.commands.prompt(request, source)
    })
  }

  /**
   * Read one image from the attachment store after gateway authorization.
   * @param request - image reference and gateway permission scope; Session existence is not checked.
   * @returns the durable attachment reference and base64-encoded bytes.
   */
  @Remote('attachment')
  attachment(request: SessionAttachmentRequest): Promise<SessionAttachmentValue> {
    return this.commands.attachment(request)
  }

  /**
   * Mutate one still-pending queue occurrence, resuming a cold Agent first.
   * @param request - Session, queue item, and requested mutation.
   * @returns acknowledgement that the queue mutation was applied.
   */
  @Remote('updateQueue')
  updateQueue(request: SessionUpdateQueueRequest): Promise<SessionUpdateQueueValue> {
    return this.withSessionAdmission(request.sessionId, () => this.commands.updateQueue(request))
  }

  /**
   * Cancel one active Agent turn without dropping its pending inbox.
   * @param request - Session whose active Agent turn is cancelled.
   * @returns acknowledgement that cancellation was requested.
   */
  @Remote('cancel')
  cancel(request: SessionCancelRequest): SessionCancelValue {
    return this.commands.cancel(request)
  }

  /**
   * Read one cold-safe, message-aligned Session history page.
   * @deprecated Use `events`; this entry point remains for existing Web callers.
   * @param request - durable address, optional fixed cut, backward cursor, and page budget.
   * @param signal - cancellation for persistence reads.
   * @returns one chronological page with its inclusive cursor; an omitted `throughSeq` selects the observed log end.
   */
  @Remote('page')
  page(request: SessionPageRequest, signal: AbortSignal): Promise<SessionEventsPage> {
    return this.historyController.events(request, signal)
  }

  /**
   * Read one cold-safe, message-aligned Session history page.
   * @param request - durable address, optional fixed cut, backward cursor, and page budget.
   * @param signal - cancellation for persistence reads.
   * @returns one chronological page with its inclusive cursor.
   */
  @Remote
  events(request: SessionPageRequest, signal: AbortSignal): Promise<SessionEventsPage> {
    return this.historyController.events(request, signal)
  }

  /**
   * Subscribe to Session events without reading a snapshot.
   * @param request - Session address.
   * @param signal - subscription cancellation.
   * @returns readiness and subsequent events, without a snapshot.
   */
  @Remote({ mode: 'stream' })
  observeEvent(request: SessionObserveEventRequest, signal: AbortSignal): AsyncIterable<SessionEventFrame> {
    return this.historyController.observeEvent(request, signal)
  }

  /**
   * Subscribe to Session projection changes.
   * @param request - target Session.
   * @param signal - subscription cancellation.
   * @returns readiness followed by one projection change frame per committed event.
   */
  @Remote({ mode: 'stream' })
  observeProjections(request: SessionProjectionsRequest, signal: AbortSignal): AsyncIterable<SessionProjectionFrame> {
    return this.historyController.observeProjections(request, signal)
  }

  /**
   * Read passive Session state.
   * @param request - target Session.
   * @param signal - read cancellation.
   * @returns current passive state.
   */
  @Remote
  state(request: SessionStateRequest, signal: AbortSignal): Promise<SessionState> {
    return this.stateController.state(request, signal)
  }

  /**
   * Subscribe to complete Session state replacements.
   * @param request - target Session.
   * @param signal - subscription cancellation.
   * @returns complete passive state replacements.
   */
  @Remote({ mode: 'stream' })
  observeState(request: SessionStateRequest, signal: AbortSignal): AsyncIterable<SessionState> {
    return this.stateController.observeState(request, signal)
  }

  /**
   * Wait for Session quiescence or pending input with bounded assistant output.
   * @param request - Session, wait bounds and output window.
   * @param signal - caller cancellation.
   * @returns stopping state and bounded assistant output.
   */
  @Remote
  wait(request: SessionWaitRequest, signal: AbortSignal): Promise<SessionWaitValue> {
    return this.stateController.wait(request, signal)
  }

  /**
   * Follow one Session log from its opening or resume cursor.
   * @param request - durable address and last committed sequence already held by the caller.
   * @param signal - cancellation owned by the Remote stream carrier.
   * @returns a complete opening snapshot followed by gap-free durable event
   *   frames and optional cursorless assistant-stream frames.
   */
  @Remote({ mode: 'stream' })
  follow(request: SessionFollowRequest, signal: AbortSignal): AsyncIterable<SessionFollowFrame> {
    return this.webController.follow(request, signal)
  }

  /**
   * Read exact projections, returning cached hints only when migration is required.
   * @param request - Session whose current values are required.
   * @param signal - cancellation for the Session read.
   * @returns a sequenced baseline, cached hints when migration is deferred, or null when absent.
   */
  @Remote('projections')
  projections(request: SessionProjectionsRequest, signal: AbortSignal): Promise<SessionProjectionsValue> {
    return this.historyController.projections(request, signal)
  }

  /**
   * Stream a complete live-control baseline followed by replacement frames.
   * @param signal - cancellation owned by the Remote stream carrier.
   * @returns one complete baseline followed by live replacement frames.
   */
  @Remote({ mode: 'stream' })
  async *control(signal: AbortSignal): AsyncIterable<SessionControlFrame> {
    for await (const frame of this.controlState.control(signal)) {
      switch (frame.type) {
        case 'baseline': {
          const projections = Object.fromEntries(Object.entries(frame.value.projections)
            .filter(([sessionId]) => this.ctx.remoteAccess.allows({ kind: 'session', id: sessionId as SessionId })))
          yield { type: 'baseline', value: { ...frame.value, projections } }
          break
        }
        case 'projection':
          if (this.ctx.remoteAccess.allows({ kind: 'session', id: frame.sessionId })) yield frame
          break
        /* v8 ignore next -- closed control-frame union. */
        default:
          assertNever(frame)
      }
    }
  }
}

export default SessionController

function sameSessionIds(left: readonly SessionId[], right: readonly SessionId[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function deletionBlocked(sessionId: SessionId, blockers: readonly SessionDeletionBlocker[]): RemoteError {
  const first = blockers[0]
  const reason = first?.kind === 'activity' ? 'activity'
    : first?.kind === 'shared-reference' ? 'shared-reference'
      : first?.kind === 'not-found' ? 'not-found' : 'unsafe-subtree'
  const details = first?.kind === 'activity'
    ? first.activities.map(activity => activity.kind).join(', ')
    : first?.kind === 'shared-reference'
      ? `Session "${first.sourceSessionId}" references "${first.referencedSessionId}"`
      : first?.kind === 'unsafe-subtree' ? first.reason : 'Session no longer exists'
  return new RemoteError('session/deletion-blocked', `Cannot permanently delete this Session: ${details}`, {
    sessionId,
    reason,
  })
}

function retainedDeletionContent(): readonly string[] {
  return [
    'Workspace files and Git changes',
    'Memory records',
    'Content copied into other Sessions or backups',
  ]
}
