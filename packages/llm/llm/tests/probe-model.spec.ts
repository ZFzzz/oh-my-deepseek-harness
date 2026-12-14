/** The model speed probe sends one minimal completion and reports latencies. */
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter, LlmError } from '../src/index.ts'
import type { GenerateOptions, StreamChunk } from '../src/index.ts'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

class ScriptedAdapter extends LlmAdapter {
  lastOptions: GenerateOptions | undefined

  constructor(private readonly script: StreamChunk[]) {
    super()
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.lastOptions = options
    yield * this.script
  }
}

const OK_SCRIPT: StreamChunk[] = [
  { type: 'text-delta', index: 0, text: 'pong' },
  { type: 'usage', usage: { inputTokens: 1, outputTokens: 2 } },
  { type: 'finish', reason: { kind: 'stop' } },
]

async function bench(script: StreamChunk[]): Promise<{ ctx: Context; adapter: ScriptedAdapter }> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  const adapter = new ScriptedAdapter(script)
  ctx.llm.registerAdapter(['probe-provider'], adapter)
  return { ctx, adapter }
}

describe('Llm.probeModel', () => {
  it('sends one minimal ping and reports latencies with disclosed output tokens', async () => {
    const { ctx, adapter } = await bench(OK_SCRIPT)
    try {
      const result = await ctx.llm.probeModel('probe-provider', 'probe-model')
      expect(result.ttftMs).toBeGreaterThanOrEqual(0)
      expect(result.totalMs).toBeGreaterThanOrEqual(result.ttftMs)
      expect(result.outputTokens).toBe(2)
      expect(adapter.lastOptions?.provider).toBe('probe-provider')
      expect(adapter.lastOptions?.model).toBe('probe-model')
      expect(adapter.lastOptions?.maxTokens).toBe(16)
      expect(adapter.lastOptions?.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'ping' }] }])
    } finally { await ctx.fiber.dispose() }
  })

  it('omits output tokens when the route discloses no usage', async () => {
    const { ctx } = await bench([
      { type: 'text-delta', index: 0, text: 'pong' },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    try {
      const result = await ctx.llm.probeModel('probe-provider', 'probe-model')
      expect('outputTokens' in result).toBe(false)
    } finally { await ctx.fiber.dispose() }
  })

  it('measures the first content rather than an earlier block marker', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    let now = 1_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    class DelayedAdapter extends LlmAdapter {
      override async * stream(): AsyncIterable<StreamChunk> {
        now = 1_100
        yield { type: 'block-start', index: 0, blockType: 'text' }
        now = 1_400
        yield { type: 'text-delta', index: 0, text: '' }
        now = 1_700
        yield { type: 'text-delta', index: 0, text: 'pong' }
        now = 2_000
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter(['probe-provider'], new DelayedAdapter())
    try {
      await expect(ctx.llm.probeModel('probe-provider', 'probe-model'))
        .resolves.toMatchObject({ ttftMs: 700, totalMs: 1000 })
    } finally { clock.mockRestore(); await ctx.fiber.dispose() }
  })

  it('rejects a successful stream without text or reasoning content', async () => {
    const { ctx } = await bench([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    try {
      await expect(ctx.llm.probeModel('probe-provider', 'probe-model'))
        .rejects.toMatchObject({ code: 'EMPTY_RESPONSE' })
    } finally { await ctx.fiber.dispose() }
  })

  it.each<StreamChunk>([
    { type: 'reasoning-delta', index: 0, text: 'thinking' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'pong' } },
  ])('accepts content supplied by $type', async (content) => {
    const { ctx } = await bench([content, { type: 'finish', reason: { kind: 'stop' } }])
    try {
      const probe = await ctx.llm.probeModel('probe-provider', 'probe-model')
      expect(typeof probe.ttftMs).toBe('number')
    } finally { await ctx.fiber.dispose() }
  })

  it('surfaces an error finish as the provider failure code and message', async () => {
    const { ctx } = await bench([
      { type: 'finish', reason: { kind: 'error', failure: { message: 'invalid key', code: 'INVALID_CREDENTIAL' } } },
    ])
    try {
      await expect(ctx.llm.probeModel('probe-provider', 'probe-model'))
        .rejects.toMatchObject({ message: 'invalid key', code: 'INVALID_CREDENTIAL' })
    } finally { await ctx.fiber.dispose() }
  })

  it('refuses an empty response and an unknown route', async () => {
    const empty = await bench([])
    try {
      await expect(empty.ctx.llm.probeModel('probe-provider', 'probe-model'))
        .rejects.toMatchObject({ code: 'EMPTY_RESPONSE' })
    } finally { await empty.ctx.fiber.dispose() }
    const { ctx } = await bench(OK_SCRIPT)
    try {
      await expect(ctx.llm.probeModel('missing-provider', 'probe-model')).rejects.toBeInstanceOf(LlmError)
    } finally { await ctx.fiber.dispose() }
  })

  it('wraps probe failures for the Remote carrier with provider and model details', async () => {
    const { ctx } = await bench([
      { type: 'finish', reason: { kind: 'error', failure: { message: 'invalid key', code: 'INVALID_CREDENTIAL' } } },
    ])
    try {
      const failure = await ctx.llm.remoteProbeModel('probe-provider', 'probe-model', new AbortController().signal)
        .then(() => undefined, (error: unknown) => error)
      expect(remoteErrorOf(failure)).toMatchObject({
        code: 'llm/model-probe-failed',
        message: 'invalid key',
        details: { provider: 'probe-provider', model: 'probe-model', failureCode: 'INVALID_CREDENTIAL' },
      })
    } finally { await ctx.fiber.dispose() }
  })
})
