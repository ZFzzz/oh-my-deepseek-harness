const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function decode(segment) {
  const fields = []
  let shift = 0
  let bits = 0
  for (const character of segment) {
    const digit = digits.indexOf(character)
    if (digit < 0 || shift > 30) return undefined
    bits += (digit & 31) * 2 ** shift
    if (digit & 32) { shift += 5; continue }
    fields.push((bits % 2 === 0 ? 1 : -1) * Math.floor(bits / 2))
    bits = 0
    shift = 0
  }
  return shift === 0 && [1, 4, 5].includes(fields.length) ? fields : undefined
}

/** Map a one-based stack position through a flat ECMA-426 source map. */
export function mapPosition(map, line, column) {
  if (map?.version !== 3 || !Array.isArray(map.sources) || typeof map.mappings !== 'string' || line < 1 || column < 1) return undefined
  const groups = map.mappings.split(';', line)
  if (groups.length !== line) return undefined
  let source = 0
  let originalLine = 0
  let originalColumn = 0
  let match
  for (const [index, group] of groups.entries()) {
    if (!group) continue
    let generatedColumn = 0
    for (const segment of group.split(',')) {
      const fields = decode(segment)
      if (!fields || fields[0] < 0) return undefined
      generatedColumn += fields[0]
      const last = index === line - 1
      if (last && generatedColumn >= column) break
      if (fields.length === 1) { match = undefined; continue }
      source += fields[1]
      originalLine += fields[2]
      originalColumn += fields[3]
      if (typeof map.sources[source] !== 'string' || originalLine < 0 || originalColumn < 0) return undefined
      if (last) match = { source: map.sources[source], line: originalLine + 1, column: originalColumn + 1 }
    }
  }
  return match
}

/** Runs in the attached tab. Same-origin .map assets can be read without browser credentials. */
export async function readSourceMap(url) {
  const limit = 2 * 1024 * 1024
  if (typeof url !== 'string' || url.length > limit) return undefined
  if (url.startsWith('data:application/json')) {
    const comma = url.indexOf(',')
    if (comma < 0) return undefined
    const data = url.slice(comma + 1)
    const value = url.slice(0, comma).endsWith(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(data), character => character.charCodeAt(0))) : decodeURIComponent(data)
    return JSON.parse(value)
  }
  const target = new URL(url)
  if (target.origin !== location.origin || !target.pathname.endsWith('.map') || target.username || target.password) return undefined
  const response = await fetch(target, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4000) })
  if (!response.ok || !response.body) return undefined
  const stream = response.body.getReader()
  const decoder = new TextDecoder()
  let result = ''
  let size = 0
  try {
    for (;;) {
      const { done, value } = await stream.read()
      if (done) break
      size += value.byteLength
      if (size > limit) return undefined
      result += decoder.decode(value, { stream: true })
    }
    return JSON.parse(result + decoder.decode())
  } finally { await stream.cancel() }
}
