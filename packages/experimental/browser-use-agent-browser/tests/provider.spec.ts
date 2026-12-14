import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mounted = vi.hoisted(() => ({ configs: [] as unknown[] }))
vi.mock('@deepseek-ai/dsh-experimental-browser-use-runtime/mcp', () => ({
  mountSessionMcp: (_ctx: Context, config: unknown) => { mounted.configs.push(config) },
}))

import * as Provider from '../src/index.ts'

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  mounted.configs.length = 0
})

describe('agent-browser native provider', () => {
  it('uses the bundled CLI, an explicit system browser path, and the Session MCP seam', () => {
    const ctx = new Context()
    contexts.push(ctx)
    Provider.apply(ctx, { executablePath: process.execPath, toolCallTimeoutMs: 4321 })
    expect(mounted.configs).toHaveLength(1)
    expect(mounted.configs[0]).toMatchObject({
      name: 'agent-browser-native', exclusive: true, toolCallTimeoutMs: 4321,
      command: process.execPath,
      args: [expect.stringContaining('agent-browser/bin/agent-browser.js'), '--executable-path', process.execPath, 'mcp'],
    })
  })

  it('keeps the provider unavailable when its configured browser does not exist', () => {
    const ctx = new Context()
    contexts.push(ctx)
    Provider.apply(ctx, { executablePath: '/missing/installed-browser' })
    expect(mounted.configs).toHaveLength(0)
  })
})
