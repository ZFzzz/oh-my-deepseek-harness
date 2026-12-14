import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ComputerUse from '@deepseek-ai/dsh-computer-use'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'

const fake = vi.hoisted(() => ({
  start: vi.fn<() => Promise<void>>(),
  close: vi.fn<() => Promise<void>>(),
  configs: [] as unknown[],
}))
vi.mock('@deepseek-ai/dsh-mcp-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@deepseek-ai/dsh-mcp-client')>()
  return {
    ...actual,
    async apply(ctx: Context, config: unknown) {
      fake.configs.push(config)
      ctx.effect(() => () => fake.close())
      await fake.start()
    },
  }
})

import * as Provider from '../src/index.ts'

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  fake.configs.length = 0
  vi.resetAllMocks()
})

async function context(): Promise<Context> {
  fake.start.mockResolvedValue(undefined)
  fake.close.mockResolvedValue(undefined)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(ComputerUse)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  return ctx
}

describe('agent-desktop native provider', () => {
  it('starts the bundled MCP CLI and retains exclusive ownership through cleanup', async () => {
    const ctx = await context()
    const ready: PromiseWithResolvers<void> = Promise.withResolvers()
    fake.start.mockReturnValueOnce(ready.promise)
    const pending = ctx.plugin(Provider, { toolCallTimeoutMs: 1234 })
    await vi.waitFor(() => { expect(fake.configs).toHaveLength(1) })
    expect(ctx.computerUse.providerName).toBe('agent-desktop-native')
    expect(fake.configs[0]).toMatchObject({
      command: process.execPath, args: [expect.stringContaining('agent-desktop/bin/agent-desktop'), 'mcp'],
      transport: 'stdio', serverName: 'agent-desktop-native', failOnStartupError: true,
      toolCallTimeoutMs: 1234,
    })
    ready.resolve()
    const fiber = await pending
    await fiber.dispose()
    expect(fake.close).toHaveBeenCalledTimes(1)
    expect(ctx.computerUse.providerName).toBeUndefined()
  })

  it('closes a failed startup and releases its provider reservation', async () => {
    const ctx = await context()
    fake.start.mockRejectedValueOnce(new Error('MCP initialization failed'))
    await expect(ctx.plugin(Provider, {})).rejects.toThrow('MCP initialization failed')
    expect(fake.close).toHaveBeenCalledTimes(1)
    expect(ctx.computerUse.providerName).toBeUndefined()
  })
})
