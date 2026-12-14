#!/usr/bin/env node
/**
 * Read-only CODING DevOps merge-request probe. Run this inside the corporate
 * network. It prints reachability, redirects, page titles, and JSON top-level
 * keys; it never prints the token or the response body.
 *
 * Usage:
 *   CODING_TOKEN=... node packages/experimental/nq-code-review/scripts/probe-coding-merge.mjs <merge-url>
 *
 * Optional:
 *   CODING_API_BASE=https://host/open-api   override the API gateway
 *   CODING_PROBE_TIMEOUT_MS=15000           per-request timeout
 */

const TIMEOUT_MS = Number(process.env.CODING_PROBE_TIMEOUT_MS ?? '15000')
const TOKEN = process.env.CODING_TOKEN ?? ''
const API_BASE_OVERRIDE = process.env.CODING_API_BASE ?? ''
const MERGE_PATH = /^\/p\/([^/]+)\/d\/([^/]+)\/git\/merge\/(\d+)\/?$/

/** Accept a bare URL or a Markdown link copied from chat. */
function normalizeInput(value) {
  const trimmed = value.trim().replace(/^<|>$/g, '')
  const link = /^\[[^\]]*\]\(([^)]+)\)$/.exec(trimmed)
  return link?.[1] ?? trimmed
}

function parseMergeUrl(value) {
  let url
  try {
    url = new URL(normalizeInput(value))
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  const match = MERGE_PATH.exec(url.pathname)
  if (match === null) return undefined
  const number = Number(match[3])
  if (!Number.isSafeInteger(number) || number <= 0) return undefined
  return {
    origin: url.origin,
    project: decodeURIComponent(match[1]),
    repository: decodeURIComponent(match[2]),
    number,
    url: `${url.origin}/p/${encodeURIComponent(match[1])}/d/${encodeURIComponent(match[2])}/git/merge/${String(number)}`,
  }
}

function redact(value) {
  return TOKEN === '' ? value : value.replaceAll(TOKEN, '[REDACTED]')
}

function summarize(contentType, body) {
  const result = { bodyBytes: Buffer.byteLength(body) }
  if (contentType?.includes('json')) {
    try {
      const value = JSON.parse(body)
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        result.jsonKeys = Object.keys(value)
        const response = value.Response
        if (typeof response === 'object' && response !== null && !Array.isArray(response)) {
          result.responseKeys = Object.keys(response)
          const error = response.Error
          if (typeof error === 'object' && error !== null && !Array.isArray(error)) {
            const code = error.Code
            if (typeof code === 'string') result.errorCode = code
          }
        }
      }
    } catch {
      // A malformed JSON body contributes only its size.
    }
  }
  if (contentType?.includes('html')) {
    const match = /<title[^>]*>([^<]*)<\/title>/i.exec(body)
    if (match?.[1] !== undefined) result.title = redact(match[1]).trim()
  }
  return result
}

async function probe(name, url, { headers = {}, method = 'GET', body } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      method,
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    })
    const text = await response.text()
    const contentType = response.headers.get('content-type')
    return {
      name,
      method,
      url,
      status: response.status,
      ...(contentType === null ? {} : { contentType }),
      ...(response.headers.get('location') === null ? {} : { location: response.headers.get('location') }),
      ...summarize(contentType, text),
    }
  } catch (error) {
    return {
      name,
      method,
      url,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const input = process.argv[2]
  if (input === undefined) {
    console.error('usage: CODING_TOKEN=... node probe-coding-merge.mjs <merge-url>')
    process.exitCode = 2
    return
  }
  const target = parseMergeUrl(input)
  if (target === undefined) {
    console.error('unrecognized merge URL; expected /p/<project>/d/<repository>/git/merge/<number>')
    process.exitCode = 2
    return
  }
  console.log('target', JSON.stringify(target))
  console.log('token', TOKEN === '' ? 'absent (page probe only)' : 'present (API probes enabled)')

  const results = []
  results.push(await probe('merge-page', target.url, { headers: { Accept: 'text/html' } }))
  for (const path of ['/open-api/docs', '/open-api/', '/v3/api-docs', '/swagger-ui.html']) {
    results.push(await probe(`docs${path}`, `${target.origin}${path}`, {
      headers: { Accept: 'text/html,application/json' },
    }))
  }

  if (TOKEN !== '') {
    const bases = API_BASE_OVERRIDE === ''
      ? [`${target.origin}/open-api`, `${target.origin}/api/open-api`, `${target.origin}/api`]
      : [API_BASE_OVERRIDE]
    const params = {
      ProjectName: target.project,
      DepotName: target.repository,
      MergeRequestId: String(target.number),
      MergeId: String(target.number),
      Number: String(target.number),
    }
    const actions = ['DescribeMergeRequest', 'DescribeMergeRequestDetail', 'DescribeMergeRequests']
    for (const base of bases) {
      for (const action of actions) {
        const separator = base.includes('?') ? '&' : '?'
        const url = `${base}${separator}${new URLSearchParams({ ...params, Action: action }).toString()}`
        results.push(await probe(`GET ${action} @ ${base}`, url, {
          headers: { Accept: 'application/json', Authorization: `token ${TOKEN}` },
        }))
        results.push(await probe(`POST ${action} via query @ ${base}`, url, {
          method: 'POST',
          headers: { Accept: 'application/json', Authorization: `token ${TOKEN}` },
          body: { Action: action, ...params },
        }))
        results.push(await probe(`POST ${action} via header @ ${base}`, base, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            Action: action,
            AccessToken: TOKEN,
          },
          body: { Action: action, ...params },
        }))
      }
    }
  }

  for (const result of results) console.log(JSON.stringify(result))
  const reachable = results.some(result => result.status !== undefined)
  console.log(reachable
    ? 'summary: host reachable; inspect statuses and record keys above to choose the API gateway and actions'
    : 'summary: host unreachable from this machine (DNS, proxy, VPN, or TLS)')
}

await main()
