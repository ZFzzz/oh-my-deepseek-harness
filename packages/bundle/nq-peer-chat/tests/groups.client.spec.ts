import { describe, expect, it, vi } from 'vitest'
import { PeerChatClient, fingerprint } from '../src/client/transport/index.ts'
import { PeerGroupManager } from '../src/client/transport/groups.ts'

async function makeNode(displayName: string) {
  const client = new PeerChatClient({ displayName })
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
  const peerId = await fingerprint(publicKey)
  client['currentIdentity'] = { privateKey: keys.privateKey, publicKey, peerId }
  const records = new Map<string, unknown>()
  vi.spyOn(client['store'], 'put').mockImplementation(async (...args: unknown[]) => {
    const [key, value] = args
    if (typeof key !== 'string') throw new TypeError('key must be a string')
    records.set(key, value)
  })
  vi.spyOn(client['store'], 'get').mockImplementation(async <T>(...args: unknown[]) => {
    const [key] = args
    if (typeof key !== 'string') throw new TypeError('key must be a string')
    return records.get(key) as T | undefined
  })
  const manager = new PeerGroupManager(client, () => {})
  await manager.init()
  return { client, manager, peerId, publicKey, displayName }
}

function connectPair(a: Awaited<ReturnType<typeof makeNode>>, b: Awaited<ReturnType<typeof makeNode>>) {
  const sendTo = (target: Awaited<ReturnType<typeof makeNode>>, fromId: string) => (data: string | ArrayBuffer | Uint8Array) => {
    if (typeof data === 'string') {
      void target.client['handleData'](fromId, data)
    } else if (data instanceof Uint8Array) {
      const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
      void target.client['handleChunk'](fromId, copy)
    } else {
      void target.client['handleChunk'](fromId, data)
    }
  }
  const addPeer = (owner: Awaited<ReturnType<typeof makeNode>>, remote: Awaited<ReturnType<typeof makeNode>>) => {
    owner.client['peers'].push({
      id: remote.peerId,
      displayName: remote.displayName,
      code: 'AAAA-BBBB-CCCC',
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
  addPeer(a, b)
  addPeer(b, a)
}

async function flush() {
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 15))
}

describe('peer chat dual-mode transport and decentralized groups', () => {
  it('allows creating a PeerChatClient without a signaling URL for LAN / serverless mode', () => {
    const client = new PeerChatClient({ displayName: 'LocalNode' })
    expect(client.hasSignalingServer).toBe(false)
    expect(client.signalingStatus).toBe('offline')
  })

  it('creates a group, gossips signed messages across partial mesh A-B-C, and rejects forged messages', async () => {
    const alice = await makeNode('Alice')
    const bob = await makeNode('Bob')
    const carol = await makeNode('Carol')

    // Partial mesh: Alice <-> Bob <-> Carol (Alice is NOT directly connected to Carol)
    connectPair(alice, bob)
    connectPair(bob, carol)

    const group = await bob.manager.createGroup('研发讨论组', [alice.peerId, carol.peerId])
    await flush()

    expect(alice.manager.listGroups().map(g => g.name)).toEqual(['研发讨论组'])
    expect(carol.manager.listGroups().map(g => g.name)).toEqual(['研发讨论组'])

    // Alice sends a message -> reaches Bob -> Gossip relays to Carol!
    const sent = await alice.manager.sendGroupText(group.id, '大家好，测试去中心化群聊！')
    await flush()

    expect(bob.manager.listMessages(group.id).map(m => m.text)).toEqual(['大家好，测试去中心化群聊！'])
    expect(carol.manager.listMessages(group.id).map(m => m.text)).toEqual(['大家好，测试去中心化群聊！'])

    // Tampered signature must be rejected by Carol
    await carol.manager['handlePacket'](bob.peerId, {
      type: 'extension:group:msg',
      message: { ...sent, id: 'f'.repeat(64), text: '篡改消息' },
      ttl: 1,
    })
    expect(carol.manager.listMessages(group.id)).toHaveLength(1)
  })

  it('syncs missed group messages when a peer comes online and pulls group attachments P2P', async () => {
    const alice = await makeNode('Alice')
    const bob = await makeNode('Bob')
    connectPair(alice, bob)

    const group = await alice.manager.createGroup('文件传输群', [bob.peerId])
    await flush()

    // Alice sends a file in the group
    const file = new File(['hello-group-file-content'], 'spec.txt', { type: 'text/plain' })
    const fileMsg = await alice.manager.sendGroupAttachment(group.id, file)
    await flush()

    const bobMessages = bob.manager.listMessages(group.id)
    expect(bobMessages).toHaveLength(1)
    expect(bobMessages[0]?.attachment?.name).toBe('spec.txt')
    expect(bobMessages[0]?.attachment?.localReady).toBe(false)

    // Bob pulls the file P2P from Alice
    await bob.manager.requestGroupAttachment(group.id, fileMsg.id)
    await flush()

    const updated = bob.manager.listMessages(group.id)[0]
    expect(updated?.attachment?.localReady).toBe(true)
    const blob = await bob.manager.getGroupAttachment(updated!.attachment!.id)
    expect(await blob.text()).toBe('hello-group-file-content')
  })
})
