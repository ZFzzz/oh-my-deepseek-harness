/** WebSocket rendezvous with proof-of-possession registration for peer connections. */
import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer, type ServerOptions } from 'node:https'
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { BlockList, isIP } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'

/** Listener settings. Non-loopback listeners require TLS and explicit allowed origins. */
export interface SignalServerOptions {
  port: number
  allowedOrigins: string[]
  host?: string
  tls?: ServerOptions
  /** Direct socket source ranges in CIDR notation. */
  allowedNetworks?: readonly string[]
  /** Device fingerprints admitted after proof of private-key possession. */
  allowedPeerIds?: readonly string[]
}

/** A running listener and its owned connections. */
export interface SignalServer {
  port: number
  close(): Promise<void>
}

const peerPattern = /^[a-f0-9]{64}$/
const maxMessageBytes = 64 * 1024
const maxPeers = 128
const maxConnections = 512
const heartbeatMs = 30_000

function networkAllowlist(entries: unknown): BlockList {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('Configure at least one allowed signaling network')
  const networks = new BlockList()
  const ranges: readonly unknown[] = entries
  for (const entry of ranges) {
    if (typeof entry !== 'string') throw new Error('Configure allowed signaling networks as CIDR ranges')
    const parts = entry.split('/')
    const [address, prefix] = parts
    if (parts.length !== 2 || address === undefined || prefix === undefined || !/^\d{1,3}$/.test(prefix)) {
      throw new Error('Configure allowed signaling networks as CIDR ranges')
    }
    const version = isIP(address)
    const bits = Number(prefix)
    if (version === 0 || bits < 1 || bits > (version === 4 ? 32 : 128)) {
      throw new Error('Invalid allowed signaling network')
    }
    networks.addSubnet(address, bits, version === 4 ? 'ipv4' : 'ipv6')
  }
  return networks
}

/**
 * Starts the signaling listener. Clients must authenticate each other independently.
 * @param options Listener address, exact browser origins, and optional TLS credentials.
 * @returns The bound port and an asynchronous disposer.
 */
export async function startSignalServer(options: SignalServerOptions): Promise<SignalServer> {
  const host = options.host ?? '127.0.0.1'
  if (host === '0.0.0.0' || host === '::' || host === '') {
    throw new Error('A specific signaling host is required')
  }
  if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !options.tls) {
    throw new Error('TLS is required for non-loopback signaling listeners')
  }
  if (!options.allowedOrigins.length || options.allowedOrigins.some((origin) => {
    try {
      const url = new URL(origin)
      return !url.host || `${url.protocol}//${url.host}` !== origin
    } catch { return true }
  })) {
    throw new Error('allowedOrigins must contain exact origins')
  }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) {
    throw new Error('Invalid signaling port')
  }
  const networks = options.allowedNetworks === undefined ? undefined : networkAllowlist(options.allowedNetworks)
  const allowedPeers = options.allowedPeerIds === undefined ? undefined : new Set(options.allowedPeerIds)
  if (allowedPeers !== undefined && [...allowedPeers].some(id => !peerPattern.test(id))) {
    throw new Error('Invalid allowed signaling device fingerprint')
  }
  const acceptsAddress = (address: string | undefined) => networks === undefined
    || (address !== undefined && networks.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4'))
  const server = options.tls ? createHttpsServer(options.tls) : createHttpServer()
  server.on('request', (_request, response) => { response.writeHead(404); response.end() })
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes, perMessageDeflate: false })
  const registered = new Map<string, WebSocket>()
  const peerMeta = new Map<string, { publicKey: Record<string, string>; displayName: string; code: string }>()
  const codeToPeer = new Map<string, string>()
  const watches = new Map<WebSocket, Set<string>>()
  const alive = new Set<WebSocket>()

  function allocateCode(id: string): string {
    const base = parseInt(id.slice(0, 8), 16) >>> 0
    for (let offset = 0; offset < 1000; offset++) {
      const num = 100_000_000 + ((base + offset) % 900_000_000)
      const digits = String(num)
      if (!codeToPeer.has(digits) || codeToPeer.get(digits) === id) {
        return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}`
      }
    }
    const fallback = String(100_000_000 + (base % 900_000_000))
    return `${fallback.slice(0, 3)}-${fallback.slice(3, 6)}-${fallback.slice(6, 9)}`
  }

  function send(socket: WebSocket, message: object): void {
    if (socket.readyState !== WebSocket.OPEN) return
    if (socket.bufferedAmount > maxMessageBytes * 4) {
      socket.terminate()
      return
    }
    socket.send(JSON.stringify(message), (error) => { if (error) socket.terminate() })
  }
  function presence(peerId: string, online: boolean): void {
    for (const [socket, peers] of watches) {
      if (peers.has(peerId)) send(socket, { type: 'presence', peerId, online })
    }
  }
  sockets.on('connection', (socket) => {
    let peerId: string | undefined
    const nonce = randomBytes(32).toString('hex')
    alive.add(socket)
    send(socket, { type: 'challenge', nonce })
    socket.on('error', () => { socket.terminate() })
    socket.on('pong', () => alive.add(socket))
    socket.on('close', () => {
      alive.delete(socket)
      watches.delete(socket)
      if (peerId && registered.get(peerId) === socket) {
        registered.delete(peerId)
        const meta = peerMeta.get(peerId)
        if (meta) {
          const digits = meta.code.replace(/\D/gu, '')
          if (codeToPeer.get(digits) === peerId) codeToPeer.delete(digits)
          peerMeta.delete(peerId)
        }
        presence(peerId, false)
      }
    })
    socket.on('message', (data, binary) => {
      let message: Record<string, unknown>
      try {
        if (binary) throw new Error('invalid')
        const bytes = Array.isArray(data) ? Buffer.concat(data)
          : data instanceof ArrayBuffer ? Buffer.from(data) : data
        const parsed: unknown = JSON.parse(bytes.toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid')
        message = parsed as Record<string, unknown>
      } catch {
        send(socket, { type: 'error', code: 'invalid-message' })
        return
      }
      if (!peerId) {
        if (message.type !== 'register' || typeof message.peerId !== 'string' || !peerPattern.test(message.peerId) ||
          typeof message.signature !== 'string' || !/^[a-f0-9]{128}$/.test(message.signature) ||
          !message.publicKey || typeof message.publicKey !== 'object' || Array.isArray(message.publicKey)) {
          send(socket, { type: 'error', code: 'invalid-register' })
          return
        }
        const key = message.publicKey as Record<string, unknown>
        if (key.crv !== 'P-256' || key.kty !== 'EC' || typeof key.x !== 'string' || typeof key.y !== 'string') {
          send(socket, { type: 'error', code: 'invalid-register' })
          return
        }
        const publicKey = { crv: key.crv, kty: key.kty, x: key.x, y: key.y }
        const fingerprint = createHash('sha256').update(JSON.stringify(publicKey)).digest('hex')
        let valid = false
        try {
          valid = fingerprint === message.peerId && verify('sha256', Buffer.from(`nousquest-peer-chat-register:${nonce}`),
            { key: createPublicKey({ key: publicKey, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(message.signature, 'hex'))
        } catch {
          // Invalid public keys fail registration.
        }
        if (!valid) {
          send(socket, { type: 'error', code: 'invalid-register' })
          return
        }
        if (allowedPeers && !allowedPeers.has(message.peerId)) {
          send(socket, { type: 'error', code: 'device-not-allowed' })
          socket.close(1008, 'Device not allowed')
          return
        }
        if (registered.has(message.peerId)) {
          send(socket, { type: 'error', code: 'peer-in-use' })
          return
        }
        peerId = message.peerId
        registered.set(peerId, socket)
        const displayName = typeof message.displayName === 'string' && message.displayName.trim()
          ? message.displayName.trim().slice(0, 100)
          : 'NousQuest'
        const code = allocateCode(peerId)
        peerMeta.set(peerId, { publicKey, displayName, code })
        codeToPeer.set(code.replace(/\D/gu, ''), peerId)
        send(socket, { type: 'registered', code })
        presence(peerId, true)
        return
      }
      if (message.type === 'lookup' && typeof message.code === 'string') {
        const digits = message.code.replace(/\D/gu, '')
        const targetId = digits.length === 9 ? codeToPeer.get(digits) : undefined
        const targetMeta = targetId ? peerMeta.get(targetId) : undefined
        const targetSocket = targetId ? registered.get(targetId) : undefined
        if (targetId && targetMeta && targetSocket?.readyState === WebSocket.OPEN) {
          send(socket, {
            type: 'lookup-result',
            code: targetMeta.code,
            peerId: targetId,
            displayName: targetMeta.displayName,
            publicKey: targetMeta.publicKey,
          })
        } else {
          send(socket, { type: 'error', code: 'code-not-found', lookupCode: message.code })
        }
        return
      }
      if (message.type === 'watch' && Array.isArray(message.peers) && message.peers.length <= maxPeers &&
        message.peers.every(peer => typeof peer === 'string' && peerPattern.test(peer))) {
        const peers = new Set<string>(message.peers)
        watches.set(socket, peers)
        for (const peer of peers) send(socket, { type: 'presence', peerId: peer, online: registered.has(peer) })
        return
      }
      if (message.type === 'signal' && typeof message.to === 'string' && peerPattern.test(message.to) && 'payload' in message) {
        const destination = registered.get(message.to)
        if (destination?.readyState === WebSocket.OPEN) {
          send(destination, { type: 'signal', from: peerId, payload: message.payload })
        } else {
          send(socket, { type: 'error', code: 'peer-offline', peerId: message.to })
        }
        return
      }
      send(socket, { type: 'error', code: 'invalid-message' })
    })
  })
  server.on('upgrade', (request, socket, head) => {
    if (!acceptsAddress(request.socket.remoteAddress) || request.url !== '/peer-chat' || !request.headers.origin || !options.allowedOrigins.includes(request.headers.origin) || sockets.clients.size >= maxConnections) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    sockets.handleUpgrade(request, socket, head, client => sockets.emit('connection', client, request))
  })
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!alive.delete(socket)) socket.terminate()
      else socket.ping()
    }
  }, heartbeatMs)
  heartbeat.unref()
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(options.port, host, () => { server.off('error', reject); resolve() })
    })
  } catch (error) {
    clearInterval(heartbeat)
    sockets.close()
    throw error
  }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Unexpected signaling address')
  return {
    port: address.port,
    async close() {
      clearInterval(heartbeat)
      for (const socket of sockets.clients) socket.terminate()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        })
      })
      await new Promise<void>((resolve, reject) => {
        sockets.close((error) => {
          if (error) reject(error)
          else resolve()
        })
      })
    },
  }
}
