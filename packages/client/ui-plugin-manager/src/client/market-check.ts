/**
 * Market update checks for the Plugins page: the configured plugin-market
 * indexes are read once per check and compared against the installed bundles
 * by package name. The Host computes each listing's installation status, so
 * the client never compares versions itself; a listing the Host marks
 * `update-available` offers its default version's install arguments to the
 * page's install dialog. Without the market Remote, without index sources, or
 * after a failed read, the state says which gap applies instead of guessing.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ClientRemote, MarketListingEntry, MarketListingVersion } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

/** The market Remote namespace, absent when the Client assembly does not mount it. */
type MarketRemote = ClientRemote['pluginMarket'] | undefined

/** The install arguments of one listed version. */
export type MarketInstall = MarketListingVersion['install']

/** One package's market comparison: an offered update, no update, or no listing. */
export type MarketPackageCheck =
  | { readonly status: 'update-available'; readonly marketVersion: string; readonly install: MarketInstall }
  | { readonly status: 'current'; readonly marketVersion: string | undefined }
  | { readonly status: 'not-listed' }

/**
 * The market check state: `idle` until the first check, `checking` while one runs, `ready` with the settled
 * comparisons, and `unavailable`, `no-index`, or `error` for the gap that stopped the last check. Earlier results
 * are kept while a new check runs or fails.
 */
export interface MarketCheckState {
  readonly phase: 'idle' | 'checking' | 'ready' | 'unavailable' | 'no-index' | 'error'
  /** The Host's or transport's words of a failed read, shown verbatim; null when the failure names none. */
  readonly reason: string | null
  readonly results: Readonly<Record<string, MarketPackageCheck>>
  readonly checkedAt: number | null
}

/** The market-check share the page's slot registration injects beside the manager face. */
export interface MarketCheckFace {
  hooks: {
    /** Market comparisons, bound by the renderer as useMarketCheck. */
    marketCheck: SnapshotStore<MarketCheckState>
  }
  /** Compare a package against the market once; a package already compared or being checked is left as it is. */
  ensureMarketUpdate: (packageName: string) => void
  /** Compare a package against the market again, fetching the indexes afresh. */
  checkMarketUpdate: (packageName: string) => void
  /** Compare every named package against the market, fetching the indexes afresh. */
  checkMarketAll: (packageNames: readonly string[]) => void
}

/** Largest page the Host's `pluginMarket.search` accepts. */
const MAX_PAGE = 100

/** Most pages read from one index, bounding a check over an unexpectedly large catalog. */
const MAX_PAGES = 20

/** The initial state: nothing checked yet. */
const IDLE: MarketCheckState = { phase: 'idle', reason: null, results: {}, checkedAt: null }

/**
 * The comparison one listing answers for its package: the Host's `update-available` status offers the default
 * version's install arguments, every other status reports no update, and an absent listing reports none found.
 * @param entry - the listing the indexes hold for the package, undefined when none lists it.
 * @returns the package's market comparison.
 */
export function marketCheckOf(entry: MarketListingEntry | undefined): MarketPackageCheck {
  if (entry === undefined) return { status: 'not-listed' }
  const marketVersion = entry.defaultVersion ?? entry.versions[0]?.version
  if (entry.installation.status !== 'update-available') return { status: 'current', marketVersion }
  const version = entry.versions.find(candidate => candidate.version === entry.defaultVersion) ?? entry.versions[0]
  if (version === undefined) return { status: 'current', marketVersion }
  return { status: 'update-available', marketVersion: version.version, install: version.install }
}

/** One catalog read's outcome: settled entries, a gap, or a document replaced mid-read. */
type CatalogOutcome =
  | { readonly kind: 'stale' }
  | { readonly kind: 'no-index' }
  | { readonly kind: 'error'; readonly reason: string | null }
  | { readonly kind: 'changed' }
  | { readonly kind: 'ready'; readonly entries: Map<string, MarketListingEntry> }

/** Reads the market indexes and publishes per-package update comparisons to the page. */
export class MarketCheckController {
  private readonly store: SnapshotStore<MarketCheckState> = createSnapshotStore<MarketCheckState>(IDLE)
  /** Packages a check must answer for; names added while a check runs join its settlement. */
  private readonly requested = new Set<string>()
  /** The indexes' listings by package name, kept between checks until a recheck fetches them afresh. */
  private catalog: Map<string, MarketListingEntry> | null = null
  private sequence = 0
  private disposed = false

  /**
   * @param ctx - the page plugin's context, whose optional `remote.pluginMarket` namespace answers.
   */
  constructor(private readonly ctx: ClientContext) {}

  /**
   * Read the market check state.
   * @returns the current sync snapshot (stable reference until the next change).
   */
  getSnapshot(): MarketCheckState {
    return this.store.getSnapshot()
  }

  /**
   * Compare a package unless it was already compared or a check is running; a name added during a running check
   * joins that check's settlement.
   * @param name - the package's npm name.
   */
  ensure(name: string): void {
    if (this.state().results[name] !== undefined) return
    this.requested.add(name)
    const { phase } = this.state()
    if (phase === 'checking' || phase === 'unavailable' || phase === 'no-index' || phase === 'error') return
    void this.run(false)
  }

  /**
   * Compare a package again, fetching the index documents afresh.
   * @param name - the package's npm name.
   */
  check(name: string): void {
    this.requested.add(name)
    void this.run(true)
  }

  /**
   * Compare every named package, fetching the index documents afresh.
   * @param names - the packages' npm names.
   */
  checkAll(names: readonly string[]): void {
    for (const name of names) this.requested.add(name)
    void this.run(true)
  }

  /** Stop publishing late settlements. */
  dispose(): void {
    this.disposed = true
    this.sequence += 1
  }

  /**
   * Build the market-check share the page's slot registration injects.
   * @returns the snapshot source and the check actions.
   */
  inject(): MarketCheckFace {
    return {
      hooks: { marketCheck: this.store },
      ensureMarketUpdate: (name) => { this.ensure(name) },
      checkMarketUpdate: (name) => { this.check(name) },
      checkMarketAll: (names) => { this.checkAll(names) },
    }
  }

  private state(): MarketCheckState {
    return this.store.getSnapshot()
  }

  private patch(next: Partial<MarketCheckState>): void {
    this.store.set({ ...this.state(), ...next })
  }

  /** The market namespace, undefined when the Client assembly does not mount it. */
  private market(): MarketRemote {
    // The string seat reads `any`; the namespace is optional at runtime although the generated face declares it.
    return this.ctx.get('remote.pluginMarket') as MarketRemote
  }

  private async run(refresh: boolean): Promise<void> {
    const read = ++this.sequence
    const current = (): boolean => !this.disposed && this.sequence === read
    this.patch({ phase: 'checking', reason: null })
    const remote = this.market()
    if (remote === undefined) {
      this.patch({ phase: 'unavailable' })
      return
    }
    if (this.catalog === null || refresh) {
      let restarted = false
      for (;;) {
        const outcome = await this.readCatalog(remote, current, refresh && !restarted)
        if (!current()) return
        if (outcome.kind === 'stale') return
        if (outcome.kind === 'no-index') {
          this.patch({ phase: 'no-index' })
          return
        }
        if (outcome.kind === 'error') {
          this.patch({ phase: 'error', reason: outcome.reason })
          return
        }
        if (outcome.kind === 'changed') {
          // A document replaced mid-read restarts the whole catalog once; a second replacement fails the check.
          if (restarted) {
            this.patch({ phase: 'error', reason: null })
            return
          }
          restarted = true
          continue
        }
        this.catalog = outcome.entries
        break
      }
    }
    const results = { ...this.state().results }
    for (const name of this.requested) results[name] = marketCheckOf(this.catalog.get(name))
    this.patch({ phase: 'ready', results, checkedAt: Date.now(), reason: null })
  }

  /** Read every configured index in pages, the first listing of a package winning across indexes. */
  private async readCatalog(remote: NonNullable<MarketRemote>, current: () => boolean, refresh: boolean): Promise<CatalogOutcome> {
    const indexes = await remote.listIndexes()
    if (!current()) return { kind: 'stale' }
    if (!indexes.ok) return { kind: 'error', reason: indexes.error.message }
    if (indexes.value.length === 0) return { kind: 'no-index' }
    const entries = new Map<string, MarketListingEntry>()
    for (const index of indexes.value) {
      let offset = 0
      let fetchedAt: number | undefined
      let pages = 0
      for (;;) {
        const answer = await remote.search(index.url, {
          sort: { kind: 'index' }, offset, limit: MAX_PAGE,
          ...fetchedAt === undefined ? {} : { fetchedAt },
          ...refresh && fetchedAt === undefined ? { refresh: true } : {},
        })
        if (!current()) return { kind: 'stale' }
        if (!answer.ok) return { kind: 'error', reason: answer.error.message }
        if (fetchedAt !== undefined && answer.value.fetchedAt !== fetchedAt) return { kind: 'changed' }
        for (const entry of answer.value.entries) {
          if (!entries.has(entry.name)) entries.set(entry.name, entry)
        }
        fetchedAt = answer.value.fetchedAt
        pages += 1
        if (answer.value.nextOffset === null || pages >= MAX_PAGES) break
        offset = answer.value.nextOffset
      }
    }
    return { kind: 'ready', entries }
  }
}
