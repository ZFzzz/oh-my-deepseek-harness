/**
 * Code-host URL parsing for review targets. The first supported shape is a
 * CODING DevOps merge request; the parser is deliberately offline and
 * authentication-free so provider code and tests never depend on the intranet.
 * @module @deepseek-ai/dsh-nq-code-review/code-host
 */

/** One merge request addressed by a self-hosted CODING DevOps deployment. */
export interface CodingMergeRef {
  /** Deployment origin, without a trailing slash. */
  readonly origin: string
  /** Project path segment from `/p/<project>`. */
  readonly project: string
  /** Repository path segment from `/d/<repository>`. */
  readonly repository: string
  /** Host-assigned merge request number. */
  readonly number: number
  /** Canonical merge request page. */
  readonly url: string
}

/** Merge-request path: `/p/<project>/d/<repository>/git/merge/<number>`. */
const CODING_MERGE_PATH = /^\/p\/([^/]+)\/d\/([^/]+)\/git\/merge\/(\d+)\/?$/u

/**
 * Parse one CODING DevOps merge-request URL.
 * @param value - candidate absolute URL.
 * @returns the parsed reference, or undefined for another host or path shape.
 */
export function parseCodingMergeUrl(value: string): CodingMergeRef | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch (_error: unknown) {
    return undefined
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  const match = CODING_MERGE_PATH.exec(url.pathname)
  if (match === null) return undefined
  const project = match[1]
  const repository = match[2]
  const rawNumber = match[3]
  if (project === undefined || repository === undefined || rawNumber === undefined) return undefined
  const number = Number(rawNumber)
  if (!Number.isSafeInteger(number) || number <= 0) return undefined
  return {
    origin: url.origin,
    project: decodeURIComponent(project),
    repository: decodeURIComponent(repository),
    number,
    url: `${url.origin}/p/${encodeURIComponent(project)}/d/${encodeURIComponent(repository)}/git/merge/${String(number)}`,
  }
}
