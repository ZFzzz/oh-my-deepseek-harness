/**
 * Durable data-safety domain: the privacy-mode singleton. Backup staging and
 * confirmation tokens stay process-local by design; only the privacy toggle
 * survives restarts.
 * @module @deepseek-ai/dsh-data-safety/storage
 */

import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'

/** Durable privacy singleton shape accepted at the storage boundary. */
export const privacyStateSchema = z.object({
  privacyEnabled: z.boolean(),
  updatedAt: z.number().int().nonnegative(),
})

/** One stored privacy singleton, inferred from {@link privacyStateSchema}. */
export type StoredPrivacyState = z.infer<typeof privacyStateSchema>

/**
 * Single-document domain holding the privacy toggle. The initial value is
 * served until the first explicit write; privacy is off by default.
 */
export const dataSafetyDomainSpec = defineDomain({
  name: 'nq_data_safety',
  version: 1,
  global: {
    schema: privacyStateSchema,
    initial: { privacyEnabled: false, updatedAt: 0 },
  },
  tables: {},
})
