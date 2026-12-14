import { generateKeyPairSync, createHash, sign } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { LanDiscoveryService, encodeLanDirectCode, parseLanDirectCode } from '../src/lan-discovery.ts'
import { startSignalServer } from '../src/signal/index.ts'

const disposables: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const fn of disposables.splice(0)) await fn()
})

function makeIdentity() {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = pair.publicKey.export({ format: 'jwk' }) as Record<string, string>
  const publicKey = { crv: jwk.crv!, kty: jwk.kty!, x: jwk.x!, y: jwk.y! }
  const peerId = createHash('sha256').update(JSON.stringify(publicKey)).digest('hex')
  return { peerId, publicKey, privateKey: pair.privateKey }
}

describe('ToDesk-style 1-code connect (LAN short code & 9-digit signaling code)', () => {
  it('round-trips IPv4:port via NQ-XXXXX-XXXXX short code and accepts raw IP:port', () => {
    const code = encodeLanDirectCode('10.20.3.45', 51234)
    expect(code).toMatch(/^NQ-[0-9A-Z]{5}-[0-9A-Z]{5}$/u)
    expect(parseLanDirectCode(code)).toEqual({ ip: '10.20.3.45', port: 51234 })
    expect(parseLanDirectCode(code.toLowerCase())).toEqual({ ip: '10.20.3.45', port: 51234 })
    expect(parseLanDirectCode('192.168.1.88:49001')).toEqual({ ip: '192.168.1.88', port: 49001 })
    expect(parseLanDirectCode('8.8.8.8:8080')).toBeNull()
  })

  it('probes another peer directly across subnets via /lan-hello without UDP broadcast', async () => {
    const alice = new LanDiscoveryService({ disableUdp: true })
    const bob = new LanDiscoveryService({ disableUdp: true })
    disposables.push(() => alice.dispose(), () => bob.dispose())
    await alice.start()
    await bob.start()
    const idA = makeIdentity()
    const idB = makeIdentity()
    alice.announce(idA.peerId, 'Alice Cloud', idA.publicKey)
    bob.announce(idB.peerId, 'Bob Laptop', idB.publicKey)

    const codeForBob = encodeLanDirectCode('127.0.0.1', bob.port)
    const decoded = parseLanDirectCode(codeForBob)!
    const peer = await alice.probePeer(decoded.ip, decoded.port)
    expect(peer.peerId).toBe(idB.peerId)
    expect(peer.displayName).toBe('Bob Laptop')
    expect(peer.port).toBe(bob.port)
    expect(alice.listPeers().some(p => p.peerId === idB.peerId)).toBe(true)
  })

  it('allocates a 9-digit code on signaling register and resolves peers via lookup', async () => {
    const server = await startSignalServer({
      host: '127.0.0.1',
      port: 0,
      allowedOrigins: ['http://localhost:3899'],
    })
    disposables.push(() => server.close())

    const connectClient = async (name: string) => {
      const id = makeIdentity()
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/peer-chat`, {
        origin: 'http://localhost:3899',
      })
      disposables.push(() => ws.close())
      const nextMsg = () => new Promise<Record<string, unknown>>((resolve) => {
        ws.once('message', (raw) => { resolve(JSON.parse(String(raw)) as Record<string, unknown>) })
      })
      const challenge = await nextMsg()
      const sig = sign('sha256', Buffer.from(`nousquest-peer-chat-register:${String(challenge.nonce)}`), {
        key: id.privateKey,
        dsaEncoding: 'ieee-p1363',
      }).toString('hex')
      ws.send(JSON.stringify({ type: 'register', peerId: id.peerId, displayName: name, publicKey: id.publicKey, signature: sig }))
      const reg = await nextMsg()
      return { id, ws, code: String(reg.code), nextMsg }
    }

    const alice = await connectClient('Alice')
    const bob = await connectClient('Bob')
    expect(bob.code).toMatch(/^\d{3}-\d{3}-\d{3}$/u)

    alice.ws.send(JSON.stringify({ type: 'lookup', code: bob.code }))
    const found = await alice.nextMsg()
    expect(found).toMatchObject({
      type: 'lookup-result',
      code: bob.code,
      peerId: bob.id.peerId,
      displayName: 'Bob',
    })

    alice.ws.send(JSON.stringify({ type: 'lookup', code: '000-000-000' }))
    const missing = await alice.nextMsg()
    expect(missing).toMatchObject({ type: 'error', code: 'code-not-found' })
  })
})
