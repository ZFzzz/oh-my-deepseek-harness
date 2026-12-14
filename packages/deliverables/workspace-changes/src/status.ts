/** Parsing of `git status --porcelain=v1 -z --branch --untracked-files=all` output into the read-only repository status the Host serves. */
import type { WorkspaceGitStatus } from './types.ts'

/** Branch facts extracted from one `## ` header record. */
interface BranchHeader {
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
}

/**
 * Parse one `## ` header record: a branch with optional upstream and
 * ahead/behind counts, a detached HEAD, or an unborn branch.
 * @param header - the record text after the `## ` prefix.
 * @returns the branch facts; counts are zero without a comparable upstream.
 */
function parseBranchHeader(header: string): BranchHeader {
  if (header === 'HEAD (no branch)') return { branch: null, upstream: null, ahead: 0, behind: 0 }
  const unborn = 'No commits yet on '
  const rest = header.startsWith(unborn) ? header.slice(unborn.length) : header
  // Ref names cannot contain '..', so '...' unambiguously separates the upstream.
  const dots = rest.indexOf('...')
  const branch = dots === -1 ? rest : rest.slice(0, dots)
  const tracking = dots === -1 ? '' : rest.slice(dots + 3)
  const bracket = tracking.indexOf(' [')
  const upstream = (bracket === -1 ? tracking : tracking.slice(0, bracket)) || null
  const counts = bracket === -1 ? '' : tracking.slice(bracket + 2, -1)
  let ahead = 0
  let behind = 0
  for (const part of counts.split(', ')) {
    const match = /^(ahead|behind) (\d+)$/.exec(part)
    if (match === null) continue
    if (match[1] === 'ahead') ahead = Number(match[2])
    else behind = Number(match[2])
  }
  return { branch, upstream, ahead, behind }
}

/**
 * Parse the NUL-separated records of `git status --porcelain=v1 -z --branch --untracked-files=all`.
 * Paths are repository-root-relative regardless of the command's working directory; a renamed or
 * copied entry carries its original path as the next record, which is consumed, not counted.
 * @param stdout - complete command output.
 * @param maxUntracked - maximum untracked paths retained; `untracked` still counts all of them.
 * @returns the branch, tracking counts, and change counts the records describe.
 */
export function parseGitStatus(stdout: string, maxUntracked: number): WorkspaceGitStatus {
  let branch: string | null = null
  let upstream: string | null = null
  let ahead = 0
  let behind = 0
  let changed = 0
  let untracked = 0
  let truncated = false
  const untrackedFiles: string[] = []
  const records = stdout.split('\0')
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] as string
    if (record === '') continue
    if (record.startsWith('## ')) {
      const header = parseBranchHeader(record.slice(3))
      branch = header.branch
      upstream = header.upstream
      ahead = header.ahead
      behind = header.behind
      continue
    }
    const code = record.slice(0, 2)
    const path = record.slice(3)
    if (code.includes('R') || code.includes('C')) index += 1
    if (code === '??') {
      untracked += 1
      if (untrackedFiles.length < maxUntracked) untrackedFiles.push(path)
      else truncated = true
    } else if (code !== '!!') {
      changed += 1
    }
  }
  return { branch, upstream, ahead, behind, changed, untracked, untrackedFiles, truncated }
}
