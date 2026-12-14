/** Per-request consent and response transport over confirmed peer channels. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
export interface ModelQaRequest {
  id: string
  peerId: string
  direction: 'incoming' | 'outgoing'
  question: string
  status: 'pending' | 'running' | 'completed' | 'declined' | 'cancelled' | 'failed'
  answer?: string
  error?: string
  modelName?: string
}

interface ExtensionTransport {
  registerExtension(handler: (peerId: string, packet: Record<string, unknown>) => void | Promise<void>): () => void
  sendExtension(peerId: string, packet: Record<string, unknown>): void
  onChange(listener: () => void): () => void
  listPeers(): { id: string; connected: boolean; approved: boolean; remoteApproved: boolean }[]
}

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const maxTextBytes = 4000
const maxRequests = 128
const encoder = new TextEncoder()
const validText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && encoder.encode(value).length <= maxTextBytes

/** Owns request state until closed. Only accept() starts a local model call. */
export class PeerModelQa {
  private readonly items: ModelQaRequest[] = []
  private readonly unsubscribe: () => void
  private readonly unsubscribeChanges: () => void
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly seen = new Map<string, number>()
  private closed = false

  /** @param transport - Confirmed encrypted peer channel. @param onChange - State update listener. */
  constructor(private readonly transport: ExtensionTransport, private readonly onChange: () => void) {
    this.unsubscribe = transport.registerExtension((peerId, packet) => { this.receive(peerId, packet) })
    this.unsubscribeChanges = transport.onChange(() => { this.checkPeers() })
  }

  private checkPeers(): void {
    const peers = this.transport.listPeers()
    for (const item of this.items) {
      if (item.status !== 'pending' && item.status !== 'running') continue
      if (peers.some(peer => peer.id === item.peerId && peer.connected && peer.approved && peer.remoteApproved)) continue
      if (item.direction === 'incoming' && item.status === 'running') void this.cancelLocal(item.id)
      this.update(item, 'failed', 'peer-disconnected')
    }
  }

  private reserve(peerId: string): boolean {
    if (this.items.filter(item => item.peerId === peerId && (item.status === 'pending' || item.status === 'running')).length >= 8) return false
    while (this.items.length >= maxRequests) {
      const index = this.items.findIndex(item => item.status !== 'pending' && item.status !== 'running')
      if (index < 0) return false
      this.items.splice(index, 1)
    }
    return true
  }

  /** Snapshot of requests visible during this page lifetime. */
  get requests(): readonly ModelQaRequest[] { return this.items.map(item => ({ ...item })) }

  private update(item: ModelQaRequest, status: ModelQaRequest['status'], value?: string): void {
    item.status = status
    if (status === 'completed' && value !== undefined) item.answer = value
    if (status === 'failed' && value !== undefined) item.error = value
    if (status !== 'pending' && status !== 'running') {
      clearTimeout(this.timers.get(item.id))
      this.timers.delete(item.id)
    }
    this.onChange()
  }

  private track(item: ModelQaRequest): void {
    this.seen.set(item.id, Date.now() + 5 * 60_000)
    this.items.push(item)
    this.timers.set(item.id, setTimeout(() => {
      if (item.status === 'pending' || item.status === 'running') {
        if (item.direction === 'incoming' && item.status === 'running') void this.cancelLocal(item.id)
        try {
          this.transport.sendExtension(item.peerId, { type: item.direction === 'incoming' ? 'extension:model-failed' : 'extension:model-cancel', id: item.id })
        } catch { /* Peer disconnected. */ }
        this.update(item, 'failed', 'request-expired')
      }
    }, 5 * 60_000))
    this.onChange()
  }

  /** Send a confirmed question. @param peerId - Confirmed peer. @param question - Question text. @returns Request ID. */
  request(peerId: string, question: string): string {
    if (this.closed || !validText(question) || !this.reserve(peerId)) throw new Error('Invalid question or request limit reached')
    const id = randomUUID()
    this.transport.sendExtension(peerId, { type: 'extension:model-request', id, question })
    this.track({ id, peerId, question, direction: 'outgoing', status: 'pending' })
    return id
  }

  private receive(peerId: string, packet: Record<string, unknown>): void {
    if (this.closed || typeof packet.id !== 'string' || !idPattern.test(packet.id)) return
    const item = this.items.find(entry => entry.id === packet.id && entry.peerId === peerId)
    if (packet.type === 'extension:model-request') {
      for (const [id, expires] of this.seen) if (expires <= Date.now()) this.seen.delete(id)
      if (!item && !this.seen.has(packet.id) && this.seen.size < 512 && validText(packet.question) && this.reserve(peerId)) {
        this.track({ id: packet.id, peerId, question: packet.question, direction: 'incoming', status: 'pending' })
      }
      return
    }
    if (!item || (item.status !== 'pending' && item.status !== 'running')) return
    if (packet.type === 'extension:model-cancel') {
      if (item.direction !== 'incoming') return
      if (item.status === 'running') void this.cancelLocal(item.id)
      this.update(item, 'cancelled')
    } else if (item.direction === 'outgoing' && packet.type === 'extension:model-running') {
      this.update(item, 'running')
    } else if (item.direction === 'outgoing' && packet.type === 'extension:model-answer' && validText(packet.answer) && typeof packet.modelName === 'string' && packet.modelName.length > 0 && packet.modelName.length <= 256) {
      item.modelName = packet.modelName
      this.update(item, 'completed', packet.answer)
    } else if (item.direction === 'outgoing' && packet.type === 'extension:model-declined') {
      this.update(item, 'declined')
    } else if (item.direction === 'outgoing' && packet.type === 'extension:model-failed') {
      this.update(item, 'failed', 'remote-model-failed')
    }
  }

  /** Accept a question. @param id - Request ID. @param provider - Selected provider. @param model - Selected model. */
  async accept(id: string, provider: string, model: string): Promise<void> {
    const item = this.items.find(entry => entry.id === id && entry.direction === 'incoming' && entry.status === 'pending')
    if (!item || this.closed) throw new Error('Request is unavailable')
    this.transport.sendExtension(item.peerId, { type: 'extension:model-running', id })
    this.update(item, 'running')
    try {
      const response = await fetch('/nq-peer-chat/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: id, provider, model, question: item.question }) })
      const data: unknown = await response.json()
      // The connection callback may change state while fetch is pending.
      // eslint-disable-next-line typescript/no-unnecessary-condition
      if (this.closed || item.status !== 'running') return
      if (!response.ok || typeof data !== 'object' || data === null || !('answer' in data) || !validText(data.answer)) throw new Error('Model failed')
      this.transport.sendExtension(item.peerId, { type: 'extension:model-answer', id, answer: data.answer, modelName: model })
      item.modelName = model
      this.update(item, 'completed', data.answer)
    } catch {
      // The connection callback may change state while fetch is pending.
      // eslint-disable-next-line typescript/no-unnecessary-condition
      if (this.closed || item.status !== 'running') return
      try { this.transport.sendExtension(item.peerId, { type: 'extension:model-failed', id }) } catch { /* Peer disconnected. */ }
      this.update(item, 'failed', 'model-failed')
    }
  }

  /** Decline one pending incoming question. @param id - Request ID. */
  decline(id: string): void {
    const item = this.items.find(entry => entry.id === id && entry.direction === 'incoming' && entry.status === 'pending')
    if (!item) throw new Error('Request is unavailable')
    this.transport.sendExtension(item.peerId, { type: 'extension:model-declined', id })
    this.update(item, 'declined')
  }

  private async cancelLocal(id: string): Promise<void> {
    try { await fetch('/nq-peer-chat/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: id }) }) } catch { /* Host disconnected. */ }
  }

  /** Cancel one pending or running outgoing question. @param id - Request ID. */
  cancel(id: string): void {
    const item = this.items.find(entry => entry.id === id && entry.direction === 'outgoing' && (entry.status === 'pending' || entry.status === 'running'))
    if (!item) throw new Error('Request is unavailable')
    this.transport.sendExtension(item.peerId, { type: 'extension:model-cancel', id })
    this.update(item, 'cancelled')
  }

  /** Release listeners and cancel active local calls. */
  close(): void {
    this.closed = true
    this.unsubscribe()
    this.unsubscribeChanges()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    for (const item of this.items) {
      if (item.status !== 'pending' && item.status !== 'running') continue
      if (item.direction === 'incoming' && item.status === 'running') void this.cancelLocal(item.id)
      try {
        this.transport.sendExtension(item.peerId, { type: item.direction === 'incoming' ? 'extension:model-failed' : 'extension:model-cancel', id: item.id })
      } catch { /* Peer disconnected. */ }
    }
  }
}
