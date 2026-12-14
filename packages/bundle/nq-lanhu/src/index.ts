/**
 * @deepseek-ai/dsh-nq-lanhu — built-in Lanhu (蓝湖) design-to-code context.
 *
 * The wrapper registers the vendored `lanhu-context-mcp` stdio server through
 * the Host MCP manager, exposing its single `get_design_context` tool: give the
 * agent a Lanhu design URL and it receives the page HTML, CSS, design tokens,
 * and slice mappings needed to recreate the page as code.
 *
 * The upstream server exits at startup without a token, so the wrapper stays
 * inert until `token` (or the host's LANHU_TOKEN environment variable) is set.
 * Registration waits for the MCP manager reactively: compositions without it
 * (plain base/headless) load the bundle without failing.
 * @module @deepseek-ai/dsh-nq-lanhu
 */

import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-mcp-manager'

/** Plugin name registered with the Loader. */
export const name = 'nq-lanhu'

/** MCP server key; also the tool namespace prefix the manager assigns. */
export const SERVER_NAME = 'lanhu'

const require = createRequire(import.meta.url)

/** Validated plugin configuration. */
export interface Config {
  /** Register the server; false keeps the bundle inert. */
  enabled?: boolean
  /** Lanhu main-site token; `${credential:…}` templates pass through to the manager. */
  token?: string
  /** Optional DDS token; the upstream server defaults it to the Lanhu token. */
  ddsToken?: string
  /** Convert CSS classes to Tailwind utilities in the generated HTML. */
  tailwindcss?: boolean
  /** Tailwind major version targeted when tailwindcss is enabled. */
  twVersion?: number
  /** Skip slice downloads and keep remote image URLs in the HTML. */
  skipSlices?: boolean
  /** Multiplier for CSS px values, e.g. 2 for 1x designs. */
  unitScale?: number
  /** Language of the tool prompts the server exposes. */
  promptLang?: 'zh-CN' | 'en-US'
  /** Default output mode when the model does not pass one. */
  mode?: 'inline' | 'files'
  /** Default output directory used in files mode. */
  outDir?: string
  /** Working directory for the server child process. */
  cwd?: string
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  token: z.string().default(''),
  ddsToken: z.string().default(''),
  tailwindcss: z.boolean().default(false),
  twVersion: z.number().step(1).min(3).max(4).default(3),
  skipSlices: z.boolean().default(false),
  unitScale: z.number().min(0.1).max(10).default(1),
  promptLang: z.union(['zh-CN', 'en-US']).default('zh-CN'),
  mode: z.union(['inline', 'files']),
  outDir: z.string(),
  cwd: z.string(),
}).default({})

/**
 * Build the upstream CLI arguments for one validated configuration.
 * The token travels through the child environment, never the argument list,
 * so it does not appear in process listings.
 * @param config - Validated wrapper configuration.
 * @returns Argument vector for `node dist/run.mjs`.
 */
export function buildArgs(config: Config): string[] {
  const args = ['--stdio', '--prompt-lang', config.promptLang ?? 'zh-CN']
  if (config.tailwindcss === true) args.push('--tailwindcss', '--tw-version', String(config.twVersion ?? 3))
  if (config.skipSlices === true) args.push('--skip-slices')
  if (config.unitScale !== undefined && config.unitScale !== 1) args.push('--unit-scale', String(config.unitScale))
  if (config.mode !== undefined) args.push('--mode', config.mode)
  if (config.outDir !== undefined && config.outDir.length > 0) args.push('--out-dir', config.outDir)
  if (config.cwd !== undefined && config.cwd.length > 0) args.push('--cwd', config.cwd)
  return args
}

/** Resolve the vendored server entry through the workspace dependency. */
function resolveServerEntry(): string {
  // The published package declares no exports map; the dist subpath resolves
  // directly against the vendored workspace link.
  return require.resolve('lanhu-context-mcp/dist/run.mjs')
}

/**
 * Register the Lanhu server once the MCP manager is available.
 * @param ctx - Host context composing the bundle.
 * @param config - Validated wrapper configuration.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.enabled === false) return
  const token = (config.token ?? '').trim() || (process.env.LANHU_TOKEN ?? '').trim()
  if (token.length === 0) {
    ctx.logger.info('nq-lanhu: no LANHU_TOKEN configured; the Lanhu design-context server stays inert. Set the nq-lanhu token config or export LANHU_TOKEN to enable it.')
    return
  }
  const mount = (ready: Context): void => {
    let dispose: () => void
    try {
      const env: Record<string, string> = { LANHU_TOKEN: token }
      const ddsToken = (config.ddsToken ?? '').trim()
      if (ddsToken.length > 0) env.DDS_TOKEN = ddsToken
      dispose = ready.mcpManager.register(SERVER_NAME, {
        transport: 'stdio',
        command: process.execPath,
        args: [resolveServerEntry(), ...buildArgs(config)],
        env,
        ...(config.cwd !== undefined && config.cwd.length > 0 ? { cwd: config.cwd } : {}),
      })
    } catch (error) {
      // A duplicate server name or an invalid entry must not fail the whole
      // composition; the person can rename the configured entry and restart.
      ready.logger.warn(`nq-lanhu: could not register the Lanhu MCP server: ${String(error)}`)
      return
    }
    ready.effect(() => dispose)
    ready.logger.info(`nq-lanhu: registered the Lanhu design-context MCP server "${SERVER_NAME}" (tool get_design_context).`)
  }
  if (ctx.get('mcpManager') !== undefined) {
    mount(ctx)
    return
  }
  ctx.inject(['mcpManager'], (ready) => {
    mount(ready)
  })
}
