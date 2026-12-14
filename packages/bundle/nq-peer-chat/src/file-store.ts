/** Host-side disk-streaming file store for Peer Chat (unlimited file size, zero browser OOM, optional LAN direct TCP pull). */
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { isPrivateLanIp } from './lan-discovery.ts'

export const FILES_INIT_PATH = '/nq-peer-chat/files/init'
export const FILES_CHUNK_PATH = '/nq-peer-chat/files/chunk'
export const FILES_COMMIT_PATH = '/nq-peer-chat/files/commit'
export const FILES_DOWNLOAD_PATH = '/nq-peer-chat/files/download'
export const FILES_ITEM_PATH = '/nq-peer-chat/files/item'
export const FILES_LAN_TOKEN_PATH = '/nq-peer-chat/files/lan-token'
export const FILES_PULL_LAN_PATH = '/nq-peer-chat/files/pull-lan'

const FILE_ID_RE = /^[0-9a-f]{64}$/
const MAX_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024 // 4 MiB per HTTP chunk request
const MAX_READ_CHUNK_BYTES = 2 * 1024 * 1024
const LAN_TOKEN_TTL_MS = 10 * 60_000
const INLINE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export interface DiskFileMeta {
  fileId: string
  name: string
  mime: string
  size: number
  expectedDigest?: string
  digest?: string
  status: 'staging' | 'ready'
  createdAt: number
}

interface LanTokenRecord {
  fileId: string
  expiresAt: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitizeFileName(raw: string): string {
  return raw.replace(/[\/\\\x00-\x1f"<>|:*?]/g, '_').trim().slice(0, 180) || 'file'
}

function replyJson(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxBytes) { req.resume(); return null }
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return null }
}

async function readBinaryBody(req: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxBytes) { req.resume(); return null }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function hashFileStreaming(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath, { highWaterMark: 256 * 1024 })
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function detectSafeMime(filePath: string, declaredMime: string): Promise<string> {
  if (!INLINE_IMAGE_MIMES.has(declaredMime)) return declaredMime || 'application/octet-stream'
  let fh: fs.FileHandle | undefined
  try {
    fh = await fs.open(filePath, 'r')
    const header = Buffer.alloc(12)
    await fh.read(header, 0, 12, 0)
    const sig = header.toString('hex')
    const ok = (declaredMime === 'image/png' && sig.startsWith('89504e470d0a1a0a'))
      || (declaredMime === 'image/jpeg' && sig.startsWith('ffd8ff'))
      || (declaredMime === 'image/gif' && (sig.startsWith('474946383761') || sig.startsWith('474946383961')))
      || (declaredMime === 'image/webp' && sig.startsWith('52494646') && sig.slice(16, 24) === '57454250')
    return ok ? declaredMime : 'application/octet-stream'
  } catch {
    return 'application/octet-stream'
  } finally {
    await fh?.close().catch(() => {})
  }
}

/** Disk-backed streaming file repository under `~/.dsh/peer-chat/files`. */
export class DiskFileStore {
  readonly rootDir: string
  private lanTokens = new Map<string, LanTokenRecord>()

  constructor(rootDir?: string) {
    this.rootDir = rootDir ?? join(resolveDshHome(), 'peer-chat', 'files')
  }

  private async ensureRoot(): Promise<void> {
    await fs.mkdir(this.rootDir, { recursive: true })
  }

  private assertFileId(fileId: string): void {
    if (!FILE_ID_RE.test(fileId)) throw new Error('Invalid file ID')
  }

  private binPath(fileId: string): string {
    this.assertFileId(fileId)
    return join(this.rootDir, `${fileId}.bin`)
  }

  private metaPath(fileId: string): string {
    this.assertFileId(fileId)
    return join(this.rootDir, `${fileId}.meta.json`)
  }

  async readMeta(fileId: string): Promise<DiskFileMeta | null> {
    try {
      const raw = await fs.readFile(this.metaPath(fileId), 'utf8')
      return JSON.parse(raw) as DiskFileMeta
    } catch {
      return null
    }
  }

  private async writeMeta(meta: DiskFileMeta): Promise<void> {
    await fs.writeFile(this.metaPath(meta.fileId), JSON.stringify(meta), 'utf8')
  }

  /** Create a staging file on disk (no hard size cap). */
  async initFile(input: { name: string; mime?: string; size: number; expectedDigest?: string }): Promise<DiskFileMeta> {
    if (!Number.isSafeInteger(input.size) || input.size < 1) throw new Error('Invalid file size')
    if (input.expectedDigest !== undefined && !FILE_ID_RE.test(input.expectedDigest)) throw new Error('Invalid expected digest')
    await this.ensureRoot()
    const fileId = randomBytes(32).toString('hex')
    const meta: DiskFileMeta = {
      fileId,
      name: sanitizeFileName(input.name),
      mime: (input.mime ?? 'application/octet-stream').slice(0, 100) || 'application/octet-stream',
      size: input.size,
      ...(input.expectedDigest ? { expectedDigest: input.expectedDigest } : {}),
      status: 'staging',
      createdAt: Date.now(),
    }
    await fs.writeFile(this.binPath(fileId), Buffer.alloc(0))
    await this.writeMeta(meta)
    return meta
  }

  /** Stream-write a chunk at an exact byte offset on disk without buffering the whole file. */
  async writeChunk(fileId: string, offset: number, data: Buffer): Promise<{ written: number; nextOffset: number }> {
    const meta = await this.readMeta(fileId)
    if (!meta || meta.status !== 'staging') throw new Error('Staging file not found')
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + data.byteLength > meta.size) {
      throw new Error('Chunk offset out of range')
    }
    const fh = await fs.open(this.binPath(fileId), 'r+')
    try {
      await fh.write(data, 0, data.byteLength, offset)
    } finally {
      await fh.close()
    }
    return { written: data.byteLength, nextOffset: offset + data.byteLength }
  }

  /** Verify file length and streaming SHA-256 on disk, then mark ready. */
  async commitFile(fileId: string): Promise<DiskFileMeta & { path: string }> {
    const meta = await this.readMeta(fileId)
    if (!meta) throw new Error('File not found')
    const filePath = this.binPath(fileId)
    const stat = await fs.stat(filePath)
    if (stat.size !== meta.size) {
      await this.deleteFile(fileId)
      throw new Error(`Incomplete file: expected ${meta.size} bytes, got ${stat.size}`)
    }
    const digest = await hashFileStreaming(filePath)
    if (meta.expectedDigest && digest !== meta.expectedDigest) {
      await this.deleteFile(fileId)
      throw new Error('File SHA-256 verification failed')
    }
    meta.digest = digest
    meta.mime = await detectSafeMime(filePath, meta.mime)
    meta.status = 'ready'
    await this.writeMeta(meta)
    return { ...meta, path: filePath }
  }

  /** Read an exact byte slice from disk for streaming transmission over WebRTC DataChannel. */
  async readChunk(fileId: string, offset: number, length: number): Promise<Buffer> {
    const meta = await this.readMeta(fileId)
    if (!meta || meta.status !== 'ready') throw new Error('Ready file not found')
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= meta.size) throw new Error('Offset out of range')
    const capped = Math.min(Math.max(1, Math.floor(length)), MAX_READ_CHUNK_BYTES, meta.size - offset)
    const buffer = Buffer.allocUnsafe(capped)
    const fh = await fs.open(this.binPath(fileId), 'r')
    try {
      const { bytesRead } = await fh.read(buffer, 0, capped, offset)
      return bytesRead === capped ? buffer : buffer.subarray(0, bytesRead)
    } finally {
      await fh.close()
    }
  }

  /** Issue a short-lived unguessable LAN token for Host-to-Host gigabit file streaming. */
  async issueLanToken(fileId: string): Promise<string> {
    const meta = await this.readMeta(fileId)
    if (!meta || meta.status !== 'ready') throw new Error('Ready file not found')
    const now = Date.now()
    for (const [key, rec] of this.lanTokens) {
      if (rec.expiresAt <= now) this.lanTokens.delete(key)
    }
    const token = randomBytes(32).toString('hex')
    this.lanTokens.set(token, { fileId, expiresAt: now + LAN_TOKEN_TTL_MS })
    return token
  }

  /** Resolve a LAN transfer token to a fileId (keeps valid until TTL so retries succeed). */
  resolveLanToken(token: string): string | null {
    if (!FILE_ID_RE.test(token)) return null
    const record = this.lanTokens.get(token)
    if (!record) return null
    if (record.expiresAt <= Date.now()) {
      this.lanTokens.delete(token)
      return null
    }
    return record.fileId
  }

  /** Stream a ready file directly to an HTTP response (supports Range for video/large downloads). */
  async streamToResponse(fileId: string, req: IncomingMessage, res: ServerResponse, inline = true): Promise<void> {
    const meta = await this.readMeta(fileId)
    if (!meta || meta.status !== 'ready') {
      replyJson(res, 404, { error: 'not-found' })
      return
    }
    const filePath = this.binPath(fileId)
    if (!existsSync(filePath)) {
      replyJson(res, 404, { error: 'missing-data' })
      return
    }
    const contentType = inline && INLINE_IMAGE_MIMES.has(meta.mime) ? meta.mime : 'application/octet-stream'
    const encodedName = encodeURIComponent(meta.name)
    const disposition = inline && INLINE_IMAGE_MIMES.has(meta.mime)
      ? `inline; filename*=UTF-8''${encodedName}`
      : `attachment; filename*=UTF-8''${encodedName}`

    const rangeHeader = req.headers.range
    if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.slice(6).split('-')
      const start = startStr ? Number(startStr) : 0
      const end = endStr ? Math.min(Number(endStr), meta.size - 1) : meta.size - 1
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= meta.size) {
        res.writeHead(416, { 'content-range': `bytes */${meta.size}` })
        res.end()
        return
      }
      res.writeHead(206, {
        'content-type': contentType,
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${meta.size}`,
        'accept-ranges': 'bytes',
        'content-disposition': disposition,
        'cache-control': 'private, max-age=3600',
      })
      createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 }).pipe(res)
      return
    }

    res.writeHead(200, {
      'content-type': contentType,
      'content-length': String(meta.size),
      'accept-ranges': 'bytes',
      'content-disposition': disposition,
      'cache-control': 'private, max-age=3600',
    })
    createReadStream(filePath, { highWaterMark: 256 * 1024 }).pipe(res)
  }

  /** Pull a file directly Host-to-Host over private LAN HTTP straight to disk with streaming SHA-256! */
  async pullFromLanPeer(input: {
    ip: string
    port: number
    token: string
    name: string
    mime: string
    size: number
    expectedDigest: string
  }): Promise<DiskFileMeta & { path: string }> {
    if (!isPrivateLanIp(input.ip)) throw new Error('Target IP is not a private LAN address')
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw new Error('Invalid LAN port')
    if (!FILE_ID_RE.test(input.token)) throw new Error('Invalid LAN file token')
    const meta = await this.initFile({
      name: input.name,
      mime: input.mime,
      size: input.size,
      expectedDigest: input.expectedDigest,
    })
    const filePath = this.binPath(meta.fileId)
    try {
      await new Promise<void>((resolve, reject) => {
        const req = http.request({
          host: input.ip,
          port: input.port,
          path: `/lan-file?token=${input.token}`,
          method: 'GET',
        }, (res) => {
          if (res.statusCode !== 200) {
            res.resume()
            reject(new Error(`LAN file pull failed (${res.statusCode ?? 0})`))
            return
          }
          let received = 0
          const out = createWriteStream(filePath, { highWaterMark: 256 * 1024 })
          res.on('data', (chunk: Buffer) => {
            received += chunk.byteLength
            if (received > input.size) {
              req.destroy(new Error('LAN peer sent more bytes than declared'))
              out.destroy()
            }
          })
          res.pipe(out)
          out.on('finish', () => resolve())
          out.on('error', reject)
          res.on('error', reject)
        })
        req.on('error', reject)
        req.end()
      })
      return await this.commitFile(meta.fileId)
    } catch (error) {
      await this.deleteFile(meta.fileId)
      throw error
    }
  }

  async deleteFile(fileId: string): Promise<void> {
    try { await fs.unlink(this.binPath(fileId)) } catch { /* ignore */ }
    try { await fs.unlink(this.metaPath(fileId)) } catch { /* ignore */ }
  }
}

/** Register owner-only disk-streaming file store endpoints on Host webServer. */
export function registerDiskFileStore(ctx: Context, store = new DiskFileStore()): DiskFileStore {
  const authorize = (req: IncomingMessage, res: ServerResponse): boolean => {
    const admission = ctx.connection.admit(req)
    if ('rejection' in admission) { replyJson(res, admission.rejection, { error: 'unauthorized' }); return false }
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    if (admission.peer.principal.kind !== 'owner') { replyJson(res, 403, { error: 'forbidden' }); return false }
    return true
  }

  const queryParams = (req: IncomingMessage) => new URL(req.url ?? '/', 'http://127.0.0.1').searchParams

  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({
        kind: 'exact',
        path: FILES_INIT_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body) || typeof body.name !== 'string' || typeof body.size !== 'number') {
            replyJson(res, 400, { error: 'invalid-init' }); return
          }
          try {
            const meta = await store.initFile({
              name: body.name,
              ...(typeof body.mime === 'string' ? { mime: body.mime } : {}),
              size: body.size,
              ...(typeof body.expectedDigest === 'string' ? { expectedDigest: body.expectedDigest } : {}),
            })
            replyJson(res, 200, meta)
          } catch (error) {
            replyJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: FILES_CHUNK_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          const params = queryParams(req)
          const fileId = params.get('fileId') ?? ''
          const offset = Number(params.get('offset') ?? '-1')
          if (req.method === 'POST') {
            const data = await readBinaryBody(req, MAX_UPLOAD_CHUNK_BYTES)
            if (!data) { replyJson(res, 413, { error: 'chunk-too-large' }); return }
            try {
              const result = await store.writeChunk(fileId, offset, data)
              replyJson(res, 200, result)
            } catch (error) {
              replyJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
            }
            return
          }
          if (req.method === 'GET') {
            const length = Number(params.get('length') ?? '65536')
            try {
              const data = await store.readChunk(fileId, offset, length)
              res.writeHead(200, {
                'content-type': 'application/octet-stream',
                'content-length': String(data.byteLength),
                'cache-control': 'no-store',
              })
              res.end(data)
            } catch (error) {
              replyJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
            }
            return
          }
          replyJson(res, 405, { error: 'method-not-allowed' })
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: FILES_COMMIT_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const fileId = queryParams(req).get('fileId') ?? ''
          try {
            const committed = await store.commitFile(fileId)
            replyJson(res, 200, committed)
          } catch (error) {
            replyJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: FILES_DOWNLOAD_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'GET') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const params = queryParams(req)
          const fileId = params.get('fileId') ?? ''
          const inline = params.get('download') !== '1'
          await store.streamToResponse(fileId, req, res, inline)
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: FILES_ITEM_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'DELETE') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const fileId = queryParams(req).get('fileId') ?? ''
          await store.deleteFile(fileId)
          replyJson(res, 200, { deleted: true })
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: FILES_LAN_TOKEN_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body) || typeof body.fileId !== 'string') { replyJson(res, 400, { error: 'invalid-request' }); return }
          try {
            const token = await store.issueLanToken(body.fileId)
            replyJson(res, 200, { token })
          } catch (error) {
            replyJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: FILES_PULL_LAN_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body)
            || typeof body.ip !== 'string'
            || typeof body.port !== 'number'
            || typeof body.token !== 'string'
            || typeof body.name !== 'string'
            || typeof body.mime !== 'string'
            || typeof body.size !== 'number'
            || typeof body.expectedDigest !== 'string') {
            replyJson(res, 400, { error: 'invalid-pull' }); return
          }
          try {
            const committed = await store.pullFromLanPeer({
              ip: body.ip,
              port: body.port,
              token: body.token,
              name: body.name,
              mime: body.mime,
              size: body.size,
              expectedDigest: body.expectedDigest,
            })
            replyJson(res, 200, committed)
          } catch (error) {
            replyJson(res, 502, { error: error instanceof Error ? error.message : String(error) })
          }
        },
      }),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'peer-chat: disk file store')

  return store
}
