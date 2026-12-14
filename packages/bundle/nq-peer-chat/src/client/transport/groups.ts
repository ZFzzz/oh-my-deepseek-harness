/** Decentralized E2EE Group Chat over PeerChatClient extension packets (Gossip relay + reconnect sync + P2P file/image pull). */
import { MAX_ATTACHMENT_BYTES, fingerprint, type Attachment, type PeerChatClient } from './index.ts'

export interface GroupMember {
  peerId: string
  displayName: string
  publicKey: JsonWebKey
  joinedAt: number
}

export interface Group {
  id: string
  name: string
  createdBy: string
  createdAt: number
  members: GroupMember[]
}

export interface GroupAttachment {
  id: string
  name: string
  mime: string
  size: number
  digest: string
  ownerPeerId: string
  diskFileId?: string
  previewDataUrl?: string
  localReady?: boolean
  downloading?: boolean
}

export interface GroupMessage {
  id: string
  groupId: string
  senderId: string
  senderName: string
  text: string
  timestamp: number
  signature: string
  attachment?: GroupAttachment
}

const HEX64 = /^[0-9a-f]{64}$/
const MAX_GROUPS = 64
const MAX_GROUP_MEMBERS = 64
const MAX_GROUP_NAME = 80
const MAX_GROUP_TEXT = 16_000
const MAX_PREVIEW_URL = 20_000
const MAX_SYNC_BATCH = 40
const DEFAULT_GOSSIP_TTL = 2
const encoder = new TextEncoder()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const hex = (bytes: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(bytes)).map(value => value.toString(16).padStart(2, '0')).join('')
const randomId = () => hex(crypto.getRandomValues(new Uint8Array(32)))

function canonicalMessagePayload(message: Omit<GroupMessage, 'signature' | 'senderName'>): string {
  return JSON.stringify({
    v: 1,
    id: message.id,
    groupId: message.groupId,
    senderId: message.senderId,
    text: message.text,
    timestamp: message.timestamp,
    attachment: message.attachment
      ? {
          id: message.attachment.id,
          name: message.attachment.name,
          mime: message.attachment.mime,
          size: message.attachment.size,
          digest: message.attachment.digest,
          ownerPeerId: message.attachment.ownerPeerId,
        }
      : null,
  })
}

async function createImagePreviewDataUrl(file: File): Promise<string | undefined> {
  if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) return undefined
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return undefined
  try {
    const bitmap = await createImageBitmap(file)
    try {
      const maxDim = 240
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
      const width = Math.max(1, Math.round(bitmap.width * scale))
      const height = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return undefined
      ctx.drawImage(bitmap, 0, 0, width, height)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.65)
      return dataUrl.length <= MAX_PREVIEW_URL ? dataUrl : undefined
    } finally {
      bitmap.close()
    }
  } catch {
    return undefined
  }
}

class GroupStore {
  private db: IDBDatabase | undefined
  private memory = new Map<string, unknown>()
  private useMemory = typeof indexedDB === 'undefined'

  async open(): Promise<void> {
    if (this.useMemory) return
    try {
      this.db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('nousquest-peer-chat-groups', 1)
        req.onupgradeneeded = () => req.result.createObjectStore('records')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error ?? new Error('Group IndexedDB open failed'))
      })
    } catch {
      this.useMemory = true
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    if (this.useMemory || !this.db) return this.memory.get(key) as T | undefined
    return new Promise((resolve, reject) => {
      const req = this.db!.transaction('records').objectStore('records').get(key)
      req.onsuccess = () => resolve(req.result as T | undefined)
      req.onerror = () => reject(req.error ?? new Error('Group IndexedDB get failed'))
    })
  }

  async put(key: string, value: unknown): Promise<void> {
    if (this.useMemory || !this.db) {
      this.memory.set(key, value)
      return
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction('records', 'readwrite')
      tx.objectStore('records').put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Group IndexedDB put failed'))
      tx.onabort = () => reject(tx.error ?? new Error('Group IndexedDB put aborted'))
    })
  }

  close(): void {
    this.db?.close()
    this.db = undefined
  }
}

function sanitizeMember(raw: unknown): GroupMember | null {
  if (!isRecord(raw)
    || typeof raw.peerId !== 'string' || !HEX64.test(raw.peerId)
    || typeof raw.displayName !== 'string'
    || !isRecord(raw.publicKey)
    || typeof raw.joinedAt !== 'number') return null
  return {
    peerId: raw.peerId,
    displayName: raw.displayName.slice(0, 100) || 'NousQuest',
    publicKey: { kty: raw.publicKey.kty as string, crv: raw.publicKey.crv as string, x: raw.publicKey.x as string, y: raw.publicKey.y as string },
    joinedAt: raw.joinedAt,
  }
}

export class PeerGroupManager {
  private readonly client: PeerChatClient
  private readonly onChangeCallback: () => void
  private readonly store = new GroupStore()
  private groups: Group[] = []
  private messages = new Map<string, GroupMessage[]>()
  private pendingPulls = new Map<string, { groupId: string; messageId: string; attachmentId: string; digest: string }>()
  private unsubExtension?: () => void
  private unsubPeerReady?: () => void
  private unsubGroupFile?: () => void
  private closed = false

  constructor(client: PeerChatClient, onChange: () => void) {
    this.client = client
    this.onChangeCallback = onChange
    this.unsubExtension = client.registerExtension((peerId, packet) => this.handlePacket(peerId, packet))
    this.unsubPeerReady = client.onPeerReady((peerId) => this.handlePeerReady(peerId))
    this.client.setGroupOfferFilter((_peerId, offer) => this.shouldAutoAcceptGroupOffer(offer))
    this.unsubGroupFile = client.onGroupFileReceived((_peerId, attachment, blob) => this.handleGroupFileReceived(attachment, blob))
  }

  async init(): Promise<void> {
    await this.store.open()
    if (this.closed) return
    this.groups = await this.store.get<Group[]>('groups') ?? []
    const allMessages = await this.store.get<Record<string, GroupMessage[]>>('groupMessages') ?? {}
    this.messages.clear()
    for (const [groupId, list] of Object.entries(allMessages)) {
      this.messages.set(groupId, list.map(msg => msg.attachment ? { ...msg, attachment: { ...msg.attachment, downloading: false } } : msg))
    }
    this.onChangeCallback()
  }

  listGroups(): Group[] {
    return this.groups.map(group => ({ ...group, members: group.members.map(member => ({ ...member })) }))
  }

  listMessages(groupId: string): GroupMessage[] {
    return (this.messages.get(groupId) ?? []).map(msg => ({
      ...msg,
      ...(msg.attachment ? { attachment: { ...msg.attachment } } : {}),
    }))
  }

  private async persist(): Promise<void> {
    await this.store.put('groups', this.groups)
    await this.store.put('groupMessages', Object.fromEntries(this.messages))
    this.onChangeCallback()
  }

  private isPeerReady(peerId: string): boolean {
    const peer = this.client.listPeers().find(item => item.id === peerId)
    return Boolean(peer && peer.connected && peer.approved && peer.remoteApproved)
  }

  private safeSend(peerId: string, packet: Record<string, unknown>): boolean {
    if (!this.isPeerReady(peerId)) return false
    try {
      this.client.sendExtension(peerId, packet)
      return true
    } catch {
      return false
    }
  }

  async createGroup(name: string, memberPeerIds: string[]): Promise<Group> {
    const trimmed = name.trim().slice(0, MAX_GROUP_NAME)
    if (!trimmed) throw new Error('Group name is required')
    if (this.groups.length >= MAX_GROUPS) throw new Error('Maximum group count reached')
    const selfPub = this.client.publicKey
    if (!selfPub || !this.client.peerId) throw new Error('Identity not initialized')

    const now = Date.now()
    const members: GroupMember[] = [{
      peerId: this.client.peerId,
      displayName: this.client.displayName,
      publicKey: selfPub,
      joinedAt: now,
    }]
    const knownPeers = new Map(this.client.listPeers().map(peer => [peer.id, peer]))
    for (const peerId of new Set(memberPeerIds)) {
      if (peerId === this.client.peerId) continue
      const peer = knownPeers.get(peerId)
      if (!peer) continue
      members.push({ peerId: peer.id, displayName: peer.displayName, publicKey: peer.publicKey, joinedAt: now })
    }

    const group: Group = { id: randomId(), name: trimmed, createdBy: this.client.peerId, createdAt: now, members }
    this.groups.push(group)
    this.messages.set(group.id, [])
    await this.persist()

    for (const member of group.members) {
      if (member.peerId !== this.client.peerId) {
        this.safeSend(member.peerId, { type: 'extension:group:invite', group })
      }
    }
    return { ...group, members: group.members.map(m => ({ ...m })) }
  }

  async inviteToGroup(groupId: string, peerId: string): Promise<void> {
    const group = this.groups.find(item => item.id === groupId)
    if (!group) throw new Error('Group not found')
    if (group.members.some(member => member.peerId === peerId)) return
    if (group.members.length >= MAX_GROUP_MEMBERS) throw new Error('Group is full')
    const peer = this.client.listPeers().find(item => item.id === peerId)
    if (!peer) throw new Error('Contact not found')

    group.members.push({ peerId: peer.id, displayName: peer.displayName, publicKey: peer.publicKey, joinedAt: Date.now() })
    await this.persist()

    this.safeSend(peer.id, { type: 'extension:group:invite', group })
    for (const member of group.members) {
      if (member.peerId !== this.client.peerId && member.peerId !== peer.id) {
        this.safeSend(member.peerId, { type: 'extension:group:member-sync', groupId: group.id, name: group.name, members: group.members })
      }
    }
  }

  async leaveGroup(groupId: string): Promise<void> {
    const group = this.groups.find(item => item.id === groupId)
    if (!group) return
    for (const member of group.members) {
      if (member.peerId !== this.client.peerId) {
        this.safeSend(member.peerId, { type: 'extension:group:leave', groupId, peerId: this.client.peerId })
      }
    }
    this.groups = this.groups.filter(item => item.id !== groupId)
    this.messages.delete(groupId)
    await this.persist()
  }

  async sendGroupText(groupId: string, text: string): Promise<GroupMessage> {
    const group = this.groups.find(item => item.id === groupId)
    if (!group) throw new Error('Group not found')
    const trimmed = text.trim()
    if (!trimmed || trimmed.length > MAX_GROUP_TEXT) throw new Error('Invalid group message')

    const base: Omit<GroupMessage, 'signature' | 'senderName'> = {
      id: randomId(),
      groupId,
      senderId: this.client.peerId,
      text: trimmed,
      timestamp: Date.now(),
    }
    const signature = await this.client.signText(canonicalMessagePayload(base))
    const message: GroupMessage = { ...base, senderName: this.client.displayName, signature }
    const list = this.messages.get(groupId) ?? []
    list.push(message)
    this.messages.set(groupId, list)
    await this.persist()

    for (const member of group.members) {
      if (member.peerId !== this.client.peerId) {
        this.safeSend(member.peerId, { type: 'extension:group:msg', message, ttl: DEFAULT_GOSSIP_TTL })
      }
    }
    return message
  }

  async sendGroupAttachment(groupId: string, file: File): Promise<GroupMessage> {
    const group = this.groups.find(item => item.id === groupId)
    if (!group) throw new Error('Group not found')
    if (file.size < 1) throw new Error('File cannot be empty')

    const safeName = file.name.replace(/[\/\\\x00-\x1f]/g, '_').slice(0, 180) || 'file'
    const safeMime = file.type.slice(0, 100) || 'application/octet-stream'
    const attachmentId = randomId()
    const previewDataUrl = await createImagePreviewDataUrl(file)

    let fileDigest = ''
    let diskFileId: string | undefined
    if (typeof fetch === 'function') {
      try {
        const initRes = await fetch('/nq-peer-chat/files/init', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: safeName, mime: safeMime, size: file.size }),
        })
        if (initRes.ok) {
          const staged = await initRes.json() as { fileId: string }
          const sliceSize = 2 * 1024 * 1024
          let ok = true
          for (let offset = 0; offset < file.size; offset += sliceSize) {
            const buf = await file.slice(offset, Math.min(offset + sliceSize, file.size)).arrayBuffer()
            const res = await fetch(`/nq-peer-chat/files/chunk?fileId=${staged.fileId}&offset=${offset}`, {
              method: 'POST',
              headers: { 'content-type': 'application/octet-stream' },
              body: buf,
            })
            if (!res.ok) { ok = false; break }
          }
          if (ok) {
            const commitRes = await fetch(`/nq-peer-chat/files/commit?fileId=${staged.fileId}`, { method: 'POST' })
            if (commitRes.ok) {
              const committed = await commitRes.json() as { fileId: string; digest: string }
              diskFileId = committed.fileId
              fileDigest = committed.digest
            }
          }
        }
      } catch { /* fallback below */ }
    }

    if (!diskFileId) {
      if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('File too large without local disk store')
      fileDigest = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
      await this.store.put(`group-blob:${attachmentId}`, file)
    }

    const attachment: GroupAttachment = {
      id: attachmentId,
      name: safeName,
      mime: safeMime,
      size: file.size,
      digest: fileDigest,
      ownerPeerId: this.client.peerId,
      ...(diskFileId ? { diskFileId } : {}),
      ...(previewDataUrl ? { previewDataUrl } : {}),
      localReady: true,
    }
    const base: Omit<GroupMessage, 'signature' | 'senderName'> = {
      id: randomId(),
      groupId,
      senderId: this.client.peerId,
      text: `[${attachment.name}]`,
      timestamp: Date.now(),
      attachment,
    }
    const signature = await this.client.signText(canonicalMessagePayload(base))
    const message: GroupMessage = { ...base, senderName: this.client.displayName, signature }
    const list = this.messages.get(groupId) ?? []
    list.push(message)
    this.messages.set(groupId, list)
    await this.persist()

    const wireMessage: GroupMessage = {
      ...message,
      attachment: {
        id: attachment.id,
        name: attachment.name,
        mime: attachment.mime,
        size: attachment.size,
        digest: attachment.digest,
        ownerPeerId: attachment.ownerPeerId,
        ...(attachment.previewDataUrl ? { previewDataUrl: attachment.previewDataUrl } : {}),
      },
    }
    for (const member of group.members) {
      if (member.peerId !== this.client.peerId) {
        this.safeSend(member.peerId, { type: 'extension:group:msg', message: wireMessage, ttl: DEFAULT_GOSSIP_TTL })
      }
    }
    return message
  }

  async requestGroupAttachment(groupId: string, messageId: string): Promise<void> {
    const group = this.groups.find(item => item.id === groupId)
    if (!group) throw new Error('Group not found')
    const message = (this.messages.get(groupId) ?? []).find(item => item.id === messageId)
    const attachment = message?.attachment
    if (!attachment) throw new Error('Group attachment not found')
    if (attachment.localReady) return

    const candidates = [
      attachment.ownerPeerId,
      ...group.members.map(member => member.peerId).filter(id => id !== this.client.peerId && id !== attachment.ownerPeerId),
    ].filter(id => id !== this.client.peerId && this.isPeerReady(id))
    if (candidates.length === 0) throw new Error('No online group member currently available to transfer this file')

    attachment.downloading = true
    this.pendingPulls.set(`${groupId}:${messageId}`, { groupId, messageId, attachmentId: attachment.id, digest: attachment.digest })
    this.onChangeCallback()
    this.safeSend(candidates[0]!, {
      type: 'extension:group:file-pull',
      groupId,
      messageId,
      attachmentId: attachment.id,
      digest: attachment.digest,
    })
  }

  async getGroupAttachment(attachmentId: string): Promise<Blob> {
    for (const list of this.messages.values()) {
      const msg = list.find(item => item.attachment?.id === attachmentId)
      if (msg?.attachment?.diskFileId && typeof fetch === 'function') {
        const res = await fetch(`/nq-peer-chat/files/download?fileId=${msg.attachment.diskFileId}`)
        if (res.ok) return res.blob()
      }
    }
    const blob = await this.store.get<Blob>(`group-blob:${attachmentId}`)
    if (!blob) throw new Error('Group attachment not downloaded yet')
    return blob
  }

  getGroupAttachmentUrl(attachmentId: string): string | null {
    for (const list of this.messages.values()) {
      const msg = list.find(item => item.attachment?.id === attachmentId)
      if (msg?.attachment?.diskFileId) return `/nq-peer-chat/files/download?fileId=${msg.attachment.diskFileId}`
    }
    return null
  }

  private shouldAutoAcceptGroupOffer(offer: { id: string; groupId: string; groupMessageId: string; digest: string; size: number }): boolean {
    const pending = this.pendingPulls.get(`${offer.groupId}:${offer.groupMessageId}`)
    return Boolean(pending && pending.digest === offer.digest)
  }

  private async handleGroupFileReceived(attachment: Attachment, blob: Blob | null): Promise<void> {
    if (!attachment.groupId || !attachment.groupMessageId) return
    const key = `${attachment.groupId}:${attachment.groupMessageId}`
    const pending = this.pendingPulls.get(key)
    const list = this.messages.get(attachment.groupId)
    const message = list?.find(item => item.id === attachment.groupMessageId)
    if (!message?.attachment || message.attachment.digest !== attachment.digest) return
    this.pendingPulls.delete(key)
    const targetAttachmentId = pending?.attachmentId ?? message.attachment.id
    if (attachment.diskFileId) {
      message.attachment.diskFileId = attachment.diskFileId
    } else if (blob) {
      await this.store.put(`group-blob:${targetAttachmentId}`, blob)
    }
    message.attachment.localReady = true
    message.attachment.downloading = false
    message.attachment.mime = attachment.mime || message.attachment.mime
    await this.persist()
  }

  private handlePeerReady(peerId: string): void {
    for (const group of this.groups) {
      if (!group.members.some(member => member.peerId === peerId)) continue
      this.safeSend(peerId, { type: 'extension:group:invite', group })
      const knownIds = (this.messages.get(group.id) ?? []).slice(-100).map(msg => msg.id)
      this.safeSend(peerId, { type: 'extension:group:sync-req', groupId: group.id, knownIds })
    }
  }

  private async handlePacket(fromPeerId: string, packet: Record<string, unknown>): Promise<void> {
    const type = packet.type
    if (type === 'extension:group:invite') {
      await this.handleInvite(fromPeerId, packet.group)
    } else if (type === 'extension:group:member-sync') {
      await this.handleMemberSync(packet)
    } else if (type === 'extension:group:leave') {
      await this.handleLeave(fromPeerId, packet)
    } else if (type === 'extension:group:msg') {
      await this.handleMessage(fromPeerId, packet.message, typeof packet.ttl === 'number' ? packet.ttl : 0)
    } else if (type === 'extension:group:sync-req') {
      this.handleSyncRequest(fromPeerId, packet)
    } else if (type === 'extension:group:file-pull') {
      await this.handleFilePull(fromPeerId, packet)
    }
  }

  private async handleInvite(fromPeerId: string, rawGroup: unknown): Promise<void> {
    if (!isRecord(rawGroup)
      || typeof rawGroup.id !== 'string' || !HEX64.test(rawGroup.id)
      || typeof rawGroup.name !== 'string'
      || typeof rawGroup.createdBy !== 'string' || !HEX64.test(rawGroup.createdBy)
      || typeof rawGroup.createdAt !== 'number'
      || !Array.isArray(rawGroup.members)) return

    const validMembers: GroupMember[] = []
    for (const rawMember of rawGroup.members.slice(0, MAX_GROUP_MEMBERS)) {
      const member = sanitizeMember(rawMember)
      if (!member) continue
      if (await fingerprint(member.publicKey) !== member.peerId) continue
      if (!validMembers.some(existing => existing.peerId === member.peerId)) validMembers.push(member)
    }
    if (!validMembers.some(member => member.peerId === this.client.peerId)) return
    if (!validMembers.some(member => member.peerId === fromPeerId)) return

    const existing = this.groups.find(item => item.id === rawGroup.id)
    if (!existing) {
      if (this.groups.length >= MAX_GROUPS) return
      const group: Group = {
        id: rawGroup.id,
        name: rawGroup.name.slice(0, MAX_GROUP_NAME) || 'Group',
        createdBy: rawGroup.createdBy,
        createdAt: rawGroup.createdAt,
        members: validMembers,
      }
      this.groups.push(group)
      if (!this.messages.has(group.id)) this.messages.set(group.id, [])
      await this.persist()
      const knownIds = (this.messages.get(group.id) ?? []).slice(-100).map(msg => msg.id)
      this.safeSend(fromPeerId, { type: 'extension:group:sync-req', groupId: group.id, knownIds })
    } else {
      let changed = false
      for (const member of validMembers) {
        if (!existing.members.some(m => m.peerId === member.peerId) && existing.members.length < MAX_GROUP_MEMBERS) {
          existing.members.push(member)
          changed = true
        }
      }
      if (changed) await this.persist()
    }
  }

  private async handleMemberSync(packet: Record<string, unknown>): Promise<void> {
    if (typeof packet.groupId !== 'string' || !HEX64.test(packet.groupId) || !Array.isArray(packet.members)) return
    const group = this.groups.find(item => item.id === packet.groupId)
    if (!group) return
    let changed = false
    for (const rawMember of packet.members.slice(0, MAX_GROUP_MEMBERS)) {
      const member = sanitizeMember(rawMember)
      if (!member || group.members.some(m => m.peerId === member.peerId)) continue
      if (await fingerprint(member.publicKey) !== member.peerId) continue
      if (group.members.length < MAX_GROUP_MEMBERS) {
        group.members.push(member)
        changed = true
      }
    }
    if (changed) await this.persist()
  }

  private async handleLeave(fromPeerId: string, packet: Record<string, unknown>): Promise<void> {
    if (typeof packet.groupId !== 'string' || !HEX64.test(packet.groupId) || packet.peerId !== fromPeerId) return
    const group = this.groups.find(item => item.id === packet.groupId)
    if (!group) return
    const before = group.members.length
    group.members = group.members.filter(member => member.peerId !== fromPeerId)
    if (group.members.length !== before) await this.persist()
  }

  private async handleMessage(fromPeerId: string, rawMsg: unknown, ttl: number): Promise<void> {
    if (!isRecord(rawMsg)
      || typeof rawMsg.id !== 'string' || !HEX64.test(rawMsg.id)
      || typeof rawMsg.groupId !== 'string' || !HEX64.test(rawMsg.groupId)
      || typeof rawMsg.senderId !== 'string' || !HEX64.test(rawMsg.senderId)
      || typeof rawMsg.senderName !== 'string'
      || typeof rawMsg.text !== 'string' || rawMsg.text.length === 0 || rawMsg.text.length > MAX_GROUP_TEXT
      || typeof rawMsg.timestamp !== 'number' || !Number.isSafeInteger(rawMsg.timestamp)
      || typeof rawMsg.signature !== 'string') return

    const group = this.groups.find(item => item.id === rawMsg.groupId)
    if (!group) return
    const sender = group.members.find(member => member.peerId === rawMsg.senderId)
    if (!sender) return

    const existingList = this.messages.get(group.id) ?? []
    if (existingList.some(item => item.id === rawMsg.id)) return

    let attachment: GroupAttachment | undefined
    if (rawMsg.attachment !== undefined) {
      const rawAtt = rawMsg.attachment
      if (!isRecord(rawAtt)
        || typeof rawAtt.id !== 'string' || !HEX64.test(rawAtt.id)
        || typeof rawAtt.name !== 'string' || !rawAtt.name || rawAtt.name.length > 180
        || typeof rawAtt.mime !== 'string' || rawAtt.mime.length > 100
        || typeof rawAtt.size !== 'number' || !Number.isSafeInteger(rawAtt.size) || rawAtt.size < 1
        || typeof rawAtt.digest !== 'string' || !HEX64.test(rawAtt.digest)
        || typeof rawAtt.ownerPeerId !== 'string' || !HEX64.test(rawAtt.ownerPeerId)) return
      const preview = typeof rawAtt.previewDataUrl === 'string' && rawAtt.previewDataUrl.startsWith('data:image/') && rawAtt.previewDataUrl.length <= MAX_PREVIEW_URL
        ? rawAtt.previewDataUrl
        : undefined
      attachment = {
        id: rawAtt.id,
        name: rawAtt.name,
        mime: rawAtt.mime,
        size: rawAtt.size,
        digest: rawAtt.digest,
        ownerPeerId: rawAtt.ownerPeerId,
        ...(preview ? { previewDataUrl: preview } : {}),
        localReady: false,
      }
    }

    const base: Omit<GroupMessage, 'signature' | 'senderName'> = {
      id: rawMsg.id,
      groupId: rawMsg.groupId,
      senderId: rawMsg.senderId,
      text: rawMsg.text,
      timestamp: rawMsg.timestamp,
      ...(attachment ? { attachment } : {}),
    }
    const valid = await this.client.verifySignature(sender.publicKey, canonicalMessagePayload(base), rawMsg.signature)
    if (!valid) return

    const message: GroupMessage = {
      ...base,
      senderName: sender.displayName || rawMsg.senderName.slice(0, 100),
      signature: rawMsg.signature,
    }
    existingList.push(message)
    existingList.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
    this.messages.set(group.id, existingList)
    await this.persist()

    // Gossip relay to other online group members so partial-mesh groups stay synchronized.
    const nextTtl = Math.min(Math.max(Math.floor(ttl) - 1, 0), DEFAULT_GOSSIP_TTL)
    if (ttl > 0) {
      for (const member of group.members) {
        if (member.peerId !== this.client.peerId && member.peerId !== fromPeerId && member.peerId !== message.senderId) {
          this.safeSend(member.peerId, { type: 'extension:group:msg', message, ttl: nextTtl })
        }
      }
    }
  }

  private handleSyncRequest(fromPeerId: string, packet: Record<string, unknown>): void {
    if (typeof packet.groupId !== 'string' || !HEX64.test(packet.groupId) || !Array.isArray(packet.knownIds)) return
    const group = this.groups.find(item => item.id === packet.groupId)
    if (!group || !group.members.some(member => member.peerId === fromPeerId)) return
    const known = new Set(packet.knownIds.filter((id): id is string => typeof id === 'string'))
    const missing = (this.messages.get(group.id) ?? []).filter(msg => !known.has(msg.id)).slice(-MAX_SYNC_BATCH)
    for (const message of missing) {
      this.safeSend(fromPeerId, { type: 'extension:group:msg', message, ttl: 0 })
    }
  }

  private async handleFilePull(fromPeerId: string, packet: Record<string, unknown>): Promise<void> {
    if (typeof packet.groupId !== 'string' || !HEX64.test(packet.groupId)
      || typeof packet.messageId !== 'string' || !HEX64.test(packet.messageId)
      || typeof packet.attachmentId !== 'string' || !HEX64.test(packet.attachmentId)
      || typeof packet.digest !== 'string' || !HEX64.test(packet.digest)) return
    const group = this.groups.find(item => item.id === packet.groupId)
    if (!group || !group.members.some(member => member.peerId === fromPeerId)) return
    const message = (this.messages.get(group.id) ?? []).find(item => item.id === packet.messageId)
    if (!message?.attachment || message.attachment.id !== packet.attachmentId || message.attachment.digest !== packet.digest) return
    const diskFileId = message.attachment.diskFileId
    const blob = diskFileId ? undefined : await this.store.get<Blob>(`group-blob:${packet.attachmentId}`)
    if (!diskFileId && !blob) return
    try {
      await this.client.sendAttachmentForGroup(
        fromPeerId,
        {
          ...(diskFileId ? { diskFileId } : {}),
          ...(blob ? { blob } : {}),
          digest: message.attachment.digest,
          size: message.attachment.size,
        },
        {
          name: message.attachment.name,
          mime: message.attachment.mime,
          groupId: group.id,
          messageId: message.id,
        },
      )
    } catch { /* requester can retry */ }
  }

  close(): void {
    this.closed = true
    this.unsubExtension?.()
    this.unsubPeerReady?.()
    this.unsubGroupFile?.()
    this.client.setGroupOfferFilter(undefined)
    this.store.close()
  }
}

export const groupCryptoHelper = { encoder, canonicalMessagePayload }
