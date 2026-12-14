/** Chrome connector request admission and restart recovery over the local HTTP bridge. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { startChromeBridge } from '../src/chrome-bridge.ts'

it('recovers an acknowledged reply after restart without replaying its draft', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-chrome-bridge-'))
  const sessionId = randomUUID()
  const send = vi.fn<typeof fetch>(async (url, init) => {
    const { rpcId, payload } = JSON.parse(String(init?.body)) as {
      rpcId: string
      payload: { args: { request: { content?: { type: string }[]; requestId: string } } }
    }
    const request = payload.args.request
    if (String(url).endsWith('/session/events')) {
      const before = 'beforeSeq' in request
      const events = before ? [
        { type: 'user/message', seq: 1, data: { source: { rpcId: requestId } } },
        { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: 'Recovered' }] } } },
      ] : [{ type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } }]
      return Response.json({ type: 'server-response', rpcId, result: { ok: true, value: {
        records: events.map(event => ({ event })), hasMore: !before,
      } } })
    }
    if (request.content?.[0]?.type === 'text' && request.content.some(part => part.type === 'image') && rejectImage) {
      return Response.json({ type: 'server-response', rpcId, result: { ok: false, error: { code: 'session/attachment-invalid', details: { reason: 'MODEL_DOES_NOT_SUPPORT_IMAGES' } } } })
    }
    return Response.json({ type: 'server-response', rpcId, result: {
      ok: true, value: String(url).endsWith('/session/create') ? { sessionId, agentPreset: 'nq-chrome' } : { accepted: true },
    } })
  })
  let rejectImage = false
  const requestId = randomUUID()
  const source = JSON.stringify({ nodes: { '1:2': { document: { type: 'FRAME' } } } })
  const fetchFigma = vi.fn<typeof fetch>().mockResolvedValue(new Response(source))
  const options = {
    directory, host: () => ({ url: 'http://127.0.0.1:1/', cookie: 'test' }), send, fetchFigma, figmaToken: 'fixture',
    chooseDirectory: async () => undefined, chooseSource: async () => undefined,
    extensionVersion: () => '2.1.5',
  }
  let stop: Awaited<ReturnType<typeof startChromeBridge>>
  async function shutdown() {
    await stop?.()
    stop = undefined
  }
  async function connector() {
    stop = await startChromeBridge(options)
    const { port, token } = JSON.parse(await readFile(join(directory, 'desktop.json'), 'utf8')) as { port: number; token: string }
    return async (body: object) => {
      const response = await fetch(`http://127.0.0.1:${port}/chrome`, {
        method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body),
      })
      return await response.json() as { ok: boolean; value?: { bridgeId?: string } }
    }
  }
  try {
    await writeFile(join(directory, 'enabled'), '')
    const first = await connector()
    const status = await first({ op: 'status' })
    expect(status).toMatchObject({ ok: true, value: { ready: true, bridgeId: expect.any(String), extensionVersion: '2.1.5' } })
    const draft = {
      op: 'prompt', bridgeId: status.value?.bridgeId, chat: randomUUID(), request: requestId, question: 'Hello',
      evidence: '[Performance report]\nTTFB 37 ms\n\n[Page structure]\n<h1> Example',
    }
    send.mockRejectedValueOnce(new TypeError('interrupted session creation response'))
    expect(await first(draft)).toEqual({ ok: false, error: 'host-transport-unavailable' })
    expect(await first(draft)).toEqual({ ok: true, value: { sessionId } })
    expect(await first(draft)).toEqual({ ok: true, value: { sessionId } })
    const payload = (index: number) => JSON.parse(String(send.mock.calls[index]?.[1]?.body)).payload.args.request
    expect(payload(0)).toEqual(payload(1))
    expect(payload(2)).toMatchObject({ sessionId, requestId: draft.request, content: [
      { type: 'text', text: expect.stringContaining(JSON.stringify(draft.evidence)) },
    ] })
    expect(send).toHaveBeenCalledTimes(3)

    await shutdown()
    const second = await connector()
    expect(await second(draft)).toEqual({ ok: false, error: 'conversation-expired' })
    expect(await second({ op: 'resume', chat: randomUUID(), sessionId })).toEqual({ ok: false, error: 'conversation-expired' })
    expect(await second({ op: 'resume', chat: draft.chat, sessionId })).toEqual({ ok: true, value: { sessionId } })
    const poll = { op: 'poll', chat: draft.chat, request: draft.request }
    const recovered = { ok: true, value: { sessionId, text: 'Recovered', kind: 'completed', done: true } }
    expect(await second(poll)).toEqual(recovered)
    expect(await second(poll)).toEqual(recovered)
    expect(payload(4)).toMatchObject({ beforeSeq: 3 })
    expect(send).toHaveBeenCalledTimes(5)

    const updated = await second({ op: 'status' })
    expect(updated).toMatchObject({ value: { promptImages: true } })
    expect(await second({ op: 'figma-design', file: '../bad', node: '1:2' })).toEqual({ ok: false, error: 'invalid-request' })
    expect(fetchFigma).not.toHaveBeenCalled()
    expect(await second({ op: 'figma-design', file: 'FileKey', node: '1:2' })).toEqual({ ok: true, value: { source } })
    const image = { mediaType: 'image/png', data: 'iVBORw0KGgo=' }
    const imageDraft = { ...draft, request: randomUUID(), bridgeId: updated.value?.bridgeId, image, evidence: '' }
    expect(await second({ ...imageDraft, image: { ...image, data: 'data:image/png;base64,iVBORw0KGgo=' } })).toEqual({ ok: false, error: 'invalid-request' })
    expect(await second({ ...imageDraft, image: { ...image, data: 'A'.repeat(512 * 1024 + 4) } })).toEqual({ ok: false, error: 'invalid-request' })
    expect(send).toHaveBeenCalledTimes(5)
    rejectImage = true
    expect(await second(imageDraft)).toEqual({ ok: false, error: 'design-image-model' })
    expect(payload(5)).toMatchObject({ content: [{ type: 'text', text: 'Hello' }, { type: 'image', ...image }] })
    rejectImage = false
    expect(await second({ ...imageDraft, request: randomUUID(), image: undefined, design: source }))
      .toEqual({ ok: true, value: { sessionId } })
    expect(payload(6)).toMatchObject({ content: [{ type: 'text', text: 'Hello' }, { type: 'text', text: expect.stringContaining(source) }] })
    const unknown = { ...draft, bridgeId: updated.value?.bridgeId, request: randomUUID() }
    // Use an empty history for the acknowledgement that never returned.
    const noHistory = (rpcId: string) => Response.json({ type: 'server-response', rpcId, result: { ok: true, value: { records: [], hasMore: false } } })
    send.mockImplementationOnce(async (_url, init) => {
      const { rpcId } = JSON.parse(String(init?.body)) as { rpcId: string }
      return Response.json({ type: 'server-response', rpcId, result: { ok: true, value: { records: [
        { event: { type: 'user/message', seq: 4, data: { source: { rpcId: payload(6).requestId } } } },
        { event: { type: 'turn/end', seq: 5, data: { reason: { kind: 'completed' } } } },
      ], hasMore: false } } })
    })
    send.mockRejectedValueOnce(new TypeError('interrupted prompt'))
    expect(await second(unknown)).toEqual({ ok: false, error: 'host-transport-unavailable' })
    send.mockImplementationOnce(async (_url, init) => noHistory((JSON.parse(String(init?.body)) as { rpcId: string }).rpcId))
    expect(await second(unknown)).toEqual({ ok: false, error: 'turn-outcome-unknown' })
    expect(String(send.mock.calls.at(-1)?.[0])).toMatch(/session\/events$/)

    await shutdown()
    const restarted = await connector()
    const lostAcknowledgement = { op: 'poll', chat: draft.chat, request: unknown.request }
    const history = (rpcId: string, events: object[], hasMore: boolean) => Response.json({
      type: 'server-response', rpcId, result: { ok: true, value: { records: events.map(event => ({ event })), hasMore } },
    })
    const rpc = (init: RequestInit | undefined) => (JSON.parse(String(init?.body)) as { rpcId: string }).rpcId
    send.mockImplementationOnce(async (_url, init) => history(rpc(init), [
      { type: 'user/message', seq: 6, data: { source: { rpcId: unknown.request } } },
      { type: 'turn/end', seq: 7, data: { reason: { kind: 'interrupted' } } },
    ], false))
    expect(await restarted(lostAcknowledgement)).toEqual({
      ok: true, value: { sessionId, done: true, text: '', kind: 'interrupted' },
    })

    const next = { ...draft, bridgeId: (await restarted({ op: 'status' })).value?.bridgeId, request: randomUUID() }
    expect(await restarted(next)).toEqual({ ok: true, value: { sessionId } })
    send.mockImplementationOnce(async (_url, init) => history(rpc(init), [{ type: 'turn/end', seq: 7 }], true))
    send.mockImplementationOnce(async (_url, init) => history(rpc(init), [{ type: 'turn/start', seq: 6 }], false))
    expect(await restarted({ ...lostAcknowledgement, request: next.request })).toEqual({
      ok: true, value: { sessionId, done: false, text: '' },
    })
  } finally {
    await shutdown()
    await rm(directory, { recursive: true, force: true })
  }
})
