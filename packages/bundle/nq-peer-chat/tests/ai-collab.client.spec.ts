import { describe, expect, it, vi } from 'vitest'
import { PeerChatClient, fingerprint } from '../src/client/transport/index.ts'
import { PeerAiCollabManager } from '../src/client/transport/ai-collab.ts'

async function makeNode(displayName: string) {
  const client = new PeerChatClient({ displayName })
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
  const peerId = await fingerprint(publicKey)
  client['currentIdentity'] = { privateKey: keys.privateKey, publicKey, peerId }
  const records = new Map<string, unknown>()
  vi.spyOn(client['store'], 'put').mockImplementation(async (...args: unknown[]) => { records.set(String(args[0]), args[1]) })
  vi.spyOn(client['store'], 'get').mockImplementation(async <T>(...args: unknown[]) => records.get(String(args[0])) as T | undefined)
  const ai = new PeerAiCollabManager(client, () => {})
  return { client, ai, peerId, publicKey, displayName }
}

function wirePair(a: Awaited<ReturnType<typeof makeNode>>, b: Awaited<ReturnType<typeof makeNode>>) {
  const sendTo = (target: Awaited<ReturnType<typeof makeNode>>, fromId: string) => (data: string | ArrayBuffer | Uint8Array) => {
    if (typeof data === 'string') void target.client['handleData'](fromId, data)
  }
  const add = (owner: Awaited<ReturnType<typeof makeNode>>, remote: Awaited<ReturnType<typeof makeNode>>) => {
    owner.client['peers'].push({
      id: remote.peerId,
      displayName: remote.displayName,
      code: '1111-2222-3333',
      approved: true,
      remoteApproved: true,
      online: true,
      connected: true,
      publicKey: remote.publicKey,
      capability: 'c'.repeat(64),
    })
    owner.client['connections'].set(remote.peerId, {
      pc: {} as unknown as RTCPeerConnection,
      attempt: '',
      initiator: '',
      channel: { readyState: 'open', send: sendTo(remote, owner.peerId) } as unknown as RTCDataChannel,
    })
  }
  add(a, b)
  add(b, a)
}

async function flush() {
  for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 15))
}

describe('PeerAiCollabManager (dual-side LLM chat & remote Agent A2A)', () => {
  it('exchanges AI capabilities and gates remote Agent calls behind approval unless trusted', async () => {
    const alice = await makeNode('Alice')
    const bob = await makeNode('Bob')
    wirePair(alice, bob)

    bob.ai.setLocalModels([{ provider: 'deepseek', model: 'deepseek-chat' }])
    await flush()

    expect(alice.ai.getPeerCapabilities()[bob.peerId]?.allowRemoteAgent).toBe(true)
    expect(alice.ai.getPeerCapabilities()[bob.peerId]?.models).toEqual([{ provider: 'deepseek', model: 'deepseek-chat' }])

    // Alice invokes Bob's Agent (untrusted -> Bob gets pending-approval card)
    const a2aResult = Promise.withResolvers<{ ok: boolean; error?: string }>()
    const reqId = await alice.ai.invokeRemotePeer({
      peerId: bob.peerId,
      scope: 'peer',
      targetId: bob.peerId,
      mode: 'agent',
      prompt: '检查你机器上的日志',
      a2aCallId: 'call-1',
      onA2aDone: res => a2aResult.resolve(res),
    })
    await flush()

    const bobIncoming = bob.ai.listEntries('peer', alice.peerId)
    expect(bobIncoming).toHaveLength(1)
    expect(bobIncoming[0]?.id).toBe(reqId)
    expect(bobIncoming[0]?.status).toBe('pending-approval')

    // Bob declines -> Alice's A2A callback resolves with ok: false
    bob.ai.declineIncoming(reqId)
    await flush()
    const settled = await a2aResult.promise
    expect(settled.ok).toBe(false)
    expect(alice.ai.listEntries('peer', bob.peerId)[0]?.status).toBe('declined')
  })
})
