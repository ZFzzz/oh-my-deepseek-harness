/**
 * Always-on authenticated loopback IDE bridge for VS Code and Android Studio (JetBrains) plugins.
 *
 * Exposes two surfaces on an ephemeral `127.0.0.1` port discovered via `<appData>/nousquest-ide/desktop.json`:
 * 1. `/ide-api/*` — IDE control plane (status, push code context/prompt, SSE back-channel for open-file).
 * 2. `/*` — authenticated HTTP + WebSocket reverse proxy to the running Nous·Quest Host so IDE sidebars
 *    can embed the full Nous·Quest workbench without third-party cookie restrictions.
 */

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect as connectSocket, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { buildIdeClientScript } from './ide-client-script.ts'

const MAX_API_BODY_BYTES = 2 * 1024 * 1024
const MAX_QUEUED_COMMANDS = 24
const COMMAND_TTL_MS = 60_000
const IDE_COOKIE_NAME = 'nq-ide-session'

const pushCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('insert-prompt'),
    id: z.string().min(1).max(128).optional(),
    text: z.string().trim().min(1).max(200_000),
    autoSend: z.boolean().optional(),
    source: z.enum(['vscode', 'android-studio', 'jetbrains', 'ide']).optional(),
    workspacePath: z.string().max(4096).optional(),
    filePath: z.string().max(4096).optional(),
    startLine: z.number().int().min(1).max(10_000_000).optional(),
    endLine: z.number().int().min(1).max(10_000_000).optional(),
  }).strict(),
  z.object({
    type: z.literal('sync-context'),
    id: z.string().min(1).max(128).optional(),
    source: z.enum(['vscode', 'android-studio', 'jetbrains', 'ide']).optional(),
    workspacePath: z.string().max(4096).optional(),
    activeFile: z.string().max(4096).optional(),
    language: z.string().max(128).optional(),
  }).strict(),
  z.object({
    type: z.literal('focus-input'),
    id: z.string().min(1).max(128).optional(),
    source: z.enum(['vscode', 'android-studio', 'jetbrains', 'ide']).optional(),
  }).strict(),
])

const ideActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('open-file'),
    path: z.string().min(1).max(4096),
    line: z.number().int().min(1).max(10_000_000).optional(),
    column: z.number().int().min(1).max(100_000).optional(),
    workspacePath: z.string().max(4096).optional(),
  }).strict(),
  z.object({
    type: z.literal('workbench-ready'),
  }).strict(),
])

const WITHHELD_PROXY_HEADERS = new Set([
  'set-cookie',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'te',
  'trailer',
  'upgrade',
  'proxy-authenticate',
  'proxy-authorization',
  'x-frame-options',
])

const PUBLIC_STATIC_PREFIXES = ['/assets/', '/plugins/', '/fonts/', '/brand/']
const PUBLIC_STATIC_EXACT = new Set([
  '/favicon.svg',
  '/favicon-dark.svg',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
])
const IDE_STRIPPED_PARAMS = new Set(['ideToken', '__nq_ide_token', 'client', 'workspace'])

/**
 * Strip only IDE bridge transport query params while preserving raw query strings
 * (especially combo bundle URLs like `/plugins/??pkg/client.js&rev=...`) verbatim.
 */
function stripIdeSearchParams(rawSearch: string): string {
  if (rawSearch.length <= 1 || rawSearch[0] !== '?') return ''
  // Combo bundle URLs use `??a,b&rev=...` and must reach the Host byte-for-byte intact.
  if (rawSearch.startsWith('??')) return rawSearch
  const kept: string[] = []
  for (const segment of rawSearch.slice(1).split('&')) {
    if (segment.length === 0) continue
    const eq = segment.indexOf('=')
    const rawKey = eq === -1 ? segment : segment.slice(0, eq)
    let decodedKey = rawKey
    try { decodedKey = decodeURIComponent(rawKey) } catch {}
    if (IDE_STRIPPED_PARAMS.has(rawKey) || IDE_STRIPPED_PARAMS.has(decodedKey)) continue
    kept.push(segment)
  }
  return kept.length > 0 ? `?${kept.join('&')}` : ''
}

/** Desktop capabilities wired into the IDE loopback bridge. */
export interface IdeBridgeOptions {
  /** Directory where `desktop.json` is atomically published. */
  readonly directory: string
  /** Current running Host origin/URL and Host-issued session cookie. */
  readonly host: () => { readonly url: string; readonly cookie: string } | undefined
  /** Desktop application version reported to IDE plugins. */
  readonly appVersion: string
  /** Optional custom fetch implementation for unit tests. */
  readonly send?: typeof fetch
}

/** Running IDE bridge handle. */
export interface IdeBridgeHandle {
  readonly port: number
  readonly token: string
  readonly discoveryPath: string
  stop(): Promise<void>
}

interface QueuedCommand {
  readonly expiresAt: number
  readonly payload: string
}

function writeJson(response: ServerResponse, status: number, value: object): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(JSON.stringify(value))
}

function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (cookieHeader === undefined) return undefined
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return undefined
}

function stripFrameAncestors(csp: string): string {
  return csp
    .split(';')
    .map(part => part.trim())
    .filter(part => part.length > 0 && !part.toLowerCase().startsWith('frame-ancestors'))
    .join('; ')
}

function isPublicStaticAsset(method: string, pathname: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  if (PUBLIC_STATIC_EXACT.has(pathname)) return true
  return PUBLIC_STATIC_PREFIXES.some(prefix => pathname.startsWith(prefix))
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    bytes += buf.byteLength
    if (bytes > MAX_API_BODY_BYTES) throw new Error('body-too-large')
    chunks.push(buf)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function injectBridgeScript(html: string, script: string): string {
  const headMatch = /<head(?:\s[^>]*)?>/iu.exec(html)
  if (headMatch !== null) {
    const at = headMatch.index + headMatch[0].length
    return `${html.slice(0, at)}${script}${html.slice(at)}`
  }
  return `${script}${html}`
}

/**
 * Start the local loopback IDE bridge and publish its discovery file.
 * @param options - Host lookup, discovery directory, and app version.
 * @returns Running bridge handle with port, token, and async teardown.
 */
export async function startIdeBridge(options: IdeBridgeOptions): Promise<IdeBridgeHandle> {
  const send = options.send ?? fetch
  const bridgeId = randomUUID()
  const token = randomBytes(32).toString('hex')
  const tokenDigest = createHash('sha256').update(token).digest()
  const bearerDigest = createHash('sha256').update(`Bearer ${token}`).digest()
  const injectedScript = buildIdeClientScript(token)

  const workbenchClients = new Set<ServerResponse>()
  const ideClients = new Set<ServerResponse>()
  const upgradeSockets = new Set<Socket>()
  const queuedCommands: QueuedCommand[] = []

  const tokenMatches = (candidate: string | null | undefined): boolean => {
    if (typeof candidate !== 'string' || candidate.length === 0) return false
    const digest = createHash('sha256').update(candidate).digest()
    return timingSafeEqual(digest, tokenDigest)
  }

  const bearerMatches = (authorization: string | undefined): boolean => {
    if (typeof authorization !== 'string' || authorization.length === 0) return false
    const digest = createHash('sha256').update(authorization).digest()
    return timingSafeEqual(digest, bearerDigest)
  }

  const extractWebToken = (request: IncomingMessage, url: URL): string | undefined => {
    const headerToken = request.headers['x-nq-ide-token']
    if (typeof headerToken === 'string' && headerToken.length > 0) return headerToken
    const queryToken = url.searchParams.get('__nq_ide_token') ?? url.searchParams.get('ideToken')
    if (queryToken !== null && queryToken.length > 0) return queryToken
    return readCookie(request.headers.cookie, IDE_COOKIE_NAME)
  }

  const broadcastSse = (clients: Set<ServerResponse>, payload: string): boolean => {
    let delivered = false
    const frame = `data: ${payload}\n\n`
    for (const client of clients) {
      if (client.destroyed || client.writableEnded) {
        clients.delete(client)
        continue
      }
      client.write(frame)
      delivered = true
    }
    return delivered
  }

  const enqueueCommand = (payload: string): void => {
    const now = Date.now()
    while (queuedCommands.length > 0 && queuedCommands[0]!.expiresAt <= now) {
      queuedCommands.shift()
    }
    while (queuedCommands.length >= MAX_QUEUED_COMMANDS) {
      queuedCommands.shift()
    }
    queuedCommands.push({ expiresAt: now + COMMAND_TTL_MS, payload })
  }

  const flushQueuedTo = (client: ServerResponse): void => {
    const now = Date.now()
    const pending = queuedCommands.splice(0, queuedCommands.length)
    for (const item of pending) {
      if (item.expiresAt > now && !client.destroyed && !client.writableEnded) {
        client.write(`data: ${item.payload}\n\n`)
      }
    }
  }

  const openSse = (response: ServerResponse, clients: Set<ServerResponse>, flushQueue: boolean): void => {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    response.write(': connected\n\n')
    clients.add(response)
    if (flushQueue) flushQueuedTo(response)
    const heartbeat = setInterval(() => {
      if (response.destroyed || response.writableEnded) {
        clearInterval(heartbeat)
        clients.delete(response)
        return
      }
      response.write(': ping\n\n')
    }, 20_000)
    heartbeat.unref()
    response.on('close', () => {
      clearInterval(heartbeat)
      clients.delete(response)
    })
  }

  const proxyHttpToHost = async (
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    port: number,
    injectHtml: boolean,
  ): Promise<void> => {
    const host = options.host()
    if (host === undefined) {
      writeJson(response, 503, { ok: false, error: 'desktop-starting' })
      return
    }
    const target = new URL(host.url)
    const rawRequestUrl = request.url ?? '/'
    const queryStart = rawRequestUrl.indexOf('?')
    const rawPath = queryStart === -1 ? rawRequestUrl : rawRequestUrl.slice(0, queryStart)
    const rawSearch = queryStart === -1 ? '' : rawRequestUrl.slice(queryStart)
    const forwardedSearch = stripIdeSearchParams(rawSearch)
    const upstreamUrl = `${target.origin}${rawPath.startsWith('/') ? rawPath : url.pathname}${forwardedSearch}`

    const headers = new Headers()
    for (const [key, value] of Object.entries(request.headers)) {
      if (value === undefined) continue
      const lower = key.toLowerCase()
      if (lower === 'host' || lower === 'origin' || lower === 'cookie' || lower === 'sec-fetch-site'
        || lower === 'x-nq-ide-token' || lower === 'connection' || lower === 'accept-encoding') {
        continue
      }
      headers.set(key, Array.isArray(value) ? value.join(', ') : value)
    }
    headers.set('cookie', host.cookie)
    headers.set('origin', target.origin)
    headers.set('sec-fetch-site', 'same-origin')

    const method = request.method ?? 'GET'
    const hasBody = method !== 'GET' && method !== 'HEAD'
    const abort = new AbortController()
    response.on('close', () => {
      if (!response.writableEnded) abort.abort()
    })

    let upstream: Response
    try {
      const init: RequestInit & { duplex?: 'half' } = {
        method,
        headers,
        redirect: 'manual',
        signal: abort.signal,
        ...(hasBody ? { body: Readable.toWeb(request) as ReadableStream<Uint8Array>, duplex: 'half' as const } : {}),
      }
      upstream = await send(upstreamUrl, init)
    } catch (_error: unknown) {
      if (!response.headersSent && !response.destroyed) {
        writeJson(response, 502, { ok: false, error: 'host-transport-unavailable' })
      }
      return
    }

    const outgoing: Record<string, string | string[]> = {}
    for (const [key, value] of upstream.headers.entries()) {
      const lower = key.toLowerCase()
      if (WITHHELD_PROXY_HEADERS.has(lower)) continue
      if (lower === 'content-security-policy') {
        const cleaned = stripFrameAncestors(value)
        if (cleaned.length > 0) outgoing[key] = cleaned
        continue
      }
      outgoing[key] = value
    }

    const contentType = upstream.headers.get('content-type') ?? ''
    if (injectHtml && upstream.status === 200 && contentType.toLowerCase().includes('text/html')) {
      const rawHtml = await upstream.text()
      const patchedHtml = injectBridgeScript(rawHtml, injectedScript)
      outgoing['content-type'] = 'text/html; charset=utf-8'
      outgoing['cache-control'] = 'no-store'
      outgoing['set-cookie'] = `${IDE_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax`
      response.writeHead(200, outgoing)
      response.end(method === 'HEAD' ? undefined : patchedHtml)
      return
    }

    // Rewrite relative Host redirects so they stay on the IDE bridge origin.
    const location = outgoing.location
    if (typeof location === 'string' && location.startsWith(target.origin)) {
      outgoing.location = `http://127.0.0.1:${port}${location.slice(target.origin.length)}`
    }

    response.writeHead(upstream.status, outgoing)
    if (upstream.body === null || method === 'HEAD') {
      response.end()
      return
    }
    try {
      for await (const chunk of upstream.body) {
        if (abort.signal.aborted || response.destroyed) break
        if (!response.write(chunk) && !response.destroyed) {
          await new Promise<void>((resolve) => {
            const done = (): void => {
              response.off('drain', done)
              response.off('close', done)
              resolve()
            }
            response.once('drain', done)
            response.once('close', done)
          })
        }
      }
    } catch (_error: unknown) {
      // Aborted stream or upstream disconnect; close response cleanly.
    } finally {
      if (!response.writableEnded && !response.destroyed) response.end()
    }
  }

  const server = createServer({ requestTimeout: 0, headersTimeout: 10_000 }, (request, response) => {
    const address = server.address()
    if (typeof address !== 'object' || address === null) {
      writeJson(response, 503, { ok: false, error: 'bridge-unavailable' })
      return
    }
    const port = address.port
    const expectedHost = `127.0.0.1:${port}`
    if (request.headers.host !== expectedHost) {
      writeJson(response, 403, { ok: false, error: 'invalid-host' })
      return
    }

    let url: URL
    try {
      url = new URL(request.url ?? '/', `http://${expectedHost}`)
    } catch {
      writeJson(response, 400, { ok: false, error: 'invalid-url' })
      return
    }

    const method = request.method ?? 'GET'
    const pathname = url.pathname

    // 1. IDE plugin control API (must have Bearer token and no browser Origin header).
    if (pathname === '/ide-api/status' && method === 'GET') {
      if (request.headers.origin !== undefined || !bearerMatches(request.headers.authorization)) {
        writeJson(response, 403, { ok: false, error: 'invalid-ide-token' })
        return
      }
      writeJson(response, 200, {
        ok: true,
        value: {
          ready: options.host() !== undefined,
          bridgeId,
          appVersion: options.appVersion,
          port,
          workbenchClients: workbenchClients.size,
          ideClients: ideClients.size,
        },
      })
      return
    }

    if (pathname === '/ide-api/push' && method === 'POST') {
      if (request.headers.origin !== undefined || !bearerMatches(request.headers.authorization)) {
        writeJson(response, 403, { ok: false, error: 'invalid-ide-token' })
        return
      }
      void readJsonBody(request).then((raw) => {
        const parsed = pushCommandSchema.safeParse(raw)
        if (!parsed.success) {
          writeJson(response, 400, { ok: false, error: 'invalid-command' })
          return
        }
        const command = { ...parsed.data, id: parsed.data.id ?? randomUUID() }
        const serialized = JSON.stringify(command)
        const delivered = broadcastSse(workbenchClients, serialized)
        if (!delivered) enqueueCommand(serialized)
        writeJson(response, 200, { ok: true, value: { id: command.id, delivered, queued: !delivered } })
      }).catch(() => {
        if (!response.destroyed) writeJson(response, 400, { ok: false, error: 'invalid-request' })
      })
      return
    }

    if (pathname === '/ide-api/ide-events' && method === 'GET') {
      if (request.headers.origin !== undefined || !bearerMatches(request.headers.authorization)) {
        writeJson(response, 403, { ok: false, error: 'invalid-ide-token' })
        return
      }
      openSse(response, ideClients, false)
      return
    }

    // 2. Embedded workbench <-> bridge channels (require same-origin + token).
    if (pathname === '/ide-api/workbench-events' && method === 'GET') {
      const originHeader = request.headers.origin
      if ((originHeader !== undefined && originHeader !== `http://${expectedHost}`)
        || !tokenMatches(extractWebToken(request, url))) {
        writeJson(response, 403, { ok: false, error: 'invalid-ide-token' })
        return
      }
      openSse(response, workbenchClients, true)
      return
    }

    if (pathname === '/ide-api/action' && method === 'POST') {
      const originHeader = request.headers.origin
      if ((originHeader !== undefined && originHeader !== `http://${expectedHost}`)
        || !tokenMatches(extractWebToken(request, url))) {
        writeJson(response, 403, { ok: false, error: 'invalid-ide-token' })
        return
      }
      void readJsonBody(request).then((raw) => {
        const parsed = ideActionSchema.safeParse(raw)
        if (!parsed.success) {
          writeJson(response, 400, { ok: false, error: 'invalid-action' })
          return
        }
        const delivered = broadcastSse(ideClients, JSON.stringify(parsed.data))
        writeJson(response, 200, { ok: true, value: { delivered } })
      }).catch(() => {
        if (!response.destroyed) writeJson(response, 400, { ok: false, error: 'invalid-request' })
      })
      return
    }

    // 3. Authenticated Workbench Proxy (full Nous·Quest UI + APIs).
    const isHtmlEntry = (pathname === '/' || pathname === '/index.html') && (method === 'GET' || method === 'HEAD')
    const staticAllowed = isPublicStaticAsset(method, pathname)
    if (!staticAllowed && !tokenMatches(extractWebToken(request, url))) {
      writeJson(response, 403, { ok: false, error: 'invalid-ide-token' })
      return
    }
    const originHeader = request.headers.origin
    if (originHeader !== undefined && originHeader !== `http://${expectedHost}`) {
      writeJson(response, 403, { ok: false, error: 'invalid-origin' })
      return
    }

    void proxyHttpToHost(request, response, url, port, isHtmlEntry)
  })

  // 4. Authenticated WebSocket upgrade tunnel to the running Nous·Quest Host.
  server.on('upgrade', (request: IncomingMessage, clientSocket: Socket, head: Buffer) => {
    const address = server.address()
    if (typeof address !== 'object' || address === null) {
      clientSocket.destroy()
      return
    }
    const expectedHost = `127.0.0.1:${address.port}`
    if (request.headers.host !== expectedHost) {
      clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      clientSocket.destroy()
      return
    }
    let url: URL
    try {
      url = new URL(request.url ?? '/', `http://${expectedHost}`)
    } catch {
      clientSocket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
      clientSocket.destroy()
      return
    }
    const originHeader = request.headers.origin
    if ((originHeader !== undefined && originHeader !== `http://${expectedHost}`)
      || !tokenMatches(extractWebToken(request, url))) {
      clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      clientSocket.destroy()
      return
    }
    const host = options.host()
    if (host === undefined) {
      clientSocket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      clientSocket.destroy()
      return
    }

    const target = new URL(host.url)
    const upstreamPort = target.port.length > 0 ? Number.parseInt(target.port, 10) : (target.protocol === 'https:' ? 443 : 80)
    const rawRequestUrl = request.url ?? '/'
    const queryStart = rawRequestUrl.indexOf('?')
    const rawPath = queryStart === -1 ? rawRequestUrl : rawRequestUrl.slice(0, queryStart)
    const rawSearch = queryStart === -1 ? '' : rawRequestUrl.slice(queryStart)
    const upstreamPath = `${rawPath.startsWith('/') ? rawPath : url.pathname}${stripIdeSearchParams(rawSearch)}`

    const upstreamSocket = connectSocket(upstreamPort, target.hostname, () => {
      const lines: string[] = [`GET ${upstreamPath} HTTP/1.1`]
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) continue
        const lower = key.toLowerCase()
        if (lower === 'host' || lower === 'origin' || lower === 'cookie' || lower === 'sec-fetch-site' || lower === 'x-nq-ide-token') {
          continue
        }
        lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
      }
      lines.push(`Host: ${target.host}`)
      lines.push(`Origin: ${target.origin}`)
      lines.push(`Cookie: ${host.cookie}`)
      lines.push('Sec-Fetch-Site: same-origin')
      lines.push('', '')
      upstreamSocket.write(lines.join('\r\n'))
      if (head.byteLength > 0) upstreamSocket.write(head)
      clientSocket.pipe(upstreamSocket)
      upstreamSocket.pipe(clientSocket)
    })

    upgradeSockets.add(clientSocket)
    upgradeSockets.add(upstreamSocket)
    const teardown = (): void => {
      upgradeSockets.delete(clientSocket)
      upgradeSockets.delete(upstreamSocket)
      if (!clientSocket.destroyed) clientSocket.destroy()
      if (!upstreamSocket.destroyed) upstreamSocket.destroy()
    }
    upstreamSocket.on('error', teardown)
    clientSocket.on('error', teardown)
    upstreamSocket.on('close', teardown)
    clientSocket.on('close', teardown)
  })

  server.maxConnections = 64
  const stopServer = (): Promise<void> => new Promise<void>((resolve, reject) => {
    for (const client of workbenchClients) client.end()
    for (const client of ideClients) client.end()
    for (const sock of upgradeSockets) {
      if (!sock.destroyed) sock.destroy()
    }
    workbenchClients.clear()
    ideClients.clear()
    upgradeSockets.clear()
    server.close((error) => {
      if (error === undefined) resolve()
      else reject(error)
    })
    server.closeAllConnections()
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })

  const address = server.address()
  if (typeof address !== 'object' || address === null) {
    await stopServer()
    throw new Error('IDE bridge did not bind a loopback port')
  }

  const discoveryPath = join(options.directory, 'desktop.json')
  const temporaryPath = `${discoveryPath}.${process.pid}.${randomUUID()}.tmp`
  const discoveryPayload = JSON.stringify({
    version: 1,
    port: address.port,
    token,
    pid: process.pid,
    appVersion: options.appVersion,
    platform: process.platform,
  })
  try {
    await mkdir(dirname(discoveryPath), { recursive: true, mode: 0o700 })
    await writeFile(temporaryPath, discoveryPayload, { flag: 'wx', mode: 0o600 })
    await rename(temporaryPath, discoveryPath)
  } catch (error) {
    await Promise.allSettled([stopServer(), rm(temporaryPath, { force: true })])
    throw error
  }

  return {
    port: address.port,
    token,
    discoveryPath,
    stop: async () => {
      await rm(discoveryPath, { force: true })
      await stopServer()
    },
  }
}
