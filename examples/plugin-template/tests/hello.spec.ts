/** Template plugin contract: config defaults, tool output, and rendering. */

import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { apply, Config, inject, name } from '../src/index.ts'

describe('hello template plugin', () => {
  const contexts: Context[] = []

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  })

  async function harness(config: Parameters<typeof apply>[1] = {}) {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolExecutor)
    await ctx.plugin({ name, inject, apply, Config }, config)
    const agent = { id: 'hello-session' } as Agent
    return { ctx, agent }
  }

  it('greets with the default prefix', async () => {
    const { ctx, agent } = await harness()
    const tool = await executeModelToolFixture(ctx, {
      agent,
      callId: ToolCallId('hello-1'),
      name: 'hello',
      arguments: { who: '世界' },
      signal: new AbortController().signal,
    })
    expect(tool.isError).toBe(false)
    expect(tool.value).toEqual({ greeting: '你好，世界！' })
  })

  it('honors a configured greeting prefix', async () => {
    const { ctx, agent } = await harness({ greeting: 'Hello' })
    const tool = await executeModelToolFixture(ctx, {
      agent,
      callId: ToolCallId('hello-2'),
      name: 'hello',
      arguments: { who: 'Nous' },
      signal: new AbortController().signal,
    })
    expect(tool.isError).toBe(false)
    expect(tool.value).toEqual({ greeting: 'Hello，Nous！' })
  })

  it('rejects a missing required argument', async () => {
    const { ctx, agent } = await harness()
    const tool = await executeModelToolFixture(ctx, {
      agent,
      callId: ToolCallId('hello-3'),
      name: 'hello',
      arguments: {},
      signal: new AbortController().signal,
    })
    expect(tool.isError).toBe(true)
  })
})
