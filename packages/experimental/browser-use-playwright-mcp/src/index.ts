/** Chromium browser tools from the pinned Playwright MCP server. @module */

import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { BrowserMcpConfig, mountSessionMcp, validateBrowserMcpConfig } from '@deepseek-ai/dsh-experimental-browser-use-runtime/mcp'
import type {} from '@deepseek-ai/dsh-working-directory'

/** Cordis identity for the Playwright MCP browser provider. */
export const name = 'experimental-browser-use-playwright-mcp'

/** Services required for scoped MCP startup and prompt readiness checks. */
export const inject = ['browserUse', 'agents', 'tools', 'systemPrompt', 'workingDirectory']

/** Fixed Chromium launch or existing-browser attachment settings. */
export type Config = BrowserMcpConfig

/** Validate the launch or attachment configuration before activation. */
export const Config: typeof BrowserMcpConfig = BrowserMcpConfig

function detectSystemChrome(): string | undefined {
  const candidates: string[] = []
  const envPath = process.env.DSH_BROWSER_EXECUTABLE_PATH?.trim()
  if (envPath) candidates.push(envPath)
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    )
  } else if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    )
    for (const root of roots) {
      candidates.push(
        join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      )
    }
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    )
  }
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // Ignore absent paths and check the next system browser location.
    }
  }
  return undefined
}

/**
 * Expose Playwright's upstream tools in each live Session's scope.
 * When `coexist: true`, runs alongside `agent-browser-native` for dual-engine browser collaboration:
 * `agent-browser` handles fast everyday browsing while Playwright handles complex DOM/iframes,
 * network/console inspection, file uploads/downloads, and optional external Chrome CDP attachment.
 * @param ctx - provider context supplying browser use, Agents, and tools.
 * @param config - validated browser choice and optional tool timeout.
 */
export function apply(ctx: Context, config: Config): void {
  validateBrowserMcpConfig(config)
  const cli = join(dirname(fileURLToPath(import.meta.resolve('@playwright/mcp/package.json'))), 'cli.js')
  // Upstream environment options can otherwise replace the configured browser
  // mode or import an unrelated profile. Empty values mean absent to its parser.
  const env = Object.fromEntries(Object.keys(process.env)
    .filter(key => key.toUpperCase().startsWith('PLAYWRIGHT_MCP_'))
    .map(key => [key, '']))
  const args = [cli, '--browser', 'chromium']
  const coexist = config.coexist === true
  const dynamicCdp = coexist
    ? (config.mode === 'launch' ? config.cdpEndpoint : undefined) ?? process.env.DSH_PLAYWRIGHT_CDP_ENDPOINT?.trim()
    : undefined
  const attachEndpoint = config.mode === 'attach' ? config.endpoint : (dynamicCdp && dynamicCdp.length > 0 ? dynamicCdp : undefined)
  if (attachEndpoint !== undefined) {
    args.push('--cdp-endpoint', attachEndpoint)
  } else if (config.mode === 'launch') {
    args.push('--isolated')
    if (config.headless) args.push('--headless')
    const executable = config.executablePath ?? (coexist ? detectSystemChrome() : undefined)
    if (executable !== undefined) args.push('--executable-path', executable)
  }
  mountSessionMcp(ctx, {
    name: 'playwright-mcp',
    exclusive: attachEndpoint !== undefined,
    command: process.execPath,
    args,
    env,
    ...coexist ? { allowMultiple: true, optionalStartup: true } : {},
    ...config.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: config.toolCallTimeoutMs },
  })
  if (coexist && ctx.get('systemPrompt') !== undefined) {
    ctx.systemPrompt.section({
      name: 'browser-use:collaboration',
      order: 65,
      text: () => {
        const names = ctx.get('browserUse')?.providerNames ?? []
        if (!names.includes('agent-browser-native' as never) || !names.includes('playwright-mcp' as never)) return ''
        return [
          '## 双浏览器引擎协同策略（agent-browser + Playwright MCP）',
          '当前同时提供 `mcp__agent-browser-native__*` 与 `mcp__playwright-mcp__*` 两套浏览器工具，请按场景协同分工：',
          '1. **主力日常操作优先使用 `agent-browser-native`**：普通网页访问、信息检索、常规点击/输入/表单交互优先使用它（快照紧凑、响应更快、更省上下文）。',
          '2. **疑难页面与精准控制切换 `playwright-mcp`**：遇到多层嵌套 iframe、复杂 Shadow DOM、拖拽、文件上传/下载、控制台日志/网络请求抓包，或 `agent-browser-native` 连续两次交互失败时，自动切换由 Playwright MCP 接手完成。',
          attachEndpoint !== undefined
            ? `3. **已连接外部已登录 Chrome（CDP: ${attachEndpoint}）**：涉及需要复用用户本机登录态（如公司 OA、内网后台）的任务时，直接使用 \`playwright-mcp\` 操作现有已登录标签页。`
            : '3. **接管已登录浏览器提示**：若用户需要操作已登录的外部 Chrome，可提示其在启动时设置环境变量 `DSH_PLAYWRIGHT_CDP_ENDPOINT=http://127.0.0.1:9222` 让 Playwright 接管。',
          '4. **避免状态割裂**：两套引擎维护各自独立的浏览器实例；从 `agent-browser-native` 切换至 `playwright-mcp` 时，先让 Playwright 导航到目标 URL 再继续操作。',
        ].join('\n')
      },
    })
  }
}
