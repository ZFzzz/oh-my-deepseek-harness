/** Opaque id for one durable Session deletion operation. */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies a Host-recoverable deletion intent without confusing it with a Session id. */
export type SessionDeletionIntentId = Branded<'SessionDeletionIntentId'>

/**
 * Brand a persistence deletion intent id.
 * @param value - opaque provider-generated operation id.
 * @returns the same string with deletion-intent identity.
 */
export function SessionDeletionIntentId(value: string): SessionDeletionIntentId {
  return value as SessionDeletionIntentId
}
