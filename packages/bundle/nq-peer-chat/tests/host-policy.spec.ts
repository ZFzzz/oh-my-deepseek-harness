import { describe, expect, it } from 'vitest'
import { parseChatPolicy } from '../src/host-policy.ts'

describe('peer chat deployment policy', () => {
  const signalingUrl = 'wss://signal.internal.test/peer-chat'
  const iceServers = [{ urls: 'turns:turn.internal.test:5349?transport=tcp', username: 'alice', credential: 'test' }]

  it('accepts a fixed WSS endpoint and authenticated TURN deployment', () => {
    expect(parseChatPolicy({ managed: true, signalingUrl, iceServers })).toEqual({ managed: true, signalingUrl, iceServers })
  })

  it('rejects partial managed settings without falling back to general mode', () => {
    expect(parseChatPolicy({ managed: true, signalingUrl })).toBeNull()
    expect(parseChatPolicy({ managed: true, signalingUrl, iceServers: [{ urls: 'stun:public.test' }] })).toBeNull()
    expect(parseChatPolicy({ managed: true, signalingUrl, iceServers: [{ urls: 'turns:turn.internal.test' }] })).toBeNull()
    expect(parseChatPolicy({ managed: true, signalingUrl: 'ws://127.0.0.1:8783/peer-chat', iceServers })).toBeNull()
  })

  it('accepts plaintext signaling only for loopback development', () => {
    expect(parseChatPolicy({ managed: false, signalingUrl: 'ws://127.0.0.1:8783/peer-chat' })).not.toBeNull()
    expect(parseChatPolicy({ managed: false, signalingUrl: 'ws://10.0.0.2:8783/peer-chat' })).toBeNull()
    expect(parseChatPolicy({ managed: false, signalingUrl: signalingUrl + '?access=secret' })).toBeNull()
  })
})
