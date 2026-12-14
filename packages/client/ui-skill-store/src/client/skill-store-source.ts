/** ClawHub search, vetting, and installed-skill management for the store panel. */

import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  InstalledSkill, SkillStoreDetail, SkillStoreDetailResult, SkillStoreInstallFailure, SkillStoreInstallResult,
  SkillStoreListResult, SkillStorePrepareFailure, SkillStorePrepareResult, SkillStoreSearchResult,
  SkillStoreSummary, SkillStoreUninstallResult, VettingReport,
} from '@deepseek-ai/dsh-nq-skill-store/types'

/** Installed-skill catalog state exposed to the store page. */
export interface SkillStoreCatalogSnapshot {
  readonly skills: readonly InstalledSkill[]
  /** Managed skill root the store writes into, once a list read succeeded. */
  readonly root: string
  readonly status: 'loading' | 'ready' | 'error'
  /** Whether an authoritative list read has ever succeeded. */
  readonly settled: boolean
  /** Slugs whose uninstall is in flight. */
  readonly uninstalling: readonly string[]
}

/** Search outcome; a transport failure keeps the previous results visible. */
export type SkillStoreSearchOutcome =
  | { readonly items: readonly SkillStoreSummary[]; readonly source: string; readonly fetchedAt: number }
  | { readonly failed: 'transport' }

/** Detail outcome for one registry slug. */
export type SkillStoreDetailOutcome =
  | { readonly skill: SkillStoreDetail; readonly source: string; readonly fetchedAt: number }
  | { readonly failed: 'transport' }

/** Prepare outcome: the vetting report plus its content-bound install token. */
export type SkillStorePrepareOutcome =
  | { readonly report: VettingReport; readonly reportToken: string; readonly slug: string; readonly version: string | null }
  | { readonly failed: SkillStorePrepareFailure | 'transport' }

/** Install outcome after the user confirmed one vetting report. */
export type SkillStoreInstallOutcome =
  | { readonly installed: InstalledSkill }
  | { readonly failed: SkillStoreInstallFailure | 'transport' }

/** How one uninstall settled. */
export type SkillStoreUninstallOutcome = 'removed' | 'failed' | 'pending'

/** Remote operations and invalidations scoped by the registering entry. */
export interface SkillStoreDependencies {
  readonly search: (query: string) => Promise<RemoteResult<SkillStoreSearchResult>>
  readonly detail: (slug: string) => Promise<RemoteResult<SkillStoreDetailResult>>
  readonly prepare: (slug: string, version: string | null) => Promise<RemoteResult<SkillStorePrepareResult>>
  readonly install: (slug: string, reportToken: string) => Promise<RemoteResult<SkillStoreInstallResult>>
  readonly list: () => Promise<RemoteResult<SkillStoreListResult>>
  readonly uninstall: (slug: string) => Promise<RemoteResult<SkillStoreUninstallResult>>
  readonly subscribeReset: (listener: () => void) => () => void
}

/** Props injected through the skill store slot. */
export interface SkillStoreInjected {
  readonly hooks: { readonly catalog: HostObservable<SkillStoreCatalogSnapshot> }
  /** Open the full store page (search and install) from the consolidated tab. */
  readonly openStore?: () => void
  /**
   * Search the registry; an empty query lists popular skills.
   * @param query - free-text registry query.
   * @returns the hits with provenance, or a transport failure.
   */
  readonly onSearch: (query: string) => Promise<SkillStoreSearchOutcome>
  /**
   * Read one skill's full registry detail.
   * @param slug - registry slug from a search hit.
   * @returns the detail with provenance, or a transport failure.
   */
  readonly onDetail: (slug: string) => Promise<SkillStoreDetailOutcome>
  /**
   * Download and statically vet one skill without installing it.
   * @param slug - registry slug.
   * @param version - optional version label recorded for pinning.
   * @returns the report and install token, or the typed failure.
   */
  readonly onPrepare: (slug: string, version: string | null) => Promise<SkillStorePrepareOutcome>
  /**
   * Install one prepared skill after explicit confirmation, then refresh.
   * @param slug - registry slug of the prepared report.
   * @param reportToken - token returned by the matching prepare call.
   * @returns the installed record, or the typed failure.
   */
  readonly onInstall: (slug: string, reportToken: string) => Promise<SkillStoreInstallOutcome>
  /**
   * Remove one store-managed skill after the user confirmed.
   * @param slug - exact slug shown in the installed catalog.
   * @returns 'removed' after the refreshed query, 'failed' when the removal
   * was not confirmed, 'pending' when the same removal was already in flight.
   */
  readonly onUninstall: (slug: string) => Promise<SkillStoreUninstallOutcome>
  /**
   * Reload the installed catalog after a query failure.
   * @returns resolution after publishing the read result.
   */
  readonly onRetry: () => Promise<void>
}

/**
 * Create a store source whose installed catalog follows its framework
 * subscribers; registry queries stay caller-owned so stale searches never
 * overwrite a newer one.
 * @param deps - Remote calls and the connection-reset invalidation.
 * @returns observable installed catalog and the page's action callbacks.
 */
export function createSkillStoreSource(deps: SkillStoreDependencies): SkillStoreInjected {
  let snapshot: SkillStoreCatalogSnapshot = { skills: [], root: '', status: 'loading', settled: false, uninstalling: [] }
  const listeners = new Set<() => void>()
  let disposers: readonly (() => void)[] = []
  let epoch = 0
  const publish = (next: SkillStoreCatalogSnapshot): void => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const read = async (current: number): Promise<void> => {
    let result: RemoteResult<SkillStoreListResult>
    try {
      result = await deps.list()
    } catch (_error: unknown) {
      // Transport rejection has the same visible retry path as a Remote failure.
      if (current === epoch) publish({ ...snapshot, status: 'error' })
      return
    }
    if (current !== epoch) return
    publish(result.ok
      ? { ...snapshot, skills: result.value.skills, root: result.value.root, status: 'ready', settled: true }
      : { ...snapshot, status: 'error' })
  }
  const refresh = (): Promise<void> => {
    publish({ ...snapshot, status: 'loading' })
    return read(++epoch)
  }
  const invalidate = (): void => { void refresh() }
  const search = async (query: string): Promise<SkillStoreSearchOutcome> => {
    let result: RemoteResult<SkillStoreSearchResult>
    try {
      result = await deps.search(query)
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    return { items: result.value.items, source: result.value.source, fetchedAt: result.value.fetchedAt }
  }
  const detail = async (slug: string): Promise<SkillStoreDetailOutcome> => {
    let result: RemoteResult<SkillStoreDetailResult>
    try {
      result = await deps.detail(slug)
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    return { skill: result.value.skill, source: result.value.source, fetchedAt: result.value.fetchedAt }
  }
  const prepare = async (slug: string, version: string | null): Promise<SkillStorePrepareOutcome> => {
    let result: RemoteResult<SkillStorePrepareResult>
    try {
      result = await deps.prepare(slug, version)
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    const value = result.value
    if (!value.ok || value.report === undefined || value.reportToken === undefined) {
      return { failed: value.code ?? 'bad-response' }
    }
    return { report: value.report, reportToken: value.reportToken, slug: value.slug, version: value.version }
  }
  const install = async (slug: string, reportToken: string): Promise<SkillStoreInstallOutcome> => {
    let result: RemoteResult<SkillStoreInstallResult>
    try {
      result = await deps.install(slug, reportToken)
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    const value = result.value
    if (!value.ok || value.skill === undefined) return { failed: value.code ?? 'io-error' }
    await refresh()
    return { installed: value.skill }
  }
  const uninstall = async (slug: string): Promise<SkillStoreUninstallOutcome> => {
    if (snapshot.uninstalling.includes(slug)) return 'pending'
    publish({ ...snapshot, uninstalling: [...snapshot.uninstalling, slug] })
    let result: RemoteResult<SkillStoreUninstallResult>
    try {
      result = await deps.uninstall(slug)
    } catch (_error: unknown) {
      publish({ ...snapshot, uninstalling: snapshot.uninstalling.filter(value => value !== slug) })
      return 'failed'
    }
    publish({ ...snapshot, uninstalling: snapshot.uninstalling.filter(value => value !== slug) })
    const removed = result.ok && result.value.removed
    if (removed) await refresh()
    return removed ? 'removed' : 'failed'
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
            snapshot = { ...snapshot, uninstalling: [] }
          }
        },
      },
    },
    onSearch: search,
    onDetail: detail,
    onPrepare: prepare,
    onInstall: install,
    onUninstall: uninstall,
    onRetry: refresh,
  }
}
