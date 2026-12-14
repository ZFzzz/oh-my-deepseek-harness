/** Peer AI & Remote Agent Collaboration Manager:
 *  - Lets both sides' LLMs join 1v1 and group chats with live streaming
 *  - Lets the user directly invoke a peer's Nous·Quest Agent
 *  - Bridges local Nous·Quest Agent (`peer_call_agent`) to peer Agents over E2EE WebRTC
 */
import type { PeerChatClient } from './index.ts'

export interface RemoteAiCapabilities {
  allowChatModels: boolean
  allowRemoteAgent: boolean
  models: Array<{ provider: string; model: string }>
}

export interface LocalAiPermissions {
  allowChatModels: boolean
  allowRemoteAgent: boolean
  trustedPeers: string[]
}

export interface AiChatEntry {
  id: string
  scope: 'peer' | 'group'
  targetId: string
  originPeerId: string
  originName: string
  mode: 'model' | 'agent'
  modelLabel: string
  prompt: string
  text: string
  steps: string[]
  direction: 'incoming' | 'outgoing' | 'local'
  status: 'pending-approval' | 'running' | 'completed' | 'declined' | 'cancelled' | 'failed'
  timestamp: number
  error?: string
  requesterPeerId?: string
  requesterName?: string
  a2aCallId?: string
}

export interface ChatContextMessage {
  role: 'user' | 'assistant'
  text: string
}

const PERM_STORAGE_KEY = 'nq-peer-chat-ai-permissions'
const ENTRIES_STORAGE_KEY = 'nq-peer-chat-ai-entries'
const MAX_STORED_ENTRIES = 200

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const randomId = () => crypto.randomUUID()

function loadPermissions(): LocalAiPermissions {
  try {
    const raw = JSON.parse(localStorage.getItem(PERM_STORAGE_KEY) || 'null') as Partial<LocalAiPermissions> | null
    return {
      allowChatModels: raw?.allowChatModels !== false,
      allowRemoteAgent: raw?.allowRemoteAgent !== false,
      trustedPeers: Array.isArray(raw?.trustedPeers) ? raw.trustedPeers.filter((s): s is string => typeof s === 'string') : [],
    }
  } catch {
    return { allowChatModels: true, allowRemoteAgent: true, trustedPeers: [] }
  }
}

function savePermissions(perms: LocalAiPermissions): void {
  try { localStorage.setItem(PERM_STORAGE_KEY, JSON.stringify(perms)) } catch { /* ignore */ }
}

function loadEntries(): AiChatEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ENTRIES_STORAGE_KEY) || 'null') as AiChatEntry[] | null
    if (!Array.isArray(raw)) return []
    return raw.slice(-MAX_STORED_ENTRIES).map(e => (
      e.status === 'running' || e.status === 'pending-approval' ? { ...e, status: 'cancelled' as const } : e
    ))
  } catch {
    return []
  }
}

function saveEntries(entries: AiChatEntry[]): void {
  try { localStorage.setItem(ENTRIES_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_STORED_ENTRIES))) } catch { /* ignore */ }
}

async function consumeSse(
  url: string,
  body: object,
  signal: AbortSignal,
  onEvent: (event: string, data: Record<string, unknown>) => void,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok || !res.body) {
    let msg = `HTTP ${res.status}`
    try {
      const err = await res.json() as { error?: string }
      if (err.error) msg = err.error
    } catch { /* ignore */ }
    throw new Error(msg)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      let eventName = 'message'
      let dataStr = ''
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim()
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim()
      }
      if (dataStr) {
        try {
          const parsed = JSON.parse(dataStr) as Record<string, unknown>
          onEvent(eventName, parsed)
        } catch { /* ignore malformed SSE chunk */ }
      }
    }
  }
}

export class PeerAiCollabManager {
  private readonly client: PeerChatClient
  private readonly onChange: () => void
  private permissions: LocalAiPermissions = loadPermissions()
  private localModels: Array<{ provider: string; model: string }> = []
  private peerCaps = new Map<string, RemoteAiCapabilities>()
  private entries: AiChatEntry[] = loadEntries()
  private pendingApprovals = new Map<string, { peerId: string; mode: 'model' | 'agent'; prompt: string; history: ChatContextMessage[]; scope: 'peer' | 'group'; targetId: string }>()
  private localControllers = new Map<string, AbortController>()
  private a2aCallbacks = new Map<string, (res: { ok: boolean; text?: string; steps?: string[]; mode?: 'agent' | 'model'; error?: string }) => void>()
  private unsubExt?: () => void
  private unsubReady?: () => void
  private closed = false

  constructor(client: PeerChatClient, onChange: () => void) {
    this.client = client
    this.onChange = onChange
    this.unsubExt = client.registerExtension((peerId, packet) => this.handlePacket(peerId, packet))
    this.unsubReady = client.onPeerReady((peerId) => { this.sendHello(peerId) })
  }

  getPermissions(): LocalAiPermissions {
    return { ...this.permissions, trustedPeers: [...this.permissions.trustedPeers] }
  }

  getPeerCapabilities(): Record<string, RemoteAiCapabilities> {
    return Object.fromEntries(this.peerCaps)
  }

  listEntries(scope?: 'peer' | 'group', targetId?: string): AiChatEntry[] {
    const filtered = scope && targetId
      ? this.entries.filter(e => e.scope === scope && e.targetId === targetId)
      : this.entries
    return filtered.map(e => ({ ...e, steps: [...e.steps] }))
  }

  setLocalModels(models: Array<{ provider: string; model: string }>): void {
    this.localModels = models.slice(0, 32)
    this.broadcastHello()
  }

  updatePermissions(patch: Partial<LocalAiPermissions>): void {
    this.permissions = {
      ...this.permissions,
      ...patch,
      ...(patch.trustedPeers ? { trustedPeers: [...new Set(patch.trustedPeers)] } : {}),
    }
    savePermissions(this.permissions)
    this.broadcastHello()
    this.onChange()
  }

  toggleTrustPeer(peerId: string, trust: boolean): void {
    const set = new Set(this.permissions.trustedPeers)
    if (trust) set.add(peerId)
    else set.delete(peerId)
    this.updatePermissions({ trustedPeers: [...set] })
  }

  private isTrusted(peerId: string): boolean {
    return this.permissions.trustedPeers.includes(peerId)
  }

  private safeSend(peerId: string, packet: Record<string, unknown>): boolean {
    try {
      this.client.sendExtension(peerId, packet)
      return true
    } catch {
      return false
    }
  }

  private sendHello(peerId: string): void {
    this.safeSend(peerId, {
      type: 'extension:ai:hello',
      allowChatModels: this.permissions.allowChatModels,
      allowRemoteAgent: this.permissions.allowRemoteAgent,
      models: this.localModels.slice(0, 16),
    })
  }

  broadcastHello(): void {
    for (const peer of this.client.listPeers()) {
      if (peer.connected && peer.approved && peer.remoteApproved) this.sendHello(peer.id)
    }
  }

  private upsertEntry(entry: AiChatEntry): void {
    const idx = this.entries.findIndex(e => e.id === entry.id)
    if (idx >= 0) this.entries[idx] = entry
    else this.entries.push(entry)
    if (this.entries.length > MAX_STORED_ENTRIES) this.entries = this.entries.slice(-MAX_STORED_ENTRIES)
    saveEntries(this.entries)
    this.onChange()
  }

  private notifyA2aIfAny(entry: AiChatEntry): void {
    if (!entry.a2aCallId) return
    const cb = this.a2aCallbacks.get(entry.a2aCallId)
    if (!cb) return
    this.a2aCallbacks.delete(entry.a2aCallId)
    cb({
      ok: entry.status === 'completed',
      text: entry.text,
      steps: entry.steps,
      mode: entry.mode,
      ...(entry.error ? { error: entry.error } : {}),
    })
  }

  /** Ask our OWN local LLM to join a 1v1 or group chat, streaming live and sharing the final reply with connected peer(s). */
  async askLocalModelInChat(opts: {
    scope: 'peer' | 'group'
    targetId: string
    prompt: string
    history: ChatContextMessage[]
    shareToPeerIds: string[]
    provider?: string
    model?: string
  }): Promise<void> {
    const id = randomId()
    const entry: AiChatEntry = {
      id,
      scope: opts.scope,
      targetId: opts.targetId,
      originPeerId: this.client.peerId,
      originName: `${this.client.displayName} 的大模型`,
      mode: 'model',
      modelLabel: opts.model ? `${opts.provider}/${opts.model}` : '本机默认模型',
      prompt: opts.prompt,
      text: '',
      steps: [],
      direction: 'local',
      status: 'running',
      timestamp: Date.now(),
    }
    this.upsertEntry(entry)

    const controller = new AbortController()
    this.localControllers.set(id, controller)
    const messages: ChatContextMessage[] = [...opts.history.slice(-16), { role: 'user', text: opts.prompt }]
    try {
      await consumeSse('/nq-peer-chat/chat-ai', {
        requestId: id,
        ...(opts.provider ? { provider: opts.provider } : {}),
        ...(opts.model ? { model: opts.model } : {}),
        messages,
      }, controller.signal, (event, data) => {
        if (event === 'start') {
          entry.modelLabel = `${String(data.provider ?? '')}/${String(data.model ?? '')}`
          this.onChange()
        } else if (event === 'delta' && typeof data.text === 'string') {
          entry.text += data.text
          this.onChange()
        } else if (event === 'done') {
          if (typeof data.text === 'string') entry.text = data.text
          entry.status = 'completed'
          this.upsertEntry({ ...entry })
        } else if (event === 'error') {
          entry.status = data.error === 'cancelled' ? 'cancelled' : 'failed'
          entry.error = String(data.error ?? 'model-failed')
          this.upsertEntry({ ...entry })
        }
      })
      if (entry.status === 'running') {
        entry.status = 'completed'
        this.upsertEntry({ ...entry })
      }
      if (entry.status === 'completed') {
        for (const peerId of opts.shareToPeerIds) {
          this.safeSend(peerId, {
            type: 'extension:ai:chat-msg',
            entry: {
              id: entry.id,
              scope: entry.scope,
              targetId: entry.scope === 'group' ? entry.targetId : this.client.peerId,
              originPeerId: entry.originPeerId,
              originName: entry.originName,
              mode: entry.mode,
              modelLabel: entry.modelLabel,
              prompt: entry.prompt.slice(0, 2000),
              text: entry.text.slice(0, 14000),
              steps: entry.steps.slice(0, 16),
              timestamp: entry.timestamp,
            },
          })
        }
      }
    } catch (error) {
      entry.status = controller.signal.aborted ? 'cancelled' : 'failed'
      entry.error = error instanceof Error ? error.message : String(error)
      this.upsertEntry({ ...entry })
    } finally {
      this.localControllers.delete(id)
    }
  }

  /** Ask a connected peer's LLM to join a 1v1 or group chat, OR directly delegate a task to their full Nous·Quest Agent! */
  async invokeRemotePeer(opts: {
    peerId: string
    scope: 'peer' | 'group'
    targetId: string
    mode: 'model' | 'agent'
    prompt: string
    history?: ChatContextMessage[]
    a2aCallId?: string
    onA2aDone?: (res: { ok: boolean; text?: string; steps?: string[]; mode?: 'agent' | 'model'; error?: string }) => void
  }): Promise<string> {
    const peer = this.client.listPeers().find(p => p.id === opts.peerId)
    if (!peer || !peer.connected || !peer.approved || !peer.remoteApproved) {
      throw new Error('Target peer is offline or not paired')
    }
    const id = randomId()
    const entry: AiChatEntry = {
      id,
      scope: opts.scope,
      targetId: opts.targetId,
      originPeerId: peer.id,
      originName: opts.mode === 'agent' ? `${peer.displayName} 的 Agent` : `${peer.displayName} 的大模型`,
      mode: opts.mode,
      modelLabel: opts.mode === 'agent' ? '远程 Agent' : '远程大模型',
      prompt: opts.prompt,
      text: '',
      steps: [],
      direction: 'outgoing',
      status: 'running',
      timestamp: Date.now(),
      ...(opts.a2aCallId ? { a2aCallId: opts.a2aCallId } : {}),
    }
    if (opts.a2aCallId && opts.onA2aDone) this.a2aCallbacks.set(opts.a2aCallId, opts.onA2aDone)
    this.upsertEntry(entry)

    const ok = this.safeSend(peer.id, {
      type: 'extension:ai:req',
      requestId: id,
      scope: opts.scope,
      targetId: opts.scope === 'group' ? opts.targetId : this.client.peerId,
      mode: opts.mode,
      prompt: opts.prompt.slice(0, 10000),
      history: (opts.history ?? []).slice(-10).map(h => ({ role: h.role, text: h.text.slice(0, 1200) })),
    })
    if (!ok) {
      entry.status = 'failed'
      entry.error = 'Failed to send request to peer'
      this.upsertEntry({ ...entry })
      this.notifyA2aIfAny(entry)
    }
    return id
  }

  /** Approve an incoming remote AI/Agent request from a peer and stream execution back over E2EE WebRTC. */
  async approveIncoming(requestId: string, opts?: { provider?: string; model?: string; trustPeer?: boolean }): Promise<void> {
    const pending = this.pendingApprovals.get(requestId)
    const entry = this.entries.find(e => e.id === requestId)
    if (!pending || !entry) throw new Error('Pending AI/Agent request not found')
    this.pendingApprovals.delete(requestId)
    if (opts?.trustPeer) this.toggleTrustPeer(pending.peerId, true)
    await this.executeLocalForPeer(requestId, pending, entry, opts?.provider, opts?.model)
  }

  declineIncoming(requestId: string): void {
    const pending = this.pendingApprovals.get(requestId)
    const entry = this.entries.find(e => e.id === requestId)
    if (pending) {
      this.pendingApprovals.delete(requestId)
      this.safeSend(pending.peerId, { type: 'extension:ai:done', requestId, status: 'declined', error: 'Peer declined the request' })
    }
    if (entry) {
      entry.status = 'declined'
      this.upsertEntry({ ...entry })
    }
  }

  cancelRequest(requestId: string): void {
    const ctrl = this.localControllers.get(requestId)
    if (ctrl) {
      ctrl.abort()
      void fetch('/nq-peer-chat/agent-cancel', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId }),
      }).catch(() => {})
    }
    const entry = this.entries.find(e => e.id === requestId)
    if (entry && (entry.status === 'running' || entry.status === 'pending-approval')) {
      if (entry.direction === 'outgoing') {
        this.safeSend(entry.originPeerId, { type: 'extension:ai:cancel', requestId })
      }
      entry.status = 'cancelled'
      this.upsertEntry({ ...entry })
      this.notifyA2aIfAny(entry)
    }
  }

  private async executeLocalForPeer(
    requestId: string,
    req: { peerId: string; mode: 'model' | 'agent'; prompt: string; history: ChatContextMessage[]; scope: 'peer' | 'group'; targetId: string },
    entry: AiChatEntry,
    provider?: string,
    model?: string,
  ): Promise<void> {
    entry.status = 'running'
    this.upsertEntry({ ...entry })

    const controller = new AbortController()
    this.localControllers.set(requestId, controller)
    let pendingDelta = ''
    let flushTimer: ReturnType<typeof setTimeout> | undefined
    const flushDelta = () => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = undefined }
      if (!pendingDelta) return
      const chunk = pendingDelta
      pendingDelta = ''
      this.safeSend(req.peerId, { type: 'extension:ai:delta', requestId, text: chunk.slice(0, 8000) })
    }

    try {
      const endpoint = req.mode === 'agent' ? '/nq-peer-chat/agent-run' : '/nq-peer-chat/chat-ai'
      const body = req.mode === 'agent'
        ? { requestId, task: req.prompt, ...(provider ? { provider } : {}), ...(model ? { model } : {}) }
        : {
            requestId,
            ...(provider ? { provider } : {}),
            ...(model ? { model } : {}),
            messages: [...req.history.slice(-12), { role: 'user', text: req.prompt }],
          }

      await consumeSse(endpoint, body, controller.signal, (event, data) => {
        if (event === 'start') {
          entry.modelLabel = `${String(data.provider ?? '')}/${String(data.model ?? '')}`
          this.safeSend(req.peerId, { type: 'extension:ai:start', requestId, modelLabel: entry.modelLabel, mode: req.mode })
          this.onChange()
        } else if (event === 'step' && typeof data.label === 'string') {
          entry.steps.push(data.label)
          this.safeSend(req.peerId, { type: 'extension:ai:step', requestId, label: data.label })
          this.onChange()
        } else if (event === 'delta' && typeof data.text === 'string') {
          entry.text += data.text
          pendingDelta += data.text
          if (!flushTimer) flushTimer = setTimeout(flushDelta, 120)
          this.onChange()
        } else if (event === 'done') {
          flushDelta()
          if (typeof data.text === 'string') entry.text = data.text
          entry.status = 'completed'
          this.upsertEntry({ ...entry })
          this.safeSend(req.peerId, {
            type: 'extension:ai:done',
            requestId,
            status: 'completed',
            text: entry.text.slice(0, 14000),
            steps: entry.steps.slice(0, 20),
            modelLabel: entry.modelLabel,
          })
        } else if (event === 'error') {
          flushDelta()
          entry.status = data.error === 'cancelled' ? 'cancelled' : 'failed'
          entry.error = String(data.error ?? 'failed')
          this.upsertEntry({ ...entry })
          this.safeSend(req.peerId, { type: 'extension:ai:done', requestId, status: entry.status, error: entry.error })
        }
      })
      flushDelta()
      if (entry.status === 'running') {
        entry.status = 'completed'
        this.upsertEntry({ ...entry })
        this.safeSend(req.peerId, {
          type: 'extension:ai:done',
          requestId,
          status: 'completed',
          text: entry.text.slice(0, 14000),
          steps: entry.steps.slice(0, 20),
          modelLabel: entry.modelLabel,
        })
      }
    } catch (error) {
      flushDelta()
      entry.status = controller.signal.aborted ? 'cancelled' : 'failed'
      entry.error = error instanceof Error ? error.message : String(error)
      this.upsertEntry({ ...entry })
      this.safeSend(req.peerId, { type: 'extension:ai:done', requestId, status: entry.status, error: entry.error })
    } finally {
      if (flushTimer) clearTimeout(flushTimer)
      this.localControllers.delete(requestId)
    }
  }

  private async handlePacket(fromPeerId: string, packet: Record<string, unknown>): Promise<void> {
    if (this.closed) return
    const type = packet.type
    if (type === 'extension:ai:hello') {
      const models = Array.isArray(packet.models)
        ? packet.models.filter((m): m is { provider: string; model: string } =>
            isRecord(m) && typeof m.provider === 'string' && typeof m.model === 'string').slice(0, 16)
        : []
      this.peerCaps.set(fromPeerId, {
        allowChatModels: packet.allowChatModels === true,
        allowRemoteAgent: packet.allowRemoteAgent === true,
        models,
      })
      this.onChange()
      return
    }

    if (type === 'extension:ai:chat-msg' && isRecord(packet.entry)) {
      const raw = packet.entry
      if (typeof raw.id !== 'string' || typeof raw.text !== 'string') return
      const scope = raw.scope === 'group' ? 'group' : 'peer'
      const targetId = scope === 'group' && typeof raw.targetId === 'string' ? raw.targetId : fromPeerId
      if (this.entries.some(e => e.id === raw.id)) return
      this.upsertEntry({
        id: raw.id,
        scope,
        targetId,
        originPeerId: typeof raw.originPeerId === 'string' ? raw.originPeerId : fromPeerId,
        originName: typeof raw.originName === 'string' ? raw.originName : '对方大模型',
        mode: raw.mode === 'agent' ? 'agent' : 'model',
        modelLabel: typeof raw.modelLabel === 'string' ? raw.modelLabel : 'LLM',
        prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
        text: raw.text,
        steps: Array.isArray(raw.steps) ? raw.steps.filter((s): s is string => typeof s === 'string') : [],
        direction: 'incoming',
        status: 'completed',
        timestamp: typeof raw.timestamp === 'number' ? raw.timestamp : Date.now(),
      })
      return
    }

    if (type === 'extension:ai:req') {
      const requestId = typeof packet.requestId === 'string' ? packet.requestId : ''
      const mode: 'model' | 'agent' = packet.mode === 'agent' ? 'agent' : 'model'
      const prompt = typeof packet.prompt === 'string' ? packet.prompt.trim() : ''
      if (!requestId || !prompt) return

      const allowed = mode === 'agent' ? this.permissions.allowRemoteAgent : this.permissions.allowChatModels
      if (!allowed) {
        this.safeSend(fromPeerId, {
          type: 'extension:ai:done',
          requestId,
          status: 'declined',
          error: mode === 'agent' ? 'Peer disabled remote Agent access' : 'Peer disabled chat model sharing',
        })
        return
      }

      const peer = this.client.listPeers().find(p => p.id === fromPeerId)
      const scope: 'peer' | 'group' = packet.scope === 'group' ? 'group' : 'peer'
      const targetId = scope === 'group' && typeof packet.targetId === 'string' ? packet.targetId : fromPeerId
      const history: ChatContextMessage[] = Array.isArray(packet.history)
        ? packet.history
            .filter((h): h is ChatContextMessage => isRecord(h) && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
            .slice(-12)
        : []

      const entry: AiChatEntry = {
        id: requestId,
        scope,
        targetId,
        originPeerId: this.client.peerId,
        originName: mode === 'agent' ? `${this.client.displayName} 的 Agent` : `${this.client.displayName} 的大模型`,
        mode,
        modelLabel: mode === 'agent' ? '本机 Agent' : '本机大模型',
        prompt,
        text: '',
        steps: [],
        direction: 'incoming',
        status: this.isTrusted(fromPeerId) ? 'running' : 'pending-approval',
        timestamp: Date.now(),
        requesterPeerId: fromPeerId,
        requesterName: peer?.displayName ?? fromPeerId.slice(0, 8),
      }
      this.upsertEntry(entry)

      const reqData = { peerId: fromPeerId, mode, prompt, history, scope, targetId }
      if (this.isTrusted(fromPeerId)) {
        await this.executeLocalForPeer(requestId, reqData, entry)
      } else {
        this.pendingApprovals.set(requestId, reqData)
      }
      return
    }

    if (type === 'extension:ai:start' && typeof packet.requestId === 'string') {
      const entry = this.entries.find(e => e.id === packet.requestId && e.originPeerId === fromPeerId)
      if (entry && typeof packet.modelLabel === 'string') {
        entry.modelLabel = packet.modelLabel
        this.onChange()
      }
      return
    }

    if (type === 'extension:ai:step' && typeof packet.requestId === 'string' && typeof packet.label === 'string') {
      const entry = this.entries.find(e => e.id === packet.requestId && e.originPeerId === fromPeerId)
      if (entry) {
        entry.steps.push(packet.label)
        this.onChange()
      }
      return
    }

    if (type === 'extension:ai:delta' && typeof packet.requestId === 'string' && typeof packet.text === 'string') {
      const entry = this.entries.find(e => e.id === packet.requestId && e.originPeerId === fromPeerId)
      if (entry && entry.status === 'running') {
        entry.text += packet.text
        this.onChange()
      }
      return
    }

    if (type === 'extension:ai:done' && typeof packet.requestId === 'string') {
      const entry = this.entries.find(e => e.id === packet.requestId && e.originPeerId === fromPeerId)
      if (!entry) return
      const status = packet.status === 'completed' || packet.status === 'declined' || packet.status === 'cancelled'
        ? packet.status
        : 'failed'
      entry.status = status
      if (typeof packet.text === 'string' && packet.text.length >= entry.text.length) entry.text = packet.text
      if (Array.isArray(packet.steps)) entry.steps = packet.steps.filter((s): s is string => typeof s === 'string')
      if (typeof packet.modelLabel === 'string') entry.modelLabel = packet.modelLabel
      if (typeof packet.error === 'string') entry.error = packet.error
      this.upsertEntry({ ...entry })
      this.notifyA2aIfAny(entry)
      return
    }

    if (type === 'extension:ai:cancel' && typeof packet.requestId === 'string') {
      this.pendingApprovals.delete(packet.requestId)
      const ctrl = this.localControllers.get(packet.requestId)
      if (ctrl) ctrl.abort()
      const entry = this.entries.find(e => e.id === packet.requestId && e.requesterPeerId === fromPeerId)
      if (entry) {
        entry.status = 'cancelled'
        this.upsertEntry({ ...entry })
      }
    }
  }

  close(): void {
    this.closed = true
    this.unsubExt?.()
    this.unsubReady?.()
    for (const ctrl of this.localControllers.values()) ctrl.abort()
    this.localControllers.clear()
    this.pendingApprovals.clear()
    this.a2aCallbacks.clear()
  }
}
