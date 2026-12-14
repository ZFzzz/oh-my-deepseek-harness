import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { PeerAgentBridge } from '../src/agent-bridge.ts'

const bridges: PeerAgentBridge[] = []
afterEach(() => {
  for (const b of bridges.splice(0)) b.dispose()
})

function fakeSse() {
  const emitter = new EventEmitter()
  const chunks: string[] = []
  const res = Object.assign(emitter, {
    writableEnded: false,
    writeHead() { return res },
    write(chunk: string) { chunks.push(chunk); return true },
    end() { this.writableEnded = true; emitter.emit('close'); return res },
  })
  return { res: res as unknown as ServerResponse, chunks }
}

describe('PeerAgentBridge (Agent-to-Agent tool bridge)', () => {
  it('lists synced peers, dispatches A2A remote calls via SSE, and resolves on callback', async () => {
    const bridge = new PeerAgentBridge()
    bridges.push(bridge)
    const bobId = 'b'.repeat(64)
    bridge.updatePeers([{
      peerId: bobId,
      displayName: '张三',
      connected: true,
      approved: true,
      remoteApproved: true,
      allowChatModels: true,
      allowRemoteAgent: true,
      models: [{ provider: 'deepseek', model: 'deepseek-chat' }],
    }])
    expect(bridge.findPeer('张三')?.peerId).toBe(bobId)

    const sse = fakeSse()
    bridge.attachSse(sse.res)
    expect(bridge.hasClient()).toBe(true)

    const pending = bridge.invokeRemote(bobId, '检查测试环境日志', 'agent')
    const callChunk = sse.chunks.find(c => c.startsWith('event: call\n'))
    expect(callChunk).toBeDefined()
    const payload = JSON.parse(callChunk!.split('data: ')[1]!.trim()) as { callId: string; peerId: string; task: string; mode: string }
    expect(payload.peerId).toBe(bobId)
    expect(payload.task).toBe('检查测试环境日志')
    expect(payload.mode).toBe('agent')

    bridge.completeCall({
      callId: payload.callId,
      ok: true,
      text: '已检查，最近 1 小时无 500 报错。',
      steps: ['调用工具: bash'],
      mode: 'agent',
    })

    const result = await pending
    expect(result.ok).toBe(true)
    expect(result.text).toBe('已检查，最近 1 小时无 500 报错。')
    expect(result.steps).toEqual(['调用工具: bash'])
  })

  it('returns clear error when Peer Chat browser bridge is not attached', async () => {
    const bridge = new PeerAgentBridge()
    bridges.push(bridge)
    const result = await bridge.invokeRemote('a'.repeat(64), 'hi', 'agent')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Peer Chat')
  })
})
