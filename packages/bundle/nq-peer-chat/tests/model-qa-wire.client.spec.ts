import { afterEach, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { PeerModelQa } from '../src/client/transport/model-qa.ts'

afterEach(() => vi.unstubAllGlobals())

it('requires recipient acceptance before invoking the model and ignores duplicate requests', async () => {
  let receiveA: (peerId: string, packet: Record<string, unknown>) => void | Promise<void> = () => {}
  let receiveB: (peerId: string, packet: Record<string, unknown>) => void | Promise<void> = () => {}
  const transportA = {
    registerExtension(handler: typeof receiveA) { receiveA = handler; return () => {} },
    sendExtension(_peer: string, packet: Record<string, unknown>) { void receiveB('a', packet) },
    onChange() { return () => {} },
    listPeers() { return [{ id: 'b', connected: true, approved: true, remoteApproved: true }] },
  }
  const transportB = {
    registerExtension(handler: typeof receiveB) { receiveB = handler; return () => {} },
    sendExtension(_peer: string, packet: Record<string, unknown>) { void receiveA('b', packet) },
    onChange() { return () => {} },
    listPeers() { return [{ id: 'a', connected: true, approved: true, remoteApproved: true }] },
  }
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ answer: 'result' }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  const a = new PeerModelQa(transportA, () => {})
  const b = new PeerModelQa(transportB, () => {})
  try {
    const id = a.request('b', 'question')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(b.requests).toMatchObject([{ id, peerId: 'a', status: 'pending' }])
    await receiveB('a', { type: 'extension:model-request', id, question: 'question' })
    expect(b.requests).toHaveLength(1)
    await b.accept(id, 'provider', 'model')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(a.requests).toMatchObject([{ id, status: 'completed', answer: 'result', modelName: 'model' }])
    await receiveA('other', { type: 'extension:model-answer', id, answer: 'forged' })
    expect(a.requests[0]?.answer).toBe('result')
  } finally { a.close(); b.close() }
})

it('cancels local work on peer loss and suppresses a late answer', async () => {
  let receive: (peerId: string, packet: Record<string, unknown>) => void | Promise<void> = () => {}
  let changed = () => {}
  let connected = true
  let finish: (response: Response) => void = () => {}
  const sent: Record<string, unknown>[] = []
  const fetchMock = vi.fn((path: string) => path.endsWith('/ask')
    ? new Promise<Response>((resolve) => { finish = resolve })
    : Promise.resolve(new Response('{}')))
  vi.stubGlobal('fetch', fetchMock)
  const transport = {
    registerExtension(handler: typeof receive) { receive = handler; return () => {} },
    sendExtension(_peer: string, packet: Record<string, unknown>) { sent.push(packet) },
    onChange(handler: () => void) { changed = handler; return () => {} },
    listPeers() { return [{ id: 'a', connected, approved: true, remoteApproved: connected }] },
  }
  const qa = new PeerModelQa(transport, () => {})
  try {
    const id = randomUUID()
    await receive('a', { type: 'extension:model-request', id, question: 'question' })
    const pending = qa.accept(id, 'provider', 'model')
    connected = false
    changed()
    expect(qa.requests[0]).toMatchObject({ status: 'failed', error: 'peer-disconnected' })
    expect(fetchMock).toHaveBeenCalledWith('/nq-peer-chat/cancel', expect.anything())
    finish(new Response(JSON.stringify({ answer: 'late' })))
    await pending
    expect(sent.map(item => item.type)).toEqual(['extension:model-running'])
  } finally { qa.close() }
})
