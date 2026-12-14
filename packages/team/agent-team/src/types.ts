/** Public Agent Teams identities, durable records, and service request values. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

/** Identifies the implicit team rooted at one top-level Session. */
export type TeamId = Branded<'TeamId'>

/**
 * Brand one root Session identity as its implicit Team identity.
 * @param id - Root Session identity.
 * @returns the same string branded as a Team identity.
 */
export function TeamId(id: SessionId | string): TeamId {
  return id as TeamId
}

/** Stable identifier for one task in a Team. */
export type TeamTaskId = Branded<'TeamTaskId'>

/**
 * Brand a validated task id.
 * @param id - Team-local task identity.
 * @returns the same string branded as a Team task identity.
 */
export function TeamTaskId(id: string): TeamTaskId {
  return id as TeamTaskId
}

/** Stable identifier for one durable peer message. */
export type TeamMessageId = Branded<'TeamMessageId'>

/**
 * Brand a generated peer-message id.
 * @param id - Durable mailbox message identity.
 * @returns the same string branded as a Team message identity.
 */
export function TeamMessageId(id: string): TeamMessageId {
  return id as TeamMessageId
}

/**
 * Teammate lifecycle. Continuable children of the Lead are always `active`;
 * `provisioning` and `failed` appear only in historical roster records.
 */
export type TeamMemberPhase = 'provisioning' | 'active' | 'failed'

/** Historical roster value written by earlier Team builds on every teammate lifecycle change. */
export interface TeamMemberSnapshot {
  readonly id: SessionId
  readonly name: string
  readonly description: string
  readonly provider: string
  readonly context: 'fresh' | 'fork'
  readonly phase: TeamMemberPhase
  readonly error?: string
}

/** Durable task lifecycle. */
export type TeamTaskStatus = 'pending' | 'in_progress' | 'completed' | 'deleted'

/** Whole durable task snapshot; every mutation increments {@link revision}. */
export interface TeamTaskSnapshot {
  readonly id: TeamTaskId
  readonly revision: number
  readonly subject: string
  readonly description: string
  readonly status: TeamTaskStatus
  readonly ownerId?: SessionId
  /** Immutable agent path captured at assignment; absent on unnamed historical owners. */
  readonly ownerName?: string
  readonly blockedBy: TeamTaskId[]
  readonly writeScopes: string[]
}

/** Runtime-enriched task view returned to tools and hosts. */
export interface TeamTaskView {
  readonly id: TeamTaskId
  readonly revision: number
  readonly subject: string
  readonly description: string
  readonly status: TeamTaskStatus
  readonly blockedBy: TeamTaskId[]
  readonly writeScopes: string[]
  readonly ownerId?: SessionId
  /** Immutable agent path captured at assignment; absent on unnamed historical owners. */
  readonly ownerName?: string
  readonly ready: boolean
  readonly writeScopeWarnings: string[]
}

/**
 * Durable Team state published to browser clients through the Lead Session's
 * `agentTeam` projection. `failure` names the first rejected persisted Team
 * record; tasks then stay at the last valid state.
 */
export interface TeamProjection {
  readonly enabled: boolean
  readonly appliedTeam?: AppliedTeam
  readonly latestHandoffs?: TeamTaskHandoff[]
  readonly dispatches?: TeamDispatch[]
  /** Activity excerpts hidden from the Team room through durable user deletions. */
  readonly deletedActivity: TeamActivityReference[]
  readonly tasks: TeamTaskView[]
  readonly failure?: string
}

/** Human review and dispatch state for one tool invocation. */
export interface TeamDispatch {
  readonly callId: ToolCallId
  readonly role: string
  readonly title: string
  readonly status: 'reviewing' | 'queued' | 'declined' | 'cancelled' | 'starting' | 'started' | 'failed' | 'uncertain'
  readonly agentName?: string | undefined
  readonly error?: string | undefined
  /** Unix ms timestamp when this dispatch was recorded (used for chronological War Room display). */
  readonly at?: number | undefined
}

/** Latest direct reassignment of one task. */
export interface TeamTaskHandoff {
  readonly taskId: TeamTaskId
  readonly fromOwnerId: SessionId
  readonly fromOwnerName?: string | undefined
  readonly toOwnerId: SessionId
  readonly toOwnerName?: string | undefined
  readonly at: number
}

/** A saved team and the role definitions captured when it was applied. */
export interface AppliedTeam {
  readonly id: string
  readonly name: string
  readonly roles: TeamRole[]
}

/** Responsibility and optional model used for a delegation. */
export interface TeamRole {
  readonly name: string
  readonly responsibilityPrompt: string
  /** Optional exclusive task scope owned strictly by this subagent role. */
  readonly exclusiveScope?: string | undefined
  readonly provider?: string | undefined
  readonly model?: string | undefined
  /** Optional effort validated against the selected model before dispatch. */
  readonly reasoningEffort?: string | undefined
}

/** Team selection offered by the settings owner. */
export interface SavedTeam {
  readonly id: string
  readonly name: string
  readonly roleNames: string[]
}

/** One bounded, durable activity excerpt for a team member's Session. */
export type TeamActivityItem = {
  readonly seq: SessionSeq
  readonly at: number
  readonly text: string
} & (
  | { readonly kind: 'message' | 'notice'; readonly senderId: SessionId }
  | { readonly kind: 'update' }
  | {
    readonly kind: 'tool'
    readonly callId: ToolCallId
    readonly status: 'running' | 'done' | 'error' | 'interrupted'
  }
)

/** Recent member activity; older excerpts remain available in the full conversation. */
export interface TeamActivityProjection {
  readonly items: readonly TeamActivityItem[]
  readonly dropped: number
}

/** A committed activity item identified by its owning Session and source event. */
export interface TeamActivityReference {
  readonly sessionId: SessionId
  readonly seq: SessionSeq
}

/** Request to hide committed Team-room activity excerpts. */
export interface TeamActivityDeletionRequest {
  readonly items: readonly TeamActivityReference[]
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Saved selection and non-deleted task board of the Team rooted at the projected Session. */
    agentTeam: TeamProjection
    /** Recent own-session messages and tool activity, omitted from Session list summaries. */
    teamActivity: SessionProjectionSummaryExcluded<TeamActivityProjection>
  }
}

/** One peer message recorded by the historical Team mailbox. */
export interface TeamMessageSnapshot {
  readonly id: TeamMessageId
  readonly senderId: SessionId
  readonly senderName: string
  readonly targetId: SessionId
  readonly content: ContentBlock[]
}

/** Source recorded by a target Session for one historical Team mailbox delivery. */
export interface TeamMessageSource {
  readonly kind: 'team-message'
  readonly teamId: TeamId
  readonly messageId: TeamMessageId
  readonly senderId: SessionId
  readonly senderName: string
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'team-message': TeamMessageSource
  }
}

/** Team-service defaults and deployment limits. */
export interface Config {
  /** Enable new roots without a saved selection before their first step; defaults to false. Resumes retain saved mode. */
  readonly defaultEnabled?: boolean
  /** Maximum non-deleted tasks retained by one Team. */
  readonly maxTasks?: number
}

/** Input for creating one shared task. */
export interface CreateTeamTaskRequest {
  readonly subject: string
  readonly description: string
  readonly blockedBy?: readonly TeamTaskId[]
  readonly writeScopes?: readonly string[]
}

/** Supported task mutation actions. */
export type TeamTaskAction =
  | 'claim'
  | 'release'
  | 'edit'
  | 'set_dependencies'
  | 'complete'
  | 'reopen'
  | 'reassign'
  | 'delete'

/** Compare-and-set mutation of one shared task. */
export interface UpdateTeamTaskRequest {
  readonly taskId: TeamTaskId
  readonly expectedRevision: number
  readonly action: TeamTaskAction
  readonly subject?: string
  readonly description?: string
  readonly blockedBy?: readonly TeamTaskId[]
  readonly writeScopes?: readonly string[]
  readonly owner?: SessionId
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** User-selected Team mode; child Agents use the selection of their runtime root. */
    'team/mode': { enabled: boolean }
    /** Team and role values selected for this root Session before its first step. */
    'team/applied': AppliedTeam
    /** Human-reviewed dispatch state owned by the root Session. */
    'team/dispatch': TeamDispatch
    /** Activity items hidden from the Team room, stored on the root Session. */
    'team/activity-deleted': TeamActivityDeletionRequest
    /** Historical teammate lifecycle value; new teammates are continuable entries in the Lead's subagent catalog. */
    'team/member': { version: 2; teamId: TeamId; member: TeamMemberSnapshot }
    /** Whole shared-task value, stored only in the Team Lead Session. */
    'team/task': { version: 2; teamId: TeamId; task: TeamTaskSnapshot }
    /** Historical mailbox enqueue; new sends use the target Agent inbox. */
    'team/message/queued': { version: 2; teamId: TeamId; message: TeamMessageSnapshot }
    /** Historical acknowledgement that the target Session recorded a queued message. */
    'team/message/delivered': {
      version: 2
      teamId: TeamId
      messageId: TeamMessageId
      targetId: SessionId
    }
  }
}
