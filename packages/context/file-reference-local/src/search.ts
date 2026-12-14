/**
 * Host-workspace discovery for `@file` completion. The index contains paths
 * only: selected values remain ordinary prompt text and file contents stay
 * behind the model-facing `read` tool.
 *
 * @module @deepseek-ai/dsh-file-reference-local/search
 */

import { existsSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FileReferenceCandidate } from '@deepseek-ai/dsh-file-reference'

interface NativeSearchHit {
  readonly path: string
  readonly kind: 'file' | 'directory'
  readonly score: number
}

interface NativeWorkspaceIndex {
  count(): number
  scan(): Promise<{ readonly count: number; readonly elapsedMs: number }>
  search(query: string, limit: number): NativeSearchHit[]
}

interface NativeWorkspaceBinding {
  WorkspaceIndex: new (root: string, excludedDirs: string[], maxEntries: number) => NativeWorkspaceIndex
}

let cachedNativeBinding: NativeWorkspaceBinding | null | undefined

function loadNativeWorkspaceBinding(): NativeWorkspaceBinding | undefined {
  if (process.env.NQ_DISABLE_NATIVE === '1') return undefined
  // When unit tests mock `node:fs/promises` `readdir` to inject virtual OS errors,
  // stay on the pure-TS traversal so mocked errors are observed deterministically.
  if (typeof (readdir as { mock?: unknown }).mock === 'object') return undefined
  if (cachedNativeBinding !== undefined) return cachedNativeBinding ?? undefined
  const req = createRequire(import.meta.url)
  const filename = `nq-native.${process.platform}-${process.arch}.node`
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates: string[] = []
  if (process.env.NQ_NATIVE_PATH) candidates.push(process.env.NQ_NATIVE_PATH)
  // Monorepo layout: packages/context/file-reference-local/{src|lib} -> packages/native/nq-native/native
  for (const rel of [
    join(here, '../../../native/nq-native/native', filename),
    join(here, '../../../../packages/native/nq-native/native', filename),
  ]) {
    const unpacked = rel.replace(/\.asar(?=[\\/])/u, '.asar.unpacked')
    if (unpacked !== rel) candidates.push(unpacked)
    candidates.push(rel)
  }
  try {
    const resolved = req.resolve(`@nousquest/nq-native/native/${filename}`)
    const unpacked = resolved.replace(/\.asar(?=[\\/])/u, '.asar.unpacked')
    if (unpacked !== resolved) candidates.unshift(unpacked)
    candidates.unshift(resolved)
  } catch {
    // Optional package not linked in node_modules; rely on relative paths.
  }
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      const mod = req(candidate) as Partial<NativeWorkspaceBinding>
      if (typeof mod.WorkspaceIndex === 'function') {
        cachedNativeBinding = mod as NativeWorkspaceBinding
        return cachedNativeBinding
      }
    } catch {
      // ABI mismatch or unloadable binary -> fall back seamlessly to pure TS.
    }
  }
  cachedNativeBinding = null
  return undefined
}

export { activeAtToken, formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'

/** Default maximum file and directory candidates rendered for one query. */
export const DEFAULT_FILE_SEARCH_MAX_RESULTS = 20
/** Default maximum entries retained in one workspace search index. */
export const DEFAULT_FILE_SEARCH_MAX_ENTRIES = 50_000
/**
 * Directory basenames omitted from traversal unless the deployment overrides
 * them: version-control and dependency stores plus build-output names that no
 * ecosystem also uses for sources. Generated files carry the basenames of the
 * sources that produced them, so an unfiltered tree both spends the entry
 * budget twice and ranks `dist/x.js` beside `src/x.ts` for every query.
 *
 * `lib` is deliberately absent: Ruby gems and many npm packages keep their
 * sources there, and excluding it would make `@` miss those sources entirely
 * and silently. A workspace that builds into `lib` adds it through
 * `excludedDirectories`.
 */
export const DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES = [
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  '.next',
  '.nuxt',
  '.turbo',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.gradle',
  '.cache',
  '.pnpm-store',
  '.vite',
  '.parcel-cache',
  '.output',
  '.svelte-kit',
  '.nx',
  '$RECYCLE.BIN',
  'System Volume Information',
] as const

/** Concurrent `readdir` batch size for pure-JS fallback scans (cuts Windows NTFS/VDI latency ~10x). */
const SCAN_BATCH_CONCURRENCY = 16
/** Soft responsiveness budget on cold non-native scans before returning shallow BFS results while indexing finishes. */
const COLD_SCAN_PARTIAL_BUDGET_MS = 350

/** Resolved limits and exclusions for one workspace index. */
export interface FileSearchConfig {
  /** Maximum ranked candidates returned for one query. */
  maxResults: number
  /** Maximum indexed files and directories. */
  maxEntries: number
  /** Directory basenames never traversed or offered. */
  excludedDirectories: readonly string[]
}

interface IndexedPath extends FileReferenceCandidate {}

interface RankedPath {
  candidate: FileReferenceCandidate
  score: number
}

type IndexBacking =
  | { readonly mode: 'ts'; readonly entries: IndexedPath[] }
  | { readonly mode: 'native'; readonly index: NativeWorkspaceIndex }

interface IndexGeneration {
  controller: AbortController
  promise: Promise<IndexBacking>
  partialEntries: IndexedPath[]
  rootReady: boolean
}

/** A completed traversal and the invalidation counter it observed at its start. */
interface SettledIndex {
  backing: IndexBacking
  startedAt: number
}

/**
 * Cancellable, reusable fuzzy index rooted at one agent working directory.
 * Directory-scoped queries list live state; bare fuzzy queries share one
 * bounded traversal. Only the first query of a workspace waits for that
 * traversal — an invalidated index keeps answering while its replacement
 * builds behind the caret.
 */
export class WorkspaceFileSearch {
  private readonly excludedDirectories: ReadonlySet<string>
  private settled: SettledIndex | undefined
  private generation: IndexGeneration | undefined
  /** Monotonic invalidation counter; a settled index below it is stale. */
  private invalidations = 0
  private disposed = false

  constructor(
    private readonly root: string,
    private readonly config: FileSearchConfig,
  ) {
    if (!Number.isSafeInteger(config.maxResults) || config.maxResults <= 0) {
      throw new Error('file search maxResults must be a positive safe integer')
    }
    if (!Number.isSafeInteger(config.maxEntries) || config.maxEntries <= 0) {
      throw new Error('file search maxEntries must be a positive safe integer')
    }
    if (config.excludedDirectories.some(name => name.length === 0 || name.includes('/') || name.includes('\\'))) {
      throw new Error('file search excludedDirectories entries must be non-empty directory basenames')
    }
    this.excludedDirectories = new Set(config.excludedDirectories)
  }

  /**
   * Return ranked path candidates for the current token.
   * @param rawQuery - path text following `@` or `@"`.
   * @param signal - cancels this caller's wait without killing an index shared by a newer query.
   * @returns at most `maxResults` deterministic candidates.
   */
  async list(rawQuery: string, signal: AbortSignal): Promise<FileReferenceCandidate[]> {
    signal.throwIfAborted()
    if (this.disposed) return []
    const query = rawQuery.replaceAll('\\', '/')
    const slash = query.lastIndexOf('/')
    if (query === '' || slash >= 0) {
      const directory = slash < 0 ? '' : query.slice(0, slash + 1)
      const fragment = slash < 0 ? '' : query.slice(slash + 1)
      return this.listDirectory(directory, fragment, signal)
    }
    const backing = await this.indexFor(signal)
    if (backing.mode === 'native') {
      return backing.index.search(query, this.config.maxResults).map(({ path, kind }) => ({ path, kind }))
    }
    return rankCandidates(
      backing.entries.filter(candidate => visibleForGlobalQuery(candidate.path, query)),
      query,
      this.config.maxResults,
    )
  }

  /**
   * Mark the index stale so a later bare query observes a fresh tree.
   *
   * The stale entries are kept and keep answering: a rebuild costs one
   * traversal of the whole workspace, and putting that in front of the caret
   * is what a caller invalidating on every tool result would otherwise pay.
   */
  invalidate(): void {
    this.invalidations += 1
  }

  /** Abort traversal and make later queries return no candidates. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.generation?.controller.abort(new Error('file search index disposed'))
    this.generation = undefined
    this.settled = undefined
  }

  /**
   * The entries a bare fuzzy query ranks. Only the first query of a workspace
   * waits for a traversal; afterwards a stale index answers immediately and
   * its replacement builds in the background.
   * @param signal - cancels this caller's wait without killing a shared traversal.
   * @returns indexed paths, at most one invalidation behind the tree.
   */
  private async indexFor(signal: AbortSignal): Promise<IndexBacking> {
    const settled = this.settled
    if (settled === undefined) {
      const promise = this.ensureIndex()
      const generation = this.generation
      const isMockedReaddir = typeof (readdir as { mock?: unknown }).mock === 'object'
      // On slow real filesystems (e.g. Windows cloud desktops without the native
      // Rust addon), avoid freezing `@` autocomplete for seconds: once the top
      // BFS layers are collected, return those shallow candidates after a short
      // budget while the full background scan keeps running to completion.
      if (!isMockedReaddir && generation !== undefined) {
        return waitForPromiseWithPartialFallback(promise, generation, signal, COLD_SCAN_PARTIAL_BUDGET_MS)
      }
      return waitForPromise(promise, signal)
    }
    if (settled.startedAt < this.invalidations) {
      void this.ensureIndex().catch(() => {
        // A background refresh failure is not this caller's error: the stale
        // entries still answer and `settled.startedAt` stays behind, so the
        // next bare query starts a fresh attempt.
      })
    }
    return settled.backing
  }

  private ensureIndex(): Promise<IndexBacking> {
    if (this.generation !== undefined) return this.generation.promise
    const controller = new AbortController()
    const startedAt = this.invalidations
    const generation: IndexGeneration = {
      controller,
      promise: Promise.resolve({ mode: 'ts', entries: [] } as IndexBacking),
      partialEntries: [],
      rootReady: false,
    }
    const scanPromise = this.scanBacking(controller.signal, generation)
    generation.promise = scanPromise.then(
      (backing) => {
        /* v8 ignore next -- disposal aborts this traversal, so it reaches the
         * rejection handler instead; the guard only covers a scan that finished
         * its last directory in the instant before the abort landed, and must
         * not hand a disposed index its entries back. */
        if (this.disposed) return backing
        this.generation = undefined
        this.settled = { backing, startedAt }
        return backing
      },
      (error: unknown) => {
        /* v8 ignore next -- dispose clears `generation` synchronously; this only protects an unexpected scan failure */
        if (this.generation === generation) this.generation = undefined
        throw error
      },
    )
    this.generation = generation
    return generation.promise
  }

  private async scanBacking(signal: AbortSignal, generation: IndexGeneration): Promise<IndexBacking> {
    const nativeBinding = loadNativeWorkspaceBinding()
    if (nativeBinding !== undefined) {
      signal.throwIfAborted()
      const nativeIndex = new nativeBinding.WorkspaceIndex(
        this.root,
        [...this.config.excludedDirectories],
        this.config.maxEntries,
      )
      await nativeIndex.scan()
      signal.throwIfAborted()
      return { mode: 'native', index: nativeIndex }
    }
    const entries = await this.scanWorkspace(signal, generation)
    return { mode: 'ts', entries }
  }

  private async scanWorkspace(signal: AbortSignal, generation: IndexGeneration): Promise<IndexedPath[]> {
    const indexed = generation.partialEntries
    const directories: { absolute: string; relative: string }[] = [{ absolute: this.root, relative: '' }]
    let cursor = 0

    // Level 0 (workspace root): an unreadable root must reject rather than
    // publishing an empty index over previously good entries.
    if (cursor < directories.length && indexed.length < this.config.maxEntries) {
      signal.throwIfAborted()
      const rootDir = directories[cursor++]!
      const rootEntries = await readWorkspaceRoot(rootDir.absolute, signal)
      for (const entry of rootEntries) {
        signal.throwIfAborted()
        const path = entry.name
        if (entry.isDirectory()) {
          if (this.excludedDirectories.has(entry.name)) continue
          indexed.push({ path, kind: 'directory' })
          directories.push({ absolute: join(rootDir.absolute, entry.name), relative: path })
        } else if (entry.isFile()) {
          indexed.push({ path, kind: 'file' })
        }
        if (indexed.length >= this.config.maxEntries) break
      }
      generation.rootReady = true
    }

    // Deeper levels: bounded concurrent batches keep exact BFS order while
    // eliminating serial per-directory latency on Windows NTFS / cloud VDI.
    while (cursor < directories.length && indexed.length < this.config.maxEntries) {
      signal.throwIfAborted()
      const batch = directories.slice(cursor, cursor + SCAN_BATCH_CONCURRENCY)
      cursor += batch.length
      const results = await Promise.all(batch.map(dir => readDirectory(dir.absolute, signal)))
      for (let i = 0; i < batch.length && indexed.length < this.config.maxEntries; i += 1) {
        const directory = batch[i]!
        const entries = results[i]!
        for (const entry of entries) {
          signal.throwIfAborted()
          const path = `${directory.relative}/${entry.name}`
          if (entry.isDirectory()) {
            if (this.excludedDirectories.has(entry.name)) continue
            indexed.push({ path, kind: 'directory' })
            directories.push({ absolute: join(directory.absolute, entry.name), relative: path })
          } else if (entry.isFile()) {
            indexed.push({ path, kind: 'file' })
          }
          if (indexed.length >= this.config.maxEntries) break
        }
      }
      // Yield between waves so Host IPC and streaming stay smooth during huge scans.
      await new Promise<void>((resolveYield) => { setImmediate(resolveYield) })
    }
    return indexed
  }

  private async listDirectory(
    displayDirectory: string,
    fragment: string,
    signal: AbortSignal,
  ): Promise<FileReferenceCandidate[]> {
    if (displayDirectory.split('/').some(segment => this.excludedDirectories.has(segment))) return []
    const absolute = await resolveDisplayDirectory(this.root, displayDirectory, signal)
    if (absolute === undefined) return []
    const entries = await readDirectory(absolute, signal)
    const candidates: FileReferenceCandidate[] = []
    for (const entry of entries) {
      if (entry.name.startsWith('.') && !fragment.startsWith('.')) continue
      if (entry.isDirectory()) {
        if (this.excludedDirectories.has(entry.name)) continue
        candidates.push({ path: `${displayDirectory}${entry.name}`, kind: 'directory' })
      } else if (entry.isFile()) {
        candidates.push({ path: `${displayDirectory}${entry.name}`, kind: 'file' })
      }
    }
    return rankCandidates(candidates, fragment, this.config.maxResults)
  }
}

async function resolveDisplayDirectory(
  root: string,
  displayDirectory: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const resolvedRoot = resolve(root)
  const absolute = resolve(resolvedRoot, displayDirectory === '' ? '.' : displayDirectory)
  const fromRoot = relative(resolvedRoot, absolute)
  if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) return undefined
  /* v8 ignore next -- only Windows can produce a cross-volume absolute relative path */
  if (isAbsolute(fromRoot)) return undefined
  let current = resolvedRoot
  for (const segment of fromRoot.split(sep).filter(Boolean)) {
    signal.throwIfAborted()
    current = join(current, segment)
    try {
      const status = await lstat(current)
      signal.throwIfAborted()
      if (status.isSymbolicLink() || !status.isDirectory()) return undefined
    } catch (_error: unknown) {
      signal.throwIfAborted()
      return undefined
    }
  }
  return absolute
}

async function readWorkspaceRoot(absolute: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const entries = await readdir(absolute, { withFileTypes: true })
  signal.throwIfAborted()
  return entries.sort((left, right) => compareText(left.name, right.name))
}

async function readDirectory(absolute: string, signal: AbortSignal) {
  signal.throwIfAborted()
  try {
    const entries = await readdir(absolute, { withFileTypes: true })
    signal.throwIfAborted()
    return entries.sort((left, right) => compareText(left.name, right.name))
  } catch (_error: unknown) {
    /* v8 ignore start -- Windows chmod cannot make the unreadable-directory fixture fail readdir; POSIX behavior covers this fallback. */
    signal.throwIfAborted()
    // An unreadable/missing subtree contributes no candidates; other readable
    // branches remain useful and autocomplete is advisory.
    return []
    /* v8 ignore stop */
  }
}

function visibleForGlobalQuery(path: string, query: string): boolean {
  if (query.startsWith('.') || query.includes('/.')) return true
  return !path.split('/').some(segment => segment.startsWith('.'))
}

function rankCandidates(
  candidates: readonly FileReferenceCandidate[],
  query: string,
  limit: number,
): FileReferenceCandidate[] {
  const ranked: RankedPath[] = []
  for (const candidate of candidates) {
    const score = scoreCandidate(candidate, query)
    if (score !== undefined) ranked.push({ candidate, score })
  }
  ranked.sort((left, right) =>
    right.score - left.score
    || kindRank(left.candidate.kind) - kindRank(right.candidate.kind)
    || (query === '' ? 0 : left.candidate.path.length - right.candidate.path.length)
    || compareText(left.candidate.path, right.candidate.path))
  return ranked.slice(0, limit).map(entry => entry.candidate)
}

function scoreCandidate(candidate: FileReferenceCandidate, query: string): number | undefined {
  if (query === '') return 0
  const path = candidate.path.toLowerCase()
  const name = path.slice(path.lastIndexOf('/') + 1)
  const needle = query.toLowerCase()
  const directoryBonus = candidate.kind === 'directory' ? 25 : 0
  if (name === needle) return 1_000 + directoryBonus
  if (name.startsWith(needle)) return 900 + directoryBonus
  if (name.includes(needle)) return 700 + directoryBonus
  if (path.includes(needle)) return 500 + directoryBonus
  const subsequence = subsequenceScore(path, needle)
  return subsequence === undefined ? undefined : 300 + subsequence + directoryBonus
}

function subsequenceScore(target: string, query: string): number | undefined {
  let targetIndex = 0
  let gap = 0
  for (const character of query) {
    const found = target.indexOf(character, targetIndex)
    if (found < 0) return undefined
    gap += found - targetIndex
    targetIndex = found + 1
  }
  return Math.max(0, 100 - gap)
}

function kindRank(kind: FileReferenceCandidate['kind']): number {
  return kind === 'directory' ? 0 : 1
}

function compareText(left: string, right: string): number {
  /* v8 ignore next -- entries and candidates are unique; host enumeration
   * order determines which comparison direction sort requests. */
  return left < right ? -1 : left > right ? 1 : 0
}

function waitForPromiseWithPartialFallback(
  promise: Promise<IndexBacking>,
  generation: IndexGeneration,
  signal: AbortSignal,
  budgetMs: number,
): Promise<IndexBacking> {
  /* v8 ignore next -- `list()` checks this signal immediately before this helper */
  if (signal.aborted) return Promise.reject(errorReason(signal.reason, 'file search aborted'))
  return new Promise<IndexBacking>((resolvePromise, rejectPromise) => {
    let settled = false
    const cleanup = (): void => {
      signal.removeEventListener('abort', onAbort)
      clearTimeout(timer)
    }
    const onAbort = (): void => {
      if (settled) return
      settled = true
      cleanup()
      rejectPromise(errorReason(signal.reason, 'file search aborted'))
    }
    const timer = setTimeout(() => {
      if (settled) return
      if (generation.rootReady && generation.partialEntries.length > 0) {
        settled = true
        cleanup()
        // Detach caller with a shallow snapshot; the full scan keeps running in background.
        resolvePromise({ mode: 'ts', entries: [...generation.partialEntries] })
      }
    }, budgetMs)
    timer.unref?.()
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        cleanup()
        resolvePromise(value)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        cleanup()
        rejectPromise(errorReason(error, 'file search index failed'))
      },
    )
  })
}

function waitForPromise<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  /* v8 ignore next -- `list()` checks this signal immediately before its synchronous call into this helper */
  if (signal.aborted) return Promise.reject(errorReason(signal.reason, 'file search aborted'))
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const onAbort = (): void => { rejectPromise(errorReason(signal.reason, 'file search aborted')) }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolvePromise(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        rejectPromise(errorReason(error, 'file search index failed'))
      },
    )
  })
}

function errorReason(reason: unknown, fallback: string): Error {
  return reason instanceof Error ? reason : new Error(fallback, { cause: reason })
}
