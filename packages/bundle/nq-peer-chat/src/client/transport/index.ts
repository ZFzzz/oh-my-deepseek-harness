export interface PeerChatOptions {
  signalingUrl?: string
  iceServers?: RTCIceServer[]
  managed?: boolean
  displayName?: string
}

export interface Peer {
  id: string
  displayName: string
  code: string
  approved: boolean
  remoteApproved: boolean
  online: boolean
  connected: boolean
  publicKey: JsonWebKey
  capability: string
}

export interface ChatMessage {
  id: string
  peerId: string
  text: string
  direction: 'incoming' | 'outgoing'
  status: 'pending' | 'delivered'
  timestamp: number
  pairCapability?: string
}

export interface Attachment {
  id: string
  peerId: string
  name: string
  mime: string
  size: number
  digest: string
  direction: 'incoming' | 'outgoing'
  status: 'offered' | 'transferring' | 'completed' | 'declined' | 'cancelled' | 'failed'
  progress: number
  timestamp?: number
  diskFileId?: string
  speedBps?: number
  lanToken?: string
  lanPort?: number
  groupId?: string
  groupMessageId?: string
}

export interface LanPeerDescriptor {
  peerId: string
  displayName: string
  publicKey: JsonWebKey
}

type Invitation = { version: 1; peerId: string; publicKey: JsonWebKey; capability: string; expires: number; displayName: string }
type Identity = { privateKey: CryptoKey; publicKey: JsonWebKey; peerId: string }
export type SignedSignal = { version: 1; kind: 'offer' | 'answer'; from: string; to: string; attempt: string; capability: string; publicKey: JsonWebKey; displayName: string; sdp: string; signature: string }
type Connection = { pc: RTCPeerConnection; channel?: RTCDataChannel; attempt: string; initiator: string }
type PendingDirectOffer = { pc: RTCPeerConnection; channel: RTCDataChannel; attempt: string; capability: string }

export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024 // Fallback cap only when Host disk store is unavailable
const MAX_STORAGE_BYTES = 512 * 1024 * 1024
const MAX_CONCURRENT_INCOMING_BYTES = 100 * 1024 * 1024
const CHUNK_SIZE = 65536
const UPLOAD_DISK_SLICE = 2 * 1024 * 1024
const DIRECT_OFFER_PREFIX = 'nq-offer:'
const DIRECT_ANSWER_PREFIX = 'nq-answer:'
const DIRECT_OPEN_TARGET = '0'.repeat(64)
const DEFAULT_PUBLIC_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes)).map(value => value.toString(16).padStart(2, '0')).join('')
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const digest = async (value: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
const keyText = (key: JsonWebKey) => JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y })
export const fingerprint = (key: JsonWebKey) => digest(keyText(key))
const signedText = (signal: Omit<SignedSignal, 'signature'>) => JSON.stringify({ version: signal.version, kind: signal.kind, from: signal.from, to: signal.to, attempt: signal.attempt, capability: signal.capability, publicKey: { crv: signal.publicKey.crv, kty: signal.publicKey.kty, x: signal.publicKey.x, y: signal.publicKey.y }, displayName: signal.displayName, sdp: signal.sdp })

function encodeBase64Url(text: string): string {
  const bytes = encoder.encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return decoder.decode(bytes)
}

export async function signSignal(signal: Omit<SignedSignal, 'signature'>, privateKey: CryptoKey): Promise<SignedSignal> {
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(signedText(signal)))
  return { ...signal, signature: hex(signature) }
}

export async function verifySignal(signal: SignedSignal): Promise<boolean> {
  try {
    if (!/^[0-9a-f]{128}$/.test(signal.signature) || await fingerprint(signal.publicKey) !== signal.from) return false
    const key = await crypto.subtle.importKey('jwk', signal.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const signature = Uint8Array.from(signal.signature.match(/../g) ?? [], part => parseInt(part, 16))
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, encoder.encode(signedText(signal)))
  } catch { return false }
}

class Store {
  private db: IDBDatabase | undefined
  async open() {
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('nousquest-peer-chat', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('records')
      request.onsuccess = () => { resolve(request.result) }
      request.onerror = () => { reject(request.error ?? new Error('IndexedDB request failed')) }
    })
  }
  async get<T>(key: string): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      const request = this.database().transaction('records').objectStore('records').get(key)
      request.onsuccess = () => { resolve(request.result as T | undefined) }
      request.onerror = () => { reject(request.error ?? new Error('IndexedDB request failed')) }
    })
  }
  async put(key: string, value: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.database().transaction('records', 'readwrite')
      transaction.objectStore('records').put(value, key)
      transaction.oncomplete = () => { resolve() }
      transaction.onerror = () => { reject(transaction.error ?? new Error('IndexedDB transaction failed')) }
      transaction.onabort = () => { reject(transaction.error ?? new Error('IndexedDB transaction failed')) }
    })
  }
  async removePeer(peers: Peer[], capability: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.database().transaction('records', 'readwrite')
      const records = transaction.objectStore('records')
      records.put(peers, 'peers')
      records.delete(`invite:${capability}`)
      transaction.oncomplete = () => { resolve() }
      transaction.onerror = () => { reject(transaction.error ?? new Error('IndexedDB transaction failed')) }
      transaction.onabort = () => { reject(transaction.error ?? new Error('IndexedDB transaction failed')) }
    })
  }
  private database(): IDBDatabase {
    if (!this.db) throw new Error('Database is not open')
    return this.db
  }
  close() { this.db?.close() }
}

export class PeerChatClient {
  private store = new Store()
  private currentIdentity?: Identity
  private get identity(): Identity {
    if (!this.currentIdentity) throw new Error('Identity is not initialized')
    return this.currentIdentity
  }
  private socket?: WebSocket
  private peers: Peer[] = []
  private messages: ChatMessage[] = []
  private attachments: Attachment[] = []
  private outgoingFiles = new Map<string, Blob>()
  private incomingChunks = new Map<string, Uint8Array<ArrayBuffer>[]>()
  private transferStats = new Map<string, { startedAt: number; lastUpdatedAt: number }>()
  private transferTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private extensionHandlers = new Set<(peerId: string, packet: Record<string, unknown>) => void | Promise<void>>()
  private peerReadyHandlers = new Set<(peerId: string) => void | Promise<void>>()
  private groupOfferFilter: ((peerId: string, offer: { id: string; groupId: string; groupMessageId: string; digest: string; size: number }) => boolean) | undefined
  private groupFileHandlers = new Set<(peerId: string, attachment: Attachment, blob: Blob | null) => void | Promise<void>>()
  private lanSignalSender: ((to: string, payload: SignedSignal) => Promise<boolean> | boolean) | undefined
  private lanPeerEndpointLookup: ((peerId: string) => { ip: string; port: number } | undefined) | undefined
  private localLanPort = 0
  private pendingDirectOffer: PendingDirectOffer | undefined
  private listeners = new Set<() => void>()
  private connections = new Map<string, Connection>()
  private queue: string[] = []
  private registered = false
  private signalingGeneration = 0
  signalingStatus: 'connecting' | 'connected' | 'offline' | 'device-not-allowed' = 'offline'
  signalConnectCode = ''
  private pendingLookups = new Map<string, {
    resolve: (peer: LanPeerDescriptor) => void
    reject: (error: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private closed = false
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private peerTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private revokedCapabilities = new Set<string>()
  private processing = Promise.resolve()
  private readonly rtcConfig: RTCConfiguration
  readonly options: PeerChatOptions
  private readonly signalingUrl: string

  constructor(options: PeerChatOptions) {
    const rawUrl = (options.signalingUrl ?? '').trim()
    if (options.managed) {
      if (!rawUrl) throw new Error('Managed mode requires secure signaling and trusted TURN servers')
      const url = new URL(rawUrl)
      if (url.protocol !== 'wss:' || url.pathname !== '/peer-chat' || url.search || url.hash || url.username || url.password) {
        throw new Error('Invalid signaling URL')
      }
      if (!options.iceServers?.length || options.iceServers.some((server) => {
        const urls = Array.isArray(server.urls) ? server.urls : [server.urls]
        return !urls.length || urls.some(entry => !/^turns?:/i.test(entry))
      })) throw new Error('Managed mode requires secure signaling and trusted TURN servers')
      this.signalingUrl = url.href
    } else if (rawUrl) {
      const url = new URL(rawUrl)
      if (!['ws:', 'wss:'].includes(url.protocol) || url.pathname !== '/peer-chat' || url.search || url.hash || url.username || url.password || (url.protocol === 'ws:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
        throw new Error('Invalid signaling URL')
      }
      this.signalingUrl = url.href
    } else {
      this.signalingUrl = ''
    }

    const configuredIce = options.iceServers?.map(server => ({ ...server, urls: Array.isArray(server.urls) ? [...server.urls] : server.urls }))
    const effectiveIce = configuredIce?.length
      ? configuredIce
      : options.managed
        ? configuredIce
        : DEFAULT_PUBLIC_STUN_SERVERS.map(server => ({ ...server }))
    this.options = {
      ...options,
      signalingUrl: this.signalingUrl,
      ...(configuredIce ? { iceServers: configuredIce.map(server => ({ ...server, urls: Array.isArray(server.urls) ? [...server.urls] : server.urls })) } : {}),
    }
    this.rtcConfig = { ...(effectiveIce ? { iceServers: effectiveIce } : {}), iceTransportPolicy: options.managed ? 'relay' : 'all' }
    this.signalingStatus = this.signalingUrl ? 'connecting' : 'offline'
  }

  get peerId() { return this.currentIdentity?.peerId ?? '' }
  get publicKey(): JsonWebKey | undefined { return this.currentIdentity ? { ...this.currentIdentity.publicKey } : undefined }
  get displayName(): string { return this.options.displayName?.slice(0, 100) || 'NousQuest' }
  get hasSignalingServer(): boolean { return this.signalingUrl.length > 0 }

  onChange(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private changed() { for (const listener of this.listeners) listener() }
  listPeers() { return this.peers.map(peer => ({ ...peer })) }
  listMessages(peerId: string) { return this.messages.filter(message => message.peerId === peerId).map(message => ({ ...message })) }
  listAttachments(peerId: string) { return this.attachments.filter(item => item.peerId === peerId && !item.groupId).map(item => ({ ...item })) }

  registerExtension(handler: (peerId: string, packet: Record<string, unknown>) => void | Promise<void>) {
    this.extensionHandlers.add(handler)
    return () => { this.extensionHandlers.delete(handler) }
  }
  onPeerReady(handler: (peerId: string) => void | Promise<void>) {
    this.peerReadyHandlers.add(handler)
    return () => { this.peerReadyHandlers.delete(handler) }
  }
  setGroupOfferFilter(filter?: (peerId: string, offer: { id: string; groupId: string; groupMessageId: string; digest: string; size: number }) => boolean) {
    this.groupOfferFilter = filter
  }
  onGroupFileReceived(handler: (peerId: string, attachment: Attachment, blob: Blob | null) => void | Promise<void>) {
    this.groupFileHandlers.add(handler)
    return () => { this.groupFileHandlers.delete(handler) }
  }
  setLanSignalSender(sender?: (to: string, payload: SignedSignal) => Promise<boolean> | boolean) {
    this.lanSignalSender = sender
  }
  setLanFileContext(localPort: number, lookup?: (peerId: string) => { ip: string; port: number } | undefined) {
    this.localLanPort = localPort
    this.lanPeerEndpointLookup = lookup
  }

  async signText(text: string): Promise<string> {
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.identity.privateKey, encoder.encode(text))
    return hex(signature)
  }

  async verifySignature(publicKey: JsonWebKey, text: string, signatureHex: string): Promise<boolean> {
    try {
      if (!/^[0-9a-f]{128}$/.test(signatureHex)) return false
      const key = await crypto.subtle.importKey('jwk', publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      const signature = Uint8Array.from(signatureHex.match(/../g) ?? [], part => parseInt(part, 16))
      return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, encoder.encode(text))
    } catch { return false }
  }

  sendExtension(peerId: string, packet: Record<string, unknown>) {
    const peer = this.requirePeer(peerId)
    if (!peer.approved || !peer.remoteApproved || !peer.connected || typeof packet.type !== 'string' || !packet.type.startsWith('extension:')) throw new Error('Peer is not confirmed or extension packet is invalid')
    const serialized = JSON.stringify(packet)
    if (serialized.length > 32000) throw new Error('Extension packet too large')
    const channel = this.connections.get(peerId)?.channel
    if (!channel || channel.readyState !== 'open') throw new Error('Peer is offline')
    channel.send(serialized)
  }

  private async savePeers() { await this.store.put('peers', this.peers.map(peer => ({ ...peer, online: false, connected: false, remoteApproved: false }))); this.changed() }
  private async saveMessages() { await this.store.put('messages', this.messages); this.changed() }
  private async saveAttachments() { await this.store.put('attachments', this.attachments); this.changed() }

  async init() {
    await this.store.open()
    if (this.closed) { this.store.close(); return }
    let identity = await this.store.get<Identity>('identity')
    if (!identity) {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
      const publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey)
      identity = { privateKey: pair.privateKey, publicKey, peerId: await fingerprint(publicKey) }
      await this.store.put('identity', identity)
    }
    this.currentIdentity = identity
    this.peers = (await this.store.get<Peer[]>('peers') ?? []).map(peer => ({ ...peer, online: false, connected: false, remoteApproved: false }))
    this.messages = await this.store.get<ChatMessage[]>('messages') ?? []
    this.attachments = (await this.store.get<Attachment[]>('attachments') ?? []).map(item => item.status === 'offered' || item.status === 'transferring' ? { ...item, status: 'failed' } : item)
    await this.saveAttachments()
    let migrated = false
    for (const message of this.messages) {
      const peer = this.peers.find(item => item.id === message.peerId)
      if (!message.pairCapability && peer) { message.pairCapability = peer.capability; migrated = true }
    }
    if (migrated) await this.saveMessages()
    if (this.isClosed()) { this.store.close(); return }
    if (this.signalingUrl) this.startSocket()
    this.changed()
  }

  private isClosed() { return this.closed }

  private startSocket() {
    if (this.closed || !this.signalingUrl) return
    this.signalingStatus = 'connecting'
    this.changed()
    const socket = new WebSocket(this.signalingUrl)
    this.socket = socket
    const generation = ++this.signalingGeneration
    socket.onmessage = (event) => {
      this.processing = this.processing.then(() => {
        if (generation !== this.signalingGeneration) return
        return this.handleSocket(String(event.data), generation)
      }).catch((error: unknown) => { console.error('Peer chat signaling error', error) })
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.signalingGeneration++
      this.registered = false
      if (this.signalingStatus !== 'device-not-allowed') this.signalingStatus = 'offline'
      for (const peer of this.peers) peer.online = false
      if (this.options.managed || this.signalingStatus === 'device-not-allowed') this.closeSessions()
      this.changed()
      if (!this.closed && this.signalingStatus !== 'device-not-allowed') this.reconnectTimer = setTimeout(() => { this.startSocket() }, 2000)
    }
    socket.onerror = () => { socket.close() }
  }

  private closeSessions() {
    this.queue = []
    const connections = [...this.connections.values()]
    this.connections.clear()
    for (const peer of this.peers) {
      peer.connected = false
      peer.remoteApproved = false
      this.failTransfers(peer.id)
    }
    for (const connection of connections) connection.pc.close()
    this.changed()
  }

  private sendSignal(to: string, payload: SignedSignal) {
    const fallbackToSocket = () => {
      if (!this.signalingUrl) return
      const text = JSON.stringify({ type: 'signal', to, payload })
      if (this.registered && this.socket?.readyState === WebSocket.OPEN) this.socket.send(text)
      else this.queue.push(text)
    }
    if (!this.options.managed && this.lanSignalSender) {
      void Promise.resolve(this.lanSignalSender(to, payload))
        .then((delivered) => { if (!delivered) fallbackToSocket() })
        .catch(() => { fallbackToSocket() })
      return
    }
    fallbackToSocket()
  }

  private watch() { if (this.registered) this.socket?.send(JSON.stringify({ type: 'watch', peers: this.peers.map(peer => peer.id) })) }

  private async lanCapability(peerId: string): Promise<string> {
    return digest([this.peerId, peerId].sort().join(':') + ':lan-v1')
  }

  /** Connect directly to a discovered LAN peer (Mode A) without any external server. */
  async connectLanPeer(lanPeer: LanPeerDescriptor): Promise<string> {
    if (this.options.managed) throw new Error('LAN discovery is disabled in managed mode')
    if (lanPeer.peerId === this.peerId) throw new Error('Cannot connect to this device')
    if (!/^[0-9a-f]{64}$/.test(lanPeer.peerId) || await fingerprint(lanPeer.publicKey) !== lanPeer.peerId) {
      throw new Error('Invalid LAN peer identity')
    }
    let peer = this.peers.find(item => item.id === lanPeer.peerId)
    if (!peer) {
      const capability = await this.lanCapability(lanPeer.peerId)
      peer = {
        id: lanPeer.peerId,
        displayName: lanPeer.displayName.slice(0, 100) || 'NousQuest',
        code: await this.pairCode(lanPeer.peerId, capability),
        approved: false,
        remoteApproved: false,
        online: true,
        connected: false,
        publicKey: lanPeer.publicKey,
        capability,
      }
      this.peers.push(peer)
      await this.savePeers()
      this.watch()
    } else {
      peer.online = true
      if (lanPeer.displayName && peer.displayName !== lanPeer.displayName) {
        peer.displayName = lanPeer.displayName.slice(0, 100)
        await this.savePeers()
      }
    }
    if (!peer.connected) await this.connect(peer.id)
    return peer.id
  }

  /** Ingest a signed WebRTC offer/answer received over Host LAN HTTP signaling (Mode A). */
  async ingestLanSignal(from: string, rawPayload: unknown): Promise<void> {
    if (this.options.managed || this.closed) return
    await this.processing
    await this.handleSignedSignal(from, rawPayload, this.signalingGeneration, true)
  }

  /** Mode B-1 (Serverless Cross-Internet): create a copy-pasteable Offer code with full STUN ICE candidates. */
  async createDirectOffer(): Promise<string> {
    if (this.options.managed) throw new Error('Manual cross-network codes are disabled in managed mode')
    if (this.pendingDirectOffer) {
      try { this.pendingDirectOffer.pc.close() } catch { /* ignore */ }
      this.pendingDirectOffer = undefined
    }
    const attempt = random()
    const capability = random()
    const pc = new RTCPeerConnection(this.rtcConfig)
    const channel = pc.createDataChannel('messages', { ordered: true })
    await pc.setLocalDescription(await pc.createOffer())
    await this.gather(pc, true)
    const sdp = pc.localDescription?.sdp
    if (!sdp || sdp.length > 60000 || !/^a=fingerprint:/m.test(sdp)) {
      pc.close()
      throw new Error('Invalid SDP or missing DTLS fingerprint')
    }
    const payload = await signSignal({
      version: 1,
      kind: 'offer',
      from: this.peerId,
      to: DIRECT_OPEN_TARGET,
      attempt,
      capability,
      publicKey: this.identity.publicKey,
      displayName: this.displayName,
      sdp,
    }, this.identity.privateKey)
    this.pendingDirectOffer = { pc, channel, attempt, capability }
    return `${DIRECT_OFFER_PREFIX}${encodeBase64Url(JSON.stringify(payload))}`
  }

  /** Connect directly to an online peer via a ToDesk-style 9-digit signaling code (e.g. `842-915-307`). */
  async connectBySignalCode(rawCode: string): Promise<string> {
    const digits = rawCode.replace(/\D/gu, '')
    if (digits.length !== 9) throw new Error('请输入有效的 9 位连接码（例如 842-915-307）')
    const formatted = `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}`
    if (!this.signalingUrl) {
      throw new Error('9 位公网连接码需要在「设置」中配置信令服务器地址（内网跨网段请使用 NQ-XXXXX-XXXXX 或 内网IP:端口）')
    }
    if (!this.registered || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('信令服务器尚未连接，请稍后重试或检查信令地址')
    }
    const remote = await new Promise<LanPeerDescriptor>((resolve, reject) => {
      const prev = this.pendingLookups.get(digits)
      if (prev) { clearTimeout(prev.timer); prev.reject(new Error('Superseded')) }
      const timer = setTimeout(() => {
        this.pendingLookups.delete(digits)
        reject(new Error(`查询连接码 ${formatted} 超时，请稍后重试`))
      }, 6_000)
      this.pendingLookups.set(digits, { resolve, reject, timer })
      this.socket?.send(JSON.stringify({ type: 'lookup', code: formatted }))
    })
    return this.connectLanPeer(remote)
  }

  /** Mode B-1 (Serverless Cross-Internet): accept a peer's Offer code and generate a copy-pasteable Answer code. */
  async acceptDirectOffer(code: string): Promise<{ peerId: string; answerCode: string }> {
    if (this.options.managed) throw new Error('Manual cross-network codes are disabled in managed mode')
    const trimmed = code.trim()
    if (trimmed.startsWith(DIRECT_ANSWER_PREFIX)) {
      throw new Error('这里需要粘贴对方的「连接码 (nq-offer:...)」，你粘贴的是「回应码 (nq-answer:...)」')
    }
    if (!trimmed.startsWith(DIRECT_OFFER_PREFIX)) {
      throw new Error('无效的跨网连接码，请确认完整复制了以 nq-offer: 开头的内容')
    }
    const parsed: unknown = JSON.parse(decodeBase64Url(trimmed.slice(DIRECT_OFFER_PREFIX.length)))
    const offer = this.validateSignalShape(parsed)
    if (!offer || offer.kind !== 'offer' || offer.to !== DIRECT_OPEN_TARGET || offer.from === this.peerId || !await verifySignal(offer)) {
      throw new Error('Invalid or tampered cross-network offer code')
    }
    let peer = this.peers.find(item => item.id === offer.from)
    if (!peer) {
      peer = {
        id: offer.from,
        displayName: offer.displayName.slice(0, 100) || 'NousQuest',
        code: await this.pairCode(offer.from, offer.capability),
        approved: true,
        remoteApproved: false,
        online: true,
        connected: false,
        publicKey: offer.publicKey,
        capability: offer.capability,
      }
      this.peers.push(peer)
    } else {
      if (keyText(peer.publicKey) !== keyText(offer.publicKey)) throw new Error('Contact public key mismatch')
      peer.displayName = offer.displayName.slice(0, 100) || peer.displayName
      peer.capability = offer.capability
      peer.code = await this.pairCode(offer.from, offer.capability)
      peer.approved = true
      peer.online = true
    }
    await this.savePeers()
    this.watch()

    this.connections.get(peer.id)?.pc.close()
    const connection = this.createConnection(peer.id, offer.attempt, peer.id)
    await connection.pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp })
    await connection.pc.setLocalDescription(await connection.pc.createAnswer())
    await this.gather(connection.pc, true)
    const sdp = connection.pc.localDescription?.sdp
    if (!sdp || sdp.length > 60000 || !/^a=fingerprint:/m.test(sdp)) {
      connection.pc.close()
      throw new Error('Invalid SDP or missing DTLS fingerprint')
    }
    const answer = await signSignal({
      version: 1,
      kind: 'answer',
      from: this.peerId,
      to: peer.id,
      attempt: offer.attempt,
      capability: peer.capability,
      publicKey: this.identity.publicKey,
      displayName: this.displayName,
      sdp,
    }, this.identity.privateKey)
    return { peerId: peer.id, answerCode: `${DIRECT_ANSWER_PREFIX}${encodeBase64Url(JSON.stringify(answer))}` }
  }

  /** Mode B-1 (Serverless Cross-Internet): finish the direct connection by pasting the peer's Answer code. */
  async acceptDirectAnswer(code: string): Promise<string> {
    if (this.options.managed) throw new Error('Manual cross-network codes are disabled in managed mode')
    const pending = this.pendingDirectOffer
    if (!pending) throw new Error('当前没有待完成的连接码（可能刷新了页面），请先重新点击「生成我的连接码」')
    const trimmed = code.trim()
    if (trimmed.startsWith(DIRECT_OFFER_PREFIX)) {
      throw new Error('这里需要粘贴对方发回的「回应码 (nq-answer:...)」，你粘贴的是「连接码 (nq-offer:...)」')
    }
    if (!trimmed.startsWith(DIRECT_ANSWER_PREFIX)) {
      throw new Error('无效的回应码，请确认完整复制了以 nq-answer: 开头的内容')
    }
    const parsed: unknown = JSON.parse(decodeBase64Url(trimmed.slice(DIRECT_ANSWER_PREFIX.length)))
    const answer = this.validateSignalShape(parsed)
    if (!answer
      || answer.kind !== 'answer'
      || answer.to !== this.peerId
      || answer.from === this.peerId
      || answer.attempt !== pending.attempt
      || answer.capability !== pending.capability
      || !await verifySignal(answer)) {
      throw new Error('回应码与当前连接码不匹配（可能重新生成了连接码或贴错了旧回应码），请重新生成并交换一次')
    }

    let peer = this.peers.find(item => item.id === answer.from)
    if (!peer) {
      peer = {
        id: answer.from,
        displayName: answer.displayName.slice(0, 100) || 'NousQuest',
        code: await this.pairCode(answer.from, pending.capability),
        approved: true,
        remoteApproved: false,
        online: true,
        connected: false,
        publicKey: answer.publicKey,
        capability: pending.capability,
      }
      this.peers.push(peer)
    } else {
      if (keyText(peer.publicKey) !== keyText(answer.publicKey)) throw new Error('Contact public key mismatch')
      peer.displayName = answer.displayName.slice(0, 100) || peer.displayName
      peer.capability = pending.capability
      peer.code = await this.pairCode(answer.from, pending.capability)
      peer.approved = true
      peer.online = true
    }
    await this.savePeers()
    this.watch()

    this.pendingDirectOffer = undefined
    this.connections.get(peer.id)?.pc.close()
    const connection: Connection = { pc: pending.pc, attempt: pending.attempt, initiator: this.peerId }
    this.connections.set(peer.id, connection)
    pending.pc.ondatachannel = (event) => { if (this.connections.get(peer.id) === connection) this.attachChannel(peer.id, event.channel) }
    pending.pc.onconnectionstatechange = () => {
      if (this.connections.get(peer.id) !== connection) return
      if (['failed', 'disconnected', 'closed'].includes(pending.pc.connectionState)) {
        const target = this.peers.find(item => item.id === peer.id)
        if (target) {
          target.connected = false
          target.remoteApproved = false
          this.failTransfers(peer.id)
          this.changed()
          this.scheduleReconnect(target)
        }
      }
    }
    this.attachChannel(peer.id, pending.channel)
    await pending.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
    return peer.id
  }

  async createInvitation(): Promise<string> {
    const invitation: Invitation = { version: 1, peerId: this.peerId, publicKey: this.identity.publicKey, capability: random(), expires: Date.now() + 15 * 60 * 1000, displayName: this.displayName }
    await this.store.put(`invite:${invitation.capability}`, invitation)
    return JSON.stringify(invitation)
  }

  async acceptInvitation(value: string): Promise<string> {
    const invitation: unknown = JSON.parse(value)
    if (!isRecord(invitation)
      || invitation.version !== 1
      || typeof invitation.peerId !== 'string'
      || typeof invitation.capability !== 'string'
      || typeof invitation.expires !== 'number'
      || typeof invitation.displayName !== 'string'
      || !isRecord(invitation.publicKey)) throw new Error('Invalid or expired invitation')
    const publicKey = invitation.publicKey as JsonWebKey
    if (!/^[0-9a-f]{64}$/.test(invitation.peerId) || !/^[0-9a-f]{64}$/.test(invitation.capability) || invitation.expires <= Date.now() || invitation.expires > Date.now() + 16 * 60 * 1000 || invitation.peerId === this.peerId || await fingerprint(publicKey) !== invitation.peerId) throw new Error('Invalid or expired invitation')
    const previous = this.peers.find(peer => peer.id === invitation.peerId)
    if (previous) throw new Error('This device is already a contact')
    const peer: Peer = {
      id: invitation.peerId,
      displayName: invitation.displayName.slice(0, 100),
      code: await this.pairCode(invitation.peerId, invitation.capability),
      approved: false,
      remoteApproved: false,
      online: false,
      connected: false,
      publicKey,
      capability: invitation.capability,
    }
    this.peers.push(peer)
    await this.savePeers()
    this.watch()
    await this.connect(peer.id)
    return peer.id
  }

  private async pairCode(peerId: string, capability: string) {
    const value = await digest([this.peerId, peerId].sort().join(':') + ':' + capability)
    return (value.slice(0, 12).toUpperCase().match(/.{4}/g) ?? []).join('-')
  }

  async approve(peerId: string) {
    const peer = this.requirePeer(peerId)
    peer.approved = true
    try { await this.savePeers() } catch (error) { peer.approved = false; throw error }
    this.sendControl(peerId, { type: 'approval' })
    if (peer.connected && peer.remoteApproved) this.notifyPeerReady(peerId)
    this.scheduleReconnect(peer)
  }

  async removePeer(peerId: string): Promise<void> {
    const peer = this.requirePeer(peerId)
    const remaining = this.peers.filter(item => item.id !== peerId)
    this.revokedCapabilities.add(peer.capability)
    try {
      await this.store.removePeer(remaining.map(item => ({
        ...item,
        online: false,
        connected: false,
        remoteApproved: false,
      })), peer.capability)
    } catch (error) { this.revokedCapabilities.delete(peer.capability); throw error }
    this.peers = remaining
    this.failTransfers(peerId)
    this.queue = this.queue.filter(entry => (JSON.parse(entry) as { to: string }).to !== peerId)
    const timer = this.peerTimers.get(peerId)
    if (timer) clearTimeout(timer)
    this.peerTimers.delete(peerId)
    const connection = this.connections.get(peerId)
    this.connections.delete(peerId)
    connection?.pc.close()
    this.watch()
    this.changed()
  }

  private scheduleReconnect(peer: Peer) {
    if (this.closed || !peer.online || peer.connected || (peer.approved && this.peerId > peer.id) || this.peerTimers.has(peer.id)) return
    const timer = setTimeout(() => {
      this.peerTimers.delete(peer.id)
      if (!this.peers.includes(peer) || !peer.online || peer.connected || this.closed) return
      void this.connect(peer.id).catch((error: unknown) => { console.error('Peer chat reconnect error', error) }).finally(() => { this.scheduleReconnect(peer) })
    }, 5000)
    this.peerTimers.set(peer.id, timer)
  }

  private requirePeer(peerId: string) {
    const peer = this.peers.find(item => item.id === peerId)
    if (!peer) throw new Error('Unknown peer')
    return peer
  }

  async connect(peerId: string) {
    const peer = this.requirePeer(peerId)
    if (this.options.managed && !this.registered) throw new Error('Trusted signaling is unavailable')
    this.connections.get(peerId)?.pc.close()
    peer.connected = false
    peer.remoteApproved = false
    this.failTransfers(peerId)
    this.changed()
    const connection = this.createConnection(peerId, random(), this.peerId)
    this.attachChannel(peerId, connection.pc.createDataChannel('messages', { ordered: true }))
    await connection.pc.setLocalDescription(await connection.pc.createOffer())
    await this.gather(connection.pc, !this.options.managed)
    if (this.connections.get(peerId) !== connection || !this.peers.includes(peer)) return
    await this.emitDescription(peer, connection, 'offer')
  }

  private createConnection(peerId: string, attempt: string, initiator: string): Connection {
    const pc = new RTCPeerConnection(this.rtcConfig)
    const connection: Connection = { pc, attempt, initiator }
    this.connections.set(peerId, connection)
    pc.ondatachannel = (event) => { if (this.connections.get(peerId) === connection) this.attachChannel(peerId, event.channel) }
    pc.onconnectionstatechange = () => {
      if (this.connections.get(peerId) !== connection) return
      if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
        const peer = this.peers.find(item => item.id === peerId)
        if (peer) {
          peer.connected = false
          peer.remoteApproved = false
          this.failTransfers(peerId)
          this.changed()
          this.scheduleReconnect(peer)
        }
      }
    }
    return connection
  }

  private async gather(pc: RTCPeerConnection, allowPartialOnTimeout = false) {
    if (pc.iceGatheringState === 'complete') return
    await new Promise<void>((resolve, reject) => {
      let settled = false
      let earlyTimer: ReturnType<typeof setTimeout> | undefined
      const done = (err?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (earlyTimer) clearTimeout(earlyTimer)
        pc.removeEventListener('icegatheringstatechange', check)
        pc.removeEventListener('icecandidate', onCandidate)
        if (err) reject(err)
        else resolve()
      }
      const timeoutMs = allowPartialOnTimeout ? 2500 : 15000
      const timer = setTimeout(() => {
        if (allowPartialOnTimeout && pc.localDescription?.sdp) done()
        else done(new Error('ICE gathering timed out'))
      }, timeoutMs)
      const onCandidate = (event: RTCPeerConnectionIceEvent) => {
        if (!allowPartialOnTimeout) return
        const cand = event.candidate?.candidate ?? ''
        // Once we have a public srflx candidate, wait briefly for siblings then finish immediately.
        if (cand.includes(' typ srflx ') && !earlyTimer) {
          earlyTimer = setTimeout(() => { done() }, 400)
        }
      }
      const check = () => {
        if (pc.iceGatheringState === 'complete') done()
      }
      pc.addEventListener('icegatheringstatechange', check)
      pc.addEventListener('icecandidate', onCandidate)
      check()
    })
  }

  private async emitDescription(peer: Peer, connection: Connection, kind: 'offer' | 'answer') {
    const sdp = connection.pc.localDescription?.sdp
    if (!sdp || sdp.length > 60000 || !/^a=fingerprint:/m.test(sdp)) throw new Error('Invalid SDP or missing DTLS fingerprint')
    const payload = await signSignal({
      version: 1,
      kind,
      from: this.peerId,
      to: peer.id,
      attempt: connection.attempt,
      capability: peer.capability,
      publicKey: this.identity.publicKey,
      displayName: this.displayName,
      sdp,
    }, this.identity.privateKey)
    if (this.connections.get(peer.id) === connection && this.peers.includes(peer) && !this.revokedCapabilities.has(peer.capability)) {
      this.sendSignal(peer.id, payload)
    }
  }

  private validateSignalShape(value: unknown): SignedSignal | null {
    if (!isRecord(value)
      || value.version !== 1
      || (value.kind !== 'offer' && value.kind !== 'answer')
      || typeof value.from !== 'string'
      || typeof value.to !== 'string'
      || typeof value.attempt !== 'string'
      || typeof value.capability !== 'string'
      || typeof value.displayName !== 'string'
      || typeof value.signature !== 'string'
      || typeof value.sdp !== 'string'
      || !isRecord(value.publicKey)) return null
    if (!/^[0-9a-f]{64}$/.test(value.attempt)
      || !/^[0-9a-f]{64}$/.test(value.capability)
      || value.sdp.length > 100000
      || !/^a=fingerprint:/m.test(value.sdp)) return null
    return value as SignedSignal
  }

  private async handleSocket(text: string, generation = this.signalingGeneration) {
    if (generation !== this.signalingGeneration) return
    const message: unknown = JSON.parse(text)
    if (!isRecord(message)) return
    if (message.type === 'error' && message.code === 'device-not-allowed') {
      this.signalingStatus = 'device-not-allowed'
      this.signalingGeneration++
      this.registered = false
      this.closeSessions()
      this.changed()
      this.socket?.close()
      return
    }
    if (message.type === 'challenge' && typeof message.nonce === 'string' && /^[0-9a-f]{64}$/.test(message.nonce)) {
      const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.identity.privateKey, encoder.encode(`nousquest-peer-chat-register:${message.nonce}`))
      if (generation !== this.signalingGeneration) return
      this.socket?.send(JSON.stringify({
        type: 'register',
        peerId: this.peerId,
        displayName: this.displayName,
        publicKey: this.identity.publicKey,
        signature: hex(signature),
      }))
      return
    }
    if (message.type === 'registered') {
      this.registered = true
      this.signalingStatus = 'connected'
      if (typeof message.code === 'string' && message.code.trim()) this.signalConnectCode = message.code.trim()
      this.changed()
      this.watch()
      for (const queued of this.queue.splice(0)) this.socket?.send(queued)
      return
    }
    if (message.type === 'lookup-result' && typeof message.code === 'string'
      && typeof message.peerId === 'string' && isRecord(message.publicKey)) {
      const digits = message.code.replace(/\D/gu, '')
      const entry = this.pendingLookups.get(digits)
      if (entry) {
        clearTimeout(entry.timer)
        this.pendingLookups.delete(digits)
        entry.resolve({
          peerId: message.peerId,
          displayName: typeof message.displayName === 'string' ? message.displayName : 'NousQuest',
          publicKey: message.publicKey as JsonWebKey,
        })
      }
      return
    }
    if (message.type === 'error' && message.code === 'code-not-found' && typeof message.lookupCode === 'string') {
      const digits = message.lookupCode.replace(/\D/gu, '')
      const entry = this.pendingLookups.get(digits)
      if (entry) {
        clearTimeout(entry.timer)
        this.pendingLookups.delete(digits)
        entry.reject(new Error(`未找到在线设备 ${message.lookupCode}，请确认对方已打开「互联聊天」并连接到同一信令服务器`))
      }
      return
    }
    if (message.type === 'presence') {
      const peer = this.peers.find(item => item.id === message.peerId)
      if (peer) {
        peer.online = message.online === true
        this.changed()
        this.scheduleReconnect(peer)
      }
      return
    }
    if (message.type !== 'signal' || typeof message.from !== 'string') return
    await this.handleSignedSignal(message.from, message.payload, generation, false)
  }

  private async handleSignedSignal(from: string, rawPayload: unknown, generation: number, fromLan: boolean) {
    const signal = this.validateSignalShape(rawPayload)
    if (!signal) return
    if (signal.from !== from
      || signal.to !== this.peerId
      || this.revokedCapabilities.has(signal.capability)
      || !await verifySignal(signal)
      || (!fromLan && generation !== this.signalingGeneration)
      || this.revokedCapabilities.has(signal.capability)) return

    let peer = this.peers.find(item => item.id === signal.from)
    if (!peer) {
      if (signal.kind !== 'offer') return
      const expectedPairCap = await this.lanCapability(signal.from)
      if ((fromLan || !this.options.managed) && signal.capability === expectedPairCap) {
        peer = {
          id: signal.from,
          displayName: signal.displayName.slice(0, 100) || 'NousQuest',
          code: await this.pairCode(signal.from, signal.capability),
          approved: false,
          remoteApproved: false,
          online: true,
          connected: false,
          publicKey: signal.publicKey,
          capability: signal.capability,
        }
        this.peers.push(peer)
        await this.savePeers()
        this.watch()
      } else {
        const invite = await this.store.get<Invitation & { usedBy?: string }>(`invite:${signal.capability}`)
        if (!fromLan && generation !== this.signalingGeneration) return
        if (!invite
          || this.revokedCapabilities.has(signal.capability)
          || invite.expires <= Date.now()
          || (invite.usedBy && invite.usedBy !== signal.from)) return
        invite.usedBy = signal.from
        await this.store.put(`invite:${signal.capability}`, invite)
        if ((!fromLan && generation !== this.signalingGeneration) || this.revokedCapabilities.has(signal.capability)) return
        peer = {
          id: signal.from,
          displayName: signal.displayName.slice(0, 100),
          code: await this.pairCode(signal.from, signal.capability),
          approved: false,
          remoteApproved: false,
          online: true,
          connected: false,
          publicKey: signal.publicKey,
          capability: signal.capability,
        }
        this.peers.push(peer)
        await this.savePeers()
        if (!fromLan && generation !== this.signalingGeneration) return
        this.watch()
      }
    }
    if (peer.capability !== signal.capability || keyText(peer.publicKey) !== keyText(signal.publicKey)) return
    if (signal.kind === 'answer') {
      const connection = this.connections.get(peer.id)
      if (!connection || connection.attempt !== signal.attempt || connection.initiator !== this.peerId || connection.pc.signalingState !== 'have-local-offer') return
      await connection.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
      return
    }
    const current = this.connections.get(peer.id)
    if (!fromLan && generation !== this.signalingGeneration) return
    if (current && current.pc.signalingState !== 'closed') {
      if (peer.connected) return
      if (current.initiator === this.peerId && this.peerId < peer.id) return
      current.pc.close()
    }
    const connection = this.createConnection(peer.id, signal.attempt, peer.id)
    await connection.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
    await connection.pc.setLocalDescription(await connection.pc.createAnswer())
    await this.gather(connection.pc, fromLan || !this.options.managed)
    if (this.connections.get(peer.id) !== connection || !this.peers.includes(peer)) return
    await this.emitDescription(peer, connection, 'answer')
  }

  private notifyPeerReady(peerId: string) {
    for (const handler of this.peerReadyHandlers) {
      void Promise.resolve(handler(peerId)).catch((error: unknown) => { console.error('Peer ready handler error', error) })
    }
  }

  private attachChannel(peerId: string, channel: RTCDataChannel) {
    const connection = this.connections.get(peerId)
    if (!connection) return
    connection.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      if (this.connections.get(peerId) !== connection
        || connection.channel !== channel
        || !this.peers.some(item => item.id === peerId)) return
      const peer = this.requirePeer(peerId)
      peer.connected = true
      peer.online = true
      peer.remoteApproved = false
      this.changed()
      if (peer.approved) this.sendControl(peerId, { type: 'approval' })
    }
    channel.onclose = () => {
      if (this.connections.get(peerId) !== connection || connection.channel !== channel) return
      const peer = this.peers.find(item => item.id === peerId)
      if (peer) {
        peer.connected = false
        peer.remoteApproved = false
        this.failTransfers(peerId)
        this.changed()
        this.scheduleReconnect(peer)
      }
    }
    channel.onmessage = (event) => {
      this.processing = this.processing.then(() => {
        if (this.connections.get(peerId) !== connection
          || connection.channel !== channel
          || !this.peers.some(item => item.id === peerId)) return
        if (event.data instanceof ArrayBuffer) return this.handleChunk(peerId, event.data)
        if (typeof event.data === 'string') return this.handleData(peerId, event.data)
      }).catch((error: unknown) => {
        console.error('Peer chat message error', error)
        if (this.connections.get(peerId) === connection) {
          for (const item of this.attachments) {
            if (item.peerId === peerId && item.status === 'transferring') this.sendControl(peerId, { type: 'file:failed', id: item.id })
          }
        }
        this.failTransfers(peerId)
      })
    }
  }

  private sendControl(peerId: string, value: object) {
    const channel = this.connections.get(peerId)?.channel
    if (channel?.readyState === 'open') channel.send(JSON.stringify(value))
  }

  private async handleData(peerId: string, text: string) {
    if (text.length > 100000) return
    const packet: unknown = JSON.parse(text)
    if (!isRecord(packet)) return
    const peer = this.requirePeer(peerId)
    if (packet.type === 'approval') {
      const wasReady = peer.approved && peer.remoteApproved && peer.connected
      peer.remoteApproved = true
      this.changed()
      if (!wasReady && peer.approved && peer.connected) this.notifyPeerReady(peerId)
      return
    }
    if (!peer.approved || !peer.remoteApproved) return
    if (typeof packet.type === 'string' && packet.type.startsWith('extension:')) {
      if (text.length <= 32000) for (const handler of this.extensionHandlers) await handler(peerId, packet)
      return
    }
    if (typeof packet.type === 'string' && packet.type.startsWith('file:')) { await this.handleFilePacket(peerId, packet); return }
    if (packet.type === 'ack' && typeof packet.id === 'string') {
      const message = this.messages.find(item => item.peerId === peerId && item.id === packet.id && item.direction === 'outgoing')
      if (message && message.status !== 'delivered') {
        message.status = 'delivered'
        try { await this.saveMessages() } catch (error) { message.status = 'pending'; throw error }
      }
    } else if (packet.type === 'text' && typeof packet.id === 'string' && /^[0-9a-f]{64}$/.test(packet.id) && typeof packet.text === 'string' && packet.text.length > 0 && packet.text.length <= 20000 && typeof packet.timestamp === 'number' && Number.isSafeInteger(packet.timestamp)) {
      if (!this.messages.some(item => item.peerId === peerId && item.id === packet.id && item.direction === 'incoming')) {
        this.messages.push({ id: packet.id, peerId, text: packet.text, timestamp: packet.timestamp, direction: 'incoming', status: 'delivered' })
        try { await this.saveMessages() } catch (error) {
          this.messages = this.messages.filter(item => !(item.peerId === peerId && item.id === packet.id && item.direction === 'incoming'))
          throw error
        }
      }
      this.sendControl(peerId, { type: 'ack', id: packet.id })
    }
  }

  async sendText(peerId: string, text: string) {
    const peer = this.requirePeer(peerId)
    if (!peer.approved || !peer.remoteApproved || !peer.connected) throw new Error('Peer is not connected and confirmed')
    if (!text.trim() || text.length > 20000) throw new Error('Invalid message')
    const message: ChatMessage = { id: random(), peerId, text, timestamp: Date.now(), direction: 'outgoing', status: 'pending', pairCapability: peer.capability }
    this.messages.push(message)
    try { await this.saveMessages() } catch (error) {
      this.messages = this.messages.filter(item => item !== message)
      throw error
    }
    await this.resend(peerId, message.id)
  }

  async resend(peerId: string, messageId: string): Promise<void> {
    const peer = this.requirePeer(peerId)
    if (!peer.approved || !peer.remoteApproved || !peer.connected) throw new Error('Peer is not connected and confirmed')
    const message = this.messages.find(item => item.id === messageId && item.peerId === peerId && item.direction === 'outgoing')
    if (!message || message.status !== 'pending' || message.pairCapability !== peer.capability) throw new Error('Pending message not found for this pairing')
    const channel = this.connections.get(peerId)?.channel
    if (!channel || channel.readyState !== 'open') throw new Error('Peer is offline')
    channel.send(JSON.stringify({ type: 'text', id: message.id, text: message.text, timestamp: message.timestamp }))
    await Promise.resolve()
  }

  private fileChannel(peerId: string): RTCDataChannel {
    const peer = this.requirePeer(peerId)
    const channel = this.connections.get(peerId)?.channel
    if (!peer.approved || !peer.remoteApproved || !peer.connected || channel?.readyState !== 'open') throw new Error('Peer is not connected and confirmed')
    return channel
  }

  private async stageFileToHostDisk(file: Blob, name: string, mime: string): Promise<{ fileId: string; digest: string; mime: string; lanToken?: string } | null> {
    if (this.options.managed || typeof fetch !== 'function') return null
    try {
      const initRes = await fetch('/nq-peer-chat/files/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, mime, size: file.size }),
      })
      if (!initRes.ok) return null
      const meta = await initRes.json() as { fileId: string }
      for (let offset = 0; offset < file.size; offset += UPLOAD_DISK_SLICE) {
        const slice = file.slice(offset, Math.min(offset + UPLOAD_DISK_SLICE, file.size))
        const body = await slice.arrayBuffer()
        const chunkRes = await fetch(`/nq-peer-chat/files/chunk?fileId=${meta.fileId}&offset=${offset}`, {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body,
        })
        if (!chunkRes.ok) {
          void fetch(`/nq-peer-chat/files/item?fileId=${meta.fileId}`, { method: 'DELETE' }).catch(() => {})
          return null
        }
      }
      const commitRes = await fetch(`/nq-peer-chat/files/commit?fileId=${meta.fileId}`, { method: 'POST' })
      if (!commitRes.ok) return null
      const committed = await commitRes.json() as { fileId: string; digest: string; mime: string }
      let lanToken: string | undefined
      if (this.localLanPort > 0) {
        const tokRes = await fetch('/nq-peer-chat/files/lan-token', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ fileId: committed.fileId }),
        }).catch(() => null)
        if (tokRes?.ok) {
          const tokData = await tokRes.json() as { token?: string }
          if (typeof tokData.token === 'string') lanToken = tokData.token
        }
      }
      return {
        fileId: committed.fileId,
        digest: committed.digest,
        mime: committed.mime,
        ...(lanToken ? { lanToken } : {}),
      }
    } catch {
      return null
    }
  }

  async sendAttachment(peerId: string, file: File): Promise<void> {
    this.fileChannel(peerId)
    if (file.size < 1) throw new Error('File cannot be empty')
    const safeName = file.name.replace(/[\/\\\x00-\x1f]/g, '_').slice(0, 180) || 'file'
    const safeMime = file.type.slice(0, 100) || 'application/octet-stream'

    // Prefer Host disk-streaming repository (zero size limit, zero browser RAM accumulation!)
    const staged = await this.stageFileToHostDisk(file, safeName, safeMime)
    if (staged) {
      const channel = this.fileChannel(peerId)
      const item: Attachment = {
        id: random(),
        peerId,
        name: safeName,
        mime: staged.mime,
        size: file.size,
        digest: staged.digest,
        direction: 'outgoing',
        status: 'offered',
        progress: 0,
        timestamp: Date.now(),
        diskFileId: staged.fileId,
        ...(staged.lanToken ? { lanToken: staged.lanToken, lanPort: this.localLanPort } : {}),
      }
      this.attachments.push(item)
      try {
        await this.saveAttachments()
        channel.send(JSON.stringify({
          type: 'file:offer',
          id: item.id,
          name: item.name,
          mime: item.mime,
          size: item.size,
          digest: item.digest,
          ...(item.lanToken && item.lanPort ? { lanToken: item.lanToken, lanPort: item.lanPort } : {}),
        }))
      } catch (error) {
        item.status = 'failed'
        await this.saveAttachments()
        throw error
      }
      return
    }

    // Fallback when Host disk store is unavailable (managed mode or browser-only test environment)
    if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('File size must be between 1 byte and 100 MiB without local disk store')
    const fileDigest = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
    const channel = this.fileChannel(peerId)
    const item: Attachment = {
      id: random(),
      peerId,
      name: safeName,
      mime: safeMime,
      size: file.size,
      digest: fileDigest,
      direction: 'outgoing',
      status: 'offered',
      progress: 0,
      timestamp: Date.now(),
    }
    this.attachments.push(item)
    this.outgoingFiles.set(item.id, file)
    try {
      await this.store.put(`attachment:${item.id}`, file)
      await this.saveAttachments()
      channel.send(JSON.stringify({ type: 'file:offer', id: item.id, name: item.name, mime: item.mime, size: item.size, digest: fileDigest }))
    } catch (error) {
      item.status = 'failed'
      this.outgoingFiles.delete(item.id)
      await this.saveAttachments()
      throw error
    }
  }

  /** Send a group-tagged file (either from Host diskFileId or Blob) in response to extension:group:file-pull. */
  async sendAttachmentForGroup(
    peerId: string,
    source: { blob?: Blob; diskFileId?: string; digest?: string; size: number },
    meta: { name: string; mime: string; groupId: string; messageId: string },
  ): Promise<string> {
    this.fileChannel(peerId)
    if (source.size < 1) throw new Error('File cannot be empty')
    const safeName = meta.name.replace(/[\/\\\x00-\x1f]/g, '_').slice(0, 180) || 'file'
    const safeMime = meta.mime.slice(0, 100) || 'application/octet-stream'

    let diskFileId = source.diskFileId
    let fileDigest = source.digest ?? ''
    let lanToken: string | undefined

    if (diskFileId && !this.options.managed && this.localLanPort > 0 && typeof fetch === 'function') {
      const tokRes = await fetch('/nq-peer-chat/files/lan-token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fileId: diskFileId }),
      }).catch(() => null)
      if (tokRes?.ok) {
        const tokData = await tokRes.json() as { token?: string }
        if (typeof tokData.token === 'string') lanToken = tokData.token
      }
    } else if (!diskFileId && source.blob) {
      const staged = await this.stageFileToHostDisk(source.blob, safeName, safeMime)
      if (staged) {
        diskFileId = staged.fileId
        fileDigest = staged.digest
        lanToken = staged.lanToken
      } else {
        if (source.blob.size > MAX_ATTACHMENT_BYTES) throw new Error('File too large without disk store')
        fileDigest = hex(await crypto.subtle.digest('SHA-256', await source.blob.arrayBuffer()))
      }
    }

    const channel = this.fileChannel(peerId)
    const item: Attachment = {
      id: random(),
      peerId,
      name: safeName,
      mime: safeMime,
      size: source.size,
      digest: fileDigest,
      direction: 'outgoing',
      status: 'offered',
      progress: 0,
      timestamp: Date.now(),
      ...(diskFileId ? { diskFileId } : {}),
      ...(lanToken && this.localLanPort > 0 ? { lanToken, lanPort: this.localLanPort } : {}),
      groupId: meta.groupId,
      groupMessageId: meta.messageId,
    }
    this.attachments.push(item)
    if (!diskFileId && source.blob) this.outgoingFiles.set(item.id, source.blob)
    try {
      await this.saveAttachments()
      channel.send(JSON.stringify({
        type: 'file:offer',
        id: item.id,
        name: item.name,
        mime: item.mime,
        size: item.size,
        digest: item.digest,
        ...(item.lanToken && item.lanPort ? { lanToken: item.lanToken, lanPort: item.lanPort } : {}),
        groupId: meta.groupId,
        groupMessageId: meta.messageId,
      }))
      return item.id
    } catch (error) {
      item.status = 'failed'
      this.outgoingFiles.delete(item.id)
      await this.saveAttachments()
      throw error
    }
  }

  async acceptAttachment(peerId: string, id: string): Promise<void> {
    const channel = this.fileChannel(peerId)
    const item = this.attachments.find(value => value.peerId === peerId && value.id === id && value.direction === 'incoming' && value.status === 'offered')
    if (!item) throw new Error('Attachment offer not found')

    // Fast path 1: Same-LAN Host-to-Host Gigabit direct TCP stream (zero browser memory, no size limit!)
    const lanEndpoint = !this.options.managed ? this.lanPeerEndpointLookup?.(peerId) : undefined
    if (lanEndpoint && item.lanToken && item.lanPort && typeof fetch === 'function') {
      item.status = 'transferring'
      this.transferStats.set(id, { startedAt: Date.now(), lastUpdatedAt: Date.now() })
      await this.saveAttachments()
      try {
        const pullRes = await fetch('/nq-peer-chat/files/pull-lan', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ip: lanEndpoint.ip,
            port: item.lanPort,
            token: item.lanToken,
            name: item.name,
            mime: item.mime,
            size: item.size,
            expectedDigest: item.digest,
          }),
        })
        if (pullRes.ok) {
          const committed = await pullRes.json() as { fileId: string; mime: string }
          item.diskFileId = committed.fileId
          item.mime = committed.mime || item.mime
          item.progress = item.size
          item.status = 'completed'
          this.transferStats.delete(id)
          await this.saveAttachments()
          this.sendControl(peerId, { type: 'file:complete', id })
          if (item.groupId && item.groupMessageId) {
            for (const handler of this.groupFileHandlers) await handler(peerId, { ...item }, null)
          }
          return
        }
      } catch {
        // Fall through to disk-backed WebRTC DataChannel streaming!
      }
      item.status = 'offered'
    }

    // Fast path 2: Disk-backed WebRTC DataChannel streaming (works across internet, zero size cap, zero browser RAM!)
    if (!this.options.managed && typeof fetch === 'function') {
      try {
        const initRes = await fetch('/nq-peer-chat/files/init', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: item.name, mime: item.mime, size: item.size, expectedDigest: item.digest }),
        })
        if (initRes.ok) {
          const staged = await initRes.json() as { fileId: string }
          item.diskFileId = staged.fileId
          item.status = 'transferring'
          this.transferStats.set(id, { startedAt: Date.now(), lastUpdatedAt: Date.now() })
          await this.saveAttachments()
          this.armTransfer(item)
          channel.send(JSON.stringify({ type: 'file:accept', id }))
          return
        }
      } catch { /* fall back to IndexedDB below */ }
    }

    // Fallback: IndexedDB path (managed mode or browser-only test environments)
    const stored = this.attachments.filter(value => value.direction === 'incoming' && value.status === 'completed' && !value.diskFileId).reduce((sum, value) => sum + value.size, 0)
    const reserved = this.attachments.filter(value => value.direction === 'incoming' && value.status === 'transferring' && !value.diskFileId).reduce((sum, value) => sum + value.size, 0)
    if (stored + reserved + item.size > MAX_STORAGE_BYTES) throw new Error('Attachment storage capacity exceeded')
    if (reserved + item.size > MAX_CONCURRENT_INCOMING_BYTES) throw new Error('Incoming transfer capacity exceeded')
    item.status = 'transferring'
    this.incomingChunks.set(id, [])
    this.transferStats.set(id, { startedAt: Date.now(), lastUpdatedAt: Date.now() })
    try {
      await this.saveAttachments()
      this.armTransfer(item)
      channel.send(JSON.stringify({ type: 'file:accept', id }))
    } catch (error) {
      item.status = 'failed'; this.incomingChunks.delete(id); this.clearTransferTimer(id)
      await this.saveAttachments()
      throw error
    }
  }

  async declineAttachment(peerId: string, id: string): Promise<void> { await this.stopAttachment(peerId, id, 'declined') }
  async cancelAttachment(peerId: string, id: string): Promise<void> { await this.stopAttachment(peerId, id, 'cancelled') }

  private async stopAttachment(peerId: string, id: string, status: 'declined' | 'cancelled') {
    const item = this.attachments.find(value => value.peerId === peerId && value.id === id && ['offered', 'transferring'].includes(value.status))
    if (!item || (status === 'declined' && item.direction !== 'incoming')) throw new Error('Active attachment not found')
    item.status = status
    this.incomingChunks.delete(id); this.outgoingFiles.delete(id)
    this.clearTransferTimer(id)
    await this.saveAttachments()
    this.sendControl(peerId, { type: `file:${status}`, id })
  }

  getAttachmentUrl(peerId: string, id: string): string | null {
    const item = this.attachments.find(value => value.peerId === peerId && value.id === id && (value.status === 'completed' || value.direction === 'outgoing'))
    if (!item?.diskFileId) return null
    return `/nq-peer-chat/files/download?fileId=${item.diskFileId}`
  }

  async getAttachment(peerId: string, id: string): Promise<Blob> {
    const item = this.attachments.find(value => value.peerId === peerId && value.id === id && (value.status === 'completed' || value.direction === 'outgoing'))
    if (!item) throw new Error('Completed attachment not found')
    if (item.diskFileId && typeof fetch === 'function') {
      const res = await fetch(`/nq-peer-chat/files/download?fileId=${item.diskFileId}`)
      if (res.ok) return res.blob()
    }
    const memoryBlob = this.outgoingFiles.get(id)
    if (memoryBlob) return memoryBlob
    const blob = await this.store.get<Blob>(`attachment:${id}`)
    if (!blob) throw new Error('Attachment data unavailable')
    return blob
  }

  private failTransfers(peerId: string) {
    let changed = false
    for (const item of this.attachments) {
      if (item.peerId === peerId && ['offered', 'transferring'].includes(item.status)) {
        item.status = 'failed'; this.outgoingFiles.delete(item.id); this.incomingChunks.delete(item.id); this.clearTransferTimer(item.id); changed = true
      }
    }
    if (changed) void this.saveAttachments().catch((error: unknown) => { console.error('Attachment persistence error', error) })
  }

  private clearTransferTimer(id: string) {
    const timer = this.transferTimers.get(id)
    if (timer) clearTimeout(timer)
    this.transferTimers.delete(id)
  }

  private armTransfer(item: Attachment) {
    this.clearTransferTimer(item.id)
    this.transferTimers.set(item.id, setTimeout(() => {
      this.transferTimers.delete(item.id)
      if (item.status !== 'transferring') return
      item.status = 'failed'; this.incomingChunks.delete(item.id); this.outgoingFiles.delete(item.id)
      this.sendControl(item.peerId, { type: 'file:failed', id: item.id })
      void this.saveAttachments().catch((error: unknown) => { console.error('Attachment persistence error', error) })
    }, 120000))
  }

  private async sendChunk(item: Attachment) {
    const offset = item.progress
    let bytes: Uint8Array
    if (item.diskFileId && typeof fetch === 'function') {
      const res = await fetch(`/nq-peer-chat/files/chunk?fileId=${item.diskFileId}&offset=${offset}&length=${CHUNK_SIZE}`)
      if (!res.ok) throw new Error('Failed reading file chunk from local disk')
      bytes = new Uint8Array(await res.arrayBuffer())
      if (item.status !== 'transferring') return
    } else {
      const file = this.outgoingFiles.get(item.id)
      if (!file) throw new Error('Attachment data unavailable')
      bytes = new Uint8Array(await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer())
      if (item.status !== 'transferring' || this.outgoingFiles.get(item.id) !== file) return
    }
    // Use 8-byte float64 offset header? Wait: keep 4-byte offset for <=4 GiB compatibility OR support 4-byte standard!
    // Actually Uint32 supports up to 4 GiB directly; for >4 GiB files LAN Host-to-Host TCP pull streams unlimited sizes!
    const frame = new Uint8Array(69 + bytes.length)
    frame[0] = 1
    frame.set(encoder.encode(item.id), 1)
    new DataView(frame.buffer).setUint32(65, offset >>> 0)
    frame.set(bytes, 69)
    this.fileChannel(item.peerId).send(frame)
  }

  private isReceiving(item: Attachment, chunks: Uint8Array<ArrayBuffer>[] | undefined, peer: Peer) {
    return item.status === 'transferring' && (item.diskFileId !== undefined || this.incomingChunks.get(item.id) === chunks) && this.peers.includes(peer)
  }

  private async handleChunk(peerId: string, buffer: ArrayBuffer) {
    const peer = this.requirePeer(peerId)
    if (!peer.approved || !peer.remoteApproved || buffer.byteLength < 70 || buffer.byteLength > 69 + CHUNK_SIZE) return
    const frame = new Uint8Array(buffer)
    if (frame[0] !== 1) return
    const id = decoder.decode(frame.subarray(1, 65))
    const offset = new DataView(buffer).getUint32(65)
    const item = this.attachments.find(value => value.id === id && value.peerId === peerId && value.direction === 'incoming' && value.status === 'transferring')
    if (!item) return
    const chunkPayload = frame.subarray(69)
    if ((item.progress >>> 0) !== offset || item.progress + chunkPayload.byteLength > item.size) return

    this.armTransfer(item)
    const stats = this.transferStats.get(id)
    if (stats) {
      const elapsedSec = Math.max(0.05, (Date.now() - stats.startedAt) / 1000)
      item.speedBps = Math.round((item.progress + chunkPayload.byteLength) / elapsedSec)
    }

    // Disk-backed streaming receive path (zero browser RAM accumulation!)
    if (item.diskFileId && typeof fetch === 'function') {
      const writeRes = await fetch(`/nq-peer-chat/files/chunk?fileId=${item.diskFileId}&offset=${item.progress}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: chunkPayload.slice().buffer,
      })
      if (!writeRes.ok || !this.isReceiving(item, undefined, peer)) {
        item.status = 'failed'; this.clearTransferTimer(id); await this.saveAttachments(); this.sendControl(peerId, { type: 'file:failed', id }); return
      }
      item.progress += chunkPayload.byteLength
      if (item.progress === item.size) {
        const commitRes = await fetch(`/nq-peer-chat/files/commit?fileId=${item.diskFileId}`, { method: 'POST' })
        if (!commitRes.ok || !this.isReceiving(item, undefined, peer)) {
          item.status = 'failed'; this.clearTransferTimer(id); await this.saveAttachments(); this.sendControl(peerId, { type: 'file:failed', id }); return
        }
        const committed = await commitRes.json() as { mime: string }
        item.mime = committed.mime || item.mime
        item.status = 'completed'
        this.transferStats.delete(id)
        this.clearTransferTimer(id)
        await this.saveAttachments()
        this.sendControl(peerId, { type: 'file:complete', id })
        if (item.groupId && item.groupMessageId) {
          for (const handler of this.groupFileHandlers) await handler(peerId, { ...item }, null)
        }
      } else {
        this.changed()
        this.sendControl(peerId, { type: 'file:next', id, offset: item.progress })
      }
      return
    }

    // Fallback in-memory + IndexedDB path
    const chunks = this.incomingChunks.get(id)
    if (!chunks) return
    chunks.push(frame.slice(69)); item.progress += frame.length - 69
    if (item.progress === item.size) {
      const raw = new Blob(chunks)
      const actualDigest = hex(await crypto.subtle.digest('SHA-256', await raw.arrayBuffer()))
      if (!this.isReceiving(item, chunks, peer)) return
      if (actualDigest !== item.digest) {
        item.status = 'failed'; this.incomingChunks.delete(id); this.clearTransferTimer(id); await this.saveAttachments(); this.sendControl(peerId, { type: 'file:failed', id }); return
      }
      let mime = 'application/octet-stream'
      const header = new Uint8Array(await raw.slice(0, 12).arrayBuffer())
      const signature = hex(header)
      const validRaster = (item.mime === 'image/png' && signature.startsWith('89504e470d0a1a0a'))
        || (item.mime === 'image/jpeg' && signature.startsWith('ffd8ff'))
        || (item.mime === 'image/gif' && (signature.startsWith('474946383761') || signature.startsWith('474946383961')))
        || (item.mime === 'image/webp' && signature.startsWith('52494646') && signature.slice(16, 24) === '57454250')
      if (validRaster) {
        try {
          const image = await createImageBitmap(raw)
          if (image.width * image.height <= 40000000) mime = item.mime
          image.close()
        } catch { /* downloaded as a generic file */ }
      }
      if (!this.isReceiving(item, chunks, peer)) return
      const finalBlob = new Blob(chunks, { type: mime })
      await this.store.put(`attachment:${id}`, finalBlob)
      if (!this.isReceiving(item, chunks, peer)) return
      item.mime = mime; item.status = 'completed'; this.incomingChunks.delete(id)
      this.transferStats.delete(id)
      this.clearTransferTimer(id)
      await this.saveAttachments()
      this.sendControl(peerId, { type: 'file:complete', id })
      if (item.groupId && item.groupMessageId) {
        for (const handler of this.groupFileHandlers) await handler(peerId, { ...item }, finalBlob)
      }
    } else {
      this.changed()
      this.sendControl(peerId, { type: 'file:next', id, offset: item.progress })
    }
  }

  private async handleFilePacket(peerId: string, packet: Record<string, unknown>) {
    if (typeof packet.id !== 'string' || !/^[0-9a-f]{64}$/.test(packet.id)) return
    const id = packet.id
    if (packet.type === 'file:offer') {
      const groupId = typeof packet.groupId === 'string' && /^[0-9a-f]{64}$/.test(packet.groupId) ? packet.groupId : undefined
      const groupMessageId = typeof packet.groupMessageId === 'string' && /^[0-9a-f]{64}$/.test(packet.groupMessageId) ? packet.groupMessageId : undefined
      const lanToken = typeof packet.lanToken === 'string' && /^[0-9a-f]{64}$/.test(packet.lanToken) ? packet.lanToken : undefined
      const lanPort = typeof packet.lanPort === 'number' && Number.isInteger(packet.lanPort) && packet.lanPort >= 1 && packet.lanPort <= 65535 ? packet.lanPort : undefined
      const size = typeof packet.size === 'number' ? packet.size : -1
      const sizeAllowed = Number.isSafeInteger(size) && size >= 1
        && (!this.options.managed || size <= MAX_ATTACHMENT_BYTES)
      if (typeof packet.name !== 'string' || !packet.name || packet.name.length > 180 || /[\/\\\x00-\x1f]/.test(packet.name)
        || typeof packet.mime !== 'string' || packet.mime.length > 100
        || !sizeAllowed
        || typeof packet.digest !== 'string' || !/^[0-9a-f]{64}$/.test(packet.digest)
        || this.attachments.some(value => value.id === id)
        || this.attachments.filter(value => value.peerId === peerId && value.direction === 'incoming' && value.status === 'offered').length >= 10
        || this.attachments.filter(value => value.direction === 'incoming' && value.status === 'offered').length >= 80) {
        this.sendControl(peerId, { type: 'file:failed', id })
        return
      }
      const attachment: Attachment = {
        id,
        peerId,
        name: packet.name,
        mime: packet.mime,
        size,
        digest: packet.digest,
        direction: 'incoming',
        status: 'offered',
        progress: 0,
        timestamp: Date.now(),
        ...(lanToken && lanPort ? { lanToken, lanPort } : {}),
        ...(groupId && groupMessageId ? { groupId, groupMessageId } : {}),
      }
      this.attachments.push(attachment)
      await this.saveAttachments()
      if (groupId && groupMessageId && this.groupOfferFilter?.(peerId, { id, groupId, groupMessageId, digest: packet.digest, size })) {
        await this.acceptAttachment(peerId, id)
      }
      return
    }
    const item = this.attachments.find(value => value.peerId === peerId && value.id === id && ['offered', 'transferring'].includes(value.status))
    if (!item) return
    if (packet.type === 'file:accept' && item.direction === 'outgoing' && item.status === 'offered') {
      item.status = 'transferring'; await this.saveAttachments(); this.armTransfer(item); await this.sendChunk(item)
    } else if (packet.type === 'file:next' && item.direction === 'outgoing' && item.status === 'transferring' && typeof packet.offset === 'number' && packet.offset === Math.min(item.progress + CHUNK_SIZE, item.size) && packet.offset < item.size) {
      item.progress = packet.offset; this.armTransfer(item); this.changed(); await this.sendChunk(item)
    } else if (packet.type === 'file:complete' && item.direction === 'outgoing' && ['offered', 'transferring'].includes(item.status)) {
      item.progress = item.size; item.status = 'completed'; this.outgoingFiles.delete(id); this.clearTransferTimer(id); await this.saveAttachments()
    } else if (packet.type === 'file:declined' || packet.type === 'file:cancelled' || packet.type === 'file:failed') {
      item.status = packet.type === 'file:declined' ? 'declined' : packet.type === 'file:cancelled' ? 'cancelled' : 'failed'
      this.outgoingFiles.delete(id); this.incomingChunks.delete(id); this.clearTransferTimer(id); await this.saveAttachments()
    }
  }

  close() {
    this.closed = true
    this.signalingGeneration++
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    for (const timer of this.peerTimers.values()) clearTimeout(timer)
    this.peerTimers.clear()
    for (const timer of this.transferTimers.values()) clearTimeout(timer)
    this.transferTimers.clear()
    if (this.pendingDirectOffer) {
      try { this.pendingDirectOffer.pc.close() } catch { /* ignore */ }
      this.pendingDirectOffer = undefined
    }
    this.socket?.close()
    for (const connection of this.connections.values()) connection.pc.close()
    this.connections.clear()
    this.store.close()
  }
}
