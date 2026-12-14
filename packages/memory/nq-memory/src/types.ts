/**
 * Public data model for NQ's layered agent memory.
 * @module @deepseek-ai/dsh-nq-memory/types
 */

/** Memory tiers beyond the current session's own event log. */
export type MemoryLayer = 'short' | 'long'

/** Storage state. Forgotten memories enter `trashed` unless auto-delete is enabled. */
export type MemoryStatus = 'active' | 'archived' | 'trashed'

/** Reason a record was moved into the memory trash bin. */
export type MemoryTrashReason = 'expired' | 'archived' | 'manual'

/** Visibility of one retained record. */
export type MemoryScope = 'owner' | 'global'

/** How a candidate overlaps the records already retained for its project. */
export type MemoryRelation =
  /** No retained record covers the same subject. */
  | 'new'
  /** A retained record already states the same fact; confirming writes nothing new. */
  | 'duplicate'
  /** A retained record states a different value for the same subject; confirming replaces it. */
  | 'conflict'

/**
 * Fields shared by records and candidates that state where the knowledge came
 * from and how strongly it is held. Every field is optional so records written
 * before the schema gained it stay readable instead of being dropped.
 */
export interface MemoryProvenance {
  /** Extraction or writer confidence, 0 through 1; absent means unknown. */
  readonly confidence?: number | undefined
  /** Model or entry point that produced the text, such as `openai/gpt-5.1` or `memory_write`. */
  readonly extractor?: string | undefined
  /** Source Session log revision the record was confirmed against. */
  readonly sourceRevision?: number | undefined
  /** First source event offset the record was derived from, inclusive. */
  readonly sourceSeqFrom?: number | undefined
  /** Last source event offset the record was derived from, inclusive. */
  readonly sourceSeqTo?: number | undefined
}

/** One durable memory record shared by the short- and long-term layers. */
export interface MemoryRecord extends MemoryProvenance {
  /** Stable record id. */
  readonly id: string
  /** Layer that controls retention and retrieval treatment. */
  readonly layer: MemoryLayer
  /** `global` records are shared across channels using the same owner key. */
  readonly scope: MemoryScope
  /** Deployment-controlled memory partition, normally one person or tenant. */
  readonly ownerId: string
  /** Digest of the session work directory, when known. */
  readonly projectKey?: string | undefined
  /** Whether to recall this long-term preference without a topical match. */
  readonly pinned?: boolean | undefined
  /** Session that produced the record; provenance only, never a retrieval boundary. */
  readonly sessionId: string
  /** Channel label captured at write time, such as `web` or `cli`. */
  readonly sourceChannel: string
  /** Short human-readable retrieval title. */
  readonly title: string
  /** Canonical fact, preference, decision, or bounded episode summary. */
  readonly content: string
  /** Lowercase retrieval tags. */
  readonly tags: readonly string[]
  /** Relative durability, from 1 (ephemeral) to 5 (foundational). */
  readonly importance: 1 | 2 | 3 | 4 | 5
  /** Unix milliseconds. */
  readonly createdAt: number
  /** Unix milliseconds. */
  readonly updatedAt: number
  /** Last automatic recall in Unix milliseconds; equals createdAt until recalled. */
  readonly accessedAt: number
  /** Number of automatic recalls; absent until the first one is recorded. */
  readonly useCount?: number | undefined
  /** Unix millisecond of the last successful write or confirmation of this text. */
  readonly lastVerifiedAt?: number | undefined
  /** Revision of title, content, and tags; 1 for a first write and absent on older records. */
  readonly contentVersion?: number | undefined
  /** Ids of the records this record replaced. */
  readonly supersedes?: readonly string[] | undefined
  /** Id of the record that replaced this one; a replaced record is retained but never recalled. */
  readonly supersededBy?: string | undefined
  /** Unix millisecond expiry for short-term records; null keeps long-term records. */
  readonly expiresAt: number | null
  /** Current storage state. */
  readonly status: MemoryStatus
  /** Unix milliseconds when this record entered the trash bin, when `status === 'trashed'`. */
  readonly trashedAt?: number | undefined
  /** Why this record entered the trash bin. */
  readonly trashReason?: MemoryTrashReason | undefined
}

/** Model-safe projection returned by tools and used by prompt rendering. */
export interface MemoryView extends MemoryProvenance {
  readonly id: string
  readonly layer: MemoryLayer
  readonly scope: MemoryScope
  readonly ownerId: string
  readonly projectKey?: string | undefined
  readonly pinned?: boolean | undefined
  readonly sessionId: string
  readonly sourceChannel: string
  readonly title: string
  readonly content: string
  readonly tags: readonly string[]
  readonly importance: 1 | 2 | 3 | 4 | 5
  readonly createdAt: number
  readonly updatedAt: number
  readonly accessedAt: number
  /** Number of automatic recalls; absent until the first one is recorded. */
  readonly useCount?: number | undefined
  /** Unix millisecond of the last successful write or confirmation of this text. */
  readonly lastVerifiedAt?: number | undefined
  /** Revision of title, content, and tags; 1 for a first write and absent on older records. */
  readonly contentVersion?: number | undefined
  /** Ids of the records this record replaced. */
  readonly supersedes?: readonly string[] | undefined
  /** Id of the record that replaced this one; retained for review, never recalled. */
  readonly supersededBy?: string | undefined
  readonly expiresAt: number | null
  readonly status: MemoryStatus
  readonly trashedAt?: number | undefined
  readonly trashReason?: MemoryTrashReason | undefined
}

/** A retrieved record plus its deterministic ranking components. */
export interface MemoryMatch {
  readonly record: MemoryView
  /** Non-negative lexical/recency/importance score. */
  readonly score: number
}

/** Normalized owner/channel identity stamped on new records. */
export interface MemoryIdentity {
  readonly ownerId: string
  readonly channel: string
  readonly sessionId: string
  /** Host-stamped project key, absent without a session work directory. */
  readonly projectKey?: string | undefined
  /**
   * Earlier project digests that still identify this session's project, such
   * as the raw-cwd digest recorded before workspace association. Visibility
   * and pause policy accept them; new records carry only `projectKey`.
   */
  readonly projectKeyAliases?: readonly string[] | undefined
}

/** Complete input accepted by {@link NqMemoryStore.save}. */
export interface SaveMemoryInput extends MemoryIdentity {
  /** Reject edits to records outside the calling session project. */
  readonly projectOnly?: boolean
  /**
   * Explicit recall-scope assignment from a Host-trusted caller (the memory
   * center). When present it replaces the record's pinned flag and project
   * association on both create and update; model tool writes never set it.
   */
  readonly assignment?: {
    readonly pinned: boolean
    readonly projectKey?: string | undefined
  }
  readonly id?: string
  readonly layer: MemoryLayer
  readonly title: string
  readonly content: string
  readonly tags?: readonly string[]
  readonly importance?: 1 | 2 | 3 | 4 | 5
  readonly scope?: MemoryScope
  readonly ttlDays?: number
  readonly pinned?: boolean | undefined
  readonly status?: MemoryStatus
  /**
   * Identity of the entry point that produced the text. A confirmed candidate
   * passes its extraction model, so the record names what generated it.
   */
  readonly extractor?: string | undefined
  /** Extraction confidence; absent for records written without one. */
  readonly confidence?: number | undefined
  /** Source Session log revision the text was read from. */
  readonly sourceRevision?: number | undefined
  /** First source event offset the text was derived from, inclusive. */
  readonly sourceSeqFrom?: number | undefined
  /** Last source event offset the text was derived from, inclusive. */
  readonly sourceSeqTo?: number | undefined
  /**
   * Records this write replaces. Each one keeps its content and gains
   * `supersededBy`, so retrieval stops recalling it while review keeps both
   * versions.
   */
  readonly supersedes?: readonly string[] | undefined
}

/** Search filter accepted by {@link NqMemoryStore.search}. */
export interface SearchMemoryInput {
  readonly query?: string
  readonly layers?: readonly MemoryLayer[]
  readonly ownerId: string
  readonly includeArchived?: boolean
  /** Return only records currently in the trash bin (`status === 'trashed'`). */
  readonly onlyTrashed?: boolean
  /** Include records another record replaced; the memory center's audit list sets it. */
  readonly includeSuperseded?: boolean
  readonly offset?: number
  /** Model-only visibility filter, stamped by the Host. */
  readonly identity?: MemoryIdentity
  readonly limit?: number
}

/** Prompt-facing controller boundary. */
export interface NqMemoryController {
  automationStatus(ownerId: string, dailyBudget: number, enabled: boolean): Promise<MemoryAutomationStatus>
  setAutomationPaused(ownerId: string, paused: boolean): Promise<boolean>
  /**
   * Persist or update one record and return its model-safe projection.
   * @param input - Record fields, layer, and retention for the write.
   * @returns The stored record's model-safe view.
   */
  save(input: SaveMemoryInput): Promise<MemoryView>
  /**
   * Deterministically retrieve records for one owner.
   * @param input - Owner, query, layer, and limit filters.
   * @returns Ranked matches with exact record ids.
   */
  search(input: SearchMemoryInput): Promise<readonly MemoryMatch[]>
  /**
   * Remove one record by exact id.
   * @param ownerId - Owner partition holding the record.
   * @param id - Exact record id to remove.
   * @returns True when a record was removed.
   */
  forget(ownerId: string, id: string): Promise<boolean>
  enqueueCandidate(input: MemoryCandidateInput): Promise<boolean>
  listCandidates(ownerId: string): Promise<readonly MemoryCandidate[]>
  candidate(ownerId: string, id: string): Promise<MemoryCandidate | undefined>
  decideCandidate(ownerId: string, id: string, decision: 'confirm' | 'reject'): Promise<MemoryView | undefined>
  forgetSource(ownerId: string, sessionId: string): Promise<void>
  /**
   * Forget memory whose source Session was permanently deleted, using the
   * durable deletion intents the Session store keeps for recovery. A deleted
   * Session's records are removed and its content is tombstoned, so later
   * extraction cannot bring the same fact back. A Session that is only closed
   * keeps its memory.
   * @param ownerId - Owner partition whose records and candidates are checked.
   * @returns Deleted source Session ids whose memory was forgotten, sorted.
   */
  reconcileDeletedSources(ownerId: string): Promise<readonly string[]>
  /**
   * Render a bounded prompt context after durable storage is ready.
   * @param identity - Owner and channel used to select records.
   * @param query - Latest human input from the same turn, for project recall.
   * @returns The bounded snapshot text, frozen per Session in session mode.
   */
  context(identity: MemoryIdentity, query?: string): Promise<string>
  /**
   * Drop this Session's frozen snapshot so the next assembly re-renders it.
   * @param identity - Owner and channel whose frozen snapshot is dropped.
   */
  refresh(identity: MemoryIdentity): Promise<void>
  /**
   * Read every retained record of one owner for backup, regardless of status
   * or expiry, in stable creation order.
   * @param ownerId - Owner partition to read.
   * @returns All stored records of the partition, oldest first.
   */
  listAll(ownerId: string): Promise<readonly MemoryView[]>
  /**
   * Adopt backup records into one owner partition: each record is validated,
   * checked for credential material, and deduplicated against the partition
   * and the batch; accepted records keep their provenance fields and timestamps.
   * @param ownerId - Deployment partition that adopts the records.
   * @param records - Candidate records in request order.
   * @returns Per-record outcomes indexed against the input array.
   */
  importRecords(ownerId: string, records: readonly MemoryView[]): Promise<readonly MemoryImportOutcome[]>
  /**
   * Read the saved pause policy for a project's new model requests.
   * @param ownerId - Deployment partition containing the project.
   * @param projectKey - Host-stamped project digest, if present.
   * @returns Whether new automatic recall and model memory tool calls are paused.
   */
  projectPaused(ownerId: string, projectKey: string | undefined): boolean
  /**
   * Read all paused projects in the partition, including those with no remaining records.
   * @param ownerId - deployment partition to read.
   * @returns the paused project digests in stable order.
   */
  listPausedProjects(ownerId: string): readonly string[]
  /**
   * Change the pause policy for an owned project.
   * @param ownerId - Deployment partition containing the record.
   * @param request - Project digest and desired pause state.
   * @returns Whether the project was found and the state was persisted.
   */
  setProjectPaused(ownerId: string, request: MemoryProjectPauseRequest): Promise<boolean>
  /**
   * Render the recall a fresh session would receive, without freezing or
   * mutating any session snapshot. Uses the deployment's configured snapshot
   * mode and the same visibility, pause, and ranking pipeline as a real request.
   * @param ownerId - Deployment partition whose records are recalled.
   * @param projectKey - Project digest the fresh session belongs to, if any.
   * @param query - Latest human message text the fresh session would carry.
   * @returns Pause state, the recalled records, and the exact prompt text.
   */
  previewRecall(ownerId: string, projectKey: string | undefined, query: string): Promise<MemoryRecallVerifyResult>
}

/** Optional dedicated model route for background memory extraction & consolidation. */
export interface MemoryAutomationModel {
  readonly provider: string
  readonly model: string
}

/** Owner lock and daily budget state shown by the review center. */
export interface MemoryAutomationStatus {
  readonly available: boolean
  readonly enabled: boolean
  readonly paused: boolean
  readonly usedToday: number
  readonly dailyBudget: number
  readonly autoConsolidate?: boolean
  readonly automationModel?: MemoryAutomationModel | undefined
  /** Configurable days untouched before unpinned long-term memories begin decaying (default 60; 0 disables decay). */
  readonly decayDays?: number
  /** Configurable days after archival/supersession before permanent purge (default 30; 0 disables purge). */
  readonly purgeArchivedDays?: number
  /** Whether forgotten memories are automatically permanently deleted (false = move to trash for manual cleanup). */
  readonly autoDeleteTrash?: boolean
  /** Number of records currently waiting in the trash bin for human review. */
  readonly trashCount?: number
}

/** Owner-wide automatic extraction pause action. */
export interface MemoryAutomationPauseRequest { readonly paused: boolean }
/** Result of updating the owner-wide automatic extraction policy. */
export interface MemoryAutomationPauseResult { readonly updated: boolean }
/** Update or clear the dedicated model route used by background memory extraction & consolidation. */
export interface MemoryAutomationModelRequest { readonly automationModel?: MemoryAutomationModel | null | undefined }
export interface MemoryAutomationModelResult { readonly updated: boolean; readonly automationModel?: MemoryAutomationModel | undefined }
/** Update owner-wide automatic decay and purge retention thresholds (days). */
export interface MemoryLifecyclePolicyRequest {
  /** Days untouched before long-term memories start decaying (0 disables; 7..365). */
  readonly decayDays?: number | null | undefined
  /** Days after archive/supersede before permanent purge (0 disables; 1..365). */
  readonly purgeArchivedDays?: number | null | undefined
  /** True to auto-delete forgotten memories; false (default) to place them in the trash bin for manual cleanup. */
  readonly autoDeleteTrash?: boolean | null | undefined
}
export interface MemoryLifecyclePolicyResult {
  readonly updated: boolean
  readonly decayDays: number
  readonly purgeArchivedDays: number
  readonly autoDeleteTrash: boolean
}

/** Public view of one Codex-style distilled L1 project memory summary. */
export interface MemoryProjectSummaryView {
  readonly projectKey: string
  readonly summaryText: string
  readonly sourceRecordCount: number
  readonly generatedAt: number
  readonly model: string
}

/** Read the distilled L1 summary for one project. */
export interface MemoryProjectSummaryRequest {
  readonly projectKey: string
}

export interface MemoryProjectSummaryResult {
  readonly summary?: MemoryProjectSummaryView | undefined
}

/** Trigger immediate Phase 2 background consolidation for one project (or all projects when omitted). */
export interface MemoryConsolidateRequest {
  readonly projectKey?: string | undefined
}

export interface MemoryConsolidateResult {
  readonly applied: number
  readonly archived: number
  readonly promoted?: number
  readonly demoted?: number
  readonly trashed?: number
  readonly purged?: number
  readonly summaryUpdated: boolean
  readonly summary?: MemoryProjectSummaryView | undefined
}

/** Extracted suggestion held for human review; never active memory by default. */
export interface MemoryCandidate extends MemoryIdentity, MemoryProvenance {
  readonly id: string
  readonly sourceRevision: number
  readonly sourceSeq: number
  readonly extractedAt: number
  readonly extractor: string
  readonly title: string
  readonly content: string
  readonly tags: readonly string[]
  readonly confidence: number
  readonly layer?: MemoryLayer | undefined
  readonly importance?: 1 | 2 | 3 | 4 | 5 | undefined
  readonly status: 'pending' | 'accepted' | 'rejected'
  /** How the candidate overlaps retained records when it was queued; rechecked on confirmation. */
  readonly relation?: Exclude<MemoryRelation, 'new'> | undefined
  /** Retained record the candidate duplicates or contradicts. */
  readonly relatedRecordId?: string | undefined
}

export interface MemoryCandidateInput extends MemoryIdentity {
  readonly id: string
  readonly sourceRevision: number
  readonly sourceSeq: number
  readonly extractor: string
  readonly title: string
  readonly content: string
  readonly tags: readonly string[]
  readonly confidence: number
  readonly layer?: MemoryLayer | undefined
  readonly importance?: 1 | 2 | 3 | 4 | 5 | undefined
}

/** Result of a deliberate candidate review in the memory center. */
export interface MemoryCandidateDecisionResult {
  readonly decided: boolean
  readonly record?: MemoryView | undefined
  /** Overlap found when the decision was applied: `new`, `duplicate`, or `conflict`. */
  readonly relation?: MemoryRelation | undefined
}

/** Deliberate candidate decision submitted by the memory center. */
export interface MemoryCandidateDecisionRequest {
  readonly id: string
  readonly decision: 'confirm' | 'reject'
}

/** List filter accepted by the memory center's `nqMemory/list` Remote. */
export interface MemoryListRequest {
  /** Natural-language retrieval query; omit to list recent records. */
  readonly query?: string
  /** Restrict the listing to these layers. */
  readonly layers?: readonly MemoryLayer[]
  /** Include archived records; default false. */
  readonly includeArchived?: boolean
  /** Return only records currently in the trash bin (`status === 'trashed'`). */
  readonly onlyTrashed?: boolean
  /** Maximum records, 1 through 200; defaults to 50. */
  readonly limit?: number
  /** Number of ranked matches to skip. */
  readonly offset?: number
}

/** Ranked records returned by `nqMemory/list`, best match first. */
export interface MemoryListResult {
  readonly records: readonly MemoryView[]
  /** Paused project digests, independent of catalog filters and pagination. */
  readonly pausedProjectKeys?: readonly string[]
  /** Offset of the next page, absent at the end. */
  readonly nextOffset?: number
}

/** User-requested change to a project’s recall policy. */
export interface MemoryProjectPauseRequest {
  readonly projectKey: string
  readonly paused: boolean
}

/** Outcome of a project-policy change. */
export interface MemoryProjectPauseResult {
  /** False if there is no owned project to pause or no saved policy to remove. */
  readonly updated: boolean
}

/** One workspace-associated project the memory center can assign records to. */
export interface MemoryProjectInfo {
  /** Digest of the workspace's canonical directory path; the record project key. */
  readonly projectKey: string
  /**
   * Digests this workspace used before its current directory. Records still
   * carrying one of them are recalled in the same project, so a reader groups
   * them under this entry. Absent when the workspace never moved.
   */
  readonly previousProjectKeys?: readonly string[]
  /** Canonical workspace directory path. */
  readonly path: string
  /** Workspace display title. */
  readonly title: string
}

/** Projects returned by `nqMemory/projects`, in registry order. */
export interface MemoryProjectListResult {
  readonly projects: readonly MemoryProjectInfo[]
}

/** Fresh-session recall verification input accepted by `nqMemory/verifyRecall`. */
export interface MemoryRecallVerifyRequest {
  /** Project digest the fresh session belongs to; omit for a session without a project. */
  readonly projectKey?: string
  /** Human message text the fresh session would carry; omit for an empty query. */
  readonly query?: string
}

/** Outcome of `nqMemory/verifyRecall`; a rejected request verifies nothing. */
export type MemoryRecallVerifyResult =
  | {
    readonly ok: true
    /** Whether the project's recall policy is paused. */
    readonly paused: boolean
    /** Records the fresh session would receive, in prompt order. */
    readonly records: readonly { readonly id: string; readonly title: string }[]
    /** Exact bounded prompt text the fresh session would receive. */
    readonly text: string
  }
  | { readonly ok: false; readonly code: 'invalid-input' }

/** Where one record is automatically recalled. */
export type MemoryRecallScope =
  /** Pinned long-term preference: every project, without a topical match. */
  | 'cross-project'
  /** Project convention: only sessions of the named project, on a lexical match. */
  | 'project'
  /** Stored for review and search only; never injected automatically. */
  | 'manual'

/** Create-or-update input accepted by `nqMemory/save`; identity comes from deployment policy. */
export interface MemorySaveRequest {
  /** Existing id to replace; omit to create a record. */
  readonly id?: string
  readonly layer: MemoryLayer
  readonly title: string
  readonly content: string
  readonly tags?: readonly string[]
  readonly importance?: 1 | 2 | 3 | 4 | 5
  readonly scope?: MemoryScope
  readonly ttlDays?: number
  /** Recall scope applied to the record on both create and update. */
  readonly recallScope: MemoryRecallScope
  /** Project digest; required when `recallScope` is `project`. */
  readonly projectKey?: string
  readonly status?: MemoryStatus
}

/** Outcome of `nqMemory/save`; a rejected write stores nothing. */
export type MemorySaveResult =
  | { readonly ok: true; readonly record: MemoryView }
  | { readonly ok: false; readonly code: 'sensitive-content' | 'invalid-input' | 'owner-mismatch' }

/** Exact-id removal input accepted by `nqMemory/forget`. */
export interface MemoryForgetRequest {
  readonly id: string
}

/** Outcome of `nqMemory/forget`. */
export interface MemoryForgetResult {
  readonly removed: boolean
}

/** Restore one trashed (or archived) record back to active memory. */
export interface MemoryRestoreRequest {
  readonly id: string
}

/** Outcome of `nqMemory/restore`. */
export interface MemoryRestoreResult {
  readonly restored: boolean
  readonly record?: MemoryView | undefined
}

/** Outcome of `nqMemory/emptyTrash`. */
export interface MemoryEmptyTrashResult {
  readonly deleted: number
}

/** Export input accepted by `nqMemory/export`; the default exports every retained record. */
export interface MemoryExportRequest {
  /** Set false to export only live records; archived and expired records are included by default. */
  readonly includeArchived?: boolean
}

/** Complete JSON backup envelope returned by `nqMemory/export`. */
export interface MemoryExportResult {
  /** Envelope discriminator checked before an import is attempted. */
  readonly format: 'nq-memory-export'
  /** Envelope version; import accepts version 1. */
  readonly version: 1
  /** Unix milliseconds when the export was produced. */
  readonly exportedAt: number
  /** Owner partition the exported records belong to. */
  readonly ownerId: string
  /** Exported records in stable creation order. */
  readonly records: readonly MemoryView[]
}

/** Import input accepted by `nqMemory/import`; the Host re-stamps the owner partition. */
export interface MemoryImportRequest {
  /** Candidate records parsed from an export envelope, in file order. */
  readonly records: readonly MemoryView[]
}

/** Per-record import outcome, indexed against the request's records array. */
export type MemoryImportOutcome =
  | { readonly index: number; readonly status: 'imported'; readonly id: string }
  | { readonly index: number; readonly status: 'duplicate' | 'sensitive' | 'invalid' }

/** Outcome of `nqMemory/import`; a rejected request stores nothing. */
export type MemoryImportResult =
  | {
    readonly ok: true
    readonly imported: number
    readonly duplicates: number
    readonly rejected: number
    readonly outcomes: readonly MemoryImportOutcome[]
  }
  | { readonly ok: false; readonly code: 'invalid-input' }
