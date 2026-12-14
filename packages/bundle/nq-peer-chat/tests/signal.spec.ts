import { once } from 'node:events'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { startSignalServer, type SignalServer } from '../src/signal/index.ts'

const origin = 'dsh-app://app'
function identity() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = publicKey.export({ format: 'jwk' })
  const publicJwk = { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }
  const peerId = createHash('sha256').update(JSON.stringify(publicJwk)).digest('hex')
  return { peerId, publicJwk, privateKey }
}
const firstKey = identity()
const secondKey = identity()
const first = firstKey.peerId
const second = secondKey.peerId
function registration(key: ReturnType<typeof identity>, nonce: string) {
  const signature = sign('sha256', Buffer.from(`nousquest-peer-chat-register:${nonce}`), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('hex')
  return { type: 'register', peerId: key.peerId, publicKey: key.publicJwk, signature }
}
let server: SignalServer | undefined
const clients: WebSocket[] = []

async function connect(): Promise<{ socket: WebSocket; nonce: string; next: () => Promise<Record<string, unknown>> }> {
  const socket = new WebSocket(`ws://127.0.0.1:${server!.port}/peer-chat`, { origin })
  clients.push(socket)
  const messages: Record<string, unknown>[] = []
  let wake: (() => void) | undefined
  socket.on('message', (data) => {
    const bytes = Array.isArray(data) ? Buffer.concat(data)
      : data instanceof ArrayBuffer ? Buffer.from(data) : data
    const message: unknown = JSON.parse(bytes.toString('utf8'))
    if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error('Invalid signaling response')
    messages.push(message as Record<string, unknown>)
    wake?.()
  })
  await once(socket, 'open')
  async function next() {
    while (!messages.length) await new Promise<void>((resolve) => { wake = resolve })
    wake = undefined
    return messages.shift()!
  }
  const challenge = await next()
  expect(challenge.type).toBe('challenge')
  if (typeof challenge.nonce !== 'string') throw new Error('Missing nonce')
  return { socket, nonce: challenge.nonce, next }
}

afterEach(async () => {
  for (const client of clients.splice(0)) client.terminate()
  await server?.close()
  server = undefined
})

describe('peer signaling', () => {
  it('routes signals, presence, disconnects and offline errors', async () => {
    server = await startSignalServer({ port: 0, allowedOrigins: [origin] })
    const a = await connect()
    a.socket.send(JSON.stringify(registration(firstKey, a.nonce)))
    expect(await a.next()).toMatchObject({ type: 'registered', code: expect.stringMatching(/^\d{3}-\d{3}-\d{3}$/) })
    a.socket.send(JSON.stringify({ type: 'watch', peers: [second] }))
    expect(await a.next()).toEqual({ type: 'presence', peerId: second, online: false })
    const b = await connect()
    b.socket.send(JSON.stringify(registration(secondKey, b.nonce)))
    expect(await b.next()).toMatchObject({ type: 'registered', code: expect.stringMatching(/^\d{3}-\d{3}-\d{3}$/) })
    expect(await a.next()).toEqual({ type: 'presence', peerId: second, online: true })
    a.socket.send(JSON.stringify({ type: 'signal', to: second, payload: { sdp: 'offer' } }))
    expect(await b.next()).toEqual({ type: 'signal', from: first, payload: { sdp: 'offer' } })
    b.socket.close()
    expect(await a.next()).toEqual({ type: 'presence', peerId: second, online: false })
    a.socket.send(JSON.stringify({ type: 'signal', to: second, payload: null }))
    expect(await a.next()).toEqual({ type: 'error', code: 'peer-offline', peerId: second })
  })

  it('rejects duplicate registration without replacing the existing peer', async () => {
    server = await startSignalServer({ port: 0, allowedOrigins: [origin] })
    const a = await connect()
    const duplicate = await connect()
    a.socket.send(JSON.stringify(registration(firstKey, a.nonce)))
    expect(await a.next()).toMatchObject({ type: 'registered', code: expect.stringMatching(/^\d{3}-\d{3}-\d{3}$/) })
    duplicate.socket.send(JSON.stringify(registration(firstKey, duplicate.nonce)))
    expect(await duplicate.next()).toEqual({ type: 'error', code: 'peer-in-use' })
    duplicate.socket.send(JSON.stringify(registration(secondKey, duplicate.nonce)))
    expect(await duplicate.next()).toMatchObject({ type: 'registered', code: expect.stringMatching(/^\d{3}-\d{3}-\d{3}$/) })
    duplicate.socket.send(JSON.stringify({ type: 'signal', to: first, payload: 1 }))
    expect(await a.next()).toEqual({ type: 'signal', from: second, payload: 1 })
  })

  it('rejects sockets outside allowed ranges even when a forwarded address matches', async () => {
    server = await startSignalServer({ port: 0, allowedOrigins: [origin], allowedNetworks: ['10.10.0.0/16'] })
    const rejected = new WebSocket(`ws://127.0.0.1:${server.port}/peer-chat`, { origin, headers: { 'x-forwarded-for': '10.10.0.1' } })
    clients.push(rejected)
    const errors: unknown[] = await once(rejected, 'error')
    const [error] = errors
    expect(error).toBeInstanceOf(Error)
    if (error instanceof Error) expect(error.message).toContain('403')
  })

  it('admits only enrolled device fingerprints after authentication', async () => {
    server = await startSignalServer({ port: 0, allowedOrigins: [origin], allowedNetworks: ['127.0.0.0/8'], allowedPeerIds: [first] })
    const a = await connect()
    a.socket.send(JSON.stringify(registration(firstKey, a.nonce)))
    expect(await a.next()).toMatchObject({ type: 'registered', code: expect.stringMatching(/^\d{3}-\d{3}-\d{3}$/) })
    const b = await connect()
    b.socket.send(JSON.stringify(registration(secondKey, b.nonce)))
    expect(await b.next()).toEqual({ type: 'error', code: 'device-not-allowed' })
  })

  it('validates protocol messages and rejects untrusted origins', async () => {
    server = await startSignalServer({ port: 0, allowedOrigins: [origin] })
    const client = await connect()
    client.socket.send(JSON.stringify({ type: 'register', peerId: 'bad' }))
    expect(await client.next()).toEqual({ type: 'error', code: 'invalid-register' })
    client.socket.send(JSON.stringify(registration(firstKey, 'wrong nonce')))
    expect(await client.next()).toEqual({ type: 'error', code: 'invalid-register' })
    client.socket.send(JSON.stringify({ ...registration(secondKey, client.nonce), peerId: first }))
    expect(await client.next()).toEqual({ type: 'error', code: 'invalid-register' })
    client.socket.send(JSON.stringify(registration(firstKey, client.nonce)))
    expect(await client.next()).toMatchObject({ type: 'registered', code: expect.stringMatching(/^\d{3}-\d{3}-\d{3}$/) })
    client.socket.send(JSON.stringify({ type: 'watch', peers: Array(129).fill(second) }))
    expect(await client.next()).toEqual({ type: 'error', code: 'invalid-message' })
    const rejected = new WebSocket(`ws://127.0.0.1:${server.port}/peer-chat`, { origin: 'https://evil.example' })
    clients.push(rejected)
    const errors: unknown[] = await once(rejected, 'error')
    const [error] = errors
    expect(error).toBeInstanceOf(Error)
    if (error instanceof Error) expect(error.message).toContain('403')
    await expect(startSignalServer({ port: 0, host: '0.0.0.0', allowedOrigins: [origin] })).rejects.toThrow('specific signaling host')
    await expect(startSignalServer({ port: 0, host: '192.0.2.1', allowedOrigins: [origin] })).rejects.toThrow('TLS')
  })
})
