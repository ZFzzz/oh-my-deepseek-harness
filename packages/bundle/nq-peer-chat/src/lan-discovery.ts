/** Host-side LAN UDP auto-discovery and direct local HTTP signaling for Peer Chat (Mode A). */
import dgram, { type Socket } from 'node:dgram'
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import os from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'

export const LAN_ANNOUNCE_PATH = '/nq-peer-chat/lan/announce'
export const LAN_PEERS_PATH = '/nq-peer-chat/lan/peers'
export const LAN_SIGNAL_PATH = '/nq-peer-chat/lan/signal'
export const LAN_EVENTS_PATH = '/nq-peer-chat/lan/events'
export const LAN_SELF_PATH = '/nq-peer-chat/lan/self'
export const LAN_PROBE_PATH = '/nq-peer-chat/lan/probe'

const BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** Encode a private IPv4 address + TCP port into a short ToDesk-style code (`NQ-XXXXX-XXXXX`). */
export function encodeLanDirectCode(ip: string, port: number): string {
  const parts = ip.trim().split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return ''
  if (!Number.isInteger(port) || port < 1 || port > 65535) return ''
  const bytes = [parts[0]!, parts[1]!, parts[2]!, parts[3]!, (port >> 8) & 0xff, port & 0xff]
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += BASE32_ALPHABET[(value >> bits) & 31]!
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]!
  return `NQ-${out.slice(0, 5)}-${out.slice(5, 10)}`
}

/** Decode either a compact `NQ-XXXXX-XXXXX` code or a plain `IP:port` address. */
export function parseLanDirectCode(raw: string): { ip: string; port: number } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  // 1. Plain IPv4:port (e.g. 10.20.3.45:51234 or http://10.20.3.45:51234)
  const strippedProto = trimmed.replace(/^https?:\/\//iu, '').replace(/\/.*$/u, '')
  const ipPortMatch = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/u.exec(strippedProto)
  if (ipPortMatch) {
    const ip = ipPortMatch[1]!
    const port = Number(ipPortMatch[2])
    if (isPrivateLanIp(ip) && Number.isInteger(port) && port >= 1 && port <= 65535) {
      return { ip, port }
    }
    return null
  }
  // 2. Compact code: NQ-XXXXX-XXXXX (case-insensitive, tolerant of spaces/dashes/O->0/I,L->1)
  const compact = trimmed.toUpperCase().replace(/^NQ[-_\s]*/u, '').replace(/[-\s_]/gu, '')
    .replaceAll('O', '0').replaceAll('I', '1').replaceAll('L', '1')
  if (compact.length !== 10) return null
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const ch of compact) {
    const idx = BASE32_ALPHABET.indexOf(ch)
    if (idx < 0) return null
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((value >> bits) & 0xff)
    }
  }
  if (bytes.length < 6) return null
  const ip = `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`
  const port = ((bytes[4]! << 8) | bytes[5]!)
  if (!isPrivateLanIp(ip) || port < 1 || port > 65535) return null
  return { ip, port }
}

function listLocalLanIps(): string[] {
  const candidates: Array<{ ip: string; rank: number }> = []
  try {
    const interfaces = os.networkInterfaces()
    for (const entries of Object.values(interfaces)) {
      if (!entries) continue
      for (const entry of entries) {
        if (entry.family !== 'IPv4' || entry.internal) continue
        const ip = normalizeIp(entry.address)
        if (!isPrivateLanIp(ip) || ip.startsWith('169.254.')) continue
        const rank = ip.startsWith('192.168.') ? 1
          : ip.startsWith('10.') ? 2
            : ip.startsWith('172.') ? 3
              : 4
        candidates.push({ ip, rank })
      }
    }
  } catch { /* ignore */ }
  candidates.sort((a, b) => a.rank - b.rank || a.ip.localeCompare(b.ip))
  return [...new Set(candidates.map(c => c.ip))]
}

const DEFAULT_UDP_PORT = 48783
const MULTICAST_ADDR = '239.255.78.81'
const BEACON_INTERVAL_MS = 3_000
const PEER_TTL_MS = 12_000
const PRUNE_INTERVAL_MS = 4_000
const KEEPALIVE_INTERVAL_MS = 20_000
const MAX_SIGNAL_BODY_BYTES = 128 * 1024
const MAX_ANNOUNCE_BODY_BYTES = 16 * 1024
const MAX_PEERS = 64
const MAX_QUEUED_SIGNALS = 32
const QUEUED_SIGNAL_TTL_MS = 15_000
const PEER_ID_PATTERN = /^[0-9a-f]{64}$/

export interface LanPeerInfo {
  peerId: string
  displayName: string
  publicKey: Record<string, unknown>
  ip: string
  port: number
  lastSeen: number
}

export interface LanSignalEnvelope {
  from: string
  payload: Record<string, unknown>
  remoteIp?: string
}

export interface LanDiscoveryOptions {
  udpPort?: number
  disableUdp?: boolean
  peerTtlMs?: number
  serveLanFile?: (token: string, req: IncomingMessage, res: ServerResponse) => Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeIp(raw: string | undefined): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  if (trimmed.startsWith('::ffff:')) return trimmed.slice(7)
  const zoneIndex = trimmed.indexOf('%')
  return zoneIndex >= 0 ? trimmed.slice(0, zoneIndex) : trimmed
}

/** Check whether an IP address belongs to a private LAN, link-local, or loopback network. */
export function isPrivateLanIp(raw: string | undefined): boolean {
  const ip = normalizeIp(raw)
  if (!ip) return false
  if (ip === '::1') return true
  if (/^fe[89ab][0-9a-f]:/i.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip)) return true
  const parts = ip.split('.')
  if (parts.length !== 4) return false
  const octets = parts.map(part => (/^\d{1,3}$/.test(part) ? Number(part) : -1))
  if (octets.some(octet => octet < 0 || octet > 255)) return false
  const [a, b] = octets as [number, number, number, number]
  if (a === 10) return true
  if (a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT / Tailscale-style intranet
  return false
}

function replyJson(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const contentType = req.headers['content-type']?.split(';')[0]?.trim()
  if (contentType && contentType !== 'application/json') return null
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxBytes) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

function isValidPublicKey(value: unknown): value is Record<string, unknown> {
  return isRecord(value)
    && value.kty === 'EC'
    && value.crv === 'P-256'
    && typeof value.x === 'string' && value.x.length > 0 && value.x.length < 256
    && typeof value.y === 'string' && value.y.length > 0 && value.y.length < 256
}

function broadcastTargets(): string[] {
  const targets = new Set<string>([MULTICAST_ADDR, '255.255.255.255'])
  try {
    const interfaces = os.networkInterfaces()
    for (const entries of Object.values(interfaces)) {
      if (!entries) continue
      for (const entry of entries) {
        if (entry.family !== 'IPv4' || entry.internal) continue
        const ipParts = entry.address.split('.').map(Number)
        const maskParts = entry.netmask.split('.').map(Number)
        if (ipParts.length === 4 && maskParts.length === 4) {
          const bcast = ipParts.map((octet, index) => (octet | (~maskParts[index]! & 255))).join('.')
          targets.add(bcast)
        }
      }
    }
  } catch { /* fallback to multicast + global broadcast */ }
  return [...targets]
}

/** Standalone LAN discovery + direct HTTP signaling node. */
export class LanDiscoveryService {
  private readonly udpPort: number
  private readonly peerTtlMs: number
  private readonly disableUdp: boolean
  private readonly serveLanFile: ((token: string, req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  private udp: Socket | undefined
  private signalServer: Server | undefined
  private signalPort = 0
  private selfAnnouncement?: { peerId: string; displayName: string; publicKey: Record<string, unknown> }
  private peers = new Map<string, LanPeerInfo>()
  private sseClients = new Set<ServerResponse>()
  private queuedSignals: Array<{ envelope: LanSignalEnvelope; receivedAt: number }> = []
  private beaconTimer?: ReturnType<typeof setInterval>
  private pruneTimer?: ReturnType<typeof setInterval>
  private keepaliveTimer?: ReturnType<typeof setInterval>
  private disposed = false

  constructor(options: LanDiscoveryOptions = {}) {
    this.udpPort = options.udpPort ?? DEFAULT_UDP_PORT
    this.peerTtlMs = options.peerTtlMs ?? PEER_TTL_MS
    this.disableUdp = options.disableUdp ?? false
    this.serveLanFile = options.serveLanFile
  }

  get port(): number { return this.signalPort }
  get udpActive(): boolean { return this.udp !== undefined }

  async start(): Promise<void> {
    if (this.disposed) return
    await this.startSignalServer()
    if (!this.disableUdp) this.startUdpSocket()
    this.beaconTimer = setInterval(() => { this.sendBeacon() }, BEACON_INTERVAL_MS)
    this.beaconTimer.unref?.()
    this.pruneTimer = setInterval(() => { this.pruneExpiredPeers() }, PRUNE_INTERVAL_MS)
    this.pruneTimer.unref?.()
    this.keepaliveTimer = setInterval(() => {
      for (const client of this.sseClients) {
        if (!client.writableEnded) client.write(': keepalive\n\n')
      }
    }, KEEPALIVE_INTERVAL_MS)
    this.keepaliveTimer.unref?.()
  }

  private async startSignalServer(): Promise<void> {
    const server = http.createServer((req, res) => {
      void this.handleIncomingSignalHttp(req, res)
    })
    this.signalServer = server
    await new Promise<void>((resolve) => {
      server.once('error', () => { resolve() })
      server.listen(0, '0.0.0.0', () => {
        const address = server.address()
        if (address && typeof address === 'object') this.signalPort = address.port
        resolve()
      })
    })
  }

  private startUdpSocket(): void {
    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      socket.on('error', () => {
        // Gracefully degrade if UDP port is blocked or unavailable on this host.
        if (this.udp === socket) this.udp = undefined
        try { socket.close() } catch { /* ignore */ }
      })
      socket.on('message', (msg, rinfo) => {
        this.handleUdpBeacon(msg, rinfo.address)
      })
      socket.bind(this.udpPort, () => {
        if (this.disposed) {
          try { socket.close() } catch { /* ignore */ }
          return
        }
        try { socket.setBroadcast(true) } catch { /* ignore */ }
        try { socket.setMulticastTTL(1) } catch { /* ignore */ }
        try { socket.addMembership(MULTICAST_ADDR) } catch { /* ignore */ }
        this.udp = socket
        this.sendBeacon()
      })
    } catch { /* ignore */ }
  }

  private async handleIncomingSignalHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const remoteIp = normalizeIp(req.socket.remoteAddress)
    if (!isPrivateLanIp(remoteIp)) {
      replyJson(res, 403, { error: 'lan-only' })
      return
    }
    if (req.method === 'GET' && req.url === '/lan-hello') {
      if (!this.selfAnnouncement || this.signalPort === 0) {
        replyJson(res, 503, { error: 'peer-not-ready' })
        return
      }
      replyJson(res, 200, {
        v: 1,
        peerId: this.selfAnnouncement.peerId,
        displayName: this.selfAnnouncement.displayName,
        publicKey: this.selfAnnouncement.publicKey,
        port: this.signalPort,
      })
      return
    }
    if (req.method === 'GET' && req.url?.startsWith('/lan-file?') && this.serveLanFile) {
      const token = new URL(req.url, 'http://127.0.0.1').searchParams.get('token') ?? ''
      await this.serveLanFile(token, req, res)
      return
    }
    if (req.method !== 'POST' || req.url !== '/lan-signal') {
      replyJson(res, 404, { error: 'not-found' })
      return
    }
    const body = await readJsonBody(req, MAX_SIGNAL_BODY_BYTES)
    if (!isRecord(body) || typeof body.from !== 'string' || !PEER_ID_PATTERN.test(body.from) || !isRecord(body.payload)) {
      replyJson(res, 400, { error: 'invalid-signal' })
      return
    }
    const envelope: LanSignalEnvelope = { from: body.from, payload: body.payload, remoteIp }
    this.emitSignal(envelope)
    replyJson(res, 200, { ok: true })
  }

  /** Announce the local Peer Chat identity on the LAN. */
  announce(peerId: string, displayName: string, publicKey: Record<string, unknown>): void {
    this.selfAnnouncement = { peerId, displayName: displayName.slice(0, 100), publicKey }
    this.peers.delete(peerId)
    this.sendBeacon()
  }

  /** List currently discovered LAN peers (excluding self). */
  listPeers(): LanPeerInfo[] {
    this.pruneExpiredPeers(false)
    return [...this.peers.values()].sort((a, b) => a.displayName.localeCompare(b.displayName))
  }

  /** Describe this device's direct LAN connection addresses and compact short code. */
  getSelfInfo(): { ips: string[]; port: number; lanAddress: string; lanCode: string } {
    const ips = listLocalLanIps()
    const primary = ips[0] ?? '127.0.0.1'
    const lanAddress = this.signalPort > 0 ? `${primary}:${this.signalPort}` : ''
    const lanCode = this.signalPort > 0 ? encodeLanDirectCode(primary, this.signalPort) : ''
    return { ips, port: this.signalPort, lanAddress, lanCode }
  }

  /** Directly probe another device on the intranet (works across subnets where UDP broadcast cannot reach). */
  async probePeer(ip: string, port: number): Promise<LanPeerInfo> {
    const normalized = normalizeIp(ip)
    if (!isPrivateLanIp(normalized)) throw new Error('目标地址不是有效的内网 IP')
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('目标端口无效')

    const parsed = await new Promise<unknown>((resolve, reject) => {
      const req = http.request({
        host: normalized,
        port,
        path: '/lan-hello',
        method: 'GET',
        timeout: 5_000,
      }, (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_ANNOUNCE_BODY_BYTES) {
            req.destroy(new Error('响应体过大'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`对方设备未就绪（HTTP ${res.statusCode ?? 0}），请确认对方已打开「互联聊天」`))
            return
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            reject(new Error('无法解析对方设备信息'))
          }
        })
      })
      req.on('timeout', () => { req.destroy(new Error(`连接 ${normalized}:${port} 超时，请确认双方内网互通且防火墙允许访问`)) })
      req.on('error', (err) => { reject(new Error(`无法连接 ${normalized}:${port}（${err.message}）`)) })
      req.end()
    })

    if (!isRecord(parsed) || parsed.v !== 1
      || typeof parsed.peerId !== 'string' || !PEER_ID_PATTERN.test(parsed.peerId)
      || typeof parsed.displayName !== 'string'
      || !isValidPublicKey(parsed.publicKey)) {
      throw new Error('对方返回的设备身份信息无效')
    }
    if (this.selfAnnouncement?.peerId === parsed.peerId) {
      throw new Error('不能连接当前设备自己')
    }
    const info: LanPeerInfo = {
      peerId: parsed.peerId,
      displayName: parsed.displayName.slice(0, 100) || 'NousQuest',
      publicKey: { kty: parsed.publicKey.kty, crv: parsed.publicKey.crv, x: parsed.publicKey.x, y: parsed.publicKey.y },
      ip: normalized,
      port,
      lastSeen: Date.now(),
    }
    this.peers.set(info.peerId, info)
    this.broadcastSse('peers', { peers: this.listPeers(), port: this.signalPort, self: this.getSelfInfo() })
    return info
  }

  /** Ingest a LAN beacon packet (also callable directly in tests). */
  handleUdpBeacon(msg: Buffer, remoteAddress: string): void {
    if (msg.byteLength > 4096) return
    const ip = normalizeIp(remoteAddress)
    if (!isPrivateLanIp(ip)) return
    let parsed: unknown
    try { parsed = JSON.parse(msg.toString('utf8')) } catch { return }
    if (!isRecord(parsed) || parsed.v !== 1) return
    if (typeof parsed.peerId !== 'string' || !PEER_ID_PATTERN.test(parsed.peerId)) return
    if (typeof parsed.displayName !== 'string' || !isValidPublicKey(parsed.publicKey)) return
    if (typeof parsed.port !== 'number' || !Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535) return
    if (this.selfAnnouncement?.peerId === parsed.peerId) return

    const existing = this.peers.get(parsed.peerId)
    if (!existing && this.peers.size >= MAX_PEERS) return
    const next: LanPeerInfo = {
      peerId: parsed.peerId,
      displayName: parsed.displayName.slice(0, 100) || 'NousQuest',
      publicKey: { kty: parsed.publicKey.kty, crv: parsed.publicKey.crv, x: parsed.publicKey.x, y: parsed.publicKey.y },
      ip,
      port: parsed.port,
      lastSeen: Date.now(),
    }
    const changed = !existing
      || existing.displayName !== next.displayName
      || existing.ip !== next.ip
      || existing.port !== next.port
    this.peers.set(parsed.peerId, next)
    if (changed) this.broadcastSse('peers', { peers: this.listPeers(), port: this.signalPort })
  }

  /** Forward a signed WebRTC offer/answer directly to another peer's local LAN HTTP endpoint. */
  async forwardSignal(ip: string, port: number, payload: Record<string, unknown>, fromPeerId?: string): Promise<void> {
    const normalized = normalizeIp(ip)
    if (!isPrivateLanIp(normalized)) throw new Error('Target IP is not a private LAN address')
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid target port')
    const from = fromPeerId ?? this.selfAnnouncement?.peerId ?? (typeof payload.from === 'string' ? payload.from : '')
    if (!PEER_ID_PATTERN.test(from)) throw new Error('Invalid sender peer ID')
    const body = Buffer.from(JSON.stringify({ from, payload }), 'utf8')
    if (body.byteLength > MAX_SIGNAL_BODY_BYTES) throw new Error('Signal payload too large')

    await new Promise<void>((resolve, reject) => {
      const req = http.request({
        host: normalized,
        port,
        path: '/lan-signal',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': body.byteLength },
        timeout: 5_000,
      }, (res) => {
        res.resume()
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) resolve()
        else reject(new Error(`LAN peer rejected signal (${res.statusCode ?? 0})`))
      })
      req.on('timeout', () => { req.destroy(new Error('LAN signal timed out')) })
      req.on('error', reject)
      req.end(body)
    })
  }

  /** Attach an SSE response stream for real-time LAN peers and incoming LAN signals. */
  attachSse(res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-store',
      connection: 'keep-alive',
    })
    this.sseClients.add(res)
    this.writeSse(res, 'peers', { peers: this.listPeers(), port: this.signalPort })
    const now = Date.now()
    const pending = this.queuedSignals.filter(entry => now - entry.receivedAt <= QUEUED_SIGNAL_TTL_MS)
    this.queuedSignals = []
    for (const entry of pending) this.writeSse(res, 'signal', entry.envelope)
    res.on('close', () => { this.sseClients.delete(res) })
  }

  private emitSignal(envelope: LanSignalEnvelope): void {
    if (this.sseClients.size === 0) {
      const now = Date.now()
      this.queuedSignals = this.queuedSignals.filter(entry => now - entry.receivedAt <= QUEUED_SIGNAL_TTL_MS)
      if (this.queuedSignals.length >= MAX_QUEUED_SIGNALS) this.queuedSignals.shift()
      this.queuedSignals.push({ envelope, receivedAt: now })
      return
    }
    this.broadcastSse('signal', envelope)
  }

  private writeSse(res: ServerResponse, event: string, data: object): void {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  private broadcastSse(event: string, data: object): void {
    for (const client of this.sseClients) this.writeSse(client, event, data)
  }

  private sendBeacon(): void {
    if (!this.udp || !this.selfAnnouncement || this.signalPort === 0) return
    const payload = Buffer.from(JSON.stringify({
      v: 1,
      peerId: this.selfAnnouncement.peerId,
      displayName: this.selfAnnouncement.displayName,
      publicKey: this.selfAnnouncement.publicKey,
      port: this.signalPort,
    }), 'utf8')
    for (const target of broadcastTargets()) {
      try { this.udp.send(payload, this.udpPort, target, () => { /* ignore transient send errors */ }) } catch { /* ignore */ }
    }
  }

  pruneExpiredPeers(notify = true): void {
    const cutoff = Date.now() - this.peerTtlMs
    let removed = false
    for (const [peerId, peer] of this.peers) {
      if (peer.lastSeen < cutoff) {
        this.peers.delete(peerId)
        removed = true
      }
    }
    if (removed && notify) this.broadcastSse('peers', { peers: this.listPeers(), port: this.signalPort })
  }

  dispose(): void {
    this.disposed = true
    if (this.beaconTimer) clearInterval(this.beaconTimer)
    if (this.pruneTimer) clearInterval(this.pruneTimer)
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer)
    for (const client of this.sseClients) {
      try { client.end() } catch { /* ignore */ }
    }
    this.sseClients.clear()
    try { this.udp?.close() } catch { /* ignore */ }
    this.udp = undefined
    try { this.signalServer?.close() } catch { /* ignore */ }
    this.signalServer = undefined
  }
}

/** Register owner-only LAN discovery and local signaling endpoints on the Host webServer. */
export function registerLanDiscovery(ctx: Context, options: LanDiscoveryOptions = {}): LanDiscoveryService {
  const service = new LanDiscoveryService(options)
  void service.start()

  const authorize = (req: IncomingMessage, res: ServerResponse): boolean => {
    const admission = ctx.connection.admit(req)
    if ('rejection' in admission) {
      replyJson(res, admission.rejection, { error: 'unauthorized' })
      return false
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- non-owner principal kinds may be added by other plugins.
    if (admission.peer.principal.kind !== 'owner') {
      replyJson(res, 403, { error: 'forbidden' })
      return false
    }
    return true
  }

  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({
        kind: 'exact',
        path: LAN_ANNOUNCE_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req, MAX_ANNOUNCE_BODY_BYTES)
          if (!isRecord(body)
            || typeof body.peerId !== 'string' || !PEER_ID_PATTERN.test(body.peerId)
            || typeof body.displayName !== 'string'
            || !isValidPublicKey(body.publicKey)) {
            replyJson(res, 400, { error: 'invalid-announce' })
            return
          }
          service.announce(body.peerId, body.displayName, body.publicKey)
          replyJson(res, 200, { ok: true, port: service.port, active: service.udpActive, self: service.getSelfInfo() })
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LAN_SELF_PATH,
        handler: (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'GET') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          replyJson(res, 200, service.getSelfInfo())
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LAN_PROBE_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req, 4096)
          const rawCode = isRecord(body) && typeof body.code === 'string' ? body.code : ''
          const parsed = parseLanDirectCode(rawCode)
          if (!parsed) {
            replyJson(res, 400, { error: '内网连接码格式无效，请输入 NQ-XXXXX-XXXXX 或 内网IP:端口（例如 10.20.1.5:51234）' })
            return
          }
          try {
            const peer = await service.probePeer(parsed.ip, parsed.port)
            replyJson(res, 200, { peer })
          } catch (error) {
            replyJson(res, 502, { error: error instanceof Error ? error.message : String(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LAN_PEERS_PATH,
        handler: (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'GET') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          replyJson(res, 200, { peers: service.listPeers(), port: service.port, active: service.udpActive })
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LAN_SIGNAL_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req, MAX_SIGNAL_BODY_BYTES)
          if (!isRecord(body)
            || typeof body.ip !== 'string'
            || typeof body.port !== 'number'
            || !isRecord(body.payload)) {
            replyJson(res, 400, { error: 'invalid-signal-request' })
            return
          }
          try {
            await service.forwardSignal(body.ip, body.port, body.payload)
            replyJson(res, 200, { ok: true })
          } catch (error) {
            replyJson(res, 502, { error: error instanceof Error ? error.message : String(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LAN_EVENTS_PATH,
        handler: (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'GET') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          service.attachSse(res)
        },
      }),
    ]
    return () => {
      for (const dispose of disposers) dispose()
      service.dispose()
    }
  }, 'peer-chat: lan discovery')

  return service
}
