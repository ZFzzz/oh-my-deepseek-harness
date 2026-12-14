/**
 * Durable NQ memory domain declaration and record validation.
 * @module @deepseek-ai/dsh-nq-memory/storage
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { MemoryRecord } from './types.ts'

const epochMs = z.number().int().nonnegative()

/** Durable shape accepted at the storage boundary. */
export const memoryRecordSchema = z.object({
  id: z.string().min(1),
  layer: z.union([z.literal('short'), z.literal('long')]),
  scope: z.union([z.literal('owner'), z.literal('global')]),
  ownerId: z.string().min(1).max(128),
  projectKey: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  pinned: z.boolean().optional(),
  sessionId: z.string().min(1).max(256),
  sourceChannel: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(4_000),
  tags: z.array(z.string().min(1).max(48)).max(8),
  importance: z.union([
    z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5),
  ]),
  createdAt: epochMs,
  updatedAt: epochMs,
  accessedAt: epochMs,
  expiresAt: epochMs.nullable(),
  status: z.union([z.literal('active'), z.literal('archived'), z.literal('trashed')]),
  trashedAt: epochMs.optional(),
  trashReason: z.union([z.literal('expired'), z.literal('archived'), z.literal('manual')]).optional(),
  confidence: z.number().min(0).max(1).optional(),
  lastVerifiedAt: epochMs.optional(),
  useCount: z.number().int().nonnegative().optional(),
  contentVersion: z.number().int().positive().optional(),
  supersedes: z.array(z.string().min(1).max(256)).max(16).optional(),
  supersededBy: z.string().min(1).max(256).optional(),
  extractor: z.string().min(1).max(128).optional(),
  sourceRevision: z.number().int().nonnegative().optional(),
  sourceSeqFrom: z.number().int().nonnegative().optional(),
  sourceSeqTo: z.number().int().nonnegative().optional(),
})

/** One stored record, inferred from {@link memoryRecordSchema}. */
export type StoredMemoryRecord = z.infer<typeof memoryRecordSchema>

/**
 * One per-record memory domain. Per-record layout keeps deletion, promotion,
 * and retention writes isolated; the global record count is derivable from
 * table entries rather than duplicating it in a mutable singleton.
 *
 * Version 2 adds record provenance, verification time, content version, use
 * count, and replacement links as optional fields, so version 1 records stay
 * readable and keep their identity; a write restamps one record at the current
 * version with the new fields filled in.
 */
export const memoryDomainSpec = defineDomain({
  name: 'nq_memory',
  version: 2,
  compatibleVersions: [1],
  layout: 'per-record',
  tables: { records: domainTable<string, StoredMemoryRecord>(memoryRecordSchema) },
})

/** Project pauses are stored independently of records and survive deleting them. */
export const memoryProjectPolicySpec = defineDomain({
  name: 'nq_memory_project_policy',
  version: 1,
  layout: 'per-record',
  tables: { paused: domainTable<string, true>(z.literal(true)) },
})

/** Automatic memories remain reviewable candidates until explicitly confirmed or auto-consolidated. */
export const memoryAutomationSpec = defineDomain({
  name: 'nq_memory_automation',
  version: 4,
  compatibleVersions: [1, 2, 3],
  layout: 'per-record',
  tables: {
    candidates: domainTable<string, {
      id: string; ownerId: string; projectKey?: string | undefined; sourceSessionId: string; sourceChannel: string
      sourceRevision: number; sourceSeq: number; extractedAt: number; extractor: string
      title: string; content: string; tags: string[]; confidence: number
      layer?: 'short' | 'long' | undefined
      importance?: 1 | 2 | 3 | 4 | 5 | undefined
      status: 'pending' | 'accepted' | 'rejected'
      relation?: 'duplicate' | 'conflict' | undefined
      relatedRecordId?: string | undefined
    }>(z.object({
      id: z.string().min(1), ownerId: z.string().min(1).max(128), sourceChannel: z.string().min(1).max(64),
      projectKey: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
      sourceSessionId: z.string().min(1).max(256), sourceRevision: z.number().int().nonnegative(),
      sourceSeq: z.number().int().nonnegative(), extractedAt: epochMs, extractor: z.string().min(1).max(128),
      title: z.string().min(1).max(200), content: z.string().min(1).max(4_000),
      tags: z.array(z.string().min(1).max(48)).max(8), confidence: z.number().min(0).max(1),
      layer: z.union([z.literal('short'), z.literal('long')]).optional(),
      importance: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
      status: z.union([z.literal('pending'), z.literal('accepted'), z.literal('rejected')]),
      relation: z.union([z.literal('duplicate'), z.literal('conflict')]).optional(),
      relatedRecordId: z.string().min(1).max(256).optional(),
    })),
    jobs: domainTable<string, {
      sessionId: string; ownerId: string; channel: string; projectKey?: string | undefined; sourceRevision: number
      sourceSeq: number; status: 'queued' | 'leased' | 'done' | 'blocked' | 'cancelled'; attempts: number
      leaseId?: string | undefined; leaseUntil: number; nextAttemptAt: number; lastError?: string | undefined
    }>(z.object({
      sessionId: z.string().min(1).max(256), ownerId: z.string().min(1).max(128), channel: z.string().min(1).max(64),
      projectKey: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
      sourceRevision: z.number().int().nonnegative(), sourceSeq: z.number().int().nonnegative(),
      status: z.union([z.literal('queued'), z.literal('leased'), z.literal('done'), z.literal('blocked'), z.literal('cancelled')]),
      attempts: z.number().int().nonnegative(), leaseId: z.string().min(1).optional(), leaseUntil: epochMs, nextAttemptAt: epochMs,
      lastError: z.string().max(500).optional(),
    })),
    tombstones: domainTable<string, { ownerId: string; sessionId: string; forgottenAt: number }>(z.object({
      ownerId: z.string().min(1).max(128), sessionId: z.string().min(1).max(256), forgottenAt: epochMs,
    })),
    content_tombstones: domainTable<string, { ownerId: string; fingerprint: string; forgottenAt: number }>(z.object({
      ownerId: z.string().min(1).max(128), fingerprint: z.string().regex(/^[a-f0-9]{64}$/u), forgottenAt: epochMs,
    })),
    usage: domainTable<string, { ownerId: string; utcDate: string; tokens: number }>(z.object({
      ownerId: z.string().min(1).max(128), utcDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
      tokens: z.number().int().nonnegative(),
    })),
    settings: domainTable<string, {
      ownerId: string
      paused: boolean
      automationModel?: { provider: string; model: string } | undefined
      decayDays?: number | undefined
      purgeArchivedDays?: number | undefined
      autoDeleteTrash?: boolean | undefined
    }>(z.object({
      ownerId: z.string().min(1).max(128),
      paused: z.boolean(),
      automationModel: z.object({
        provider: z.string().min(1).max(128),
        model: z.string().min(1).max(256),
      }).optional(),
      decayDays: z.number().int().min(0).max(365).optional(),
      purgeArchivedDays: z.number().int().min(0).max(365).optional(),
      autoDeleteTrash: z.boolean().optional(),
    })),
    watermarks: domainTable<string, {
      ownerId: string
      sessionId: string
      lastExtractedSeq: number
      lastRevision: number
      updatedAt: number
    }>(z.object({
      ownerId: z.string().min(1).max(128),
      sessionId: z.string().min(1).max(256),
      lastExtractedSeq: z.number().int().nonnegative(),
      lastRevision: z.number().int().nonnegative(),
      updatedAt: epochMs,
    })),
    project_summaries: domainTable<string, {
      ownerId: string
      projectKey: string
      summaryText: string
      sourceRecordIds: string[]
      recordDigest: string
      generatedAt: number
      model: string
    }>(z.object({
      ownerId: z.string().min(1).max(128),
      projectKey: z.string().min(1).max(128),
      summaryText: z.string().max(4_000),
      sourceRecordIds: z.array(z.string().min(1)).max(500),
      recordDigest: z.string().regex(/^[a-f0-9]{64}$/u),
      generatedAt: epochMs,
      model: z.string().min(1).max(256),
    })),
  },
})

/** Convert a stored record to its public projection without sharing storage objects. */
export function toMemoryView(record: MemoryRecord): import('./types.ts').MemoryView {
  return {
    id: record.id,
    layer: record.layer,
    scope: record.scope,
    ownerId: record.ownerId,
    ...(record.projectKey === undefined ? {} : { projectKey: record.projectKey }),
    ...(record.pinned === undefined ? {} : { pinned: record.pinned }),
    sessionId: record.sessionId,
    sourceChannel: record.sourceChannel,
    title: record.title,
    content: record.content,
    tags: Object.freeze([...record.tags]),
    importance: record.importance,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    accessedAt: record.accessedAt,
    ...(record.useCount === undefined ? {} : { useCount: record.useCount }),
    ...(record.lastVerifiedAt === undefined ? {} : { lastVerifiedAt: record.lastVerifiedAt }),
    ...(record.contentVersion === undefined ? {} : { contentVersion: record.contentVersion }),
    ...(record.supersedes === undefined ? {} : { supersedes: Object.freeze([...record.supersedes]) }),
    ...(record.supersededBy === undefined ? {} : { supersededBy: record.supersededBy }),
    ...(record.confidence === undefined ? {} : { confidence: record.confidence }),
    ...(record.extractor === undefined ? {} : { extractor: record.extractor }),
    ...(record.sourceRevision === undefined ? {} : { sourceRevision: record.sourceRevision }),
    ...(record.sourceSeqFrom === undefined ? {} : { sourceSeqFrom: record.sourceSeqFrom }),
    ...(record.sourceSeqTo === undefined ? {} : { sourceSeqTo: record.sourceSeqTo }),
    expiresAt: record.expiresAt,
    status: record.status,
    ...(record.trashedAt === undefined ? {} : { trashedAt: record.trashedAt }),
    ...(record.trashReason === undefined ? {} : { trashReason: record.trashReason }),
  }
}

/** Runtime type helper for externally loaded records. */
export function asMemoryRecord(record: StoredMemoryRecord): MemoryRecord {
  return toMemoryView(record)
}
