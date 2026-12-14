/**
 * NQ REA integration: opt-in registration of the `rea-agents` MCP server plus
 * the bundled `reverse-engineer-anything` skill, with safe runtime toggle API.
 *
 * REA (https://github.com/morluto/rea) reverse engineers shipped artifacts —
 * native binaries, Electron/JavaScript bundles, packaged apps, firmware — and
 * records runtime evidence. The wrapper stays inert until enabled (either via
 * `config.enabled: true` or via runtime toggle `ctx.nqRea.setEnabled(true)` /
 * `POST /nq-rea/toggle`): the skill provider then exposes the vendored upstream
 * skill, and the MCP manager receives a stdio entry that runs the pinned npm
 * release through `npx`.
 * @module @deepseek-ai/dsh-nq-rea
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  BUNDLED_SKILL_RANK,
  type SkillCandidate,
  type SkillDefinition,
  type SkillProvider,
} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-mcp-manager'

/** Plugin name registered with the Loader. */
export const name = 'nq-rea'

/** MCP server key; also the tool namespace prefix the manager assigns. */
export const SERVER_NAME = 'rea'

/** Runtime toggle service exposed on `ctx.nqRea`. */
export interface NqReaService {
  readonly packageVersion: string
  isEnabled(): boolean
  setEnabled(enabled: boolean): Promise<{ readonly enabled: boolean; readonly mcpRegistered: boolean }>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    nqRea?: NqReaService
  }
}

interface WebServerLike {
  register(route: {
    prefix: string
    handle(req: IncomingMessage, res: ServerResponse): Promise<void> | void
  }): () => void
}

interface ConnectionLike {
  authorizeRequest?(request: { readonly headers: IncomingMessage['headers'] }): { readonly ok: boolean }
}

const PROVIDER_NAME = 'nq-rea'
const SKILL_BODY_URL = new URL('../assets/reverse-engineer-anything/SKILL.md', import.meta.url)
const RESOURCE_BASE = {
  kind: 'directory',
  path: fileURLToPath(new URL('../assets/reverse-engineer-anything/', import.meta.url)),
} as const
const INVOCATION = { modelInvocable: true, userInvocable: true } as const
const SKILL_METADATA = { version: '62' } as const
const DESCRIPTION = 'Reverse engineer native, managed, Electron/JavaScript, packaged, firmware, and browser targets with REA, and build agent environments (AgentEnv bundles) of web applications from a live instance or a capture, and of Linux desktop apps with a task from a request. Use shipped-artifact or requested runtime evidence to explain features, compare versions, decompile code, or guide a reconstruction. Skip REA for ordinary source-repository architecture analysis.'
const CANDIDATE: SkillCandidate = {
  name: 'reverse-engineer-anything',
  description: DESCRIPTION,
  invocation: INVOCATION,
  provider: PROVIDER_NAME,
  source: 'bundled',
  resourceBase: RESOURCE_BASE,
  rank: BUNDLED_SKILL_RANK,
  locator: SKILL_BODY_URL,
  metadata: SKILL_METADATA,
}

const provider: SkillProvider = {
  name: PROVIDER_NAME,
  list: () => Promise.resolve([CANDIDATE]),
  async get(_candidate): Promise<SkillDefinition> {
    return {
      name: CANDIDATE.name,
      description: CANDIDATE.description,
      invocation: CANDIDATE.invocation,
      provider: CANDIDATE.provider,
      source: CANDIDATE.source,
      resourceBase: RESOURCE_BASE,
      metadata: SKILL_METADATA,
      content: await readFile(SKILL_BODY_URL, 'utf8'),
    }
  },
}

/** Validated plugin configuration. */
export interface Config {
  /** Register the skill and the MCP server; false (the default) keeps the plugin inert. */
  enabled?: boolean
  /** Pinned `rea-agents` npm release launched through the command; first use downloads it. */
  packageVersion?: string
  /** Executable that runs the pinned release, e.g. `npx` or an absolute wrapper path. */
  command?: string
  /** Working directory for the server child process. */
  cwd?: string
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(false),
  packageVersion: z.string().default('6.9.0'),
  command: z.string().default('npx'),
  cwd: z.string(),
}).default({})

/**
 * Build the upstream CLI arguments for one validated configuration.
 * @param config - Validated wrapper configuration.
 * @returns Argument vector that runs the pinned release's MCP server.
 */
export function buildArgs(config: Config): string[] {
  return ['-y', `rea-agents@${config.packageVersion ?? '6.9.0'}`, 'mcp']
}

/** Service required by the bundled skill provider. */
export const inject = ['skills']

function defaultStatePath(): string {
  const custom = process.env.NQ_REA_STATE_FILE?.trim()
  if (custom) return custom
  return join(homedir(), '.nqh', 'rea-state.json')
}

function readPersistedEnabled(filePath: string): boolean | undefined {
  try {
    if (!existsSync(filePath)) return undefined
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { enabled?: unknown }
    return typeof parsed.enabled === 'boolean' ? parsed.enabled : undefined
  } catch {
    return undefined
  }
}

async function writePersistedEnabled(filePath: string, enabled: boolean): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, `${JSON.stringify({ enabled, updatedAt: Date.now() }, null, 2)}\n`, 'utf8')
  await rename(tmp, filePath)
}

function writeJson(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    total += buf.byteLength
    if (total > 16 * 1024) throw new Error('body-too-large')
    chunks.push(buf)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/**
 * Register the runtime-toggleable REA service, owner-only HTTP toggle routes,
 * and (when enabled) the bundled skill and REA MCP server.
 * @param ctx - Host context composing the plugin.
 * @param config - Validated wrapper configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const packageVersion = config.packageVersion ?? '6.9.0'
  const statePath = defaultStatePath()
  let enabled = config.enabled === true
  let disposeSkill: (() => void) | undefined
  let disposeMcp: (() => void) | undefined
  let mcpWaitRegistered = false
  let persistState = false

  const mountMcp = (ready: Context): void => {
    if (!enabled || disposeMcp !== undefined) return
    try {
      disposeMcp = ready.mcpManager.register(SERVER_NAME, {
        transport: 'stdio',
        command: config.command ?? 'npx',
        args: buildArgs(config),
        ...(config.cwd !== undefined && config.cwd.length > 0 ? { cwd: config.cwd } : {}),
      })
      ready.logger.info(`nq-rea: registered the REA MCP server "${SERVER_NAME}" (rea-agents@${packageVersion}).`)
    } catch (error) {
      ready.logger.warn(`nq-rea: could not register the REA MCP server: ${String(error)}`)
    }
  }

  const activate = (): void => {
    if (disposeSkill === undefined) {
      disposeSkill = ctx.skills.registerProvider(() => provider)
    }
    if (ctx.get('mcpManager') !== undefined) {
      mountMcp(ctx)
    } else if (!mcpWaitRegistered) {
      mcpWaitRegistered = true
      ctx.inject(['mcpManager'], (ready) => {
        if (enabled) mountMcp(ready)
      })
    }
  }

  const deactivate = (): void => {
    if (disposeMcp !== undefined) {
      try { disposeMcp() } catch {}
      disposeMcp = undefined
    }
    if (disposeSkill !== undefined) {
      try { disposeSkill() } catch {}
      disposeSkill = undefined
    }
  }

  const applyEnabled = async (next: boolean, shouldPersist: boolean): Promise<{ enabled: boolean; mcpRegistered: boolean }> => {
    enabled = next
    if (enabled) {
      activate()
    } else {
      deactivate()
      ctx.logger.info('nq-rea: disabled; REA skill and MCP server unregistered.')
    }
    if (shouldPersist) {
      await writePersistedEnabled(statePath, enabled).catch((err: unknown) => {
        ctx.logger.warn(`nq-rea: could not persist toggle state: ${String(err)}`)
      })
    }
    return { enabled, mcpRegistered: disposeMcp !== undefined }
  }

  const service: NqReaService = {
    packageVersion,
    isEnabled: () => enabled,
    setEnabled: next => applyEnabled(next, persistState),
  }

  ctx.effect(() => {
    ctx.reflect.provide('nqRea', service)
    return () => {
      deactivate()
    }
  }, 'nq-rea: runtime')

  // Only read/persist disk state when mounted inside a Web/Desktop Host (not bare unit tests).
  ctx.inject(['webServer', 'connection'] as never, (webCtx: Context) => {
    persistState = true
    const persisted = readPersistedEnabled(statePath)
    if (persisted !== undefined && persisted !== enabled) {
      void applyEnabled(persisted, false)
    }
    const webServer = webCtx.get('webServer') as WebServerLike | undefined
    const connection = webCtx.get('connection') as ConnectionLike | undefined
    if (!webServer) return
    webCtx.effect(() => webServer.register({
      prefix: '/nq-rea',
      async handle(req, res) {
        if (connection?.authorizeRequest !== undefined) {
          const auth = connection.authorizeRequest({ headers: req.headers })
          if (!auth.ok) {
            writeJson(res, 403, { ok: false, error: 'forbidden' })
            return
          }
        }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const method = (req.method ?? 'GET').toUpperCase()
        if (url.pathname === '/nq-rea/status' && method === 'GET') {
          writeJson(res, 200, {
            ok: true,
            enabled,
            packageVersion,
            mcpRegistered: disposeMcp !== undefined,
          })
          return
        }
        if (url.pathname === '/nq-rea/toggle' && method === 'POST') {
          try {
            const body = await readJson(req) as { enabled?: unknown }
            if (typeof body?.enabled !== 'boolean') {
              writeJson(res, 400, { ok: false, error: 'enabled boolean is required' })
              return
            }
            const state = await applyEnabled(body.enabled, true)
            writeJson(res, 200, { ok: true, ...state, packageVersion })
          } catch {
            writeJson(res, 400, { ok: false, error: 'invalid request body' })
          }
          return
        }
        writeJson(res, 404, { ok: false, error: 'not-found' })
      },
    }), 'nq-rea: http routes')
  })

  if (enabled) {
    activate()
  } else {
    ctx.logger.info('nq-rea: disabled; toggle via Work Mode or set enabled: true to register the REA skill and MCP server.')
  }
}
