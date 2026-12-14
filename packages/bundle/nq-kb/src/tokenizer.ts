/**
 * Offline bilingual tokenizer (English words/hyphen splits + Chinese single-char & Bigram)
 * for deterministic SQLite FTS5 indexing and query normalization, plus conservative
 * credential screening so secrets are not indexed into the knowledge base.
 */

const HAN_RUN_RE = /\p{Script=Han}+/gu
const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}_./-]*/gu

/** Produce space-separated FTS5-safe tokens combining Latin/numeric words and Han bigrams. */
export function tokenizeForFts(input: string): string {
  const out: string[] = []
  const seenLocal = new Set<string>()
  const push = (tok: string): void => {
    const clean = tok.trim().toLowerCase()
    if (!clean) return
    out.push(clean)
  }

  for (const match of input.matchAll(HAN_RUN_RE)) {
    const chars = Array.from(match[0])
    if (chars.length === 1) {
      push(chars[0]!)
    } else {
      for (let i = 0; i < chars.length; i++) {
        // Keep individual chars for short-char queries and bigrams for accurate Chinese phrase matching.
        push(chars[i]!)
        if (i + 1 < chars.length) {
          push(`${chars[i]}${chars[i + 1]}`)
        }
      }
    }
  }

  for (const match of input.matchAll(WORD_RE)) {
    const raw = match[0].toLowerCase()
    if (/^\p{Script=Han}+$/u.test(raw)) continue
    // Split technical identifiers like `order_settle.service` or `api/v1/pay-callback`
    const stripped = raw.replace(/[^a-z0-9_/-]+/gu, ' ').trim()
    if (!stripped) continue
    for (const part of stripped.split(/[\s/_.-]+/u)) {
      if (part.length === 0) continue
      push(part)
      // Also split camelCase tokens (e.g. orderSettle -> order, settle)
      if (/[a-z][A-Z]/u.test(match[0])) {
        for (const sub of match[0].replace(/([a-z0-9])([A-Z])/gu, '$1 $2').toLowerCase().split(/[^a-z0-9]+/u)) {
          if (sub.length > 1 && !seenLocal.has(sub)) {
            seenLocal.add(sub)
            push(sub)
          }
        }
      }
    }
  }

  return out.join(' ')
}

/** Extract deduplicated query terms for FTS5 MATCH construction and snippet highlighting. */
export function extractQueryTerms(query: string): readonly string[] {
  const trimmed = query.trim()
  if (!trimmed) return []
  const terms: string[] = []
  const seen = new Set<string>()
  const add = (tok: string): void => {
    const clean = tok.trim().toLowerCase()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    terms.push(clean)
  }

  for (const match of trimmed.matchAll(HAN_RUN_RE)) {
    const chars = Array.from(match[0])
    if (chars.length === 1) {
      add(chars[0]!)
    } else {
      for (let i = 0; i + 1 < chars.length; i++) {
        add(`${chars[i]}${chars[i + 1]}`)
      }
    }
  }

  for (const match of trimmed.matchAll(WORD_RE)) {
    const raw = match[0]
    if (/^\p{Script=Han}+$/u.test(raw)) continue
    for (const part of raw.toLowerCase().split(/[^a-z0-9]+/u)) {
      if (part.length > 0) add(part)
    }
  }

  return terms.slice(0, 24)
}

/** Build a safe FTS5 MATCH expression (never allowing raw FTS syntax injection). */
export function buildFtsMatchQuery(query: string, requireAll = false): string {
  const terms = extractQueryTerms(query)
  if (terms.length === 0) return ''
  const escaped = terms.map(term => `"${term.replaceAll('"', '""')}"`)
  return escaped.join(requireAll ? ' AND ' : ' OR ')
}

/** Build a focused plain-text snippet centered on the first matched phrase or term. */
export function buildSnippet(content: string, query: string, maxChars = 320): string {
  const compact = content.replace(/\r\n/gu, '\n').trim()
  if (compact.length <= maxChars) return compact
  const lower = compact.toLowerCase()
  const trimmedQuery = query.trim().toLowerCase()
  let hitAt = trimmedQuery.length >= 2 ? lower.indexOf(trimmedQuery) : -1
  if (hitAt < 0) {
    const terms = [...extractQueryTerms(query)].sort((a, b) => b.length - a.length)
    for (const term of terms) {
      hitAt = lower.indexOf(term)
      if (hitAt >= 0) break
    }
  }
  const start = hitAt < 0 ? 0 : Math.max(0, Math.min(compact.length - maxChars, hitAt - Math.floor(maxChars / 4)))
  const end = Math.min(compact.length, start + maxChars)
  return `${start > 0 ? '…' : ''}${compact.slice(start, end).trim()}${end < compact.length ? '…' : ''}`
}

const SENSITIVE_ASSIGNMENT_RE = new RegExp(
  '(?:^|[\\s*_`"\')])(?:api[_ -]?key|apikey|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|'
  + 'secret[_ -]?key|password|passwd|private[_ -]?key|密钥|密码|口令)\\s*[:=：]\\s*\\S{8,}',
  'iu',
)
const PRIVATE_KEY_RE = /-----BEGIN[ \t]+[A-Z0-9 ]*[ \t]?PRIVATE KEY(?: BLOCK)?-----/u

/** Skip files or chunks that are obvious credential/private-key dumps. */
export function isSensitiveFilename(relPath: string): boolean {
  const base = relPath.split('/').at(-1)?.toLowerCase() ?? ''
  return base === '.env'
    || base.startsWith('.env.')
    || base.endsWith('.pem')
    || base.endsWith('.key')
    || base.endsWith('.p12')
    || base.endsWith('.pfx')
    || base === '.credentials.yaml'
    || base === 'id_rsa'
    || base === 'id_ed25519'
}

export function scrubSensitiveLines(text: string): string {
  if (!PRIVATE_KEY_RE.test(text) && !SENSITIVE_ASSIGNMENT_RE.test(text)) return text
  if (PRIVATE_KEY_RE.test(text)) return ''
  return text
    .split('\n')
    .filter(line => !SENSITIVE_ASSIGNMENT_RE.test(line))
    .join('\n')
}
