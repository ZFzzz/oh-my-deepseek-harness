/** Bounded team-room excerpts reconstructed only from committed own-Session events. */

import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { TeamActivityProjection } from './types.ts'

import { applyTeamActivity, type TeamActivityState } from './activity-replay.ts'
export { replayTeamActivity } from './activity-replay.ts'
export type { TeamActivityState } from './activity-replay.ts'

const MAX_ITEMS = 60
const MAX_TEXT = 1_200
const nonNegativeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const base = {
  seq: nonNegativeInteger.transform(value => SessionSeq(value)),
  at: z.number(),
  text: z.string().max(MAX_TEXT),
}
const senderId = z.string().min(1).transform(value => brandString<SessionId>(value))
const itemSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('message'), senderId }).strict(),
  z.object({ ...base, kind: z.literal('notice'), senderId }).strict(),
  z.object({ ...base, kind: z.literal('update') }).strict(),
  z.object({
    ...base, kind: z.literal('tool'),
    callId: z.string().min(1).transform(value => brandString<ToolCallId>(value)),
    status: z.enum(['running', 'done', 'error', 'interrupted']),
  }).strict(),
])

const viewSchema = z.object({
  items: z.array(itemSchema).max(MAX_ITEMS),
  dropped: nonNegativeInteger,
}).strict() as z.ZodType<TeamActivityProjection>
const stateSchema = z.object({ inheritedEventCount: nonNegativeInteger, view: viewSchema }).strict()

/** Recent real exchanges and execution excerpts for a Session, independent of Team mode. */
export const teamActivityProjectionDefinition = {
  key: 'teamActivity',
  stateVersion: 1,
  stateSchema,
  init: (_header, inheritedEventCount) => ({ inheritedEventCount, view: { items: [], dropped: 0 } }),
  apply: (state, event) => applyTeamActivity(state, event),
  wire: { summary: false, viewSchema, view: state => state.view },
} satisfies ProjectionDefinition<'teamActivity', TeamActivityState>
