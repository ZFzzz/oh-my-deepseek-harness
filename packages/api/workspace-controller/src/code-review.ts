/** Read-only branch and diff discovery for local code review. */
import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import type {
  ReviewBranches,
  ReviewDiffFile,
  ReviewDiffRequest,
  ReviewDiffStat,
  ReviewFileDiff,
  ReviewFileDiffRequest,
} from './types.ts'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const COMMIT_SHA_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u
const MAX_FILE_DIFF_CHARS = 260_000

async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
  if (!isAbsolute(cwd)) throw new Error('Code review requires an absolute workspace path.')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  const { stdout } = await execute('git', [
    '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'diff.relative=false', ...args,
  ], {
    cwd, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024, timeout: 15_000, signal,
  })
  return stdout
}

function parseNameStatusZ(raw: string): Map<string, { status: ReviewDiffFile['status']; oldPath?: string }> {
  const map = new Map<string, { status: ReviewDiffFile['status']; oldPath?: string }>()
  if (!raw) return map
  const parts = raw.split('\0')
  for (let i = 0; i < parts.length; ) {
    const code = parts[i++] ?? ''
    if (!code) break
    const letter = code[0]?.toUpperCase()
    const status: ReviewDiffFile['status'] =
      letter === 'A' || letter === 'M' || letter === 'D' || letter === 'R' || letter === 'C' || letter === 'T'
        ? letter
        : 'M'
    if (status === 'R' || status === 'C') {
      const oldPath = parts[i++] ?? ''
      const newPath = parts[i++] ?? ''
      if (newPath) map.set(newPath, { status, ...(oldPath ? { oldPath } : {}) })
    } else {
      const filePath = parts[i++] ?? ''
      if (filePath) map.set(filePath, { status })
    }
  }
  return map
}

function parseNumstatZ(
  raw: string,
  statusMap: ReadonlyMap<string, { status: ReviewDiffFile['status']; oldPath?: string }>,
): ReviewDiffFile[] {
  if (!raw) return []
  const files: ReviewDiffFile[] = []
  const parts = raw.split('\0')
  for (let i = 0; i < parts.length; ) {
    const entry = parts[i++] ?? ''
    if (!entry) break
    const tab1 = entry.indexOf('\t')
    const tab2 = tab1 >= 0 ? entry.indexOf('\t', tab1 + 1) : -1
    if (tab1 < 0 || tab2 < 0) continue
    const addRaw = entry.slice(0, tab1)
    const delRaw = entry.slice(tab1 + 1, tab2)
    let filePath = entry.slice(tab2 + 1)
    let oldPath: string | undefined
    if (filePath === '') {
      // Rename/copy under `git diff --numstat -z`: empty third field followed by oldPath\0newPath\0.
      oldPath = parts[i++] ?? ''
      filePath = parts[i++] ?? ''
    }
    if (!filePath) continue
    const binary = addRaw === '-' || delRaw === '-'
    const meta = statusMap.get(filePath)
    const resolvedOld = meta?.oldPath ?? oldPath
    files.push({
      path: filePath,
      ...(resolvedOld && resolvedOld !== filePath ? { oldPath: resolvedOld } : {}),
      status: meta?.status ?? 'M',
      additions: binary ? null : Number(addRaw),
      deletions: binary ? null : Number(delRaw),
      binary,
    })
  }
  return files
}

/** Read branches and pick a base strictly from local repository refs. */
export async function listBranches(cwd: string, signal?: AbortSignal): Promise<ReviewBranches> {
  const refs = (await git(cwd, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], signal))
    .trim().split('\n').filter(ref => ref !== '' && !ref.endsWith('/HEAD'))
  const current = (await git(cwd, ['rev-parse', '--symbolic-full-name', 'HEAD'], signal)).trim()
  const remoteHead = await git(cwd, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], signal)
    .then(result => result.trim(), () => '')
  signal?.throwIfAborted()
  const automaticBase = [remoteHead, 'refs/remotes/origin/main', 'refs/heads/main', 'refs/remotes/origin/master', 'refs/heads/master']
    .find(ref => ref !== current && refs.includes(ref)) ?? null
  return { current: refs.includes(current) ? current : null, automaticBase, branches: refs }
}

/** Resolve selectable refs to immutable commits before previewing their full two-dot diff. */
export async function diffStat(cwd: string, request: ReviewDiffRequest, signal?: AbortSignal): Promise<ReviewDiffStat> {
  const refs = await listBranches(cwd, signal)
  const baseRef = request.base ?? refs.automaticBase
  const headRef = request.head ?? 'HEAD'
  if (baseRef === null || !refs.branches.includes(baseRef) || (headRef !== 'HEAD' && !refs.branches.includes(headRef))) {
    throw new Error('Select an existing base and head branch.')
  }
  const [base, head] = await Promise.all([baseRef, headRef].map(async ref => {
    const hash = (await git(cwd, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], signal)).trim()
    if (!COMMIT_SHA_RE.test(hash)) throw new Error('Git did not return a commit identifier.')
    return hash
  }))
  if (base === undefined || head === undefined) throw new Error('Could not resolve the review range.')
  const range = `${base}..${head}`
  const [stat, numstatRaw, nameStatusRaw] = await Promise.all([
    git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--stat=200', '--stat-name-width=140', '--stat-count=200', range, '--'], signal),
    git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--numstat', '-z', range, '--'], signal),
    git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', range, '--'], signal),
  ])
  const files = parseNumstatZ(numstatRaw, parseNameStatusZ(nameStatusRaw))
  return { base, head, stat, files }
}

/** Load the unified diff patch for a single changed file between two immutable commits. */
export async function fileDiff(cwd: string, request: ReviewFileDiffRequest, signal?: AbortSignal): Promise<ReviewFileDiff> {
  const base = request.base.trim()
  const head = request.head.trim()
  const filePath = request.path.trim()
  if (!COMMIT_SHA_RE.test(base) || !COMMIT_SHA_RE.test(head)) {
    throw new Error('Invalid commit range for file diff.')
  }
  if (!filePath || filePath.startsWith('/') || filePath.includes('\0') || filePath.split('/').includes('..')) {
    throw new Error('Invalid relative file path for file diff.')
  }
  const raw = await git(cwd, [
    'diff', '--no-ext-diff', '--no-textconv', '--unified=3', `${base}..${head}`, '--', filePath,
  ], signal)
  const binary = /^Binary files .* differ$/mu.test(raw) || /^GIT binary patch$/mu.test(raw)
  const truncated = raw.length > MAX_FILE_DIFF_CHARS
  const patch = truncated ? raw.slice(0, MAX_FILE_DIFF_CHARS) : raw
  return { base, head, path: filePath, patch, truncated, binary }
}
