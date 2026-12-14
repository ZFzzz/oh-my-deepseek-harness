/** Pure work-status derivation for one catalog member, shared by header rows and progress counts. */

import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-agent/types'
import type {} from '@deepseek-ai/dsh-user-questions/types'

/**
 * One member's observable work status. `waiting` outranks `running` because a
 * turn blocked on a user decision is not making progress; `queued` means
 * pending inbox input without a live turn; the settled statuses come from the
 * durable last turn outcome; `idle` covers a member that never ran, a fork-seed
 * marker, and any unrecognized merge-extensible outcome kind.
 */
export type SubagentWorkStatus =
  | 'running' | 'waiting' | 'queued' | 'failed' | 'cancelled' | 'completed' | 'idle'

/** Durable turn-end reason kinds mapped to a settled work status; unknown kinds fall through to `idle`. */
const settledStatus: Readonly<Record<string, SubagentWorkStatus>> = {
  completed: 'completed',
  aborted: 'cancelled',
  interrupted: 'cancelled',
  error: 'failed',
  blocked: 'failed',
  'max-tokens': 'failed',
}

/**
 * Derive one member's work status from live UI facts and its durable summary projections.
 * @param running - live running bit from the Session status snapshot or list summary.
 * @param pendingInteraction - whether a domain request currently awaits the user in this Session.
 * @param summary - list summary carrying `userQuestions`, `inbox`, and `subagentTiming` projection hints.
 * @returns the highest-precedence observable status; never reports an unstarted member as running.
 */
export function subagentWorkStatus(
  running: boolean,
  pendingInteraction: boolean,
  summary: SessionSummary | undefined,
): SubagentWorkStatus {
  const values = summary?.projectionValues
  const questions = values?.userQuestions
  if (pendingInteraction || (questions !== undefined && questions.active.length > 0)) return 'waiting'
  if (running) return 'running'
  const inbox = values?.inbox
  if (inbox !== undefined && inbox['next-turn'].length + inbox['next-step'].length > 0) return 'queued'
  const outcome = values?.subagentTiming?.lastTurnOutcome
  return outcome === undefined ? 'idle' : settledStatus[outcome] ?? 'idle'
}
