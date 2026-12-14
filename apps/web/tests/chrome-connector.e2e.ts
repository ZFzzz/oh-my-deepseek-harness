/** Verify Chrome evidence through the authenticated desktop bridge and shipped session APIs. */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { startChromeBridge } from '../../desktop/src/chrome-bridge.ts'
import { launchWebScaffold, readPersistedEvents } from './scaffold.ts'

const PROVIDER = 'chrome-test'
const MODEL = 'chrome-replay'

class ChromeReplay extends LlmAdapter {
  readonly options: GenerateOptions[] = []
  override async listModels() { return [{ provider: PROVIDER, id: MODEL, name: MODEL }] }
  override async resolveModel(): Promise<LlmResolvedModelInfo> {
    return { provider: PROVIDER, id: MODEL, name: MODEL, context: { contextWindow: 32768 } }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.options.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: '查到了保存请求返回 500。' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '查到了保存请求返回 500。' } }
    yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 9 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('creates one desktop conversation on send and includes its Chrome evidence in a desktop follow-up', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nousquest-chrome-test-'))
  const repo = join(directory, 'repo')
  const scaffold = await launchWebScaffold({
    profile: { packages: [], hmr: false, bundles: ['@deepseek-ai/dsh-nq-web'] },
  }).catch(async (error: unknown) => {
    await rm(directory, { recursive: true, force: true })
    throw error
  })
  let stop: (() => Promise<void>) | undefined
  try {
    const adapter = new ChromeReplay()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], adapter))
    await scaffold.ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 'unrelated', pinned: true,
      layer: 'long', title: 'Desktop-only memory fixture', content: 'Private reminder for a different workflow.',
    })
    await mkdir(join(repo, '.git'), { recursive: true })
    await mkdir(join(repo, 'src'))
    await writeFile(join(repo, 'src', 'save.ts'), 'export const save = () => fetch("/save");\n')
    await writeFile(join(directory, 'enabled'), '')
    await writeFile(join(directory, 'external.ts'), 'must never escape the chosen repository')
    await symlink(join(directory, 'external.ts'), join(repo, 'src', 'escape.ts'))
    let file = join(repo, 'src', 'escape.ts')
    stop = await startChromeBridge({ directory, host: () => ({ url: scaffold.baseUrl, cookie: 'fixture' }),
      chooseDirectory: async () => repo, chooseSource: async () => file,
      send: async (request, init) => {
        const url = new URL(String(request))
        return scaffold.hostFetch(url.pathname, { ...init, headers: { 'content-type': 'application/json' } })
      },
    })
    const endpoint = JSON.parse(await readFile(join(directory, 'desktop.json'), 'utf8')) as { port: number; token: string }
    const send = async (data: object, extras: Record<string, string> = {}) => {
      const response = await fetch(`http://127.0.0.1:${endpoint.port}/chrome`, {
        method: 'POST', headers: { authorization: `Bearer ${endpoint.token}`, ...extras }, body: JSON.stringify(data),
      })
      return response.json()
    }
    const chat = randomUUID()
    expect(await send({ op: 'status' }, { origin: 'https://unrelated.example' })).toMatchObject({ ok: false, error: 'invalid-connector' })
    expect(await send({ op: 'status' }, { authorization: 'Bearer invalid' })).toMatchObject({ ok: false, error: 'invalid-connector' })
    const status = await send({ op: 'status' })
    expect(status).toMatchObject({ ok: true, value: { ready: true, bridgeId: expect.any(String) } })
    expect(scaffold.ctx.sessions.list()).toHaveLength(0)
    expect(await send({ op: 'source', chat, line: 1 })).toMatchObject({ ok: false, error: 'no-repository' })
    expect(await send({ op: 'repository', chat, path: '/tmp' })).toMatchObject({ ok: false, error: 'invalid-request' })
    expect(await send({ op: 'repository', chat })).toEqual({ ok: true, value: { name: 'repo' } })
    expect(await send({ op: 'source', chat, line: 1 })).toMatchObject({ ok: false, error: 'source-outside-repository' })
    file = join(repo, 'src', 'save.ts')
    expect(await send({ op: 'source', chat, line: 1, hint: '/app/src/save.ts' })).toMatchObject({ ok: true, value: { path: 'src/save.ts', candidate: true } })
    expect(scaffold.ctx.sessions.list()).toHaveLength(0)

    // Set the normal model selection at Host boot for the newly created Chrome session.
    const dispose = scaffold.ctx.on('agent/created', ({ agent }) => { agent.model.select({ provider: PROVIDER, model: MODEL }) })
    const request = randomUUID()
    const evidence = '[Performance report]\nTTFB 37 ms\n\n[Page structure]\n<h1> Example\n\nPOST /save → 500'
    const prompt = { op: 'prompt', bridgeId: status.value.bridgeId, chat, request, question: '为什么保存失败？', evidence }
    const started = await send(prompt)
    dispose()
    expect(started).toMatchObject({ ok: true, value: { sessionId: expect.any(String) } })
    expect(await send(prompt)).toEqual(started)
    const sessionId = SessionId(started.value.sessionId)
    await expect.poll(() => send({ op: 'poll', chat, request })).toMatchObject({
      ok: true, value: { sessionId, done: true, kind: 'completed', text: '查到了保存请求返回 500。' },
    })
    const events = await readPersistedEvents(scaffold, sessionId)
    expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')).toHaveLength(1)
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'user/message', data: expect.objectContaining({ content: [{ type: 'text', text: expect.stringContaining('POST /save') }] }) }),
      expect.objectContaining({ type: 'assistant/message' }),
      expect.objectContaining({ type: 'turn/end' }),
    ]))
    const requestOptions = adapter.options.find(option => option.sessionId === sessionId && option.purpose === undefined)
    expect(requestOptions).toBeDefined()
    expect(requestOptions?.tools ?? []).toEqual([])
    expect(JSON.stringify(requestOptions?.messages)).not.toContain('Desktop-only memory fixture')
    expect(JSON.stringify(requestOptions?.messages)).toContain('TTFB 37 ms')

    const followup = await scaffold.hostFetch('/api/session/prompt', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: 'session/prompt', payload: { args: { request: {
        sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: '在念启里继续：页面的首字节耗时是多少？' }],
      } } } }),
    })
    expect(await followup.json()).toMatchObject({ result: { ok: true, value: { accepted: true } } })
    await expect.poll(() => adapter.options.filter(option => option.sessionId === sessionId && option.purpose === undefined).length).toBe(2)
    const followupContext = JSON.stringify(adapter.options
      .filter(option => option.sessionId === sessionId && option.purpose === undefined).at(-1)?.messages)
    expect(followupContext).toContain('页面的首字节耗时是多少')
    expect(followupContext).toContain('TTFB 37 ms')
    expect(followupContext).toContain('<h1> Example')
  } finally {
    await stop?.()
    await scaffold.close()
    await rm(directory, { recursive: true, force: true })
  }
}, 60_000)

it('review sessions send bounded non-overlapping ranges through the Host and resume after a bridge restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nousquest-chrome-pr-'))
  let scaffold: Awaited<ReturnType<typeof launchWebScaffold>> | undefined
  let stop: Awaited<ReturnType<typeof startChromeBridge>>
  try {
    scaffold = await launchWebScaffold({ profile: { packages: [], hmr: false, bundles: ['@deepseek-ai/dsh-nq-web'] } })
    const web = scaffold
    class PRReplay extends ChromeReplay {
      override async resolveModel(): Promise<LlmResolvedModelInfo> {
        return { ...await super.resolveModel(), context: { contextWindow: 4096 } }
      }
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        this.options.push(options)
        const result = 'No regression found in this range.\nNQ_REVIEW_DONE'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: result }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: result } }
        yield { type: 'usage', usage: { inputTokens: 480, outputTokens: 20 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    const adapter = new PRReplay()
    web.ctx.effect(() => web.ctx.llm.registerAdapter([PROVIDER], adapter))
    const selected = { provider: PROVIDER, model: MODEL }
    await web.ctx.agentDefaultModel.saveSelection(selected)
    const saveDefault = vi.spyOn(web.ctx.agentDefaultModel, 'saveSelection')
    await writeFile(join(directory, 'enabled'), '')
    async function connect() {
      stop = await startChromeBridge({
        directory, host: () => ({ url: web.baseUrl, cookie: 'fixture' }),
        chooseDirectory: async () => { throw new Error('unexpected repository picker') },
        chooseSource: async () => { throw new Error('unexpected source picker') },
        send: (request, init) => {
          const url = new URL(String(request))
          return web.hostFetch(url.pathname, { ...init, headers: { 'content-type': 'application/json' } })
        },
      })
      const endpoint = JSON.parse(await readFile(join(directory, 'desktop.json'), 'utf8')) as { port: number; token: string }
      return async (data: object) => {
        const response = await fetch(`http://127.0.0.1:${endpoint.port}/chrome`, {
          method: 'POST', headers: { authorization: `Bearer ${endpoint.token}` }, body: JSON.stringify(data),
        })
        return response.json()
      }
    }
    let call = await connect()
    const id = randomUUID()
    const rows = Array.from({ length: 26 }, (_, i) => `+export const ITEM_${String(i + 1).padStart(2, '0')} = '${'x'.repeat(140)}'`)
    const diff = ['--- /dev/null', '+++ b/a.ts', '@@ -0,0 +1,26 @@', ...rows, ''].join('\n')
    expect(await call({ op: 'pr-put', id, source: {
      kind: 'patch', label: 'fixture.diff', language: 'en', chunks: 1, digest: createHash('sha256').update(diff).digest('hex'),
    }, index: 0, text: diff })).toEqual({ ok: true, value: { captured: 1, sealed: true } })
    const first = await call({ op: 'pr-step', id })
    expect(first).toMatchObject({ ok: true, value: { status: 'waiting', reviewed: 0, route: selected } })
    await stop?.()
    stop = undefined
    call = await connect()
    await expect.poll(() => call({ op: 'pr-step', id })).toMatchObject({ ok: true, value: { status: 'ready', batches: 1 } })
    await expect.poll(() => call({ op: 'pr-step', id }), { timeout: 10_000 }).toMatchObject({
      ok: true, value: { status: 'done', rows: 26, reviewed: 26 },
    })
    const turns = adapter.options.filter(option => option.purpose === undefined)
    expect(turns.length).toBeGreaterThan(1)
    expect(saveDefault).not.toHaveBeenCalled()
    expect(new Set(turns.map(turn => turn.sessionId)).size).toBe(turns.length)
    const ranges = turns.map(turn => JSON.stringify(turn.messages))
    for (let i = 0; i < rows.length; i++) {
      const marker = `ITEM_${String(i + 1).padStart(2, '0')}`
      expect(ranges.filter(range => range.includes(marker))).toHaveLength(1)
    }
    for (const turn of turns) {
      expect(turn.tools ?? []).toEqual([])
      expect(Buffer.byteLength(JSON.stringify(turn.messages))).toBeLessThan(4096)
    }
    const view = await call({ op: 'pr-get', id })
    expect(await call({ op: 'pr-result', id, index: view.value.batches - 1 })).toMatchObject({
      ok: true, value: { last: { file: 'a.ts', new: 26 }, text: 'No regression found in this range.' },
    })
    const events = await readPersistedEvents(web, SessionId(first.value.sessionId))
    expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')).toHaveLength(1)
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'turn/end', data: expect.objectContaining({ reason: { kind: 'completed' } }) })]))
  } finally {
    await stop?.()
    await scaffold?.close()
    await rm(directory, { recursive: true, force: true })
  }
}, 60_000)
