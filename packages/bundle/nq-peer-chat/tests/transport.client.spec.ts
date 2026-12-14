import { describe, expect, it, vi } from 'vitest'
import { PeerChatClient, fingerprint, signSignal, verifySignal } from '../src/client/transport/index.ts'

describe('peer chat transport', () => {
  it('authenticates the complete SDP and session identities', async () => {
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
    const payload = await signSignal({
      version: 1, kind: 'offer', from: await fingerprint(publicKey), to: 'b'.repeat(64),
      attempt: 'c'.repeat(64), capability: 'd'.repeat(64), publicKey, displayName: 'Alice',
      sdp: 'v=0\r\na=fingerprint:sha-256 11:22\r\n',
    }, keys.privateKey)
    expect(await verifySignal(payload)).toBe(true)
    expect(await verifySignal({ ...payload, sdp: payload.sdp.replace('11:22', '33:44') })).toBe(false)
    expect(await verifySignal({ ...payload, to: 'e'.repeat(64) })).toBe(false)
    expect(await verifySignal({ ...payload, attempt: 'f'.repeat(64) })).toBe(false)
  })

  it('requires secure signaling and TURN in managed mode', () => {
    expect(() => new PeerChatClient({ signalingUrl: 'ws://localhost/peer-chat', managed: true, iceServers: [{ urls: 'turn:example.com' }] })).toThrow()
    expect(() => new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat', managed: true })).toThrow()
    expect(() => new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat', managed: true, iceServers: [{ urls: 'stun:example.com' }] })).toThrow()
    expect(() => new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat', managed: true, iceServers: [{ urls: 'turns:example.com' }] })).not.toThrow()
  })

  it('persists an incoming message before ack and deduplicates retries', async () => {
    const client = new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat' })

    const events: string[] = []
    client['peers'] = [{ id: 'peer', displayName: '', code: '', publicKey: {}, capability: '', online: true, approved: true, remoteApproved: true, connected: true }]
    vi.spyOn(client['store'], 'put').mockImplementation(async () => { events.push('persist') })
    client['connections'].set('peer', { pc: {} as unknown as RTCPeerConnection, attempt: '', initiator: '', channel: { readyState: 'open', send: () => { events.push('ack') } } as unknown as RTCDataChannel })
    const packet = JSON.stringify({ type: 'text', id: 'a'.repeat(64), text: 'hello', timestamp: 1 })
    await client['handleData']('peer', packet)
    await client['handleData']('peer', packet)
    expect(events).toEqual(['persist', 'ack', 'ack'])
    expect(client['messages']).toHaveLength(1)
  })

  it('removes the contact atomically and prevents resending its old messages after re-pairing', async () => {
    const client = new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat' })

    const close = vi.fn()
    const removePeer = vi.fn(async () => {})
    vi.spyOn(client['store'], 'removePeer').mockImplementation(removePeer)
    client['peers'] = [{ id: 'peer', displayName: '', code: '', publicKey: {}, online: true, capability: 'old', approved: true, remoteApproved: true, connected: true }]
    client['messages'] = [{ id: 'message', peerId: 'peer', direction: 'outgoing', status: 'pending', text: 'old', timestamp: 0, pairCapability: 'old' }]
    client['connections'].set('peer', { pc: { close } as unknown as RTCPeerConnection, attempt: '', initiator: '' })
    await client.removePeer('peer')
    expect(removePeer).toHaveBeenCalledWith([], 'old')
    expect(close).toHaveBeenCalledOnce()
    expect(client.listMessages('peer')).toHaveLength(1)
    client['peers'] = [{ id: 'peer', displayName: '', code: '', publicKey: {}, online: true, capability: 'new', approved: true, remoteApproved: true, connected: true }]
    await expect(client.resend('peer', 'message')).rejects.toThrow('this pairing')
  })

  it('ignores stale channel callbacks after a replacement connection', async () => {
    const client = new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat' })

    const peer = { id: 'peer', displayName: '', code: '', publicKey: {}, capability: '', online: true, approved: true, connected: false, remoteApproved: false }
    const oldConnection = { pc: {} as unknown as RTCPeerConnection, attempt: '', initiator: '' }
    const oldChannel = {} as unknown as RTCDataChannel
    client['peers'] = [peer]
    client['connections'].set('peer', oldConnection)
    client['attachChannel']('peer', oldChannel)
    client['connections'].set('peer', { pc: {} as unknown as RTCPeerConnection, attempt: '', initiator: '' })
    oldChannel.onopen?.(new Event('open'))
    oldChannel.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ type: 'approval' }) }))
    await client['processing']
    expect(peer.connected).toBe(false)
    expect(peer.remoteApproved).toBe(false)
  })

  it('requires acceptance and verifies attachment bytes before making them available', async () => {
    const client = new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat' })
    const records = new Map<string, unknown>()
    const sent: string[] = []

    client['peers'] = [{ id: 'peer', displayName: '', code: '', publicKey: {}, capability: '', online: true, approved: true, remoteApproved: true, connected: true }]
    vi.spyOn(client['store'], 'put').mockImplementation(async (...args: unknown[]) => { const [key, value] = args; if (typeof key !== 'string') throw new TypeError('key must be a string'); records.set(key, value) })
    vi.spyOn(client['store'], 'get').mockImplementation(async <T>(...args: unknown[]) => { const [key] = args; if (typeof key !== 'string') throw new TypeError('key must be a string'); return records.get(key) as T | undefined })
    client['connections'].set('peer', { pc: {} as unknown as RTCPeerConnection, attempt: '', initiator: '', channel: { readyState: 'open', send: (value: string) => { sent.push(value) } } as unknown as RTCDataChannel })
    const bytes = new TextEncoder().encode('hello')
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(value => value.toString(16).padStart(2, '0')).join('')
    const id = 'a'.repeat(64)
    await client['handleFilePacket']('peer', { type: 'file:offer', id, name: 'test.txt', mime: 'text/plain', size: bytes.length, digest: hash })
    const frame = new Uint8Array(69 + bytes.length)
    frame[0] = 1; frame.set(new TextEncoder().encode(id), 1); frame.set(bytes, 69)
    await client['handleChunk']('peer', frame.buffer)
    expect(client.listAttachments('peer')[0]?.status).toBe('offered')
    await client.acceptAttachment('peer', id)
    await client['handleChunk']('peer', frame.buffer)
    expect(client.listAttachments('peer')[0]?.status).toBe('completed')
    expect(await (await client.getAttachment('peer', id)).text()).toBe('hello')
    expect((JSON.parse(sent.at(-1) ?? '{}') as { type?: unknown }).type).toBe('file:complete')

    const badId = 'b'.repeat(64)
    await client['handleFilePacket']('peer', { type: 'file:offer', id: badId, name: 'bad.txt', mime: 'text/plain', size: bytes.length, digest: '0'.repeat(64) })
    await client.acceptAttachment('peer', badId)
    frame.set(new TextEncoder().encode(badId), 1)
    await client['handleChunk']('peer', frame.buffer)
    expect(client.listAttachments('peer')[1]?.status).toBe('failed')
    await expect(client.getAttachment('peer', badId)).rejects.toThrow()
  })

  it('keeps a denied signaling status until explicitly restarted', async () => {
    const client = new PeerChatClient({ signalingUrl: 'wss://example.com/peer-chat' })

    const close = vi.fn()
    const channelClose = vi.fn()
    client['socket'] = { close } as unknown as WebSocket
    client['peers'] = [{
      id: 'peer', displayName: '', code: '', publicKey: {}, capability: '', online: true,
      approved: true, remoteApproved: true, connected: true,
    }]
    client['connections'].set('peer', { pc: { close: channelClose } as unknown as RTCPeerConnection, attempt: '', initiator: '' })
    await client['handleSocket'](JSON.stringify({ type: 'error', code: 'device-not-allowed' }))
    expect(client.signalingStatus).toBe('device-not-allowed')
    expect(close).toHaveBeenCalledOnce()
    expect(channelClose).toHaveBeenCalledOnce()
    expect(client.listPeers()[0]?.connected).toBe(false)
  })

  it('closes managed channels when signaling drops and invalidates in-flight signaling', async () => {
    class FakeWebSocket {
      static OPEN = 1
      onmessage?: (event: MessageEvent) => void
      onclose?: () => void
      onerror?: () => void
      close() {}
    }
    vi.stubGlobal('WebSocket', FakeWebSocket)
    const client = new PeerChatClient({
      signalingUrl: 'wss://example.com/peer-chat', managed: true, iceServers: [{ urls: 'turns:example.com' }],
    })
    const close = vi.fn()
    client['peers'] = [{
      id: 'peer', displayName: '', code: '', publicKey: {}, capability: '', online: true,
      approved: true, remoteApproved: true, connected: true,
    }]
    client['connections'].set('peer', { pc: { close } as unknown as RTCPeerConnection, attempt: '', initiator: '' })
    client['startSocket']()
    const socket = client['socket'] as WebSocket
    const generation = client['signalingGeneration']
    socket.onclose?.(new CloseEvent('close'))
    expect(close).toHaveBeenCalledOnce()
    expect(client.listPeers()[0]?.connected).toBe(false)
    expect(client['signalingGeneration']).toBeGreaterThan(generation)
    await client['handleSocket'](JSON.stringify({ type: 'registered' }), generation)
    expect(client.signalingStatus).toBe('offline')
    if (client['reconnectTimer']) clearTimeout(client['reconnectTimer'])
    vi.unstubAllGlobals()
  })
})
