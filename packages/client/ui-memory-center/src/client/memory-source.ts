/** Authoritative durable-memory listing and corrections for the memory center. */

import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  MemoryAutomationModel, MemoryAutomationModelRequest, MemoryAutomationModelResult,
  MemoryAutomationPauseResult, MemoryAutomationStatus, MemoryCandidate,
  MemoryCandidateDecisionRequest, MemoryCandidateDecisionResult,
  MemoryConsolidateRequest, MemoryConsolidateResult,
  MemoryEmptyTrashResult,
  MemoryLifecyclePolicyRequest, MemoryLifecyclePolicyResult,
  MemoryProjectSummaryRequest, MemoryProjectSummaryResult, MemoryProjectSummaryView,
  MemoryRestoreRequest, MemoryRestoreResult,
} from '@deepseek-ai/dsh-nq-memory/types'
import type {
  MemoryExportResult, MemoryForgetResult, MemoryImportRequest, MemoryImportResult,
  MemoryListRequest, MemoryListResult, MemoryProjectInfo, MemoryProjectListResult,
  MemoryProjectPauseRequest, MemoryProjectPauseResult, MemoryRecallVerifyRequest, MemoryRecallVerifyResult,
  MemorySaveRequest, MemorySaveResult, MemoryView,
} from '@deepseek-ai/dsh-nq-memory'

/** One selectable provider/model route offered in the automation model dropdown. */
export interface MemoryAutomationModelOption {
  readonly provider: string
  readonly model: string
  readonly label: string
}

/** Query state exposed to the memory center page. */
export interface MemoryCatalogSnapshot {
  readonly records: readonly MemoryView[]
  readonly candidates?: readonly MemoryCandidate[]
  readonly automation?: MemoryAutomationStatus
  readonly automationModels?: readonly MemoryAutomationModelOption[]
  readonly projectSummaries?: Readonly<Record<string, MemoryProjectSummaryView>>
  readonly pausedProjectKeys?: readonly string[]
  /** Workspace-associated projects records can be assigned to; empty until the first successful read. */
  readonly projects?: readonly MemoryProjectInfo[]
  readonly offset: number
  readonly nextOffset?: number
  readonly status: 'loading' | 'ready' | 'error'
  /** Whether an authoritative list read has ever succeeded. */
  readonly settled: boolean
  /** Ids whose deletion is in flight. */
  readonly deleting: readonly string[]
}

/** How one deletion settled. */
export type MemoryDeleteOutcome = 'deleted' | 'failed' | 'pending'

/** How one save settled; a rejected save stores nothing. */
export type MemorySaveOutcome =
  | { readonly saved: MemoryView }
  | { readonly failed: 'sensitive-content' | 'invalid-input' | 'owner-mismatch' | 'transport' }

/** How one export settled; a failed export produces no file. */
export type MemoryExportOutcome =
  | { readonly exported: MemoryExportResult }
  | { readonly failed: 'transport' }

/** How one import settled; a rejected import stores nothing. */
export type MemoryImportOutcome =
  | { readonly imported: number; readonly duplicates: number; readonly rejected: number }
  | { readonly failed: 'invalid-input' | 'transport' }

/** Remote operations and invalidations scoped by the registering entry. */
export interface MemoryDependencies {
  readonly openSourceSession?: ((sessionId: string) => void) | undefined
  readonly list: (request: MemoryListRequest) => Promise<RemoteResult<MemoryListResult>>
  /** Older Hosts may not publish this optional review surface yet. */
  readonly candidates?: (() => Promise<RemoteResult<readonly MemoryCandidate[]>>) | undefined
  readonly automationStatus?: (() => Promise<RemoteResult<MemoryAutomationStatus>>) | undefined
  readonly setAutomationPaused?: ((request: { readonly paused: boolean }) => Promise<RemoteResult<MemoryAutomationPauseResult>>) | undefined
  readonly setAutomationModel?: ((request: MemoryAutomationModelRequest) => Promise<RemoteResult<MemoryAutomationModelResult>>) | undefined
  readonly setLifecyclePolicy?: ((request: MemoryLifecyclePolicyRequest) => Promise<RemoteResult<MemoryLifecyclePolicyResult>>) | undefined
  readonly projectSummary?: ((request: MemoryProjectSummaryRequest) => Promise<RemoteResult<MemoryProjectSummaryResult>>) | undefined
  readonly consolidateNow?: ((request: MemoryConsolidateRequest) => Promise<RemoteResult<MemoryConsolidateResult>>) | undefined
  readonly listModels?: (() => Promise<readonly MemoryAutomationModelOption[]>) | undefined
  readonly decideCandidate?: ((request: MemoryCandidateDecisionRequest) => Promise<RemoteResult<MemoryCandidateDecisionResult>>) | undefined
  readonly projects: () => Promise<RemoteResult<MemoryProjectListResult>>
  readonly save: (request: MemorySaveRequest) => Promise<RemoteResult<MemorySaveResult>>
  readonly setProjectPaused: (request: MemoryProjectPauseRequest) => Promise<RemoteResult<MemoryProjectPauseResult>>
  readonly verifyRecall: (request: MemoryRecallVerifyRequest) => Promise<RemoteResult<MemoryRecallVerifyResult>>
  readonly forget: (id: string) => Promise<RemoteResult<MemoryForgetResult>>
  readonly restore?: ((request: MemoryRestoreRequest) => Promise<RemoteResult<MemoryRestoreResult>>) | undefined
  readonly emptyTrash?: (() => Promise<RemoteResult<MemoryEmptyTrashResult>>) | undefined
  readonly export: () => Promise<RemoteResult<MemoryExportResult>>
  readonly import: (request: MemoryImportRequest) => Promise<RemoteResult<MemoryImportResult>>
  readonly subscribeReset: (listener: () => void) => () => void
}

/** Props injected through the memory center slot. */
export interface MemoryCenterInjected {
  readonly hooks: { readonly catalog: HostObservable<MemoryCatalogSnapshot> }
  /** Open a source conversation from an evidence reference. */
  readonly onOpenSourceSession: (sessionId: string) => void
  readonly onSetAutomationPaused: (paused: boolean) => Promise<boolean>
  /** Configure or clear the dedicated background model for memory extraction & consolidation. */
  readonly onSetAutomationModel?: (model: MemoryAutomationModel | null) => Promise<boolean>
  /** Configure automatic decay and purge retention days. */
  readonly onSetLifecyclePolicy?: (policy: MemoryLifecyclePolicyRequest) => Promise<boolean>
  /** Run immediate Phase 2 background consolidation for one project or all projects. */
  readonly onConsolidateNow?: (projectKey?: string) => Promise<MemoryConsolidateResult | undefined>
  /**
   * Create or update one record, then read the catalog back.
   * @param request - record fields; the Host stamps identity from policy.
   * @returns the stored record, or the typed rejection.
   */
  readonly onSave: (request: MemorySaveRequest) => Promise<MemorySaveOutcome>
  /** Confirm or reject one extracted suggestion, then refresh the catalog. */
  readonly onDecideCandidate: (request: MemoryCandidateDecisionRequest) => Promise<boolean>
  /**
   * Remove one record after the user confirmed, then read the catalog back.
   * @param id - exact record id shown in this catalog.
   * @returns 'deleted' after the acknowledged removal's refreshed query,
   * 'failed' when the removal was not confirmed, 'pending' when the same
   * removal was already in flight.
   */
  readonly onDelete: (id: string) => Promise<MemoryDeleteOutcome>
  /** Restore one trashed (or archived) record back to active memory. */
  readonly onRestore?: (id: string) => Promise<boolean>
  /** Permanently delete all trashed records and return the count removed (undefined on failure). */
  readonly onEmptyTrash?: () => Promise<number | undefined>
  /**
   * Reload the catalog after a query failure.
   * @returns resolution after publishing the read result.
   */
  readonly onRetry: () => Promise<void>
  /**
   * Change the project's future recall policy, then refresh the catalog.
   * @param request - the project digest and desired policy.
   * @returns whether the Host confirmed the change.
   */
  readonly onSetProjectPaused: (request: MemoryProjectPauseRequest) => Promise<boolean>
  /**
   * Verify what a fresh session of one project would recall, without changing
   * the catalog or any live session snapshot.
   * @param request - project digest and simulated human message text.
   * @returns the Host's pause state, recalled records, and exact prompt text,
   * or the typed rejection / transport failure.
   */
  readonly onVerifyRecall: (request: MemoryRecallVerifyRequest) => Promise<MemoryRecallVerifyResult | { readonly failed: 'transport' }>
  /** Read the selected filters or page from the Host. */
  readonly onQuery: (request: MemoryListRequest) => Promise<void>
  /**
   * Read every retained record as one backup envelope without changing the catalog.
   * @returns the envelope for the browser download, or the transport failure.
   */
  readonly onExport: () => Promise<MemoryExportOutcome>
  /**
   * Adopt parsed backup records, then read the catalog back after any write.
   * @param records - validated envelope records in file order.
   * @returns per-status counts, or the typed rejection that stored nothing.
   */
  readonly onImport: (records: readonly MemoryView[]) => Promise<MemoryImportOutcome>
}

/**
 * Create a catalog whose Remote subscriptions follow its framework subscribers.
 * Mutations retain visible rows until an authoritative list read succeeds.
 * @param deps - Remote calls and the connection-reset invalidation.
 * @returns observable catalog and the page's action callbacks.
 */
export function createMemorySource(deps: MemoryDependencies): MemoryCenterInjected {
  let snapshot: MemoryCatalogSnapshot = { records: [], offset: 0, status: 'loading', settled: false, deleting: [] }
  const listeners = new Set<() => void>()
  let disposers: readonly (() => void)[] = []
  let epoch = 0
  let request: MemoryListRequest = {}
  const publish = (next: MemoryCatalogSnapshot): void => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const read = async (current: number, requested: MemoryListRequest): Promise<void> => {
    let result: RemoteResult<MemoryListResult>
    let projectsResult: RemoteResult<MemoryProjectListResult> | undefined
    let candidatesResult: RemoteResult<readonly MemoryCandidate[]> | undefined
    let automationResult: RemoteResult<MemoryAutomationStatus> | undefined
    let modelsResult: readonly MemoryAutomationModelOption[] | undefined
    try {
      // A failed project read keeps the previous picker list; only the record
      // listing owns the visible error state.
      const [listed, projects, candidates, automation, models] = await Promise.all([
        deps.list(requested),
        deps.projects().then(value => value, () => undefined),
        Promise.resolve().then(() => deps.candidates?.()).then(value => value, () => undefined),
        Promise.resolve().then(() => deps.automationStatus?.()).then(value => value, () => undefined),
        Promise.resolve().then(() => deps.listModels?.()).then(value => value, () => undefined),
      ])
      result = listed
      projectsResult = projects
      candidatesResult = candidates
      automationResult = automation
      modelsResult = models
    } catch (_error: unknown) {
      // Transport rejection has the same visible retry path as a Remote failure.
      if (current === epoch) publish({ ...snapshot, status: 'error' })
      return
    }
    if (current !== epoch) return
    if (!result.ok) {
      publish({ ...snapshot, status: 'error' })
      return
    }
    const resolvedProjects = projectsResult?.ok === true ? projectsResult.value.projects : snapshot.projects ?? []
    let projectSummaries: Record<string, MemoryProjectSummaryView> | undefined = snapshot.projectSummaries === undefined
      ? undefined
      : { ...snapshot.projectSummaries }
    if (deps.projectSummary !== undefined && resolvedProjects.length > 0) {
      const entries = await Promise.all(resolvedProjects.map(async (project) => {
        try {
          const res = await deps.projectSummary!({ projectKey: project.projectKey })
          return res.ok && res.value.summary !== undefined ? [project.projectKey, res.value.summary] as const : undefined
        } catch {
          return undefined
        }
      }))
      if (current !== epoch) return
      const nextMap: Record<string, MemoryProjectSummaryView> = {}
      for (const entry of entries) {
        if (entry !== undefined) nextMap[entry[0]] = entry[1]
      }
      projectSummaries = nextMap
    }
    publish({
      records: result.value.records, status: 'ready', settled: true, deleting: snapshot.deleting,
      candidates: candidatesResult?.ok === true ? candidatesResult.value : snapshot.candidates ?? [],
      ...(automationResult?.ok === true ? { automation: automationResult.value } : snapshot.automation === undefined ? {} : { automation: snapshot.automation }),
      ...(modelsResult !== undefined ? { automationModels: modelsResult } : snapshot.automationModels === undefined ? {} : { automationModels: snapshot.automationModels }),
      ...(projectSummaries === undefined ? {} : { projectSummaries }),
      offset: requested.offset ?? 0,
      projects: resolvedProjects,
      ...(result.value.pausedProjectKeys === undefined ? {} : { pausedProjectKeys: result.value.pausedProjectKeys }),
      ...(result.value.nextOffset === undefined ? {} : { nextOffset: result.value.nextOffset }),
    })
  }
  const refresh = (): Promise<void> => {
    const current = ++epoch
    const requested = request
    publish({ ...snapshot, status: 'loading' })
    return read(current, requested)
  }
  const query = (next: MemoryListRequest): Promise<void> => {
    request = next
    const current = ++epoch
    // Keep the previously settled snapshot (records, automation bar, project summaries)
    // mounted while the new filter query is in flight so toggling filters never flashes.
    publish({ ...snapshot, offset: next.offset ?? 0, status: 'loading' })
    return read(current, next)
  }
  const invalidate = (): void => { void query({ ...request, offset: 0 }) }
  const save = async (request: MemorySaveRequest): Promise<MemorySaveOutcome> => {
    let result: RemoteResult<MemorySaveResult>
    try {
      result = await deps.save(request)
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    if (!result.value.ok) return { failed: result.value.code }
    await refresh()
    return { saved: result.value.record }
  }
  const decideCandidate = async (request: MemoryCandidateDecisionRequest): Promise<boolean> => {
    if (deps.decideCandidate === undefined) return false
    try {
      const result = await deps.decideCandidate(request)
      if (!result.ok || !result.value.decided) return false
      await refresh()
      return true
    } catch (_error: unknown) {
      return false
    }
  }
  const setAutomationPaused = async (paused: boolean): Promise<boolean> => {
    if (deps.setAutomationPaused === undefined) return false
    try {
      const result = await deps.setAutomationPaused({ paused })
      if (!result.ok || !result.value.updated) return false
      await refresh()
      return true
    } catch (_error: unknown) {
      return false
    }
  }
  const setAutomationModel = async (automationModel: MemoryAutomationModel | null): Promise<boolean> => {
    if (deps.setAutomationModel === undefined) return false
    try {
      const result = await deps.setAutomationModel({ automationModel })
      if (!result.ok || !result.value.updated) return false
      await refresh()
      return true
    } catch (_error: unknown) {
      return false
    }
  }
  const setLifecyclePolicy = async (policy: MemoryLifecyclePolicyRequest): Promise<boolean> => {
    if (deps.setLifecyclePolicy === undefined) return false
    try {
      const result = await deps.setLifecyclePolicy(policy)
      if (!result.ok || !result.value.updated) return false
      await refresh()
      return true
    } catch (_error: unknown) {
      return false
    }
  }
  const consolidateNow = async (projectKey?: string): Promise<MemoryConsolidateResult | undefined> => {
    if (deps.consolidateNow === undefined) return undefined
    try {
      const result = await deps.consolidateNow(projectKey === undefined ? {} : { projectKey })
      if (!result.ok) return undefined
      await refresh()
      return result.value
    } catch (_error: unknown) {
      return undefined
    }
  }
  const remove = async (id: string): Promise<MemoryDeleteOutcome> => {
    if (snapshot.deleting.includes(id)) return 'pending'
    publish({ ...snapshot, deleting: [...snapshot.deleting, id] })
    let result: RemoteResult<MemoryForgetResult>
    try {
      result = await deps.forget(id)
    } catch (_error: unknown) {
      publish({ ...snapshot, deleting: snapshot.deleting.filter(value => value !== id) })
      return 'failed'
    }
    publish({ ...snapshot, deleting: snapshot.deleting.filter(value => value !== id) })
    const removed = result.ok && result.value.removed
    if (removed) await refresh()
    return removed ? 'deleted' : 'failed'
  }
  const restore = async (id: string): Promise<boolean> => {
    if (deps.restore === undefined) return false
    try {
      const result = await deps.restore({ id })
      if (!result.ok || !result.value.restored) return false
      await refresh()
      return true
    } catch (_error: unknown) {
      return false
    }
  }
  const emptyTrash = async (): Promise<number | undefined> => {
    if (deps.emptyTrash === undefined) return undefined
    try {
      const result = await deps.emptyTrash()
      if (!result.ok) return undefined
      await refresh()
      return result.value.deleted
    } catch (_error: unknown) {
      return undefined
    }
  }
  return {
    hooks: {
      catalog: {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          if (listeners.size === 1) {
            disposers = [deps.subscribeReset(invalidate)]
            invalidate()
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size !== 0) return
            for (const dispose of disposers) dispose()
            disposers = []
            epoch++
            request = {}
            snapshot = { records: [], offset: 0, status: 'loading', settled: false, deleting: [] }
          }
        },
      },
    },
    onSave: save,
    onDecideCandidate: decideCandidate,
    onOpenSourceSession: sessionId => deps.openSourceSession?.(sessionId),
    onSetAutomationPaused: setAutomationPaused,
    onSetAutomationModel: setAutomationModel,
    onSetLifecyclePolicy: setLifecyclePolicy,
    onConsolidateNow: consolidateNow,
    onVerifyRecall: async (request) => {
      let result: RemoteResult<MemoryRecallVerifyResult>
      try {
        result = await deps.verifyRecall(request)
      } catch (_error: unknown) {
        return { failed: 'transport' }
      }
      return result.ok ? result.value : { failed: 'transport' }
    },
    onSetProjectPaused: async (request) => {
      let result: RemoteResult<MemoryProjectPauseResult>
      try {
        result = await deps.setProjectPaused(request)
      } catch (_error: unknown) {
        await refresh()
        return false
      }
      await refresh()
      return result.ok && result.value.updated
    },
    onDelete: remove,
    onRestore: restore,
    onEmptyTrash: emptyTrash,
    onRetry: refresh,
    onQuery: query,
    onExport: async (): Promise<MemoryExportOutcome> => {
      let result: RemoteResult<MemoryExportResult>
      try {
        result = await deps.export()
      } catch (_error: unknown) {
        return { failed: 'transport' }
      }
      return result.ok ? { exported: result.value } : { failed: 'transport' }
    },
    onImport: async (records: readonly MemoryView[]): Promise<MemoryImportOutcome> => {
      let result: RemoteResult<MemoryImportResult>
      try {
        result = await deps.import({ records })
      } catch (_error: unknown) {
        return { failed: 'transport' }
      }
      if (!result.ok) return { failed: 'transport' }
      if (!result.value.ok) return { failed: result.value.code }
      await refresh()
      return { imported: result.value.imported, duplicates: result.value.duplicates, rejected: result.value.rejected }
    },
  }
}
