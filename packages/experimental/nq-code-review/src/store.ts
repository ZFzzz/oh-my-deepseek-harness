/**
 * Durable per-run storage under `resolveDshHome()/code-review/runs/<runId>/`.
 * Each directory keeps a small status meta file, the full JSON report, the
 * rendered Markdown report, and the frozen diff. Writes stage a temporary file
 * and rename it so a crashed write never replaces a complete artifact.
 * @module @deepseek-ai/dsh-nq-code-review/store
 */

import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, type Dirent } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { renderMarkdown } from './report.ts'
import type {
  CodeReviewFailure, CodeReviewReportFormat, CodeReviewRunPhase, CodeReviewRunState, ReviewReport, ReviewVerdict,
} from './types.ts'

/** Upper bound on retained run directories. */
export const MAX_RETAINED_RUNS = 20

/** Small status record stored beside each report. */
export interface StoredRunMeta {
  /** Run id minted at start. */
  readonly runId: string
  /** Canonical workspace directory under review. */
  readonly workspacePath: string
  /** Lifecycle state at write time. */
  readonly state: CodeReviewRunState
  /** Current phase while running. */
  readonly phase?: CodeReviewRunPhase
  /** Start instant, Unix milliseconds. */
  readonly startedAt: number
  /** Finish instant, Unix milliseconds, once settled. */
  readonly finishedAt?: number | undefined
  /** Verdict after a successful run. */
  readonly verdict?: ReviewVerdict
  /** Retained finding count after a successful run. */
  readonly findingCount?: number
  /** Whether the target moved while the run was in flight. */
  readonly stale?: boolean
  /** Typed failure after a failed run. */
  readonly failure?: CodeReviewFailure
  /** Report summary paragraph, when a report exists. */
  readonly summary?: string
  /** Backend label, when a report exists. */
  readonly backend?: string
  /** Model label reported by the backend, when known. */
  readonly model?: string
  /** Provider label reported by the backend, when known. */
  readonly provider?: string
}

/** One run's small status record loaded from disk; full reports stay lazy. */
export interface StoredRun {
  /** Small status record. */
  readonly meta: StoredRunMeta
}

const STATES: readonly CodeReviewRunState[] = ['running', 'succeeded', 'failed', 'cancelled']
const RUN_ID = /^[A-Za-z0-9-]+$/u

/** Narrow an unknown JSON value to a plain record. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Validate the small meta record loaded from disk. */
function isStoredRunMeta(value: unknown): value is StoredRunMeta {
  const record = asRecord(value)
  if (record === undefined) return false
  return typeof record['runId'] === 'string'
    && typeof record['workspacePath'] === 'string'
    && typeof record['state'] === 'string'
    && STATES.includes(record['state'] as CodeReviewRunState)
    && typeof record['startedAt'] === 'number'
}

/** Validate the minimal report identity needed to serve it as history. */
function isReviewReport(value: unknown): value is ReviewReport {
  const record = asRecord(value)
  if (record === undefined || record['schemaVersion'] !== 1) return false
  const target = asRecord(record['target'])
  if (target === undefined || typeof target['diffSha256'] !== 'string') return false
  return Array.isArray(record['findings']) && Array.isArray(record['checks']) && Array.isArray(record['gaps'])
}

/** Read one JSON file, returning undefined for a missing or corrupt file. */
function readJson(path: string): unknown {
  try {
    const text = readFileSync(path, 'utf8')
    const value: unknown = JSON.parse(text)
    return value
  } catch (_error: unknown) {
    // A missing or partially written file contributes no history entry.
    return undefined
  }
}

/** Write text through a sibling temporary file and rename. */
async function writeAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, content, 'utf8')
    await rename(temporary, path)
  } catch (error) {
    try {
      await unlink(temporary)
    } catch (_cleanup: unknown) {
      // The primary write failure is the reportable one.
    }
    throw error
  }
}

/** Durable run store rooted at one directory. */
export class RunStore {
  /** Directory containing one child per run. */
  readonly root: string

  /**
   * @param root - run-directory root; defaults to the harness home.
   */
  constructor(root: string = join(resolveDshHome(), 'code-review', 'runs')) {
    this.root = root
  }

  /**
   * Load retained runs newest-first, drop entries beyond the cap, and treat a
   * run left `running` by a previous process as cancelled.
   * @param limit - maximum retained directories.
   * @returns retained runs with reports when present.
   */
  loadSync(limit: number = MAX_RETAINED_RUNS): StoredRun[] {
    if (!existsSync(this.root)) return []
    let entries: Dirent[]
    try {
      entries = readdirSync(this.root, { withFileTypes: true })
    } catch (_error: unknown) {
      // An unreadable store contributes no history instead of blocking the plugin.
      return []
    }
    const runEntries = entries.filter(entry => entry.isDirectory() && RUN_ID.test(entry.name))
    const runs: StoredRun[] = []
    for (const entry of entries) {
      const meta = readJson(join(this.root, entry.name, 'meta.json'))
      if (!isStoredRunMeta(meta)) continue
      const reportPresent = existsSync(join(this.root, entry.name, 'report.json'))
      const metaState: StoredRunMeta = meta.state === 'running'
        ? { ...meta, state: 'cancelled', finishedAt: meta.finishedAt ?? Date.now() }
        : meta.state === 'succeeded' && !reportPresent
          ? { ...meta, state: 'failed', failure: { code: 'report-write-failed', message: 'The stored run has no report artifact.' } }
          : meta
      runs.push({ meta: metaState })
    }
    runs.sort((left, right) => right.meta.startedAt - left.meta.startedAt)
    const retained = runs.slice(0, limit)
    const keep = new Set(retained.map(run => run.meta.runId))
    for (const entry of runEntries) {
      if (keep.has(entry.name)) continue
      try {
        rmSync(join(this.root, entry.name), { recursive: true, force: true })
      } catch (_error: unknown) {
        // Retention is best-effort; an undeletable old run does not fail the new one.
      }
    }
    return retained
  }

  /**
   * Delete run directories outside the retained id set.
   * @param keepIds - run ids that remain retained.
   */
  pruneTo(keepIds: readonly string[]): void {
    if (!existsSync(this.root)) return
    const keep = new Set(keepIds)
    let entries: Dirent[]
    try {
      entries = readdirSync(this.root, { withFileTypes: true })
    } catch (_error: unknown) {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || keep.has(entry.name)) continue
      try {
        rmSync(join(this.root, entry.name), { recursive: true, force: true })
      } catch (_error: unknown) {
        // Retention is best-effort.
      }
    }
  }

  /**
   * Persist one run's meta and, when present, its full report and diff.
   * @param meta - small status record without the diff.
   * @param report - full report after a successful run.
   * @param diff - frozen diff text, when available.
   */
  async write(meta: StoredRunMeta, report: ReviewReport | undefined, diff?: string): Promise<void> {
    const directory = join(this.root, meta.runId)
    if (diff !== undefined) await writeAtomic(join(directory, 'diff.patch'), diff)
    if (report !== undefined) {
      await writeAtomic(join(directory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
      await writeAtomic(join(directory, 'report.md'), renderMarkdown(report))
    }
    // The meta file lands last: a directory without it is not loaded as history.
    await writeAtomic(join(directory, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`)
  }

  /**
   * Read one persisted report object synchronously for status rendering.
   * @param runId - run directory name.
   * @returns the full report, or undefined when it is absent or malformed.
   */
  readReportSync(runId: string): ReviewReport | undefined {
    if (!RUN_ID.test(runId)) return undefined
    const value = readJson(join(this.root, runId, 'report.json'))
    return isReviewReport(value) ? value : undefined
  }

  /**
   * Read one persisted report artifact.
   * @param runId - run directory name.
   * @param format - Markdown or JSON serialization.
   * @returns stored text, or undefined when the artifact is absent.
   */
  async readReport(runId: string, format: CodeReviewReportFormat): Promise<string | undefined> {
    if (!RUN_ID.test(runId)) return undefined
    const path = join(this.root, runId, format === 'markdown' ? 'report.md' : 'report.json')
    try {
      return await readFile(path, 'utf8')
    } catch (_error: unknown) {
      // A missing report is reported through the caller's typed not-found path.
      return undefined
    }
  }
}
