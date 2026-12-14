import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { LanDiscoveryService, isPrivateLanIp } from '../src/lan-discovery.ts'

const services: LanDiscoveryService[] = []
afterEach(() => {
  for (const service of services.splice(0)) service.dispose()
})

function fakeSseResponse(): { res: ServerResponse; chunks: string[]; close: () => void } {
  const emitter = new EventEmitter()
  const chunks: string[] = []
  const res = Object.assign(emitter, {
    writableEnded: false,
    writeHead() { return res },
    write(chunk: string) { chunks.push(chunk); return true },
    end() { this.writableEnded = true; emitter.emit('close'); return res },
  })
  return { res: res as unknown as ServerResponse, chunks, close: () => emitter.emit('close') }
}

const sampleKey = { kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' }

describe('lan discovery and direct local signaling', () => {
  it('allows private LAN/loopback IPs and rejects public IPs', () => {
    expect(isPrivateLanIp('127.0.0.1')).toBe(true)
    expect(isPrivateLanIp('192.168.1.42')).toBe(true)
    expect(isPrivateLanIp('10.0.0.5')).toBe(true)
    expect(isPrivateLanIp('172.16.0.1')).toBe(true)
    expect(isPrivateLanIp('172.31.255.254')).toBe(true)
    expect(isPrivateLanIp('169.254.10.20')).toBe(true)
    expect(isPrivateLanIp('::ffff:192.168.3.9')).toBe(true)
    expect(isPrivateLanIp('::1')).toBe(true)
    expect(isPrivateLanIp('100.64.0.1')).toBe(true)

    expect(isPrivateLanIp('8.8.8.8')).toBe(false)
    expect(isPrivateLanIp('1.1.1.1')).toBe(false)
    expect(isPrivateLanIp('172.32.0.1')).toBe(false)
    expect(isPrivateLanIp('192.169.1.1')).toBe(false)
    expect(isPrivateLanIp('')).toBe(false)
    expect(isPrivateLanIp('not-an-ip')).toBe(false)
  })

  it('discovers nearby LAN peers from beacons and expires stale peers', async () => {
    const service = new LanDiscoveryService({ disableUdp: true, peerTtlMs: 30 })
    services.push(service)
    await service.start()
    const selfId = 'a'.repeat(64)
    const remoteId = 'b'.repeat(64)
    service.announce(selfId, 'Alice', sampleKey)

    // Self beacon is ignored
    service.handleUdpBeacon(Buffer.from(JSON.stringify({ v: 1, peerId: selfId, displayName: 'Alice', publicKey: sampleKey, port: 41000 })), '192.168.1.10')
    expect(service.listPeers()).toHaveLength(0)

    // Public IP beacon is ignored
    service.handleUdpBeacon(Buffer.from(JSON.stringify({ v: 1, peerId: remoteId, displayName: 'Bob', publicKey: sampleKey, port: 41001 })), '8.8.8.8')
    expect(service.listPeers()).toHaveLength(0)

    // Private LAN beacon is recorded
    service.handleUdpBeacon(Buffer.from(JSON.stringify({ v: 1, peerId: remoteId, displayName: 'Bob', publicKey: sampleKey, port: 41001 })), '192.168.1.25')
    expect(service.listPeers()).toHaveLength(1)
    expect(service.listPeers()[0]).toMatchObject({ peerId: remoteId, displayName: 'Bob', ip: '192.168.1.25', port: 41001 })

    await new Promise(resolve => setTimeout(resolve, 45))
    expect(service.listPeers()).toHaveLength(0)
  })

  it('forwards signed WebRTC signals directly over local HTTP and delivers them via SSE', async () => {
    const alice = new LanDiscoveryService({ disableUdp: true })
    const bob = new LanDiscoveryService({ disableUdp: true })
    services.push(alice, bob)
    await Promise.all([alice.start(), bob.start()])

    const aliceId = 'a'.repeat(64)
    const bobId = 'b'.repeat(64)
    alice.announce(aliceId, 'Alice', sampleKey)
    bob.announce(bobId, 'Bob', sampleKey)

    const sse = fakeSseResponse()
    bob.attachSse(sse.res)
    expect(bob.port).toBeGreaterThan(0)

    await alice.forwardSignal('127.0.0.1', bob.port, { version: 1, kind: 'offer', from: aliceId, to: bobId, sdp: 'v=0' })
    const signalChunk = sse.chunks.find(chunk => chunk.startsWith('event: signal\n'))
    expect(signalChunk).toBeDefined()
    const payload = JSON.parse(signalChunk!.split('data: ')[1]!.trim()) as { from: string; payload: { kind: string; sdp: string } }
    expect(payload.from).toBe(aliceId)
    expect(payload.payload.kind).toBe('offer')
    expect(payload.payload.sdp).toBe('v=0')

    await expect(alice.forwardSignal('8.8.8.8', 8080, { from: aliceId })).rejects.toThrow('private LAN')
  })
})
