/** Session-owned browser automation through Vercel agent-browser's pinned MCP CLI. */
import { fileURLToPath } from 'node:url'
import { statSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { Browser, ChromeReleaseChannel, computeSystemExecutablePath } from '@puppeteer/browsers'
import { mountSessionMcp } from '@deepseek-ai/dsh-experimental-browser-use-runtime/mcp'
import type {} from '@deepseek-ai/dsh-working-directory'

export const name = 'experimental-browser-use-agent-browser'
export const inject = ['browserUse', 'agents', 'tools', 'systemPrompt', 'workingDirectory']
export interface Config { toolCallTimeoutMs?: number; executablePath?: string }
export const Config: Schema<Partial<Config>, Config> = Schema.object({
  toolCallTimeoutMs: Schema.number().min(1),
  executablePath: Schema.string().pattern(/\S/u),
})

/** Mount agent-browser MCP against the installed system Chrome; no browser download occurs. */
export function apply(ctx: Context, config: Config = {}): void {
  const cli = fileURLToPath(import.meta.resolve('agent-browser/bin/agent-browser.js'))
  let systemChrome: string
  try {
    systemChrome = computeSystemExecutablePath({ browser: Browser.CHROME, channel: ChromeReleaseChannel.STABLE })
  } catch {
    systemChrome = ''
  }
  const chrome = config.executablePath ?? process.env.DSH_BROWSER_EXECUTABLE_PATH ?? systemChrome
  try {
    if (!statSync(chrome).isFile()) throw new Error('not a regular file')
  } catch {
    ctx.logger.warn(`agent-browser-native unavailable: browser executable not found${chrome ? ` at ${chrome}` : ''}; set executablePath or DSH_BROWSER_EXECUTABLE_PATH to an installed Chrome, Chromium, or Edge binary`)
    return
  }
  mountSessionMcp(ctx, {
    name: 'agent-browser-native', exclusive: true, allowMultiple: true, optionalStartup: true,
    command: process.execPath, args: [cli, '--executable-path', chrome, 'mcp'],
    toolCallTimeoutMs: config.toolCallTimeoutMs ?? 60_000,
  })
}
