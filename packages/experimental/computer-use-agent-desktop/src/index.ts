/** Exclusive host computer control through the bundled agent-desktop MCP CLI. */
import { fileURLToPath } from 'node:url'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { ComputerUseProviderName } from '@deepseek-ai/dsh-computer-use/brand'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import type {} from '@deepseek-ai/dsh-computer-use'

export const name = 'experimental-computer-use-agent-desktop'
export const inject = ['computerUse', 'tools']
export interface Config { toolCallTimeoutMs?: number }
export const Config: Schema<Partial<Config>, Config> = Schema.object({ toolCallTimeoutMs: Schema.number().min(1) })

/** Register exclusive computer access and own the MCP process until it drains. */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const executable = fileURLToPath(import.meta.resolve('agent-desktop/bin/agent-desktop'))
  const connection = McpClient.Config({
    command: process.execPath, args: [executable, 'mcp'], transport: 'stdio',
    serverName: 'agent-desktop-native', failOnStartupError: true,
    ...(config.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: config.toolCallTimeoutMs }),
  })
  let child!: Fiber
  ctx.effect(function* () {
    yield ctx.computerUse.register(ComputerUseProviderName('agent-desktop-native'))
    child = ctx.plugin(McpClient, connection)
    yield child.dispose
  }, 'computer-use-agent-desktop.connection')
  await child.await()
}
