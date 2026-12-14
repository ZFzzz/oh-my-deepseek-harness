/** Team state projected incrementally from committed Session events, with a durable-only client view. */

import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionSeq, type SessionEvent, type SessionEventMap, type SessionId, type SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type {
  AppliedTeam,
  TeamId,
  TeamProjection,
  TeamTaskSnapshot,
  TeamTaskHandoff,
  TeamDispatch,
  TeamTaskView,
  TeamActivityReference,
} from './types.ts'
import {
  TeamId as toTeamId,
  TeamTaskId as toTeamTaskId,
} from './types.ts'
import { assertTaskGraphCandidate } from './task-graph.ts'
import { projectTaskView } from './task-view.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const positiveSafeInteger = nonNegativeSafeInteger.min(1)
const sessionIdSchema = z.string().min(1).transform(value => brandString<SessionId>(value))
const teamIdSchema = z.string().min(1).transform(value => toTeamId(value))
const numericTaskIdPattern = /^task-(\d+)$/u
const teamTaskIdSchema = z.string().min(1).refine((value) => {
  const match = numericTaskIdPattern.exec(value)
  return match === null || Number.isSafeInteger(Number(match[1]))
}, { message: 'numeric task id suffix must be a safe integer' }).transform(value => toTeamTaskId(value))
const teamTaskSnapshotSchema = z.object({
  id: teamTaskIdSchema,
  revision: positiveSafeInteger,
  subject: z.string(),
  description: z.string(),
  status: z.enum(['pending', 'in_progress', 'completed', 'deleted']),
  ownerId: sessionIdSchema.optional(),
  ownerName: z.string().min(1).optional(),
  blockedBy: z.array(teamTaskIdSchema),
  writeScopes: z.array(z.string()),
}).strict().refine(task => task.ownerName === undefined || task.ownerId !== undefined, {
  message: 'task ownerName requires ownerId',
}) as z.ZodType<TeamTaskSnapshot>

const teamEventSelectorSchema = z.object({
  version: nonNegativeSafeInteger,
  teamId: teamIdSchema,
}).loose()

const teamTaskEventSchema = z.object({
  version: z.literal(2),
  teamId: teamIdSchema,
  task: teamTaskSnapshotSchema,
}).strict() as z.ZodType<SessionEventMap['team/task']>

/**
 * Task board and saved mode selected by durable Team identity. Mode changes
 * preserve the task collection reference.
 */
export interface TeamState {
  /** Saved selection; absent until an explicit selection or historical task. */
  readonly enabled?: boolean
  readonly appliedTeam?: AppliedTeam
  readonly started?: boolean
  readonly latestHandoffs?: readonly TeamTaskHandoff[]
  readonly dispatches?: readonly TeamDispatch[]
  readonly deletedActivity?: readonly TeamActivityReference[]
  readonly id: TeamId
  readonly tasks: readonly TeamTaskSnapshot[]
  readonly nextTaskNumber: number
}

/**
 * Construct empty state for one Team identity.
 * @param rootId - root Session identity.
 * @param inheritedEventCount - inherited prefix excluded from the new root's Team mode; defaults to zero.
 * @returns empty Team state.
 */
export function emptyTeamState(rootId: SessionId, inheritedEventCount = 0): TeamProjectionState {
  return {
    inheritedEventCount,
    id: toTeamId(rootId),
    tasks: [],
    nextTaskNumber: 1,
  }
}

/** Checkpoint-safe state for the Team owned by the projected Session. */
export interface TeamProjectionState extends TeamState {
  readonly inheritedEventCount: number
  readonly failure?: string
}

const teamModeSchema = z.object({ enabled: z.boolean() }).strict()
const teamDispatchSchema = z.object({
  callId: z.string().min(1).transform(value => brandString<import('@deepseek-ai/dsh-llm/brand').ToolCallId>(value)),
  role: z.string().min(1), title: z.string().min(1),
  status: z.enum(['reviewing', 'queued', 'declined', 'cancelled', 'starting', 'started', 'failed', 'uncertain']),
  agentName: z.string().min(1).optional(),
  error: z.string().max(1_200).optional(),
  at: z.number().optional(),
}).strict()
const teamTaskHandoffSchema = z.object({
  taskId: teamTaskIdSchema,
  fromOwnerId: sessionIdSchema,
  fromOwnerName: z.string().min(1).optional(),
  toOwnerId: sessionIdSchema,
  toOwnerName: z.string().min(1).optional(),
  at: z.number(),
}).strict()
const teamActivityReferenceSchema = z.object({
  sessionId: sessionIdSchema,
  seq: nonNegativeSafeInteger.transform(value => SessionSeq(value)),
}).strict()
const deletedActivitySchema = z.object({ items: z.array(teamActivityReferenceSchema).min(1).max(100) }).strict()
const teamRoleSchema = z.object({
  name: z.string().min(1), responsibilityPrompt: z.string().min(1),
  exclusiveScope: z.string().max(1_000).optional(),
  provider: z.string().min(1).optional(), model: z.string().min(1).optional(),
  reasoningEffort: z.string().min(1).optional(),
}).strict().refine(role => (role.provider === undefined) === (role.model === undefined)
  && (role.reasoningEffort === undefined || role.provider !== undefined))
const appliedTeamSchema = z.object({ id: z.string().min(1), name: z.string().min(1), roles: z.array(teamRoleSchema).min(1) })
  .strict().refine(team => new Set(team.roles.map(role => role.name)).size === team.roles.length)

const teamProjectionEntrySchema = z.object({
  inheritedEventCount: nonNegativeSafeInteger,
  enabled: z.boolean().optional(),
  appliedTeam: appliedTeamSchema.optional(),
  started: z.boolean().optional(),
  latestHandoffs: z.array(teamTaskHandoffSchema).optional(),
  dispatches: z.array(teamDispatchSchema).optional(),
  deletedActivity: z.array(teamActivityReferenceSchema).optional(),
  id: teamIdSchema,
  tasks: z.array(teamTaskSnapshotSchema),
  nextTaskNumber: positiveSafeInteger,
  failure: z.string().optional(),
}).strict() as z.ZodType<TeamProjectionState>

/** Decode one persisted Team value and retain the schema failure as its cause. */
function parsePersisted<T>(type: 'team/task' | 'team/mode' | 'team/applied' | 'team/dispatch' | 'team/activity-deleted', schema: z.ZodType<T>, value: unknown): T {
  try {
    return schema.parse(value)
  } catch (error: unknown) {
    throw new Error(`persisted Agent Teams ${type} payload is invalid`, { cause: error })
  }
}

function applyProjectionEvent(state: TeamProjectionState, event: SessionEvent): TeamProjectionState {
  try {
    if (event.seq >= state.inheritedEventCount && event.type === 'step/start' && !state.started) return { ...state, started: true }
    if (event.type === 'team/applied') {
      if (event.seq < state.inheritedEventCount) return state
      return { ...state, enabled: true, appliedTeam: parsePersisted(event.type, appliedTeamSchema, event.data) }
    }
    if (event.type === 'team/dispatch') {
      if (event.seq < state.inheritedEventCount) return state
      const parsedDispatch = parsePersisted(event.type, teamDispatchSchema, event.data)
      const dispatch = parsedDispatch.at === undefined ? { ...parsedDispatch, at: event.time } : parsedDispatch
      const items = state.dispatches ?? []
      const index = items.findIndex(item => item.callId === dispatch.callId)
      const previous = items[index]
      const transitions: Partial<Record<TeamDispatch['status'], TeamDispatch['status'][]>> = {
        reviewing: ['declined', 'cancelled', 'starting'],
        queued: ['starting', 'cancelled'],
        starting: ['started', 'failed', 'uncertain'],
      }
      if ((previous === undefined && dispatch.status !== 'reviewing' && dispatch.status !== 'queued')
        || (previous !== undefined && (!transitions[previous.status]?.includes(dispatch.status)
          || previous.role !== dispatch.role || previous.title !== dispatch.title))
        || (dispatch.status === 'started') !== (dispatch.agentName !== undefined)
        || (dispatch.status === 'failed') !== (dispatch.error !== undefined)
        || state.appliedTeam?.roles.every(role => role.name !== dispatch.role) !== false) {
        throw new Error('invalid persisted team dispatch transition')
      }
      return { ...state, dispatches: replaceAt(items, index, dispatch) }
    }
    if (event.type === 'team/activity-deleted') {
      if (event.seq < state.inheritedEventCount) return state
      const { items } = parsePersisted(event.type, deletedActivitySchema, event.data)
      const deleted = new Map((state.deletedActivity ?? []).map(item => [`${item.sessionId}:${item.seq}`, item]))
      for (const item of items) deleted.set(`${item.sessionId}:${item.seq}`, item)
      return { ...state, deletedActivity: [...deleted.values()] }
    }
    if (event.type === 'team/mode') {
      if (event.seq < state.inheritedEventCount) return state
      return { ...state, ...parsePersisted(event.type, teamModeSchema, event.data) }
    }
    if (state.failure !== undefined || event.type !== 'team/task') return state
    const selector = parsePersisted(event.type, teamEventSelectorSchema, event.data)
    if (selector.teamId !== state.id) return state
    if (selector.version !== 2) {
      throw new Error(`unsupported Agent Teams event version ${String(selector.version)}`)
    }
    return applyTask(state, parsePersisted(event.type, teamTaskEventSchema, event.data).task, event.time)
  } catch (error: unknown) {
    /* v8 ignore next -- the owned Team transition throws Error instances. */
    return { ...state, failure: state.failure ?? (error instanceof Error ? error.message : String(error)) }
  }
}

function replaceAt<T>(items: readonly T[], index: number, item: T): T[] {
  const next = [...items]
  if (index < 0) next.push(item)
  else next[index] = item
  return next
}

function applyTask(state: TeamProjectionState, task: TeamTaskSnapshot, at: number): TeamProjectionState {
  const index = state.tasks.findIndex(candidate => candidate.id === task.id)
  const prior = state.tasks[index]
  if (prior === undefined && task.revision !== 1) {
    throw new Error(`team task "${task.id}" must begin at revision 1`)
  }
  if (prior !== undefined && task.revision !== prior.revision + 1) {
    throw new Error(`team task "${task.id}" revision is not contiguous`)
  }
  assertTaskGraphCandidate(state.tasks, task)
  let nextTaskNumber = state.nextTaskNumber
  const match = numericTaskIdPattern.exec(task.id)
  if (match !== null) {
    const number = Number(match[1])
    nextTaskNumber = Math.max(
      nextTaskNumber,
      number === Number.MAX_SAFE_INTEGER ? number : number + 1,
    )
  }
  let latestHandoffs = state.latestHandoffs
  if (prior?.ownerId !== undefined && task.ownerId !== undefined && prior.ownerId !== task.ownerId) {
    const handoff: TeamTaskHandoff = {
      taskId: task.id, fromOwnerId: prior.ownerId, toOwnerId: task.ownerId, at,
      ...prior.ownerName === undefined ? {} : { fromOwnerName: prior.ownerName },
      ...task.ownerName === undefined ? {} : { toOwnerName: task.ownerName },
    }
    const items = latestHandoffs ?? []
    latestHandoffs = replaceAt(items, items.findIndex(item => item.taskId === task.id), handoff)
  }
  return { ...state, enabled: state.enabled ?? true, tasks: replaceAt(state.tasks, index, task), nextTaskNumber,
    ...latestHandoffs === undefined ? {} : { latestHandoffs } }
}

const teamTaskViewSchema = z.object({
  id: teamTaskIdSchema,
  revision: positiveSafeInteger,
  subject: z.string(),
  description: z.string(),
  status: z.enum(['pending', 'in_progress', 'completed', 'deleted']),
  blockedBy: z.array(teamTaskIdSchema),
  writeScopes: z.array(z.string()),
  ownerId: sessionIdSchema.optional(),
  ownerName: z.string().min(1).optional(),
  ready: z.boolean(),
  writeScopeWarnings: z.array(z.string()),
}).strict() as z.ZodType<TeamTaskView>

const teamProjectionSchema = z.object({
  enabled: z.boolean(),
  appliedTeam: appliedTeamSchema.optional(),
  latestHandoffs: z.array(teamTaskHandoffSchema).optional(),
  dispatches: z.array(teamDispatchSchema).optional(),
  deletedActivity: z.array(teamActivityReferenceSchema),
  tasks: z.array(teamTaskViewSchema),
  failure: z.string().optional(),
}).strict() as z.ZodType<TeamProjection>

/** Client views keyed by their task collection and checked against the saved mode. */
const teamProjectionViews = new WeakMap<readonly TeamTaskSnapshot[], TeamProjection>()

function buildTeamProjection(state: TeamProjectionState): TeamProjection {
  return {
    enabled: state.enabled === true,
    ...state.appliedTeam === undefined ? {} : { appliedTeam: state.appliedTeam },
    ...state.latestHandoffs === undefined ? {} : { latestHandoffs: [...state.latestHandoffs] },
    ...state.dispatches === undefined ? {} : { dispatches: [...state.dispatches] },
    deletedActivity: [...state.deletedActivity ?? []],
    tasks: state.tasks
      .filter(task => task.status !== 'deleted')
      .map(task => projectTaskView(state, task)),
    ...state.failure === undefined ? {} : { failure: state.failure },
  }
}

/**
 * Durable client view of one Team state, reused while tasks and mode remain unchanged.
 * A task-board failure retains the last valid tasks; mode selections still apply.
 * @param state - current Team state.
 * @returns the saved selection and non-deleted task board, plus any projection failure.
 */
export function teamProjectionView(state: TeamProjectionState): TeamProjection {
  if (state.failure !== undefined) return buildTeamProjection(state)
  let view = teamProjectionViews.get(state.tasks)
  if (view === undefined || view.enabled !== (state.enabled === true) || view.appliedTeam !== state.appliedTeam
    || view.dispatches?.length !== state.dispatches?.length
    || view.dispatches?.some((dispatch, index) => dispatch !== state.dispatches?.[index])
    || view.deletedActivity.length !== (state.deletedActivity?.length ?? 0)
    || view.deletedActivity.some((item, index) => item !== state.deletedActivity?.[index])) {
    view = buildTeamProjection(state)
    teamProjectionViews.set(state.tasks, view)
  }
  return view
}

/**
 * Team projection selected by the projected Session identity; the wire view
 * carries the selection and task board. Current subagents are
 * supplied separately by the existing `subagentCatalog` projection.
 * Version-7 checkpoints without owner names remain usable without backfilling.
 */
export const teamProjectionDefinition = {
  key: 'agentTeam',
  stateVersion: 10,
  stateSchema: teamProjectionEntrySchema,
  init: (header, inheritedEventCount: SessionLogOffset) => emptyTeamState(header.id, inheritedEventCount),
  apply: applyProjectionEvent,
  wire: { viewSchema: teamProjectionSchema, view: teamProjectionView },
} satisfies ProjectionDefinition<'agentTeam', TeamProjectionState>
