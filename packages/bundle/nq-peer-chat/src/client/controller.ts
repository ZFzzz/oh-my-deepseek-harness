import { PeerChatClient, type Peer, type ChatMessage, type Attachment, type SignedSignal } from './transport/index.ts'
import { PeerGroupManager, type Group, type GroupMessage } from './transport/groups.ts'
import {
  PeerAiCollabManager,
  type AiChatEntry,
  type ChatContextMessage,
  type LocalAiPermissions,
  type RemoteAiCapabilities,
} from './transport/ai-collab.ts'
import { PeerModelQa, type ModelQaRequest } from './transport/model-qa.ts'
import type { ChatPolicy } from './host-policy.ts'

export interface LanPeerEntry {
  peerId: string
  displayName: string
  publicKey: JsonWebKey
  ip: string
  port: number
  lastSeen: number
}

interface Settings { displayName: string; signalingUrl: string }

export interface ChatSnapshot {
  settings: Settings
  managed: boolean
  ready: boolean
  signalingStatus: 'connecting' | 'connected' | 'offline' | 'device-not-allowed'
  hasSignalingServer: boolean
  lanActive: boolean
  lanPeers: LanPeerEntry[]
  selfLanCode: string
  selfLanAddress: string
  selfSignalCode: string
  busy: boolean
  error: string
  peers: Peer[]
  messages: Record<string, ChatMessage[]>
  drafts: Record<string, string>
  invitation: string
  directOfferCode: string
  directAnswerCode: string
  deviceId: string
  attachments: Record<string, Attachment[]>
  groups: Group[]
  groupMessages: Record<string, GroupMessage[]>
  aiEntries: AiChatEntry[]
  aiPermissions: LocalAiPermissions
  peerAiCaps: Record<string, RemoteAiCapabilities>
  modelRequests: readonly ModelQaRequest[]
  models: { provider: string; model: string }[]
}

const storageKey = 'nq-peer-chat-settings'
const draftsKey = 'nq-peer-chat-drafts'
function readStored<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) || 'null') as T | null) ?? fallback } catch { return fallback }
}
function writeStored(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* ignore */ }
}

function defaultDisplayName(): string {
  const isZh = typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')
  return isZh ? '念启用户' : 'NousQuest'
}

export function createChatController(policy: ChatPolicy) {
  const stored = readStored<Partial<Settings>>(storageKey, {})
  const initialDisplayName = typeof stored.displayName === 'string' && stored.displayName.trim()
    ? stored.displayName.trim()
    : policy.managed ? '' : defaultDisplayName()
  const initialSignalingUrl = policy.signalingUrl ?? (typeof stored.signalingUrl === 'string' ? stored.signalingUrl.trim() : '')

  let snapshot: ChatSnapshot = {
    settings: { displayName: initialDisplayName, signalingUrl: initialSignalingUrl },
    managed: policy.managed,
    ready: false,
    signalingStatus: initialSignalingUrl ? 'connecting' : 'offline',
    hasSignalingServer: Boolean(initialSignalingUrl),
    lanActive: false,
    lanPeers: [],
    selfLanCode: '',
    selfLanAddress: '',
    selfSignalCode: '',
    busy: false,
    error: '',
    peers: [],
    messages: {},
    drafts: readStored<Record<string, string>>(draftsKey, {}),
    invitation: '',
    directOfferCode: '',
    directAnswerCode: '',
    deviceId: '',
    attachments: {},
    groups: [],
    groupMessages: {},
    aiEntries: [],
    aiPermissions: { allowChatModels: true, allowRemoteAgent: true, trustedPeers: [] },
    peerAiCaps: {},
    modelRequests: [],
    models: [],
  }

  let client: PeerChatClient | undefined
  let groups: PeerGroupManager | undefined
  let aiCollab: PeerAiCollabManager | undefined
  let modelQa: PeerModelQa | undefined
  let lanEvents: EventSource | undefined
  let bridgeEvents: EventSource | undefined
  let lanAnnounceTimer: ReturnType<typeof setInterval> | undefined
  let lanPeersMap = new Map<string, LanPeerEntry>()
  let localLanPort = 0
  let lastBridgePayload = ''
  let modelCatalogGeneration = 0
  let incomingRequests = new Set<string>()
  let unsubscribe: (() => void) | undefined
  let generation = 0
  const a2aActiveReqByCallId = new Map<string, string>()
  const listeners = new Set<() => void>()

  const publish = (patch: Partial<ChatSnapshot>) => {
    snapshot = { ...snapshot, ...patch }
    listeners.forEach((listener) => { listener() })
  }

  const syncBridgePeers = () => {
    if (policy.managed || !client || !aiCollab || typeof fetch !== 'function') return
    const caps = aiCollab.getPeerCapabilities()
    const payload = client.listPeers().map(peer => {
      const cap = caps[peer.id]
      return {
        peerId: peer.id,
        displayName: peer.displayName,
        connected: peer.connected,
        approved: peer.approved,
        remoteApproved: peer.remoteApproved,
        allowChatModels: cap?.allowChatModels ?? false,
        allowRemoteAgent: cap?.allowRemoteAgent ?? false,
        models: cap?.models ?? [],
      }
    })
    const serialized = JSON.stringify(payload)
    if (serialized === lastBridgePayload) return
    lastBridgePayload = serialized
    void fetch('/nq-peer-chat/bridge/peers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ peers: payload }),
    }).catch(() => {})
  }

  const refresh = () => {
    const active = client
    if (!active) return
    const peers = active.listPeers()
    const messages = Object.fromEntries(peers.map(peer => [peer.id, active.listMessages(peer.id)]))
    const attachments = Object.fromEntries(peers.map(peer => [peer.id, active.listAttachments(peer.id)]))
    const groupList = groups?.listGroups() ?? []
    const groupMessages = Object.fromEntries(groupList.map(group => [group.id, groups?.listMessages(group.id) ?? []]))
    publish({
      peers,
      messages,
      attachments,
      groups: groupList,
      groupMessages,
      aiEntries: aiCollab?.listEntries() ?? [],
      aiPermissions: aiCollab?.getPermissions() ?? snapshot.aiPermissions,
      peerAiCaps: aiCollab?.getPeerCapabilities() ?? {},
      deviceId: active.peerId,
      hasSignalingServer: active.hasSignalingServer,
      selfSignalCode: active.signalConnectCode,
      modelRequests: modelQa?.requests ?? [],
      signalingStatus: active.signalingStatus,
    })
    syncBridgePeers()
  }

  const refreshModels = async () => {
    const current = ++modelCatalogGeneration
    try {
      const response = await fetch('/nq-peer-chat/models')
      const data = await response.json() as { models?: { provider: string; model: string }[] }
      if (current === modelCatalogGeneration && response.ok && Array.isArray(data.models)) {
        publish({ models: data.models })
        aiCollab?.setLocalModels(data.models)
      }
    } catch { /* retry later */ }
  }

  const stopHostStreams = () => {
    if (lanAnnounceTimer) clearInterval(lanAnnounceTimer)
    lanAnnounceTimer = undefined
    if (lanEvents) { lanEvents.close(); lanEvents = undefined }
    if (bridgeEvents) { bridgeEvents.close(); bridgeEvents = undefined }
    lanPeersMap.clear()
    localLanPort = 0
    lastBridgePayload = ''
    a2aActiveReqByCallId.clear()
  }

  const announceLan = async (active: PeerChatClient) => {
    if (policy.managed || !active.peerId || !active.publicKey) return
    try {
      const res = await fetch('/nq-peer-chat/lan/announce', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          peerId: active.peerId,
          displayName: active.displayName,
          publicKey: active.publicKey,
        }),
      })
      if (res.ok) {
        const data = await res.json() as { port?: number; self?: { lanCode?: string; lanAddress?: string } }
        if (typeof data.port === 'number' && data.port > 0) {
          localLanPort = data.port
          active.setLanFileContext(localLanPort, id => {
            const p = lanPeersMap.get(id)
            return p ? { ip: p.ip, port: p.port } : undefined
          })
        }
        publish({
          lanActive: true,
          ...(data.self?.lanCode ? { selfLanCode: data.self.lanCode } : {}),
          ...(data.self?.lanAddress ? { selfLanAddress: data.self.lanAddress } : {}),
        })
      }
    } catch { /* standalone test env */ }
  }

  const startHostStreams = (active: PeerChatClient, currentGeneration: number) => {
    stopHostStreams()
    if (policy.managed) return

    active.setLanSignalSender(async (to: string, payload: SignedSignal) => {
      const target = lanPeersMap.get(to)
      if (!target) return false
      try {
        const res = await fetch('/nq-peer-chat/lan/signal', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ to, ip: target.ip, port: target.port, payload }),
        })
        return res.ok
      } catch {
        return false
      }
    })

    void announceLan(active)
    lanAnnounceTimer = setInterval(() => {
      if (generation === currentGeneration && client === active) void announceLan(active)
    }, 10_000)

    if (typeof EventSource !== 'undefined') {
      const es = new EventSource('/nq-peer-chat/lan/events')
      lanEvents = es
      es.addEventListener('peers', (event) => {
        if (generation !== currentGeneration) return
        try {
          const data = JSON.parse((event as MessageEvent).data as string) as {
            peers?: LanPeerEntry[]
            port?: number
            self?: { lanCode?: string; lanAddress?: string }
          }
          if (typeof data.port === 'number' && data.port > 0) localLanPort = data.port
          if (Array.isArray(data.peers)) {
            lanPeersMap = new Map(data.peers.filter(p => p.peerId !== active.peerId).map(p => [p.peerId, p]))
            active.setLanFileContext(localLanPort, id => {
              const p = lanPeersMap.get(id)
              return p ? { ip: p.ip, port: p.port } : undefined
            })
            publish({
              lanActive: true,
              lanPeers: [...lanPeersMap.values()],
              ...(data.self?.lanCode ? { selfLanCode: data.self.lanCode } : {}),
              ...(data.self?.lanAddress ? { selfLanAddress: data.self.lanAddress } : {}),
            })
          }
        } catch { /* ignore */ }
      })
      es.addEventListener('signal', (event) => {
        if (generation !== currentGeneration) return
        try {
          const data = JSON.parse((event as MessageEvent).data as string) as { from?: string; payload?: unknown }
          if (typeof data.from === 'string' && data.payload) {
            void active.ingestLanSignal(data.from, data.payload)
          }
        } catch { /* ignore */ }
      })

      // Host A2A Bridge SSE: allows our local main-chat Agent to invoke remote peer Agents via `peer_call_agent`!
      const bes = new EventSource('/nq-peer-chat/bridge/events')
      bridgeEvents = bes
      bes.addEventListener('call', (event) => {
        if (generation !== currentGeneration || !aiCollab) return
        try {
          const data = JSON.parse((event as MessageEvent).data as string) as {
            callId?: string
            peerId?: string
            task?: string
            mode?: 'agent' | 'model'
          }
          if (!data.callId || !data.peerId || !data.task) return
          const callId = data.callId
          void aiCollab.invokeRemotePeer({
            peerId: data.peerId,
            scope: 'peer',
            targetId: data.peerId,
            mode: data.mode === 'model' ? 'model' : 'agent',
            prompt: data.task,
            a2aCallId: callId,
            onA2aDone: (res) => {
              a2aActiveReqByCallId.delete(callId)
              void fetch('/nq-peer-chat/bridge/result', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ callId, ...res }),
              }).catch(() => {})
            },
          }).then((reqId) => {
            a2aActiveReqByCallId.set(callId, reqId)
          }).catch((error: unknown) => {
            void fetch('/nq-peer-chat/bridge/result', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ callId, ok: false, error: error instanceof Error ? error.message : String(error) }),
            }).catch(() => {})
          })
        } catch { /* ignore */ }
      })
      bes.addEventListener('cancel', (event) => {
        if (generation !== currentGeneration || !aiCollab) return
        try {
          const data = JSON.parse((event as MessageEvent).data as string) as { callId?: string }
          if (data.callId) {
            const reqId = a2aActiveReqByCallId.get(data.callId)
            if (reqId) {
              a2aActiveReqByCallId.delete(data.callId)
              aiCollab.cancelRequest(reqId)
            }
          }
        } catch { /* ignore */ }
      })
    }
  }

  const buildChatHistory = (scope: 'peer' | 'group', targetId: string): ChatContextMessage[] => {
    const items: Array<{ ts: number; role: 'user' | 'assistant'; text: string }> = []
    if (scope === 'peer') {
      const peerName = snapshot.peers.find(p => p.id === targetId)?.displayName ?? 'Peer'
      for (const m of snapshot.messages[targetId] ?? []) {
        items.push({
          ts: m.timestamp,
          role: 'user',
          text: `${m.direction === 'outgoing' ? snapshot.settings.displayName : peerName}: ${m.text}`,
        })
      }
    } else {
      for (const m of snapshot.groupMessages[targetId] ?? []) {
        items.push({ ts: m.timestamp, role: 'user', text: `${m.senderName}: ${m.text}` })
      }
    }
    for (const ai of snapshot.aiEntries) {
      if (ai.scope === scope && ai.targetId === targetId && ai.status === 'completed' && ai.text.trim()) {
        items.push({ ts: ai.timestamp, role: 'assistant', text: `[${ai.originName}]: ${ai.text}` })
      }
    }
    items.sort((a, b) => a.ts - b.ts)
    return items.slice(-14).map(({ role, text }) => ({ role, text }))
  }

  const run = async (action: () => void | Promise<void>) => {
    publish({ busy: true, error: '' })
    try { await action(); refresh(); return true } catch (error) {
      publish({ error: error instanceof Error ? error.message : String(error) })
      return false
    } finally { publish({ busy: false }) }
  }

  const start = async (settings: Settings) => {
    const trimmedName = settings.displayName.trim()
    const trimmedUrl = policy.managed ? policy.signalingUrl : settings.signalingUrl.trim()
    if (!trimmedName || (policy.managed && !trimmedUrl)) throw new Error('required')
    const effective: Settings = { displayName: trimmedName, signalingUrl: trimmedUrl }
    const next = new PeerChatClient({
      displayName: effective.displayName,
      ...(effective.signalingUrl ? { signalingUrl: effective.signalingUrl } : {}),
      managed: policy.managed,
      ...(policy.iceServers ? { iceServers: policy.iceServers } : {}),
    })
    const currentGeneration = ++generation
    stopHostStreams()
    unsubscribe?.()
    groups?.close(); groups = undefined
    aiCollab?.close(); aiCollab = undefined
    modelQa?.close(); modelQa = undefined
    modelCatalogGeneration++
    incomingRequests = new Set()
    client?.close()
    client = next
    publish({ ready: false, peers: [], messages: {}, groups: [], groupMessages: {}, invitation: '', directOfferCode: '', directAnswerCode: '' })
    try { await next.init() } catch (error) { next.close(); if (client === next) client = undefined; throw error }
    if (generation !== currentGeneration) { next.close(); return }

    if (!policy.managed) {
      const nextGroups = new PeerGroupManager(next, refresh)
      groups = nextGroups
      await nextGroups.init()
      if (generation !== currentGeneration) { nextGroups.close(); next.close(); return }

      aiCollab = new PeerAiCollabManager(next, refresh)
      modelQa = new PeerModelQa(next, () => {
        const incoming = modelQa?.requests.filter(item => item.direction === 'incoming' && item.status === 'pending') ?? []
        if (incoming.some(item => !incomingRequests.has(item.id))) void refreshModels()
        incomingRequests = new Set(incoming.map(item => item.id))
        refresh()
      })
      startHostStreams(next, currentGeneration)
    }

    unsubscribe = next.onChange(refresh)
    writeStored(storageKey, effective)
    publish({ settings: effective, ready: true })
    refresh()
    if (!policy.managed) void refreshModels()
  }

  if (snapshot.settings.displayName && (!policy.managed || snapshot.settings.signalingUrl)) {
    void run(() => start(snapshot.settings))
  }

  return {
    source: {
      getSnapshot: () => snapshot,
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
    save: (settings: Settings) => run(() => start(settings)),
    createInvitation: () => run(async () => { if (client) publish({ invitation: await client.createInvitation() }) }),
    acceptInvitation: (invitation: string) => run(async () => { if (client) await client.acceptInvitation(invitation) }),
    connectLanPeer: (peerId: string) => run(async () => {
      const lanPeer = lanPeersMap.get(peerId)
      if (!client || !lanPeer) throw new Error('LAN device not found')
      await client.connectLanPeer({ peerId: lanPeer.peerId, displayName: lanPeer.displayName, publicKey: lanPeer.publicKey })
    }),
    connectByCode: (rawCode: string) => run(async () => {
      const active = client
      if (!active) throw new Error('设备未就绪')
      const trimmed = rawCode.trim()
      if (!trimmed) throw new Error('请输入对方的连接码')
      // 1. Serverless Offer / Answer auto-routing
      if (trimmed.startsWith('nq-offer:')) {
        const { answerCode } = await active.acceptDirectOffer(trimmed)
        publish({ directAnswerCode: answerCode })
        return
      }
      if (trimmed.startsWith('nq-answer:')) {
        await active.acceptDirectAnswer(trimmed)
        publish({ directOfferCode: '', directAnswerCode: '' })
        return
      }
      if (trimmed.startsWith('{') || trimmed.startsWith('nq-invite:')) {
        await active.acceptInvitation(trimmed)
        return
      }
      // 2. 9-digit ToDesk-style signaling code (e.g. 842-915-307)
      const digitsOnly = trimmed.replace(/[-\s]/gu, '')
      if (/^\d{9}$/u.test(digitsOnly)) {
        await active.connectBySignalCode(trimmed)
        return
      }
      // 3. Intranet direct short code (NQ-XXXXX-XXXXX) or IP:port (10.20.x.x:51234)
      const res = await fetch('/nq-peer-chat/lan/probe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: trimmed }),
      })
      const data = await res.json().catch(() => ({})) as { peer?: LanPeerEntry; error?: string }
      if (!res.ok || !data.peer) {
        throw new Error(data.error || '无法连接对方设备，请检查连接码或内网连通性')
      }
      lanPeersMap.set(data.peer.peerId, data.peer)
      active.setLanFileContext(localLanPort, id => {
        const p = lanPeersMap.get(id)
        return p ? { ip: p.ip, port: p.port } : undefined
      })
      publish({ lanActive: true, lanPeers: [...lanPeersMap.values()] })
      await active.connectLanPeer({
        peerId: data.peer.peerId,
        displayName: data.peer.displayName,
        publicKey: data.peer.publicKey,
      })
    }),
    createDirectOffer: () => run(async () => {
      if (!client) return
      const code = await client.createDirectOffer()
      publish({ directOfferCode: code, directAnswerCode: '' })
    }),
    acceptDirectOffer: (offerCode: string) => run(async () => {
      if (!client) return
      const { answerCode } = await client.acceptDirectOffer(offerCode)
      publish({ directAnswerCode: answerCode })
    }),
    acceptDirectAnswer: (answerCode: string) => run(async () => {
      if (!client) return
      await client.acceptDirectAnswer(answerCode)
      publish({ directOfferCode: '', directAnswerCode: '' })
    }),
    approve: (id: string) => run(async () => { if (client) await client.approve(id) }),
    connect: (id: string) => run(async () => { if (client) await client.connect(id) }),
    remove: (id: string) => run(async () => { if (client) await client.removePeer(id) }),
    sendAttachment: (id: string, file: File) => run(async () => { if (client) await client.sendAttachment(id, file) }),
    acceptAttachment: (id: string, attachment: string) => run(async () => { if (client) await client.acceptAttachment(id, attachment) }),
    declineAttachment: (id: string, attachment: string) => run(async () => { if (client) await client.declineAttachment(id, attachment) }),
    cancelAttachment: (id: string, attachment: string) => run(async () => { if (client) await client.cancelAttachment(id, attachment) }),
    getAttachment: (id: string, attachment: string) => { if (!client) throw new Error('Not connected'); return client.getAttachment(id, attachment) },
    getAttachmentUrl: (id: string, attachment: string) => client?.getAttachmentUrl(id, attachment) ?? null,
    createGroup: (name: string, memberPeerIds: string[]) => run(async () => {
      if (!groups) throw new Error('Groups unavailable')
      await groups.createGroup(name, memberPeerIds)
    }),
    inviteToGroup: (groupId: string, peerId: string) => run(async () => {
      if (!groups) throw new Error('Groups unavailable')
      await groups.inviteToGroup(groupId, peerId)
    }),
    leaveGroup: (groupId: string) => run(async () => {
      if (!groups) throw new Error('Groups unavailable')
      await groups.leaveGroup(groupId)
    }),
    sendGroupText: (groupId: string) => run(async () => {
      const key = `group:${groupId}`
      const original = snapshot.drafts[key]
      const text = original?.trim()
      if (!groups || !text) return
      await groups.sendGroupText(groupId, text)
      if (snapshot.drafts[key] === original) {
        const drafts = { ...snapshot.drafts, [key]: '' }
        writeStored(draftsKey, drafts)
        publish({ drafts })
      }
    }),
    sendGroupAttachment: (groupId: string, file: File) => run(async () => {
      if (!groups) throw new Error('Groups unavailable')
      await groups.sendGroupAttachment(groupId, file)
    }),
    requestGroupAttachment: (groupId: string, messageId: string) => run(async () => {
      if (!groups) throw new Error('Groups unavailable')
      await groups.requestGroupAttachment(groupId, messageId)
    }),
    getGroupAttachment: (attachmentId: string) => {
      if (!groups) throw new Error('Groups unavailable')
      return groups.getGroupAttachment(attachmentId)
    },
    getGroupAttachmentUrl: (attachmentId: string) => groups?.getGroupAttachmentUrl(attachmentId) ?? null,
    // Dual-side AI models in chat & direct Remote Agent usage
    askModelsInChat: async (
      scope: 'peer' | 'group',
      targetId: string,
      prompt: string,
      targets: Array<'local' | string>,
      modelSel?: { provider: string; model: string },
    ) => {
      if (!aiCollab || !client) return false
      const trimmed = prompt.trim()
      if (!trimmed) return false
      const history = buildChatHistory(scope, targetId)
      const shareToPeerIds = scope === 'peer'
        ? [targetId]
        : (groups?.listGroups().find(g => g.id === targetId)?.members.map(m => m.peerId).filter(id => id !== client!.peerId) ?? [])
      const tasks: Promise<unknown>[] = []
      for (const target of targets) {
        if (target === 'local') {
          tasks.push(aiCollab.askLocalModelInChat({
            scope,
            targetId,
            prompt: trimmed,
            history,
            shareToPeerIds,
            ...(modelSel ? { provider: modelSel.provider, model: modelSel.model } : {}),
          }))
        } else {
          tasks.push(aiCollab.invokeRemotePeer({
            peerId: target,
            scope,
            targetId,
            mode: 'model',
            prompt: trimmed,
            history,
          }))
        }
      }
      await Promise.allSettled(tasks)
      refresh()
      return true
    },
    runRemoteAgent: (peerId: string, task: string) => run(async () => {
      if (!aiCollab) throw new Error('AI collaboration unavailable')
      await aiCollab.invokeRemotePeer({ peerId, scope: 'peer', targetId: peerId, mode: 'agent', prompt: task })
    }),
    approveAiRequest: async (requestId: string, opts?: { provider?: string; model?: string; trustPeer?: boolean }) => {
      if (!aiCollab) return
      try { await aiCollab.approveIncoming(requestId, opts) } catch (error) {
        publish({ error: error instanceof Error ? error.message : String(error) })
      }
      refresh()
    },
    declineAiRequest: (requestId: string) => { aiCollab?.declineIncoming(requestId); refresh() },
    cancelAiRequest: (requestId: string) => { aiCollab?.cancelRequest(requestId); refresh() },
    updateAiPermissions: (patch: Partial<LocalAiPermissions>) => { aiCollab?.updatePermissions(patch); refresh() },
    toggleTrustPeer: (peerId: string, trust: boolean) => { aiCollab?.toggleTrustPeer(peerId, trust); refresh() },
    requestModel: (id: string, question: string) => run(() => { modelQa?.request(id, question) }),
    acceptModel: async (id: string, provider: string, model: string) => {
      try { await modelQa?.accept(id, provider, model) } catch (error) {
        publish({ error: error instanceof Error ? error.message : String(error) })
      }
    },
    declineModel: (id: string) => run(() => { modelQa?.decline(id) }),
    cancelModel: (id: string) => run(() => { modelQa?.cancel(id) }),
    send: (id: string) => run(async () => {
      const original = snapshot.drafts[id]
      const text = original?.trim()
      if (!client || !text) return
      await client.sendText(id, text)
      if (snapshot.drafts[id] === original) {
        const drafts = { ...snapshot.drafts, [id]: '' }
        writeStored(draftsKey, drafts)
        publish({ drafts })
      }
    }),
    retry: (id: string, messageId: string) => run(async () => { if (client) await client.resend(id, messageId) }),
    draft: (id: string, text: string) => {
      const drafts = { ...snapshot.drafts, [id]: text }; writeStored(draftsKey, drafts); publish({ drafts })
    },
    dispose: () => {
      generation++; modelCatalogGeneration++; stopHostStreams(); unsubscribe?.(); groups?.close(); groups = undefined; aiCollab?.close(); aiCollab = undefined; modelQa?.close(); client?.close(); client = undefined; listeners.clear()
    },
  }
}
export type ChatController = ReturnType<typeof createChatController>
