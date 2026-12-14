import { useEffect, useMemo, useRef, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { ChatController } from './controller.ts'
import type { Attachment, ChatMessage } from './transport/index.ts'
import type { GroupAttachment, GroupMessage } from './transport/groups.ts'
import type { AiChatEntry } from './transport/ai-collab.ts'
import css from './PeerChatPage.module.css'

export interface PeerChatInjected {
  hooks: { chat: ChatController['source'] }
  save: ChatController['save']
  createInvitation: ChatController['createInvitation']
  acceptInvitation: ChatController['acceptInvitation']
  connectLanPeer: ChatController['connectLanPeer']
  connectByCode?: ChatController['connectByCode']
  createDirectOffer: ChatController['createDirectOffer']
  acceptDirectOffer: ChatController['acceptDirectOffer']
  acceptDirectAnswer: ChatController['acceptDirectAnswer']
  approve: ChatController['approve']
  connect: ChatController['connect']
  send: ChatController['send']
  retry: ChatController['retry']
  draft: ChatController['draft']
  remove: ChatController['remove']
  sendAttachment: ChatController['sendAttachment']
  acceptAttachment: ChatController['acceptAttachment']
  declineAttachment: ChatController['declineAttachment']
  cancelAttachment: ChatController['cancelAttachment']
  getAttachment: ChatController['getAttachment']
  getAttachmentUrl: ChatController['getAttachmentUrl']
  createGroup: ChatController['createGroup']
  inviteToGroup: ChatController['inviteToGroup']
  leaveGroup: ChatController['leaveGroup']
  sendGroupText: ChatController['sendGroupText']
  sendGroupAttachment: ChatController['sendGroupAttachment']
  requestGroupAttachment: ChatController['requestGroupAttachment']
  getGroupAttachment: ChatController['getGroupAttachment']
  getGroupAttachmentUrl: ChatController['getGroupAttachmentUrl']
  askModelsInChat: ChatController['askModelsInChat']
  runRemoteAgent: ChatController['runRemoteAgent']
  approveAiRequest: ChatController['approveAiRequest']
  declineAiRequest: ChatController['declineAiRequest']
  cancelAiRequest: ChatController['cancelAiRequest']
  updateAiPermissions: ChatController['updateAiPermissions']
  toggleTrustPeer: ChatController['toggleTrustPeer']
  requestModel: ChatController['requestModel']
  acceptModel: ChatController['acceptModel']
  declineModel: ChatController['declineModel']
  cancelModel: ChatController['cancelModel']
}

type Props = PropsRuntime<'main'> & PropsLocale<'peer-chat'> & InjectFace<PeerChatInjected>
type ModalKind = 'none' | 'settings' | 'crossnet' | 'newgroup'
type Selection = { kind: 'peer'; id: string } | { kind: 'group'; id: string } | null
type AiTargetChoice =
  | { kind: 'none' }
  | { kind: 'models'; targets: Array<'local' | string>; label: string }
  | { kind: 'agent'; peerId: string; peerName: string; label: string }

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const AVATAR_COLORS = ['#07C160', '#2563EB', '#0891B2', '#7C3AED', '#D97706', '#DC2626', '#059669', '#4F46E5']

function avatarColor(seed: string): string {
  let hash = 0
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!
}

function initialsOf(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 1).toUpperCase()
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function fileBadge(name: string): { ext: string; tone: string } {
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : 'FILE'
  if (['PDF'].includes(ext)) return { ext, tone: '#DC2626' }
  if (['ZIP', 'GZ', 'TAR', '7Z', 'RAR', 'DMG', 'EXE', 'PKG'].includes(ext)) return { ext, tone: '#D97706' }
  if (['DOC', 'DOCX', 'TXT', 'MD', 'XLS', 'XLSX', 'PPT', 'CSV'].includes(ext)) return { ext, tone: '#2563EB' }
  if (['MP4', 'MOV', 'MKV', 'MP3', 'WAV'].includes(ext)) return { ext, tone: '#7C3AED' }
  if (['TS', 'JS', 'PY', 'RS', 'GO', 'JSON', 'YML'].includes(ext)) return { ext, tone: '#059669' }
  return { ext: ext || 'FILE', tone: '#475569' }
}

function PeerChatGlyph({ size = 18, active = false }: { readonly size?: number; readonly active?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M8.5 5.25H14.5C15.88 5.25 17 6.37 17 7.75V11.25C17 12.63 15.88 13.75 14.5 13.75H14.2V16L11.7 13.75"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 7.5H11.5C12.88 7.5 14 8.62 14 10V13C14 14.38 12.88 15.5 11.5 15.5H8.3L5.6 17.75V15.5H5.5C4.12 15.5 3 14.38 3 13V10C3 8.62 4.12 7.5 5.5 7.5Z"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.14 : 0}
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="6.75" cy="11.5" r="0.9" fill="currentColor" />
      <circle cx="10.25" cy="11.5" r="0.9" fill="currentColor" />
    </svg>
  )
}

export function PeerChatIcon({ size, active }: PropsRuntime<'sidebar.panellist'>) {
  return <PeerChatGlyph size={size} active={active} />
}

function FileMediaBubble({
  attachment,
  busy,
  getAttachment,
  getAttachmentUrl,
  onAccept,
  onDecline,
  onCancel,
  onZoom,
  labels,
}: {
  attachment: Attachment
  busy: boolean
  getAttachment: ChatController['getAttachment']
  getAttachmentUrl: ChatController['getAttachmentUrl']
  onAccept: () => void
  onDecline: () => void
  onCancel: () => void
  onZoom: (src: string, alt: string) => void
  labels: { accept: string; decline: string; cancel: string; download: string; statusText: string }
}) {
  const directUrl = getAttachmentUrl(attachment.peerId, attachment.id)
  const [blobUrl, setBlobUrl] = useState('')
  const isImage = IMAGE_MIMES.has(attachment.mime)
  const ready = attachment.status === 'completed' || attachment.direction === 'outgoing'

  useEffect(() => {
    if (directUrl || !ready) return
    let active = true
    let created = ''
    void getAttachment(attachment.peerId, attachment.id).then((blob) => {
      if (!active) return
      created = URL.createObjectURL(blob)
      setBlobUrl(created)
    }).catch(() => {})
    return () => { active = false; if (created) URL.revokeObjectURL(created) }
  }, [directUrl, ready, attachment.peerId, attachment.id, getAttachment])

  const url = directUrl || blobUrl
  if (isImage && ready && url) {
    return (
      <div className={css.imageBubble}>
        <img className={css.chatImage} src={url} alt={attachment.name} onClick={() => onZoom(url, attachment.name)} />
        <div className={css.imageBar}>
          <span>{formatBytes(attachment.size)}</span>
          <a className={css.inlineLink} href={directUrl ? `${directUrl}&download=1` : url} download={attachment.name}>
            {labels.download}
          </a>
        </div>
      </div>
    )
  }

  const badge = fileBadge(attachment.name)
  const pct = attachment.size > 0 ? Math.min(100, Math.round((attachment.progress / attachment.size) * 100)) : 0
  return (
    <div className={css.fileCard}>
      <div className={css.fileCardTop}>
        <div className={css.fileCardMeta}>
          <div className={css.fileCardName} title={attachment.name}>{attachment.name}</div>
          <div className={css.fileCardSub}>
            <span>{formatBytes(attachment.size)}</span>
            <span>·</span>
            <span>{labels.statusText}</span>
            {attachment.status === 'transferring' && attachment.speedBps ? (
              <span>· {formatBytes(attachment.speedBps)}/s</span>
            ) : null}
          </div>
        </div>
        <div className={css.fileTypeBox} style={{ background: badge.tone }}>{badge.ext}</div>
      </div>
      {attachment.status === 'transferring' && (
        <div className={css.progressTrack}>
          <div className={css.progressFill} style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className={css.fileCardActions}>
        {attachment.status === 'offered' && attachment.direction === 'incoming' && (
          <>
            <button className={css.cardPrimaryBtn} type="button" disabled={busy} onClick={onAccept}>{labels.accept}</button>
            <button className={css.cardGhostBtn} type="button" disabled={busy} onClick={onDecline}>{labels.decline}</button>
          </>
        )}
        {attachment.status === 'transferring' && (
          <button className={css.cardGhostBtn} type="button" onClick={onCancel}>{labels.cancel}</button>
        )}
        {ready && url && (
          <a className={css.inlineLink} href={directUrl ? `${directUrl}&download=1` : url} download={attachment.name}>
            {labels.download}
          </a>
        )}
      </div>
    </div>
  )
}

function GroupFileMediaBubble({
  groupId,
  messageId,
  attachment,
  busy,
  getGroupAttachment,
  getGroupAttachmentUrl,
  requestGroupAttachment,
  onZoom,
  labels,
}: {
  groupId: string
  messageId: string
  attachment: GroupAttachment
  busy: boolean
  getGroupAttachment: ChatController['getGroupAttachment']
  getGroupAttachmentUrl: ChatController['getGroupAttachmentUrl']
  requestGroupAttachment: ChatController['requestGroupAttachment']
  onZoom: (src: string, alt: string) => void
  labels: { pull: string; pulling: string; hd: string; download: string }
}) {
  const directUrl = getGroupAttachmentUrl(attachment.id)
  const [blobUrl, setBlobUrl] = useState('')
  const isImage = IMAGE_MIMES.has(attachment.mime)

  useEffect(() => {
    if (directUrl || !attachment.localReady) return
    let active = true
    let created = ''
    void getGroupAttachment(attachment.id).then((blob) => {
      if (!active) return
      created = URL.createObjectURL(blob)
      setBlobUrl(created)
    }).catch(() => {})
    return () => { active = false; if (created) URL.revokeObjectURL(created) }
  }, [directUrl, attachment.id, attachment.localReady, getGroupAttachment])

  const url = directUrl || blobUrl
  const previewSrc = url || attachment.previewDataUrl || ''
  if (isImage && previewSrc) {
    return (
      <div className={css.imageBubble}>
        <img className={css.chatImage} src={previewSrc} alt={attachment.name} onClick={() => onZoom(previewSrc, attachment.name)} />
        <div className={css.imageBar}>
          <span>{formatBytes(attachment.size)}</span>
          {attachment.localReady && url ? (
            <a className={css.inlineLink} href={directUrl ? `${directUrl}&download=1` : url} download={attachment.name}>{labels.download}</a>
          ) : (
            <button
              className={css.linkAction}
              type="button"
              disabled={busy || attachment.downloading}
              onClick={() => void requestGroupAttachment(groupId, messageId)}
            >
              {attachment.downloading ? labels.pulling : labels.hd}
            </button>
          )}
        </div>
      </div>
    )
  }

  const badge = fileBadge(attachment.name)
  return (
    <div className={css.fileCard}>
      <div className={css.fileCardTop}>
        <div className={css.fileCardMeta}>
          <div className={css.fileCardName} title={attachment.name}>{attachment.name}</div>
          <div className={css.fileCardSub}>{formatBytes(attachment.size)}</div>
        </div>
        <div className={css.fileTypeBox} style={{ background: badge.tone }}>{badge.ext}</div>
      </div>
      <div className={css.fileCardActions}>
        {attachment.localReady && url ? (
          <a className={css.inlineLink} href={directUrl ? `${directUrl}&download=1` : url} download={attachment.name}>{labels.download}</a>
        ) : (
          <button
            className={css.cardPrimaryBtn}
            type="button"
            disabled={busy || attachment.downloading}
            onClick={() => void requestGroupAttachment(groupId, messageId)}
          >
            {attachment.downloading ? labels.pulling : labels.pull}
          </button>
        )}
      </div>
    </div>
  )
}

function AiMessageCard({
  entry,
  models,
  onApprove,
  onDecline,
  onCancel,
  labels,
}: {
  entry: AiChatEntry
  models: Array<{ provider: string; model: string }>
  onApprove: (opts: { provider?: string; model?: string; trustPeer?: boolean }) => void
  onDecline: () => void
  onCancel: () => void
  labels: {
    incoming: string
    consent: string
    approve: string
    approveTrust: string
    decline: string
    stop: string
    running: string
    declined: string
    cancelled: string
    failed: string
  }
}) {
  const [selectedIdx, setSelectedIdx] = useState('0')
  const isAgent = entry.mode === 'agent'
  const chosenModel = models[Number(selectedIdx)]

  return (
    <div className={[css.aiCard, isAgent ? css.aiCardAgent : css.aiCardModel].join(' ')}>
      <div className={css.aiCardHead}>
        <div className={css.aiCardOrigin}>
          <span className={css.aiAvatar}>{isAgent ? '⚡' : '✦'}</span>
          <span className={css.aiOriginName}>{entry.originName}</span>
          {entry.modelLabel && <span className={css.aiModelName}>{entry.modelLabel}</span>}
        </div>
        <div className={css.aiCardRight}>
          {entry.status === 'running' && (
            <>
              <span className={css.pulseDot} />
              <button className={css.cardGhostBtn} type="button" onClick={onCancel}>{labels.stop}</button>
            </>
          )}
          <span className={css.aiTime}>{formatTime(entry.timestamp)}</span>
        </div>
      </div>

      {entry.prompt && (
        <div className={css.aiPromptLine}>
          {entry.requesterName ? `${entry.requesterName}: ` : ''}{entry.prompt}
        </div>
      )}

      {entry.status === 'pending-approval' && (
        <div className={css.approvalBox}>
          <div className={css.approvalTitle}>{labels.incoming}</div>
          <p className={css.muted}>{labels.consent}</p>
          {models.length > 0 && (
            <select className={css.compactSelect} value={selectedIdx} onChange={e => setSelectedIdx(e.target.value)}>
              {models.map((m, i) => <option key={`${m.provider}/${m.model}`} value={i}>{m.provider} / {m.model}</option>)}
            </select>
          )}
          <div className={css.approvalActions}>
            <button
              className={css.wechatBtn}
              type="button"
              onClick={() => onApprove({ ...(chosenModel ? { provider: chosenModel.provider, model: chosenModel.model } : {}) })}
            >
              {labels.approve}
            </button>
            <button
              className={css.secondaryBtn}
              type="button"
              onClick={() => onApprove({ ...(chosenModel ? { provider: chosenModel.provider, model: chosenModel.model } : {}), trustPeer: true })}
            >
              {labels.approveTrust}
            </button>
            <button className={css.cardGhostBtn} type="button" onClick={onDecline}>{labels.decline}</button>
          </div>
        </div>
      )}

      {entry.steps.length > 0 && (
        <div className={css.stepList}>
          {entry.steps.map((step, i) => (
            <span key={`${step}-${i}`} className={css.stepLine}>• {step}</span>
          ))}
        </div>
      )}

      {entry.text ? (
        <div className={css.aiBody}>{entry.text}</div>
      ) : entry.status === 'running' ? (
        <div className={css.muted}>{labels.running}</div>
      ) : null}

      {entry.status === 'declined' && <div className={css.muted}>{labels.declined}</div>}
      {entry.status === 'cancelled' && <div className={css.muted}>{labels.cancelled}</div>}
      {entry.status === 'failed' && <div className={css.errorInline}>{labels.failed}{entry.error ? `: ${entry.error}` : ''}</div>}
    </div>
  )
}

type TimelineItem =
  | { kind: 'text'; id: string; timestamp: number; message: ChatMessage }
  | { kind: 'attachment'; id: string; timestamp: number; attachment: Attachment }
  | { kind: 'group-msg'; id: string; timestamp: number; message: GroupMessage }
  | { kind: 'ai'; id: string; timestamp: number; entry: AiChatEntry }

export function PeerChatPage(props: Props) {
  const state = props.useChat(value => value)
  const [selection, setSelection] = useState<Selection>(null)
  const [search, setSearch] = useState('')
  const [plusMenuOpen, setPlusMenuOpen] = useState(false)
  const [modal, setModal] = useState<ModalKind>(() => (!state.ready && state.managed ? 'settings' : 'none'))
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [aiTarget, setAiTarget] = useState<AiTargetChoice>({ kind: 'none' })
  const [displayName, setDisplayName] = useState(state.settings.displayName)
  const [signalingUrl, setSignalingUrl] = useState(state.settings.signalingUrl)
  const [invitation, setInvitation] = useState('')
  const [quickCode, setQuickCode] = useState('')
  const [pasteOffer, setPasteOffer] = useState('')
  const [pasteAnswer, setPasteAnswer] = useState('')
  const [copiedKey, setCopiedKey] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [confirmLeaveGroup, setConfirmLeaveGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [selectedMembers, setSelectedMembers] = useState<string[]>([])
  const [invitePeerId, setInvitePeerId] = useState('')
  const [pastedImage, setPastedImage] = useState<{ file: File; previewUrl: string } | null>(null)
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)
  const [dragActive, setDragActive] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const { t } = props
  const peer = selection?.kind === 'peer' ? state.peers.find(item => item.id === selection.id) : undefined
  const group = selection?.kind === 'group' ? state.groups.find(item => item.id === selection.id) : undefined

  // Clean up pasted image preview URL
  useEffect(() => () => { if (pastedImage) URL.revokeObjectURL(pastedImage.previewUrl) }, [pastedImage])

  // Reset per-chat transient UI on switching chats
  useEffect(() => {
    setAiTarget({ kind: 'none' })
    setMentionOpen(false)
    setConfirmRemove(false)
    setConfirmLeaveGroup(false)
  }, [selection?.kind, selection?.id])

  // Unified conversation list sorted by latest activity (just like WeChat)
  const conversations = useMemo(() => {
    const q = search.trim().toLowerCase()
    const items: Array<{
      kind: 'peer' | 'group'
      id: string
      name: string
      online: boolean
      subtext: string
      preview: string
      lastTs: number
      hasAi: boolean
      pendingApproval: number
    }> = []

    for (const p of state.peers) {
      if (q && !p.displayName.toLowerCase().includes(q)) continue
      const msgs = state.messages[p.id] ?? []
      const atts = state.attachments[p.id] ?? []
      const ais = state.aiEntries.filter(e => e.scope === 'peer' && e.targetId === p.id)
      const lastMsg = msgs.at(-1)
      const lastAtt = atts.at(-1)
      const lastAi = ais.at(-1)
      const candidates = [
        lastMsg ? { ts: lastMsg.timestamp, preview: lastMsg.text } : null,
        lastAtt ? { ts: lastAtt.timestamp ?? 0, preview: IMAGE_MIMES.has(lastAtt.mime) ? `[${t('chooseImage')}]` : `[${t('files')}] ${lastAtt.name}` } : null,
        lastAi ? { ts: lastAi.timestamp, preview: `✦ ${lastAi.originName}: ${lastAi.text || lastAi.prompt}` } : null,
      ].filter((x): x is { ts: number; preview: string } => x !== null).sort((a, b) => b.ts - a.ts)

      const cap = state.peerAiCaps[p.id]
      const pendingApproval = ais.filter(e => e.status === 'pending-approval').length
      items.push({
        kind: 'peer',
        id: p.id,
        name: p.displayName,
        online: p.connected,
        subtext: p.connected ? (!p.approved || !p.remoteApproved ? t('code') : t('online')) : t('offline'),
        preview: candidates[0]?.preview ?? (p.connected ? t('online') : t('offline')),
        lastTs: candidates[0]?.ts ?? 0,
        hasAi: Boolean(p.connected && (cap?.allowChatModels || cap?.allowRemoteAgent)),
        pendingApproval,
      })
    }

    for (const g of state.groups) {
      if (q && !g.name.toLowerCase().includes(q)) continue
      const msgs = state.groupMessages[g.id] ?? []
      const ais = state.aiEntries.filter(e => e.scope === 'group' && e.targetId === g.id)
      const lastMsg = msgs.at(-1)
      const lastAi = ais.at(-1)
      const latest = (lastAi?.timestamp ?? 0) > (lastMsg?.timestamp ?? 0)
        ? { ts: lastAi!.timestamp, preview: `✦ ${lastAi!.originName}: ${lastAi!.text || lastAi!.prompt}` }
        : lastMsg
          ? { ts: lastMsg.timestamp, preview: `${lastMsg.senderName}: ${lastMsg.text}` }
          : { ts: g.createdAt, preview: `${g.members.length} ${t('membersCount')}` }
      const onlineMembers = g.members.filter(m => m.peerId === state.deviceId || state.peers.some(p => p.id === m.peerId && p.connected)).length
      items.push({
        kind: 'group',
        id: g.id,
        name: g.name,
        online: onlineMembers > 1,
        subtext: `${g.members.length} ${t('membersCount')}`,
        preview: latest.preview,
        lastTs: latest.ts,
        hasAi: true,
        pendingApproval: ais.filter(e => e.status === 'pending-approval').length,
      })
    }

    items.sort((a, b) => b.lastTs - a.lastTs || Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
    return items
  }, [state.peers, state.groups, state.messages, state.attachments, state.groupMessages, state.aiEntries, state.peerAiCaps, state.deviceId, search, t])

  // Chronological timeline for active chat
  const timeline = useMemo<TimelineItem[]>(() => {
    const list: TimelineItem[] = []
    if (peer) {
      for (const m of state.messages[peer.id] ?? []) list.push({ kind: 'text', id: `m:${m.id}`, timestamp: m.timestamp, message: m })
      for (const a of state.attachments[peer.id] ?? []) list.push({ kind: 'attachment', id: `a:${a.id}`, timestamp: a.timestamp ?? Date.now(), attachment: a })
      for (const e of state.aiEntries) {
        if (e.scope === 'peer' && e.targetId === peer.id) list.push({ kind: 'ai', id: `ai:${e.id}`, timestamp: e.timestamp, entry: e })
      }
    } else if (group) {
      for (const m of state.groupMessages[group.id] ?? []) list.push({ kind: 'group-msg', id: `gm:${m.id}`, timestamp: m.timestamp, message: m })
      for (const e of state.aiEntries) {
        if (e.scope === 'group' && e.targetId === group.id) list.push({ kind: 'ai', id: `ai:${e.id}`, timestamp: e.timestamp, entry: e })
      }
    }
    list.sort((a, b) => a.timestamp - b.timestamp)
    return list
  }, [peer, group, state.messages, state.attachments, state.groupMessages, state.aiEntries])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [selection?.id, timeline.length])

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(cur => (cur === key ? '' : cur)), 1800)
    })
  }

  const peerReady = Boolean(peer && peer.connected && peer.approved && peer.remoteApproved)
  const canSendCurrent = peer ? peerReady : Boolean(group)
  const currentDraftKey = peer ? peer.id : group ? `group:${group.id}` : ''
  const currentDraft = currentDraftKey ? (state.drafts[currentDraftKey] ?? '') : ''

  const handleFileDispatch = (file: File | undefined) => {
    if (!file || state.busy) return
    if (peer && peerReady) void props.sendAttachment(peer.id, file)
    else if (group) void props.sendGroupAttachment(group.id, file)
  }

  const handleSend = () => {
    if (pastedImage) {
      const f = pastedImage.file
      setPastedImage(null)
      handleFileDispatch(f)
      return
    }
    const text = currentDraft.trim()
    if (!text || state.busy) return

    if (aiTarget.kind === 'models' && (peer || group)) {
      const scope = peer ? 'peer' : 'group'
      const targetId = peer ? peer.id : group!.id
      props.draft(currentDraftKey, '')
      const targets = aiTarget.targets
      setAiTarget({ kind: 'none' })
      void props.askModelsInChat(scope, targetId, text, targets)
      return
    }
    if (aiTarget.kind === 'agent') {
      const targetPeerId = aiTarget.peerId
      props.draft(currentDraftKey, '')
      setAiTarget({ kind: 'none' })
      void props.runRemoteAgent(targetPeerId, text)
      return
    }

    if (peer && peerReady) void props.send(peer.id)
    else if (group) void props.sendGroupText(group.id)
  }

  const peerCaps = peer ? state.peerAiCaps[peer.id] : undefined
  const onlineGroupModelPeers = useMemo(() => {
    if (!group) return []
    return group.members
      .filter(m => m.peerId !== state.deviceId)
      .map(m => state.peers.find(p => p.id === m.peerId))
      .filter((p): p is NonNullable<typeof p> => Boolean(p && p.connected && p.approved && p.remoteApproved && state.peerAiCaps[p.id]?.allowChatModels))
  }, [group, state.deviceId, state.peers, state.peerAiCaps])

  const groupInviteCandidates = group
    ? state.peers.filter(p => !group.members.some(m => m.peerId === p.id))
    : []

  const statusTextFor = (status: Attachment['status']) =>
    t(({ offered: 'fileOffered', transferring: 'fileTransferring', completed: 'fileCompleted', declined: 'fileDeclined', cancelled: 'fileCancelled', failed: 'fileFailed' } as const)[status])

  return (
    <main className={css.page} data-peer-chat onClick={() => { if (plusMenuOpen) setPlusMenuOpen(false) }}>
      <div className={css.appFrame}>
        {/* Left WeChat-style conversation rail */}
        <aside className={css.rail}>
          <div className={css.railHeader}>
            <div className={css.searchBox}>
              <svg className={css.searchIcon} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="7" cy="7" r="4.8" stroke="currentColor" strokeWidth="1.4" />
                <path d="m10.8 10.8 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              <input
                className={css.searchInput}
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('searchPlaceholder')}
              />
            </div>
            <div className={css.plusWrap}>
              <button
                className={css.plusBtn}
                type="button"
                aria-label="More actions"
                onClick={(e) => { e.stopPropagation(); setPlusMenuOpen(v => !v) }}
              >
                +
              </button>
              {plusMenuOpen && (
                <div className={css.dropdown} onClick={e => e.stopPropagation()}>
                  {!state.managed && (
                    <>
                      <button type="button" className={css.dropdownItem} onClick={() => { setPlusMenuOpen(false); setModal('newgroup') }}>
                        {t('createGroup')}
                      </button>
                      <button type="button" className={css.dropdownItem} onClick={() => { setPlusMenuOpen(false); setModal('crossnet') }}>
                        {t('crossNetTitle')}
                      </button>
                    </>
                  )}
                  <button type="button" className={css.dropdownItem} onClick={() => { setPlusMenuOpen(false); setModal('settings') }}>
                    {t('settings')}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className={css.statusStrip}>
            <span className={css.statusItem}>
              <span className={state.lanActive ? css.dotGreen : css.dotGray} />
              {state.lanActive ? `${t('lanActive')} · ${state.lanPeers.length}` : t('lanEmpty')}
            </span>
            <span className={css.statusItem}>
              {state.hasSignalingServer
                ? (state.signalingStatus === 'connected' ? t('online') : t('offline'))
                : t('signalingNotSet')}
            </span>
          </div>

          {!state.managed && state.lanPeers.length > 0 && (
            <div className={css.lanBlock}>
              <div className={css.railSectionLabel}>{t('lanSection')}</div>
              {state.lanPeers.map((lan) => {
                const existing = state.peers.find(p => p.id === lan.peerId)
                return (
                  <div key={lan.peerId} className={css.lanCard}>
                    <div className={css.avatarSm} style={{ background: avatarColor(lan.peerId) }}>{initialsOf(lan.displayName)}</div>
                    <div className={css.lanText}>
                      <div className={css.convName}>{lan.displayName}</div>
                      <div className={css.convSub}>{lan.ip}</div>
                    </div>
                    <button
                      className={css.lanBtn}
                      type="button"
                      disabled={state.busy}
                      onClick={() => {
                        if (existing?.connected) { setSelection({ kind: 'peer', id: lan.peerId }); return }
                        void props.connectLanPeer(lan.peerId).then((ok) => {
                          if (ok) setSelection({ kind: 'peer', id: lan.peerId })
                        })
                      }}
                    >
                      {existing?.connected ? t('lanPaired') : t('lanConnect')}
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          <div className={css.convList}>
            {conversations.length === 0 ? (
              <div className={css.railEmpty}>
                <div className={css.railEmptyTitle}>{t('empty')}</div>
                <p className={css.muted}>{t('emptyHint')}</p>
              </div>
            ) : (
              conversations.map((item) => {
                const active = selection?.kind === item.kind && selection.id === item.id
                return (
                  <button
                    key={`${item.kind}:${item.id}`}
                    type="button"
                    className={[css.convRow, active ? css.convRowActive : ''].filter(Boolean).join(' ')}
                    onClick={() => setSelection({ kind: item.kind, id: item.id })}
                  >
                    <div className={css.avatarWrap}>
                      <div className={css.avatar} style={{ background: avatarColor(item.id) }}>
                        {item.kind === 'group' ? '#' : initialsOf(item.name)}
                      </div>
                      <span className={[css.presenceDot, item.online ? css.dotGreen : css.dotGray].join(' ')} />
                    </div>
                    <div className={css.convBody}>
                      <div className={css.convTop}>
                        <span className={css.convName}>{item.name}</span>
                        {item.lastTs > 0 && <span className={css.convTime}>{formatTime(item.lastTs)}</span>}
                      </div>
                      <div className={css.convBottom}>
                        <span className={css.convPreview}>{item.preview}</span>
                        {item.pendingApproval > 0 && <span className={css.unreadPill}>{item.pendingApproval}</span>}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </aside>

        {/* Center WeChat Chat Stage */}
        <section
          className={css.stage}
          aria-label={t('message')}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files') && canSendCurrent) {
              e.preventDefault()
              setDragActive(true)
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragActive(false)
          }}
          onDrop={(e) => {
            setDragActive(false)
            const file = e.dataTransfer.files[0]
            if (file && canSendCurrent) {
              e.preventDefault()
              handleFileDispatch(file)
            }
          }}
        >
          {dragActive && (
            <div className={css.dropOverlay}>
              <div className={css.dropBox}>{t('dropFile')}</div>
            </div>
          )}

          {state.error && (
            <div className={css.toastError} role="alert">
              {state.error === 'required' ? t('required') : `${t('error')}: ${state.error}`}
            </div>
          )}

          {!peer && !group ? (
            <div className={css.welcomeStage}>
              <div className={css.welcomeMark}>
                <PeerChatGlyph size={34} active />
              </div>
              <h1 className={css.welcomeTitle}>{t('title')}</h1>
              <p className={css.welcomeSub}>
                {state.settings.displayName} · {t('fileLimit')}
              </p>
              {!state.managed && (
                <div className={css.welcomeActions}>
                  <button className={css.wechatBtn} type="button" onClick={() => setModal('crossnet')}>{t('crossNetTitle')}</button>
                  <button className={css.secondaryBtn} type="button" onClick={() => setModal('newgroup')}>{t('createGroup')}</button>
                  <button className={css.secondaryBtn} type="button" onClick={() => setModal('settings')}>{t('settings')}</button>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Clean single-line chat header */}
              <header className={css.chatHeader}>
                <div className={css.chatTitleWrap}>
                  <h2 className={css.chatTitle}>{peer ? peer.displayName : `${group!.name} (${group!.members.length})`}</h2>
                  <span className={css.chatSub}>
                    {peer
                      ? (peer.connected ? t('online') : t('offline'))
                      : group!.members.map(m => m.displayName).join('、')}
                  </span>
                </div>
                <div className={css.headerActions}>
                  {peer && !peer.connected && (
                    <button className={css.secondaryBtn} type="button" disabled={state.busy} onClick={() => void props.connect(peer.id)}>
                      {t('connect')}
                    </button>
                  )}
                  {!state.managed && peer && peerReady && (
                    <button
                      className={css.agentHeaderBtn}
                      type="button"
                      onClick={() => {
                        setAiTarget({ kind: 'agent', peerId: peer.id, peerName: peer.displayName, label: t('mentionPeerAgent').replace('{name}', peer.displayName) })
                        composerRef.current?.focus()
                      }}
                    >
                      ⚡ {t('usePeerAgent')}
                    </button>
                  )}
                  {!state.managed && canSendCurrent && (
                    <button
                      className={css.secondaryBtn}
                      type="button"
                      onClick={() => { setMentionOpen(v => !v); composerRef.current?.focus() }}
                    >
                      ✦ {t('callAi')}
                    </button>
                  )}
                  <button
                    className={css.iconBtn}
                    type="button"
                    aria-label={t('chatDetails')}
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen(v => !v)}
                  >
                    ···
                  </button>
                </div>
              </header>

              {/* Safety code verification bar (only when unapproved) */}
              {peer && peer.code && (!peer.approved || !peer.remoteApproved) && (
                <div className={css.pairStrip}>
                  <div>
                    <span className={css.muted}>{t('code')}: </span>
                    <strong className={css.pairCode}>{peer.code}</strong>
                    <span className={css.pairHint}> — {t('compare')}</span>
                  </div>
                  {peer.approved ? (
                    <span className={css.muted}>{t('waiting')}</span>
                  ) : (
                    <button className={css.wechatBtn} type="button" disabled={state.busy} onClick={() => void props.approve(peer.id)}>
                      {t('confirm')}
                    </button>
                  )}
                </div>
              )}

              {/* Chronological WeChat message stream */}
              <div className={css.timeline} aria-live="polite">
                {timeline.map((item, index) => {
                  const prevTs = index > 0 ? timeline[index - 1]!.timestamp : 0
                  const showDivider = index === 0 || item.timestamp - prevTs > 5 * 60_000

                  if (item.kind === 'ai') {
                    return (
                      <div key={item.id}>
                        {showDivider && <div className={css.timeDivider}>{formatTime(item.timestamp)}</div>}
                        <AiMessageCard
                          entry={item.entry}
                          models={state.models}
                          onApprove={(opts) => void props.approveAiRequest(item.entry.id, opts)}
                          onDecline={() => props.declineAiRequest(item.entry.id)}
                          onCancel={() => props.cancelAiRequest(item.entry.id)}
                          labels={{
                            incoming: t('incomingQuestion'),
                            consent: t('modelConsent'),
                            approve: t('approveModel'),
                            approveTrust: t('approveAndTrust'),
                            decline: t('declineModel'),
                            stop: t('stopGenerating'),
                            running: t('modelRunning'),
                            declined: t('modelDeclined'),
                            cancelled: t('modelCancelled'),
                            failed: t('modelFailed'),
                          }}
                        />
                      </div>
                    )
                  }

                  if (item.kind === 'text') {
                    const m = item.message
                    const mine = m.direction === 'outgoing'
                    const senderName = mine ? state.settings.displayName : (peer?.displayName ?? '')
                    const seed = mine ? state.deviceId : m.peerId
                    return (
                      <div key={item.id}>
                        {showDivider && <div className={css.timeDivider}>{formatTime(item.timestamp)}</div>}
                        <div className={[css.msgRow, mine ? css.msgRowMine : css.msgRowPeer].join(' ')}>
                          {!mine && <div className={css.msgAvatar} style={{ background: avatarColor(seed) }}>{initialsOf(senderName)}</div>}
                          <div className={css.msgCol}>
                            <div className={[css.bubble, mine ? css.bubbleMine : css.bubblePeer].join(' ')}>
                              {m.text}
                            </div>
                            {mine && m.status === 'pending' && (
                              <div className={css.deliveryRow}>
                                <span>{t('pending')}</span>
                                {peer?.connected && (
                                  <button className={css.linkAction} type="button" onClick={() => void props.retry(m.peerId, m.id)}>{t('retry')}</button>
                                )}
                              </div>
                            )}
                          </div>
                          {mine && <div className={css.msgAvatar} style={{ background: avatarColor(seed) }}>{initialsOf(senderName)}</div>}
                        </div>
                      </div>
                    )
                  }

                  if (item.kind === 'attachment') {
                    const a = item.attachment
                    const mine = a.direction === 'outgoing'
                    const senderName = mine ? state.settings.displayName : (peer?.displayName ?? '')
                    const seed = mine ? state.deviceId : a.peerId
                    return (
                      <div key={item.id}>
                        {showDivider && <div className={css.timeDivider}>{formatTime(item.timestamp)}</div>}
                        <div className={[css.msgRow, mine ? css.msgRowMine : css.msgRowPeer].join(' ')}>
                          {!mine && <div className={css.msgAvatar} style={{ background: avatarColor(seed) }}>{initialsOf(senderName)}</div>}
                          <div className={css.msgCol}>
                            <FileMediaBubble
                              attachment={a}
                              busy={state.busy}
                              getAttachment={props.getAttachment}
                              getAttachmentUrl={props.getAttachmentUrl}
                              onAccept={() => void props.acceptAttachment(a.peerId, a.id)}
                              onDecline={() => void props.declineAttachment(a.peerId, a.id)}
                              onCancel={() => void props.cancelAttachment(a.peerId, a.id)}
                              onZoom={(src, alt) => setLightbox({ src, alt })}
                              labels={{
                                accept: t('acceptFile'),
                                decline: t('declineFile'),
                                cancel: t('cancelFile'),
                                download: t('download'),
                                statusText: statusTextFor(a.status),
                              }}
                            />
                          </div>
                          {mine && <div className={css.msgAvatar} style={{ background: avatarColor(seed) }}>{initialsOf(senderName)}</div>}
                        </div>
                      </div>
                    )
                  }

                  // Group message
                  const gm = item.message
                  const mine = gm.senderId === state.deviceId
                  return (
                    <div key={item.id}>
                      {showDivider && <div className={css.timeDivider}>{formatTime(item.timestamp)}</div>}
                      <div className={[css.msgRow, mine ? css.msgRowMine : css.msgRowPeer].join(' ')}>
                        {!mine && <div className={css.msgAvatar} style={{ background: avatarColor(gm.senderId) }}>{initialsOf(gm.senderName)}</div>}
                        <div className={css.msgCol}>
                          {!mine && <div className={css.groupSender}>{gm.senderName}</div>}
                          {gm.attachment ? (
                            <GroupFileMediaBubble
                              groupId={gm.groupId}
                              messageId={gm.id}
                              attachment={gm.attachment}
                              busy={state.busy}
                              getGroupAttachment={props.getGroupAttachment}
                              getGroupAttachmentUrl={props.getGroupAttachmentUrl}
                              requestGroupAttachment={props.requestGroupAttachment}
                              onZoom={(src, alt) => setLightbox({ src, alt })}
                              labels={{ pull: t('pullFile'), pulling: t('pullingFile'), hd: t('openFullImage'), download: t('download') }}
                            />
                          ) : (
                            <div className={[css.bubble, mine ? css.bubbleMine : css.bubblePeer].join(' ')}>
                              {gm.text}
                            </div>
                          )}
                        </div>
                        {mine && <div className={css.msgAvatar} style={{ background: avatarColor(gm.senderId) }}>{initialsOf(state.settings.displayName)}</div>}
                      </div>
                    </div>
                  )
                })}
                <div ref={endRef} />
              </div>

              {/* WeChat bottom composer */}
              <footer className={css.composer}>
                {/* Inline @ mention menu for Local LLM / Peer LLM / Both LLMs / Peer Agent */}
                {mentionOpen && !state.managed && (
                  <div className={css.mentionMenu}>
                    <button
                      type="button"
                      className={css.mentionItem}
                      onClick={() => {
                        setAiTarget({ kind: 'models', targets: ['local'], label: t('mentionMyModel') })
                        setMentionOpen(false)
                        composerRef.current?.focus()
                      }}
                    >
                      <span>✦</span>
                      <span>{t('mentionMyModel')}</span>
                    </button>

                    {peer && peerReady && (
                      <>
                        <button
                          type="button"
                          className={css.mentionItem}
                          onClick={() => {
                            setAiTarget({ kind: 'models', targets: [peer.id], label: t('mentionPeerModel').replace('{name}', peer.displayName) })
                            setMentionOpen(false)
                            composerRef.current?.focus()
                          }}
                        >
                          <span>✦</span>
                          <span>{t('mentionPeerModel').replace('{name}', peer.displayName)}</span>
                          {peerCaps?.allowChatModels === false && <span className={css.muted}>(未开启)</span>}
                        </button>
                        <button
                          type="button"
                          className={css.mentionItem}
                          onClick={() => {
                            setAiTarget({ kind: 'models', targets: ['local', peer.id], label: t('mentionBothModels') })
                            setMentionOpen(false)
                            composerRef.current?.focus()
                          }}
                        >
                          <span>🤝</span>
                          <span>{t('mentionBothModels')}</span>
                        </button>
                        <button
                          type="button"
                          className={css.mentionItem}
                          onClick={() => {
                            setAiTarget({ kind: 'agent', peerId: peer.id, peerName: peer.displayName, label: t('mentionPeerAgent').replace('{name}', peer.displayName) })
                            setMentionOpen(false)
                            composerRef.current?.focus()
                          }}
                        >
                          <span>⚡</span>
                          <span>{t('mentionPeerAgent').replace('{name}', peer.displayName)}</span>
                        </button>
                      </>
                    )}

                    {group && onlineGroupModelPeers.length > 0 && (
                      <>
                        {onlineGroupModelPeers.map(mp => (
                          <button
                            key={mp.id}
                            type="button"
                            className={css.mentionItem}
                            onClick={() => {
                              setAiTarget({ kind: 'models', targets: [mp.id], label: t('mentionPeerModel').replace('{name}', mp.displayName) })
                              setMentionOpen(false)
                              composerRef.current?.focus()
                            }}
                          >
                            <span>✦</span>
                            <span>{t('mentionPeerModel').replace('{name}', mp.displayName)}</span>
                          </button>
                        ))}
                        <button
                          type="button"
                          className={css.mentionItem}
                          onClick={() => {
                            setAiTarget({ kind: 'models', targets: ['local', ...onlineGroupModelPeers.map(p => p.id)], label: t('mentionAllGroupModels') })
                            setMentionOpen(false)
                            composerRef.current?.focus()
                          }}
                        >
                          <span>🤝</span>
                          <span>{t('mentionAllGroupModels')}</span>
                        </button>
                      </>
                    )}
                  </div>
                )}

                {aiTarget.kind !== 'none' && (
                  <div className={css.activeTargetBar}>
                    <span>{t('callingTarget')}: <strong>{aiTarget.label}</strong></span>
                    <button className={css.clearTargetBtn} type="button" onClick={() => setAiTarget({ kind: 'none' })}>✕</button>
                  </div>
                )}

                {pastedImage && (
                  <div className={css.pastePreviewBar}>
                    <img className={css.pasteThumb} src={pastedImage.previewUrl} alt={pastedImage.file.name} />
                    <span className={css.muted}>{t('imagePasted')} · {formatBytes(pastedImage.file.size)}</span>
                    <div className={css.pasteActions}>
                      <button className={css.wechatBtn} type="button" onClick={handleSend}>{t('sendImageNow')}</button>
                      <button className={css.cardGhostBtn} type="button" onClick={() => setPastedImage(null)}>{t('cancel')}</button>
                    </div>
                  </div>
                )}

                <div className={css.toolbar}>
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className={css.hiddenInput}
                    disabled={!canSendCurrent || state.busy}
                    onChange={(e) => { handleFileDispatch(e.target.files?.[0]); e.target.value = '' }}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    className={css.hiddenInput}
                    disabled={!canSendCurrent || state.busy}
                    onChange={(e) => { handleFileDispatch(e.target.files?.[0]); e.target.value = '' }}
                  />
                  <button
                    className={css.toolBtn}
                    type="button"
                    disabled={!canSendCurrent || state.busy}
                    onClick={() => imageInputRef.current?.click()}
                  >
                    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <rect x="2.5" y="3.5" width="15" height="13" rx="2.2" stroke="currentColor" strokeWidth="1.4" />
                      <circle cx="7" cy="8" r="1.4" fill="currentColor" />
                      <path d="m3.5 14.5 4.2-4.2 3.2 3.2 2.4-2.4 3.2 3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>{t('chooseImage')}</span>
                  </button>
                  <button
                    className={css.toolBtn}
                    type="button"
                    disabled={!canSendCurrent || state.busy}
                    title={t('fileLimit')}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h3.6l1.7 1.8h5.7A1.5 1.5 0 0 1 17 7.3v7.2a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5v-9Z" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                    <span>{t('chooseFile')}</span>
                  </button>
                  {!state.managed && (
                    <button
                      className={css.toolBtn}
                      type="button"
                      disabled={!canSendCurrent || state.busy}
                      onClick={() => setMentionOpen(v => !v)}
                    >
                      <span>@</span>
                      <span>{t('callAi')}</span>
                    </button>
                  )}
                  <span className={css.toolbarHint}>{t('fileLimit')}</span>
                </div>

                <textarea
                  ref={composerRef}
                  className={css.composerInput}
                  rows={3}
                  value={currentDraft}
                  placeholder={aiTarget.kind === 'agent'
                    ? t('agentModePlaceholder').replace('{name}', aiTarget.peerName)
                    : t('inputPlaceholder')}
                  onChange={(e) => {
                    const val = e.target.value
                    props.draft(currentDraftKey, val)
                    if (!state.managed && (val === '@' || val.endsWith(' @'))) setMentionOpen(true)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && mentionOpen) { setMentionOpen(false); return }
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      handleSend()
                    }
                  }}
                  onPaste={(e) => {
                    const file = e.clipboardData.files[0]
                    if (!file || !canSendCurrent) return
                    e.preventDefault()
                    if (IMAGE_MIMES.has(file.type)) {
                      setPastedImage({ file, previewUrl: URL.createObjectURL(file) })
                    } else {
                      handleFileDispatch(file)
                    }
                  }}
                />

                <div className={css.composerFoot}>
                  {peer && !peer.connected ? <span className={css.muted}>{t('draft')}</span> : <span />}
                  <button
                    className={css.wechatBtn}
                    type="button"
                    disabled={state.busy || (!pastedImage && (!currentDraft.trim() || (!canSendCurrent && aiTarget.kind === 'none')))}
                    onClick={handleSend}
                  >
                    {t('send')}
                  </button>
                </div>
              </footer>
            </>
          )}
        </section>

        {/* Right WeChat-style Slide-Over Chat Info & AI Permissions Drawer */}
        {detailsOpen && (peer || group) && (
          <aside className={css.detailsPane}>
            <div className={css.detailsHead}>
              <h3>{t('chatDetails')}</h3>
              <button className={css.iconBtn} type="button" onClick={() => setDetailsOpen(false)}>✕</button>
            </div>

            {peer && (
              <div className={css.detailsContent}>
                <div className={css.profileBlock}>
                  <div className={css.avatarLg} style={{ background: avatarColor(peer.id) }}>{initialsOf(peer.displayName)}</div>
                  <div>
                    <div className={css.profileName}>{peer.displayName}</div>
                    <div className={css.muted}>{peer.connected ? t('online') : t('offline')}</div>
                  </div>
                </div>

                {peer.code && (
                  <div className={css.detailGroup}>
                    <div className={css.detailLabel}>{t('code')}</div>
                    <div className={css.pairCode}>{peer.code}</div>
                  </div>
                )}

                {!state.managed && (
                  <div className={css.detailGroup}>
                    <div className={css.detailLabel}>{t('aiPermissionsTitle')}</div>
                    <label className={css.switchRow}>
                      <span>{t('allowChatModelsLabel')}</span>
                      <input
                        type="checkbox"
                        checked={state.aiPermissions.allowChatModels}
                        onChange={e => props.updateAiPermissions({ allowChatModels: e.target.checked })}
                      />
                    </label>
                    <label className={css.switchRow}>
                      <span>{t('allowRemoteAgentLabel')}</span>
                      <input
                        type="checkbox"
                        checked={state.aiPermissions.allowRemoteAgent}
                        onChange={e => props.updateAiPermissions({ allowRemoteAgent: e.target.checked })}
                      />
                    </label>
                    <label className={css.switchRow}>
                      <span>{t('trustPeerLabel')}</span>
                      <input
                        type="checkbox"
                        checked={state.aiPermissions.trustedPeers.includes(peer.id)}
                        onChange={e => props.toggleTrustPeer(peer.id, e.target.checked)}
                      />
                    </label>
                    <p className={css.muted}>{t('a2aTip')}</p>
                  </div>
                )}

                <div className={css.detailGroup}>
                  {confirmRemove ? (
                    <div className={css.confirmStack}>
                      <p className={css.muted}>{t('removeConfirm')}</p>
                      <div className={css.approvalActions}>
                        <button
                          className={css.dangerBtn}
                          type="button"
                          onClick={() => { void props.remove(peer.id); setConfirmRemove(false); setDetailsOpen(false); setSelection(null) }}
                        >
                          {t('removeYes')}
                        </button>
                        <button className={css.cardGhostBtn} type="button" onClick={() => setConfirmRemove(false)}>{t('cancel')}</button>
                      </div>
                    </div>
                  ) : (
                    <button className={css.dangerGhostBtn} type="button" onClick={() => setConfirmRemove(true)}>{t('remove')}</button>
                  )}
                </div>
              </div>
            )}

            {group && (
              <div className={css.detailsContent}>
                <div className={css.detailGroup}>
                  <div className={css.detailLabel}>{t('groups')} · {group.members.length} {t('membersCount')}</div>
                  <div className={css.memberGrid}>
                    {group.members.map(m => (
                      <div key={m.peerId} className={css.memberCell}>
                        <div className={css.avatar} style={{ background: avatarColor(m.peerId) }}>{initialsOf(m.displayName)}</div>
                        <span className={css.memberCellName}>{m.displayName}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {groupInviteCandidates.length > 0 && (
                  <div className={css.detailGroup}>
                    <div className={css.detailLabel}>{t('inviteMember')}</div>
                    <div className={css.inlineFlex}>
                      <select className={css.compactSelect} value={invitePeerId} onChange={e => setInvitePeerId(e.target.value)}>
                        <option value="">{t('selectMembers')}…</option>
                        {groupInviteCandidates.map(c => <option key={c.id} value={c.id}>{c.displayName}</option>)}
                      </select>
                      <button
                        className={css.wechatBtn}
                        type="button"
                        disabled={!invitePeerId || state.busy}
                        onClick={() => { void props.inviteToGroup(group.id, invitePeerId).then((ok) => { if (ok) setInvitePeerId('') }) }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}

                <div className={css.detailGroup}>
                  {confirmLeaveGroup ? (
                    <div className={css.confirmStack}>
                      <p className={css.muted}>{t('leaveGroupConfirm')}</p>
                      <div className={css.approvalActions}>
                        <button
                          className={css.dangerBtn}
                          type="button"
                          onClick={() => { void props.leaveGroup(group.id); setConfirmLeaveGroup(false); setDetailsOpen(false); setSelection(null) }}
                        >
                          {t('leaveGroup')}
                        </button>
                        <button className={css.cardGhostBtn} type="button" onClick={() => setConfirmLeaveGroup(false)}>{t('cancel')}</button>
                      </div>
                    </div>
                  ) : (
                    <button className={css.dangerGhostBtn} type="button" onClick={() => setConfirmLeaveGroup(true)}>{t('leaveGroup')}</button>
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Centered Clean Modals for Settings / Cross-Net / New Group */}
      {modal !== 'none' && (
        <div className={css.modalBackdrop} role="dialog" aria-modal="true" onClick={() => setModal('none')}>
          <div className={css.modalCard} onClick={e => e.stopPropagation()}>
            <div className={css.modalHeader}>
              <h2>{modal === 'settings' ? t('settings') : modal === 'crossnet' ? t('crossNetTitle') : t('createGroup')}</h2>
              <button className={css.iconBtn} type="button" onClick={() => setModal('none')}>✕</button>
            </div>

            {state.error && (
              <div className={css.modalError} role="alert">
                {state.error === 'required' ? t('required') : `${t('error')}: ${state.error}`}
              </div>
            )}

            {modal === 'settings' && (
              <div className={css.modalBody}>
                {state.managed && <p className={css.muted}>{t('managed')}</p>}
                {state.deviceId && (
                  <div className={css.inlineFlex}>
                    <span className={css.muted}>{t('deviceId')}:</span>
                    <code className={css.monoText}>{state.deviceId.slice(0, 22)}…</code>
                    <button className={css.cardGhostBtn} type="button" onClick={() => copyText('deviceId', state.deviceId)}>
                      {copiedKey === 'deviceId' ? t('copied') : t('copy')}
                    </button>
                  </div>
                )}
                <label className={css.field}>
                  <span>{t('name')}</span>
                  <input className={css.input} value={displayName} onChange={e => setDisplayName(e.target.value)} />
                </label>
                <label className={css.field}>
                  <span>{t('signaling')}</span>
                  <input
                    className={css.input}
                    value={signalingUrl}
                    readOnly={state.managed}
                    placeholder="wss://your-server.example.com/peer-chat"
                    onChange={e => setSignalingUrl(e.target.value)}
                  />
                </label>
                {!state.managed && <p className={css.muted}>{t('signalingHint')}</p>}
                <div className={css.modalFooter}>
                  <button
                    className={css.wechatBtn}
                    type="button"
                    disabled={state.busy}
                    onClick={() => { void props.save({ displayName, signalingUrl }).then((ok) => { if (ok) setModal('none') }) }}
                  >
                    {t('save')}
                  </button>
                </div>
              </div>
            )}

            {modal === 'crossnet' && !state.managed && (
              <div className={css.modalBody}>
                <div className={css.quickCodeCard}>
                  <div className={css.quickCodeHeader}>{t('quickConnectMyCode')}</div>
                  {state.selfSignalCode && (
                    <div className={css.quickCodeRow}>
                      <div>
                        <div className={css.muted}>{t('quickConnectSignalCode')}</div>
                        <div className={css.quickCodeValue}>{state.selfSignalCode}</div>
                      </div>
                      <button className={css.secondaryBtn} type="button" onClick={() => copyText('signalCode', state.selfSignalCode)}>
                        {copiedKey === 'signalCode' ? t('copied') : t('copy')}
                      </button>
                    </div>
                  )}
                  {(state.selfLanCode || state.selfLanAddress) && (
                    <div className={css.quickCodeRow}>
                      <div>
                        <div className={css.muted}>{t('quickConnectLanCode')}</div>
                        <div className={css.quickCodeValue}>{state.selfLanCode || state.selfLanAddress}</div>
                        {state.selfLanAddress && state.selfLanCode && (
                          <div className={css.quickCodeSub}>{state.selfLanAddress}</div>
                        )}
                      </div>
                      <button
                        className={css.secondaryBtn}
                        type="button"
                        onClick={() => copyText('lanCode', state.selfLanCode || state.selfLanAddress)}
                      >
                        {copiedKey === 'lanCode' ? t('copied') : t('copy')}
                      </button>
                    </div>
                  )}
                  <div className={css.quickCodeHeader}>{t('quickConnectPeerLabel')}</div>
                  <div className={css.quickConnectRow}>
                    <input
                      className={`${css.input} ${css.quickConnectInput}`}
                      value={quickCode}
                      onChange={e => setQuickCode(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && quickCode.trim() && !state.busy && props.connectByCode) {
                          e.preventDefault()
                          void props.connectByCode(quickCode).then((ok) => {
                            if (ok) { setQuickCode(''); setModal('none') }
                          })
                        }
                      }}
                      placeholder={t('quickConnectPlaceholder')}
                    />
                    <button
                      className={css.wechatBtn}
                      type="button"
                      disabled={state.busy || !quickCode.trim() || !props.connectByCode}
                      onClick={() => {
                        if (!props.connectByCode) return
                        void props.connectByCode(quickCode).then((ok) => {
                          if (ok) { setQuickCode(''); setModal('none') }
                        })
                      }}
                    >
                      {state.busy ? t('loading') : t('quickConnectBtn')}
                    </button>
                  </div>
                  <p className={css.muted}>{t('quickConnectTip')}</p>
                </div>

                <details className={css.advancedFold}>
                  <summary>{t('crossNetAdvancedSummary')}</summary>
                  <p className={css.muted} style={{ marginBottom: 10 }}>{t('crossNetServerlessDesc')}</p>
                  <div className={css.splitTwo}>
                    <div className={css.subPanel}>
                      <h4>{t('createOffer')}</h4>
                      <button className={css.wechatBtn} type="button" disabled={state.busy} onClick={() => void props.createDirectOffer()}>
                        {state.busy ? t('loading') : t('createOffer')}
                      </button>
                      {state.directOfferCode && (
                        <>
                          <label className={css.field}>
                            <span>{t('offerCodeLabel')}</span>
                            <textarea className={css.codeArea} readOnly value={state.directOfferCode} />
                          </label>
                          <button className={css.secondaryBtn} type="button" onClick={() => copyText('offer', state.directOfferCode)}>
                            {copiedKey === 'offer' ? t('copied') : t('copy')}
                          </button>
                          <label className={css.field}>
                            <span>{t('pasteAnswerLabel')}</span>
                            <textarea className={css.codeArea} value={pasteAnswer} onChange={e => setPasteAnswer(e.target.value)} placeholder="nq-answer:..." />
                          </label>
                          <button
                            className={css.wechatBtn}
                            type="button"
                            disabled={state.busy || !pasteAnswer.trim()}
                            onClick={() => {
                              void props.acceptDirectAnswer(pasteAnswer).then((ok) => {
                                if (ok) { setPasteAnswer(''); setModal('none') }
                              })
                            }}
                          >
                            {state.busy ? t('loading') : t('finishConnectBtn')}
                          </button>
                        </>
                      )}
                    </div>

                    <div className={css.subPanel}>
                      <h4>{t('pasteOfferLabel')}</h4>
                      <textarea className={css.codeArea} value={pasteOffer} onChange={e => setPasteOffer(e.target.value)} placeholder="nq-offer:..." />
                      <button
                        className={css.wechatBtn}
                        type="button"
                        disabled={state.busy || !pasteOffer.trim()}
                        onClick={() => { void props.acceptDirectOffer(pasteOffer).then((ok) => { if (ok) setPasteOffer('') }) }}
                      >
                        {state.busy ? t('loading') : t('acceptOfferBtn')}
                      </button>
                      {state.directAnswerCode && (
                        <>
                          <label className={css.field}>
                            <span>{t('answerCodeLabel')}</span>
                            <textarea className={css.codeArea} readOnly value={state.directAnswerCode} />
                          </label>
                          <button className={css.secondaryBtn} type="button" onClick={() => copyText('answer', state.directAnswerCode)}>
                            {copiedKey === 'answer' ? t('copied') : t('copy')}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </details>

                {state.hasSignalingServer && (
                  <div className={css.splitTwo}>
                    <div className={css.subPanel}>
                      <h4>{t('crossNetServerTitle')} · {t('invite')}</h4>
                      <button className={css.secondaryBtn} type="button" disabled={state.busy} onClick={() => void props.createInvitation()}>{t('createInvite')}</button>
                      {state.invitation && (
                        <>
                          <textarea className={css.codeArea} readOnly value={state.invitation} />
                          <button className={css.secondaryBtn} type="button" onClick={() => copyText('inv', state.invitation)}>
                            {copiedKey === 'inv' ? t('copied') : t('copy')}
                          </button>
                        </>
                      )}
                    </div>
                    <div className={css.subPanel}>
                      <h4>{t('accept')}</h4>
                      <textarea className={css.codeArea} value={invitation} onChange={e => setInvitation(e.target.value)} />
                      <button
                        className={css.wechatBtn}
                        type="button"
                        disabled={state.busy || !invitation.trim()}
                        onClick={() => { void props.acceptInvitation(invitation).then((ok) => { if (ok) { setInvitation(''); setModal('none') } }) }}
                      >
                        {t('acceptButton')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {modal === 'newgroup' && !state.managed && (
              <div className={css.modalBody}>
                <label className={css.field}>
                  <span>{t('groupName')}</span>
                  <input className={css.input} value={newGroupName} onChange={e => setNewGroupName(e.target.value)} placeholder="例如：核心研发群" />
                </label>
                <div className={css.field}>
                  <span>{t('selectMembers')}</span>
                  {state.peers.length === 0 ? (
                    <p className={css.muted}>{t('emptyHint')}</p>
                  ) : (
                    <div className={css.pickerList}>
                      {state.peers.map((p) => {
                        const checked = selectedMembers.includes(p.id)
                        return (
                          <label key={p.id} className={css.pickerRow}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setSelectedMembers(cur => checked ? cur.filter(x => x !== p.id) : [...cur, p.id])}
                            />
                            <span className={css.avatarSm} style={{ background: avatarColor(p.id) }}>{initialsOf(p.displayName)}</span>
                            <span>{p.displayName}</span>
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
                <div className={css.modalFooter}>
                  <button
                    className={css.wechatBtn}
                    type="button"
                    disabled={state.busy || !newGroupName.trim()}
                    onClick={() => {
                      void props.createGroup(newGroupName, selectedMembers).then((ok) => {
                        if (ok) { setNewGroupName(''); setSelectedMembers([]); setModal('none') }
                      })
                    }}
                  >
                    {t('createGroupBtn')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {lightbox && (
        <div className={css.lightbox} role="dialog" aria-modal="true" onClick={() => setLightbox(null)}>
          <img className={css.lightboxImg} src={lightbox.src} alt={lightbox.alt} onClick={e => e.stopPropagation()} />
        </div>
      )}
    </main>
  )
}
