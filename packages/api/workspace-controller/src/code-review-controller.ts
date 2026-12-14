/** Host Remote owner for read-only Git comparisons. */
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { diffStat, fileDiff, listBranches } from './code-review.ts'
import type {
  ReviewBranches,
  ReviewDiffRequest,
  ReviewDiffStat,
  ReviewFileDiff,
  ReviewFileDiffRequest,
  ReviewListItem,
  ReviewRecordMeta,
  ReviewReport,
  WorkspaceId,
} from './types.ts'

async function readDirSafe(folder: string, signal: AbortSignal) {
  signal.throwIfAborted()
  return readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
}

/**
 * Locate the newest rendered HTML report under a code-review artifact root,
 * including `render_report.py`'s default nested `review-reports/review-<ts>/report.html`.
 */
export async function findReviewReportHtml(directory: string, signal: AbortSignal): Promise<string | null> {
  const candidates: string[] = []
  const reportsDir = join(directory, 'review-reports')
  for (const folder of [directory, reportsDir]) {
    const entries = await readDirSafe(folder, signal)
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.html')) {
        candidates.push(join(folder, entry.name))
      } else if (folder === reportsDir && entry.isDirectory()) {
        const nested = await readDirSafe(join(folder, entry.name), signal)
        for (const child of nested) {
          if (child.isFile() && child.name.endsWith('.html')) {
            candidates.push(join(folder, entry.name, child.name))
          }
        }
      }
    }
  }
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0] ?? null
  let newest = candidates[0]!
  let newestMtime = -1
  for (const file of candidates) {
    signal.throwIfAborted()
    const info = await stat(file).catch(() => undefined)
    const mtime = info?.mtimeMs ?? 0
    if (mtime >= newestMtime) {
      newestMtime = mtime
      newest = file
    }
  }
  return newest
}

/** Exposes branch and diff preview reads for registered workspaces. */
export class CodeReviewController extends TypertRemoteService {
  static inject = ['typert', 'workspaceRegistry']

  /** @param ctx - Host context providing the workspace registry. */
  constructor(ctx: Context) {
    super(ctx, 'codeReviewController', { namespace: 'codeReview' })
  }

  /** Read local Git branch choices for one registered workspace. */
  @Remote('listBranches')
  listBranches(workspaceId: WorkspaceId, signal: AbortSignal): Promise<ReviewBranches> {
    return listBranches(this.reviewPath(workspaceId), signal)
  }

  /** Preview a read-only Git comparison using immutable commit IDs. */
  @Remote('diffStat')
  diffStat(workspaceId: WorkspaceId, request: ReviewDiffRequest, signal: AbortSignal): Promise<ReviewDiffStat> {
    return diffStat(this.reviewPath(workspaceId), request, signal)
  }

  /** Read the unified diff patch of one file between two immutable commits. */
  @Remote('fileDiff')
  fileDiff(workspaceId: WorkspaceId, request: ReviewFileDiffRequest, signal: AbortSignal): Promise<ReviewFileDiff> {
    return fileDiff(this.reviewPath(workspaceId), request, signal)
  }

  /** Locate an HTML result under a single timestamped report directory. */
  @Remote('report')
  async report(stamp: string, signal: AbortSignal): Promise<ReviewReport> {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[0-9a-f-]{36})?$/.test(stamp)) {
      throw new RemoteError('gateway/bad-request', 'Invalid code review timestamp.', {})
    }
    const directory = join(await this.reviewRoot(), stamp)
    return { directory, html: await findReviewReportHtml(directory, signal) }
  }

  /** Persist lightweight metadata for a started code review inside its artifact directory. */
  @Remote('saveMeta')
  async saveMeta(meta: ReviewRecordMeta, signal: AbortSignal): Promise<{ saved: true }> {
    signal.throwIfAborted()
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[0-9a-f-]{36})?$/.test(meta.stamp)) {
      throw new RemoteError('gateway/bad-request', 'Invalid code review timestamp.', {})
    }
    const directory = join(await this.reviewRoot(), meta.stamp)
    await writeFile(join(directory, 'review-meta.json'), JSON.stringify(meta, null, 2), { encoding: 'utf8', mode: 0o600 })
    return { saved: true }
  }

  /** List persisted code reviews (in-progress and completed) from `~/.nqh/code-review/`. */
  @Remote('listReviews')
  async listReviews(signal: AbortSignal): Promise<readonly ReviewListItem[]> {
    const root = await this.reviewRoot()
    const entries = await readDirSafe(root, signal)
    const dirs = entries
      .filter(entry => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T/.test(entry.name))
      .sort((a, b) => b.name.localeCompare(a.name))
      .slice(0, 100)

    const items: ReviewListItem[] = []
    for (const entry of dirs) {
      signal.throwIfAborted()
      const directory = join(root, entry.name)
      const [html, metaRaw, dirStat] = await Promise.all([
        findReviewReportHtml(directory, signal),
        readFile(join(directory, 'review-meta.json'), 'utf8').catch(() => null),
        stat(directory).catch(() => undefined),
      ])
      let parsed: Partial<ReviewRecordMeta> = {}
      if (metaRaw) {
        try { parsed = JSON.parse(metaRaw) as Partial<ReviewRecordMeta> } catch { /* ignore */ }
      }
      items.push({
        stamp: entry.name,
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        ...(parsed.workspaceName ? { workspaceName: parsed.workspaceName } : {}),
        ...(parsed.workspacePath ? { workspacePath: parsed.workspacePath } : {}),
        ...(parsed.baseRef ? { baseRef: parsed.baseRef } : {}),
        ...(parsed.headRef ? { headRef: parsed.headRef } : {}),
        ...(parsed.baseSha ? { baseSha: parsed.baseSha } : {}),
        ...(parsed.headSha ? { headSha: parsed.headSha } : {}),
        ...(parsed.model ? { model: parsed.model } : {}),
        ...(typeof parsed.fileCount === 'number' ? { fileCount: parsed.fileCount } : {}),
        ...(typeof parsed.insertions === 'number' ? { insertions: parsed.insertions } : {}),
        ...(typeof parsed.deletions === 'number' ? { deletions: parsed.deletions } : {}),
        ...(parsed.focus ? { focus: parsed.focus } : {}),
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Math.round(dirStat?.birthtimeMs || dirStat?.mtimeMs || Date.now()),
        directory,
        html,
      })
    }
    return items
  }

  private async reviewRoot(): Promise<string> {
    const envHome = process.env.NQH_HOME?.trim() || process.env.DSH_HOME?.trim()
    const baseHome = envHome ? resolve(envHome) : join(await realpath(homedir()), '.nqh')
    const resolvedHome = await realpath(baseHome).catch(() => baseHome)
    return join(resolvedHome, 'code-review')
  }

  private reviewPath(workspaceId: WorkspaceId): string {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      throw new RemoteError('workspace/not-found', 'The selected workspace was not found.', { workspaceId })
    }
    return workspace.path
  }

}
