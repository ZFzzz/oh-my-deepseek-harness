/**
 * JSON backup transfer for the memory center: consumer descriptors for the
 * `nqMemory/export` and `nqMemory/import` Remotes, the export-file parser, and
 * the browser download helper. The Host discovers both methods from source;
 * this supplement mounts them until the generated nq-memory Remote artifact
 * carries them, then stands down without a duplicate mount.
 */

import { z } from 'zod'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'
import type { RemoteResult, TypertClientRemote, TypertDisposer } from '@deepseek-ai/dsh-typert-protocol'
import type {
  MemoryAutomationModelRequest, MemoryAutomationModelResult,
  MemoryConsolidateRequest, MemoryConsolidateResult,
  MemoryEmptyTrashResult,
  MemoryLifecyclePolicyRequest, MemoryLifecyclePolicyResult,
  MemoryProjectSummaryRequest, MemoryProjectSummaryResult,
  MemoryRestoreRequest, MemoryRestoreResult,
} from '@deepseek-ai/dsh-nq-memory/types'
import type {
  MemoryExportRequest, MemoryExportResult, MemoryImportRequest, MemoryImportResult, MemoryView,
} from '@deepseek-ai/dsh-nq-memory'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespace$6e714d656d6f7279 {
    /** Read this deployment's retained records as one backup envelope. */
    export: (request: MemoryExportRequest) => Promise<RemoteResult<MemoryExportResult>>
    /** Adopt backup records after Host validation, deduplication, and credential rejection. */
    import: (request: MemoryImportRequest) => Promise<RemoteResult<MemoryImportResult>>
    /** Persist or clear the dedicated background memory extraction/consolidation model. */
    setAutomationModel: (request: MemoryAutomationModelRequest) => Promise<RemoteResult<MemoryAutomationModelResult>>
    /** Persist configurable decay and purge retention days for automatic memory lifecycle. */
    setLifecyclePolicy: (request: MemoryLifecyclePolicyRequest) => Promise<RemoteResult<MemoryLifecyclePolicyResult>>
    /** Read the distilled L1 summary for one project. */
    projectSummary: (request: MemoryProjectSummaryRequest) => Promise<RemoteResult<MemoryProjectSummaryResult>>
    /** Trigger immediate Phase 2 background consolidation for one project or all projects. */
    consolidateNow: (request: MemoryConsolidateRequest) => Promise<RemoteResult<MemoryConsolidateResult>>
    /** Restore one trashed (or archived) record back to active memory. */
    restore: (request: MemoryRestoreRequest) => Promise<RemoteResult<MemoryRestoreResult>>
    /** Permanently delete all trashed records in the owner partition. */
    emptyTrash: () => Promise<RemoteResult<MemoryEmptyTrashResult>>
  }
  interface TypertRemoteMap {
    'nqMemory/export': (request: MemoryExportRequest) => Promise<RemoteResult<MemoryExportResult>>
    'nqMemory/import': (request: MemoryImportRequest) => Promise<RemoteResult<MemoryImportResult>>
    'nqMemory/setAutomationModel': (request: MemoryAutomationModelRequest) => Promise<RemoteResult<MemoryAutomationModelResult>>
    'nqMemory/setLifecyclePolicy': (request: MemoryLifecyclePolicyRequest) => Promise<RemoteResult<MemoryLifecyclePolicyResult>>
    'nqMemory/projectSummary': (request: MemoryProjectSummaryRequest) => Promise<RemoteResult<MemoryProjectSummaryResult>>
    'nqMemory/consolidateNow': (request: MemoryConsolidateRequest) => Promise<RemoteResult<MemoryConsolidateResult>>
    'nqMemory/restore': (request: MemoryRestoreRequest) => Promise<RemoteResult<MemoryRestoreResult>>
    'nqMemory/emptyTrash': () => Promise<RemoteResult<MemoryEmptyTrashResult>>
  }
}

/** Cache one lazily materialized schema without constructing it at module load. */
function lazy<Schema>(create: () => Schema): () => Schema {
  let cached: Schema | undefined
  return () => (cached ??= create())
}

/** Wire fields of one memory record, mirroring the generated list projection. */
const viewFields = {
  'id': z.string().readonly(),
  'layer': z.union([z.literal('short'), z.literal('long')]).readonly(),
  'scope': z.union([z.literal('global'), z.literal('owner')]).readonly(),
  'ownerId': z.string().readonly(),
  'projectKey': z.string().readonly().optional(),
  'pinned': z.boolean().readonly().optional(),
  'sessionId': z.string().readonly(),
  'sourceChannel': z.string().readonly(),
  'title': z.string().readonly(),
  'content': z.string().readonly(),
  'tags': z.array(z.string()).readonly(),
  'importance': z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).readonly(),
  'createdAt': z.number().readonly(),
  'updatedAt': z.number().readonly(),
  'accessedAt': z.number().readonly(),
  'expiresAt': z.union([z.literal(null), z.number()]).readonly(),
  'status': z.union([z.literal('active'), z.literal('archived'), z.literal('trashed')]).readonly(),
  'trashedAt': z.number().readonly().optional(),
  'trashReason': z.union([z.literal('expired'), z.literal('archived'), z.literal('manual')]).readonly().optional(),
}

const exportRequestSchema = lazy(() => z.object({
  'includeArchived': z.boolean().readonly().optional(),
}))
const exportRequestStrictSchema = lazy(() => z.strictObject({
  'includeArchived': z.boolean().readonly().optional(),
}))
const exportResultSchema = lazy(() => z.object({
  'format': z.literal('nq-memory-export').readonly(),
  'version': z.literal(1).readonly(),
  'exportedAt': z.number().readonly(),
  'ownerId': z.string().readonly(),
  'records': z.array(z.object(viewFields)).readonly(),
}))
const importRequestSchema = lazy(() => z.object({
  'records': z.array(z.object(viewFields)).readonly(),
}))
const importRequestStrictSchema = lazy(() => z.strictObject({
  'records': z.array(z.object(viewFields)).readonly(),
}))
const importResultSchema = lazy(() => z.union([z.object({
  'ok': z.literal(true).readonly(),
  'imported': z.number().readonly(),
  'duplicates': z.number().readonly(),
  'rejected': z.number().readonly(),
  'outcomes': z.array(z.union([z.object({
    'index': z.number().readonly(),
    'status': z.literal('imported').readonly(),
    'id': z.string().readonly(),
  }), z.object({
    'index': z.number().readonly(),
    'status': z.union([z.literal('duplicate'), z.literal('sensitive'), z.literal('invalid')]).readonly(),
  })])).readonly(),
}), z.object({
  'ok': z.literal(false).readonly(),
  'code': z.literal('invalid-input').readonly(),
})]))

const automationModelObj = z.object({
  'provider': z.string().readonly(),
  'model': z.string().readonly(),
})
const setAutomationModelRequestSchema = lazy(() => z.object({
  'automationModel': automationModelObj.nullable().optional(),
}))
const setAutomationModelRequestStrictSchema = lazy(() => z.strictObject({
  'automationModel': automationModelObj.nullable().optional(),
}))
const setAutomationModelResultSchema = lazy(() => z.object({
  'updated': z.boolean().readonly(),
  'automationModel': automationModelObj.optional(),
}))
const setLifecyclePolicyRequestSchema = lazy(() => z.object({
  'decayDays': z.number().nullable().optional(),
  'purgeArchivedDays': z.number().nullable().optional(),
  'autoDeleteTrash': z.boolean().nullable().optional(),
}))
const setLifecyclePolicyRequestStrictSchema = lazy(() => z.strictObject({
  'decayDays': z.number().nullable().optional(),
  'purgeArchivedDays': z.number().nullable().optional(),
  'autoDeleteTrash': z.boolean().nullable().optional(),
}))
const setLifecyclePolicyResultSchema = lazy(() => z.object({
  'updated': z.boolean().readonly(),
  'decayDays': z.number().readonly(),
  'purgeArchivedDays': z.number().readonly(),
  'autoDeleteTrash': z.boolean().readonly(),
}))
const projectSummaryViewSchema = z.object({
  'projectKey': z.string().readonly(),
  'summaryText': z.string().readonly(),
  'sourceRecordCount': z.number().readonly(),
  'generatedAt': z.number().readonly(),
  'model': z.string().readonly(),
})
const projectSummaryRequestSchema = lazy(() => z.object({
  'projectKey': z.string().readonly(),
}))
const projectSummaryRequestStrictSchema = lazy(() => z.strictObject({
  'projectKey': z.string().readonly(),
}))
const projectSummaryResultSchema = lazy(() => z.object({
  'summary': projectSummaryViewSchema.optional(),
}))
const consolidateRequestSchema = lazy(() => z.object({
  'projectKey': z.string().readonly().optional(),
}))
const consolidateRequestStrictSchema = lazy(() => z.strictObject({
  'projectKey': z.string().readonly().optional(),
}))
const consolidateResultSchema = lazy(() => z.object({
  'applied': z.number().readonly(),
  'archived': z.number().readonly(),
  'promoted': z.number().readonly().optional(),
  'demoted': z.number().readonly().optional(),
  'trashed': z.number().readonly().optional(),
  'purged': z.number().readonly().optional(),
  'summaryUpdated': z.boolean().readonly(),
  'summary': projectSummaryViewSchema.optional(),
}))
const restoreRequestSchema = lazy(() => z.object({
  'id': z.string().readonly(),
}))
const restoreRequestStrictSchema = lazy(() => z.strictObject({
  'id': z.string().readonly(),
}))
const restoreResultSchema = lazy(() => z.object({
  'restored': z.boolean().readonly(),
  'record': z.object(viewFields).optional(),
}))
const emptyTrashResultSchema = lazy(() => z.object({
  'deleted': z.number().readonly(),
}))

/** Consumer descriptors owned by this plugin until the generated artifact carries these methods. */
const TRANSFER_INFO = createTypertRemoteInfo({
  package: '@deepseek-ai/dsh-client-ui-memory-center',
  methods: {
    'nqMemory/export': {
      service: 'nqMemoryRemote',
      description: 'Read every retained record of this deployment as one JSON backup envelope.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'optional archived/expired filter; the default exports all retained records.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryExportRequest',
            create: exportRequestSchema,
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryExportRequest',
            create: exportRequestStrictSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryExportResult',
        create: exportResultSchema,
        description: 'the versioned backup envelope in stable creation order.',
      },
    },
    'nqMemory/import': {
      service: 'nqMemoryRemote',
      description: 'Adopt backup records after validation, deduplication, and credential rejection.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'candidate records parsed from an export envelope, in file order.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryImportRequest',
            create: importRequestSchema,
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryImportRequest',
            create: importRequestStrictSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryImportResult',
        create: importResultSchema,
        description: 'per-record outcomes with counts, or a typed rejection that stored nothing.',
      },
    },
    'nqMemory/setAutomationModel': {
      service: 'nqMemoryRemote',
      description: 'Persist or clear the dedicated background model for memory extraction and consolidation.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'provider/model pair or null to follow the active session model.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryAutomationModelRequest',
            create: setAutomationModelRequestSchema,
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryAutomationModelRequest',
            create: setAutomationModelRequestStrictSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryAutomationModelResult',
        create: setAutomationModelResultSchema,
        description: 'whether the route was updated and the effective route.',
      },
    },
    'nqMemory/setLifecyclePolicy': {
      service: 'nqMemoryRemote',
      description: 'Update configurable automatic decay and purge retention days.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'decayDays and/or purgeArchivedDays thresholds in days.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryLifecyclePolicyRequest',
            create: setLifecyclePolicyRequestSchema,
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryLifecyclePolicyRequest',
            create: setLifecyclePolicyRequestStrictSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryLifecyclePolicyResult',
        create: setLifecyclePolicyResultSchema,
        description: 'whether the lifecycle policy was updated and the effective thresholds.',
      },
    },
    'nqMemory/projectSummary': {
      service: 'nqMemoryRemote',
      description: 'Read the distilled L1 summary for one project.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'project digest to look up.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryProjectSummaryRequest',
            create: projectSummaryRequestSchema,
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryProjectSummaryRequest',
            create: projectSummaryRequestStrictSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryProjectSummaryResult',
        create: projectSummaryResultSchema,
        description: 'distilled L1 project summary if present.',
      },
    },
    'nqMemory/consolidateNow': {
      service: 'nqMemoryRemote',
      description: 'Trigger immediate Phase 2 background consolidation for one project or all projects.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'optional project digest; omit to consolidate all active projects.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryConsolidateRequest',
            create: consolidateRequestSchema,
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryConsolidateRequest',
            create: consolidateRequestStrictSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryConsolidateResult',
        create: consolidateResultSchema,
        description: 'counts of applied candidates, archived stale records, and updated L1 summary.',
      },
    },
    'nqMemory/restore': {
      service: 'nqMemoryRemote',
      description: 'Restore one trashed or archived record back to active memory.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'exact record id to restore.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryRestoreRequest',
            create: restoreRequestSchema,
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryRestoreRequest',
            create: restoreRequestStrictSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryRestoreResult',
        create: restoreResultSchema,
        description: 'whether the record was restored and its active view.',
      },
    },
    'nqMemory/emptyTrash': {
      service: 'nqMemoryRemote',
      description: 'Permanently delete all trashed records in the owner partition.',
      invocation: { kind: 'direct' },
      parameters: [],
      result: {
        mode: 'strict',
        typeSymbol: '@deepseek-ai/dsh-nq-memory/types#MemoryEmptyTrashResult',
        create: emptyTrashResultSchema,
        description: 'number of trashed records permanently deleted.',
      },
    },
  },
}, z)

/**
 * Mount the export/import consumer descriptors missing from the live
 * `nqMemory` namespace. Once the generated nq-memory artifact carries both
 * methods the assembly mounts them first and this call becomes a no-op.
 * @param remote - the Client Remote service whose namespace receives the methods.
 * @returns the mount's disposer, or undefined when nothing was mounted.
 */
export async function mountMemoryTransfer(remote: TypertClientRemote): Promise<TypertDisposer | undefined> {
  const missing = TRANSFER_INFO.descriptors.filter(descriptor => !(descriptor.method in remote.nqMemory))
  if (missing.length === 0 || typeof remote.$mount !== 'function') return undefined
  return remote.$mount({ package: TRANSFER_INFO.package, descriptors: missing })
}

/** Parsed backup file: the envelope's records, or a rejection without a reason detail. */
export type ExportDocument =
  | { readonly ok: true; readonly records: readonly MemoryView[] }
  | { readonly ok: false }

/**
 * Parse and validate one export-file text before any Remote call. Only the
 * versioned `nq-memory-export` envelope is accepted; the Host re-validates
 * every record and rejects credentials, duplicates, and invalid fields.
 * @param text - raw file content chosen by the reader.
 * @returns the envelope's records, or a rejection for unreadable input.
 */
export function readExportDocument(text: string): ExportDocument {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (_error: unknown) {
    return { ok: false }
  }
  const result = exportResultSchema().safeParse(parsed)
  return result.success ? { ok: true, records: result.data.records } : { ok: false }
}

/**
 * Save one export envelope as a dated JSON download in the reader's browser.
 * @param envelope - the Host-produced backup document to write.
 */
export function downloadMemoryExport(envelope: MemoryExportResult): void {
  const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `nq-memory-export-${new Date(envelope.exportedAt).toISOString().slice(0, 10)}.json`
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
