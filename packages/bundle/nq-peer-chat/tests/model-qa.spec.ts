import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { registerModelQa } from '../src/model-qa.ts'

it('requires an owner, enforces provider policy, and deduplicates approved isolated calls', async () => {
  const ctx = new Context()
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void | Promise<void>>()
  let principal = 'owner'
  let selection: { provider: string; model: string } | undefined
  let wait: Promise<void> | undefined
  const stream = vi.fn(async function* (_options: object) {
    await wait
    yield { type: 'text-delta', index: 0, text: 'answer' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const disposers = [
    ctx.reflect.provide('webServer', { register: (route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => void }) => { routes.set(route.path, route.handler); return () => routes.delete(route.path) } }),
    ctx.reflect.provide('connection', { admit: () => ({ peer: { principal: { kind: principal } } }) }),
    ctx.reflect.provide('llm', { listProviders: () => [{ id: 'allowed' }, { id: 'other' }], listModels: async () => [{ id: 'model' }], stream }),
    ctx.reflect.provide('agentDefaultModel', { defaultSelection: () => selection }),
  ]
  registerModelQa(ctx, { managed: false, modelProviders: ['allowed'] })
  const server = createServer((req, res) => { void routes.get(req.url ?? '')?.(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const base = 'http://127.0.0.1:' + String(address.port)
  const requestId = randomUUID()
  const ask = { requestId, provider: 'allowed', model: 'model', question: 'hello' }
  const post = (path: string, body: object) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  try {
    principal = 'guest'
    expect((await fetch(base + '/nq-peer-chat/models')).status).toBe(403)
    principal = 'owner'
    expect(await (await fetch(base + '/nq-peer-chat/models')).json()).toEqual({ models: [{ provider: 'allowed', model: 'model' }], defaultSelection: null })
    selection = { provider: 'allowed', model: 'model' }
    expect(await (await fetch(base + '/nq-peer-chat/models')).json()).toEqual({ models: [{ provider: 'allowed', model: 'model' }], defaultSelection: { provider: 'allowed', model: 'model' } })
    expect((await post('/nq-peer-chat/ask', { ...ask, requestId: randomUUID(), provider: 'other' })).status).toBe(403)
    expect(await (await post('/nq-peer-chat/ask', ask)).json()).toEqual({ answer: 'answer' })
    expect(await (await post('/nq-peer-chat/ask', ask)).json()).toEqual({ answer: 'answer' })
    expect((await post('/nq-peer-chat/ask', { ...ask, question: 'changed' })).status).toBe(409)
    expect(stream).toHaveBeenCalledTimes(1)
    expect(stream.mock.calls[0]?.[0]).toMatchObject({ provider: 'allowed', model: 'model', messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }] })
    expect(stream.mock.calls[0]?.[0]).not.toHaveProperty('tools')
    const cancelledId = randomUUID()
    await post('/nq-peer-chat/cancel', { requestId: cancelledId })
    expect((await post('/nq-peer-chat/ask', { ...ask, requestId: cancelledId })).status).toBe(409)
    let release = () => {}
    wait = new Promise<void>((resolve) => { release = resolve })
    const pendingId = randomUUID()
    const pending = post('/nq-peer-chat/ask', { ...ask, requestId: pendingId })
    await vi.waitFor(() =>{  expect(stream).toHaveBeenCalledTimes(2) })
    await post('/nq-peer-chat/cancel', { requestId: pendingId })
    expect((await pending).status).toBe(409)
    expect((await post('/nq-peer-chat/ask', { ...ask, requestId: randomUUID() })).status).toBe(429)
    release()
  } finally {
    await new Promise<void>(resolve => server.close(() =>{  resolve() }))
    await ctx.fiber.dispose()
    for (const dispose of disposers.reverse()) await dispose()
  }
})
