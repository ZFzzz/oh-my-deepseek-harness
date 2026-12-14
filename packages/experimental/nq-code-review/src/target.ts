/**
 * Freeze a local change set into a {@link ReviewTarget}: resolve base and head
 * object names, capture the unified diff, summarize changed files, and read the
 * head version of one path for evidence validation. Git runs through a narrow
 * argv seam so tests never spawn a repository or depend on the ambient checkout.
 * @module @deepseek-ai/dsh-nq-code-review/target
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, normalize, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessCollectedOutputs } from '@deepseek-ai/dsh-subprocess'
import type { CodeReviewTargetRequest, ReviewChangedFile, ReviewTarget } from './types.ts'

/** Complete exit facts of one non-OCR command. */
export interface ProcessResult {
  /** Complete captured stdout text. */
  readonly stdout: string
  /** Complete captured stderr text. */
  readonly stderr: string
  /** Exit code; null when a signal killed the process. */
  readonly exitCode: number | null
}

/**
 * Run one literal argv in a directory. Implementations never use a shell.
 * @param argv - executable followed by literal arguments.
 * @param cwd - process working directory.
 * @param signal - caller cancellation.
 * @returns captured output and the exit code.
 */
export type ProcessRunner = (argv: readonly [string, ...string[]], cwd: string, signal: AbortSignal) => Promise<ProcessResult>

/** One frozen target plus the source plane evidence must be read from. */
export interface ResolvedReviewTarget {
  /** Frozen report input. */
  readonly target: ReviewTarget
  /** Whether changed paths are read from disk or from `headCommit`. */
  readonly sourceMode: 'working-tree' | 'committed'
}

/** A required Git command failed. */
export class GitFailureError extends Error {
  /** The argv that failed, with the executable first. */
  readonly argv: readonly string[]

  /**
   * @param argv - the failing literal command.
   * @param result - captured exit facts.
   */
  constructor(argv: readonly [string, ...string[]], result: ProcessResult) {
    const tail = result.stderr.trim().slice(-4_000)
    const cause = result.exitCode === null ? 'was killed' : `exited with code ${String(result.exitCode)}`
    super(`git ${argv.slice(1).join(' ')} ${cause}${tail === '' ? '' : `: ${tail}`}`)
    this.name = 'GitFailureError'
    this.argv = argv
  }
}

/** Remove Git's surrounding C-style quotes without interpreting path text. */
function unquoteGitPath(value: string): string {
  const trimmed = value.trim()
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed
}

/** Strip the `a/` or `b/` prefix Git adds to diff headers. */
function stripDiffPrefix(value: string): string {
  return unquoteGitPath(value).replace(/^[ab]\//u, '')
}

/** Reject paths that could escape the workspace when read from disk. */
function isSafeRelativePath(path: string): boolean {
  if (path === '' || isAbsolute(path)) return false
  return normalize(path).split(sep).every(segment => segment !== '..')
}

/** Run one Git command and return stdout, throwing a typed failure on a non-zero exit. */
async function git(runner: ProcessRunner, argv: readonly [string, ...string[]], cwd: string, signal: AbortSignal): Promise<string> {
  const result = await runner(argv, cwd, signal)
  if (result.exitCode !== 0) throw new GitFailureError(argv, result)
  return result.stdout
}

/** Resolve one ref to a full object name. */
async function revParse(runner: ProcessRunner, ref: string, cwd: string, signal: AbortSignal): Promise<string> {
  const output = await git(runner, ['git', 'rev-parse', ref], cwd, signal)
  const value = output.trim()
  if (value === '' || value.includes('\n')) {
    throw new GitFailureError(['git', 'rev-parse', ref], { stdout: output, stderr: 'ref did not resolve to one object name', exitCode: 1 })
  }
  return value
}

/** Normalize one `--name-status` letter. */
function statusOf(letter: string): ReviewChangedFile['status'] {
  switch (letter.slice(0, 1)) {
    case 'A': return 'added'
    case 'M': return 'modified'
    case 'D': return 'deleted'
    case 'R': return 'renamed'
    case 'C': return 'renamed'
    default: return 'unknown'
  }
}

/** Parse `git diff --name-status --find-renames` output into normalized paths. */
function parseNameStatus(output: string): Map<string, ReviewChangedFile['status']> {
  const entries = new Map<string, ReviewChangedFile['status']>()
  for (const rawLine of output.split('\n')) {
    if (rawLine === '') continue
    const fields = rawLine.split('\t')
    const letter = fields[0]
    if (letter === undefined) continue
    const pathField = fields.length >= 3 ? fields[fields.length - 1] : fields[1]
    if (pathField === undefined || pathField === '') continue
    const path = unquoteGitPath(pathField)
    if (path === '') continue
    entries.set(path, statusOf(letter))
  }
  return entries
}

/** Parse porcelain entries for paths Git reports outside the diff (untracked). */
function parseUntracked(output: string): readonly string[] {
  const paths: string[] = []
  for (const rawLine of output.split('\n')) {
    if (!rawLine.startsWith('?? ')) continue
    const path = unquoteGitPath(rawLine.slice(3))
    if (path !== '' && !path.endsWith('/')) paths.push(path)
  }
  return paths
}

/** Count added and deleted lines per path in one unified diff. */
function summarizeDiff(diff: string): Map<string, { additions: number; deletions: number }> {
  const stats = new Map<string, { additions: number; deletions: number }>()
  let oldPath: string | undefined
  let current: string | undefined
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      oldPath = undefined
      current = undefined
      continue
    }
    if (line.startsWith('--- ')) {
      const value = stripDiffPrefix(line.slice(4))
      oldPath = value === '/dev/null' ? undefined : value
      continue
    }
    if (line.startsWith('+++ ')) {
      const value = stripDiffPrefix(line.slice(4))
      current = value === '/dev/null' ? oldPath : value
      continue
    }
    if (current === undefined) continue
    if (line.startsWith('+') && !line.startsWith('+++')) {
      const entry = stats.get(current) ?? { additions: 0, deletions: 0 }
      entry.additions += 1
      stats.set(current, entry)
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      const entry = stats.get(current) ?? { additions: 0, deletions: 0 }
      entry.deletions += 1
      stats.set(current, entry)
    }
  }
  return stats
}

/** Assemble the sorted file list from status entries and diff statistics. */
function buildFiles(statuses: ReadonlyMap<string, ReviewChangedFile['status']>, untracked: readonly string[],
  stats: ReadonlyMap<string, { additions: number; deletions: number }>): readonly ReviewChangedFile[] {
  const merged = new Map(statuses)
  for (const path of untracked) if (!merged.has(path)) merged.set(path, 'added')
  return [...merged.entries()]
    .map(([path, status]) => {
      const counts = stats.get(path) ?? { additions: 0, deletions: 0 }
      return { path, status, additions: counts.additions, deletions: counts.deletions }
    })
    .sort((left, right) => left.path.localeCompare(right.path))
}

/** SHA-256 of the diff text, used to detect a moving working tree. */
function hashCode(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Inputs for one target resolution. */
export interface ResolveTargetOptions {
  /** Canonical workspace directory. */
  readonly workspacePath: string
  /** Local change selection. */
  readonly target: CodeReviewTargetRequest
  /** Git argv seam. */
  readonly runner: ProcessRunner
  /** Caller cancellation. */
  readonly signal: AbortSignal
}

/**
 * Freeze one local change selection. Working-tree reviews diff `HEAD`; a
 * commit reviews `commit^..commit`; a range reviews `from..to` or `from` plus
 * the working tree when `to` is absent.
 * @param options - workspace, selection, runner, and cancellation.
 * @returns the frozen target and the source plane that produced it.
 */
export async function resolveTarget(options: ResolveTargetOptions): Promise<ResolvedReviewTarget> {
  const { workspacePath, target, runner, signal } = options
  let baseCommit: string
  let headCommit: string
  let diff: string
  let nameStatus: string
  let sourceMode: ResolvedReviewTarget['sourceMode']
  let untracked: readonly string[] = []
  if (target.kind === 'working') {
    headCommit = await revParse(runner, 'HEAD', workspacePath, signal)
    baseCommit = headCommit
    diff = await git(runner, ['git', 'diff', '--no-ext-diff', '--unified=3', 'HEAD'], workspacePath, signal)
    nameStatus = await git(runner, ['git', 'diff', '--name-status', '--find-renames', 'HEAD'], workspacePath, signal)
    untracked = parseUntracked(await git(runner, ['git', 'status', '--porcelain'], workspacePath, signal))
    sourceMode = 'working-tree'
  } else if (target.kind === 'commit') {
    baseCommit = await revParse(runner, `${target.commit}^`, workspacePath, signal)
    headCommit = await revParse(runner, target.commit, workspacePath, signal)
    diff = await git(runner, ['git', 'diff', '--no-ext-diff', '--unified=3', `${baseCommit}..${headCommit}`], workspacePath, signal)
    nameStatus = await git(runner, ['git', 'diff', '--name-status', '--find-renames', `${baseCommit}..${headCommit}`], workspacePath, signal)
    sourceMode = 'committed'
  } else {
    baseCommit = await revParse(runner, target.from, workspacePath, signal)
    if (target.to === undefined) {
      headCommit = await revParse(runner, 'HEAD', workspacePath, signal)
      diff = await git(runner, ['git', 'diff', '--no-ext-diff', '--unified=3', baseCommit], workspacePath, signal)
      nameStatus = await git(runner, ['git', 'diff', '--name-status', '--find-renames', baseCommit], workspacePath, signal)
      untracked = parseUntracked(await git(runner, ['git', 'status', '--porcelain'], workspacePath, signal))
      sourceMode = 'working-tree'
    } else {
      headCommit = await revParse(runner, target.to, workspacePath, signal)
      diff = await git(runner, ['git', 'diff', '--no-ext-diff', '--unified=3', `${baseCommit}..${headCommit}`], workspacePath, signal)
      nameStatus = await git(runner, ['git', 'diff', '--name-status', '--find-renames', `${baseCommit}..${headCommit}`], workspacePath, signal)
      sourceMode = 'committed'
    }
  }
  const files = buildFiles(parseNameStatus(nameStatus), untracked, summarizeDiff(diff))
  return {
    sourceMode,
    target: {
      source: 'local',
      repository: workspacePath,
      baseCommit,
      headCommit,
      changedFiles: files.map(file => file.path),
      files,
      diff,
      diffSha256: hashCode(diff),
    },
  }
}

/** One head-source read used by evidence validation. */
export interface SourceReadRequest {
  /** Canonical workspace directory. */
  readonly workspacePath: string
  /** Frozen target whose head defines the source plane. */
  readonly target: ReviewTarget
  /** Whether changed paths are read from disk or from `headCommit`. */
  readonly sourceMode: ResolvedReviewTarget['sourceMode']
  /** Repository-relative path to read. */
  readonly path: string
  /** Caller cancellation. */
  readonly signal: AbortSignal
}

/**
 * Read the head version of one changed path.
 * @param request - workspace, frozen target, source plane, path, and cancellation.
 * @returns file text, or undefined when the path has no readable head version.
 */
export type SourceReader = (request: SourceReadRequest) => Promise<string | undefined>

/**
 * Build the production source reader over the same Git seam as target resolution.
 * @param runner - Git argv seam used for committed targets.
 * @returns a reader that returns undefined for missing or unreadable paths.
 */
export function createSourceReader(runner: ProcessRunner): SourceReader {
  return async (request) => {
    if (!isSafeRelativePath(request.path)) return undefined
    if (request.sourceMode === 'working-tree') {
      try {
        return await readFile(join(request.workspacePath, request.path), 'utf8')
      } catch (_error: unknown) {
        // A deleted or unreadable path has no head source to verify against.
        return undefined
      }
    }
    const result = await runner(['git', 'show', `${request.target.headCommit}:${request.path}`], request.workspacePath, request.signal)
    return result.exitCode === 0 ? result.stdout : undefined
  }
}

/** Resource limits for non-OCR commands. */
export interface ProcessLimits {
  /** Termination grace period for the managed process range. */
  readonly graceMs: number
  /** Maximum captured bytes per output stream. */
  readonly maxOutputBytes: number
}

/**
 * Create the production process runner over `ctx.subprocess`: executable
 * lookup, literal argv, collected output, and managed termination.
 * @param ctx - context carrying the subprocess provider.
 * @param limits - grace and per-stream capture caps.
 * @returns a runner that rejects when the executable cannot be resolved.
 */
export function createProcessRunner(ctx: Context, limits: ProcessLimits): ProcessRunner {
  return async (argv, cwd, signal) => {
    const program = await ctx.subprocess.resolveExecutable(argv[0], undefined, signal)
    const child = ctx.subprocess.spawn({
      argv: [program, ...argv.slice(1)],
      cwd,
      signal,
      graceMs: limits.graceMs,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: limits.maxOutputBytes },
        stderr: { maxBytes: limits.maxOutputBytes },
      },
    })
    try {
      const outcome = await child.done
      const captured = child.collected as Required<SubprocessCollectedOutputs>
      return {
        stdout: captured.stdout.readFrom(0).text,
        stderr: captured.stderr.readFrom(0).text,
        exitCode: outcome.exitCode,
      }
    } finally {
      child.terminate()
      await child.waitForExit()
    }
  }
}
