/** Read a Figma frame through the fixed-origin, read-only file API. */
import { Buffer } from 'node:buffer'

const MAX_SOURCE_BYTES = 256 * 1024

/** Result codes distinguishing missing access from unavailable or oversized source. */
export type FigmaDesignResult = { ok: true; source: string } | {
  ok: false
  code: 'figma-not-configured' | 'figma-denied' | 'figma-node-missing' | 'figma-rate-limit' | 'figma-too-large' | 'figma-unavailable'
}

/**
 * Read the complete official node response without silently truncating layers.
 * @param file - Validated Figma file key.
 * @param node - Validated frame node ID.
 * @param token - Desktop-owned token with file_content:read access.
 * @param send - HTTP transport for the fixed Figma API origin.
 * @returns Source JSON, or a bounded diagnostic without provider response details.
 */
export async function readFigmaDesign(
  file: string, node: string, token: string | undefined, send: typeof fetch,
): Promise<FigmaDesignResult> {
  if (!token?.trim()) return { ok: false, code: 'figma-not-configured' }
  const url = new URL('https://api.figma.com/v1/files/' + encodeURIComponent(file) + '/nodes')
  url.searchParams.set('ids', node)
  url.searchParams.set('geometry', 'paths')
  try {
    const response = await send(url, { headers: { 'X-Figma-Token': token.trim() }, redirect: 'error', signal: AbortSignal.timeout(15_000) })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401 || response.status === 403) return { ok: false, code: 'figma-denied' }
      if (response.status === 404) return { ok: false, code: 'figma-node-missing' }
      if (response.status === 429) return { ok: false, code: 'figma-rate-limit' }
      return { ok: false, code: 'figma-unavailable' }
    }
    if (response.body === null) return { ok: false, code: 'figma-unavailable' }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_SOURCE_BYTES) {
          await reader.cancel()
          return { ok: false, code: 'figma-too-large' }
        }
        chunks.push(value)
      }
    } finally { reader.releaseLock() }
    const source = Buffer.concat(chunks).toString('utf8')
    const payload = JSON.parse(source) as { nodes?: Record<string, { document?: object } | null> }
    if (!payload?.nodes?.[node]?.document) return { ok: false, code: 'figma-node-missing' }
    // The Native Messaging response escapes the JSON string inside its envelope.
    if (Buffer.byteLength(JSON.stringify(source)) > 480 * 1024) return { ok: false, code: 'figma-too-large' }
    return { ok: true, source }
  } catch (_error) {
    return { ok: false, code: 'figma-unavailable' }
  }
}
