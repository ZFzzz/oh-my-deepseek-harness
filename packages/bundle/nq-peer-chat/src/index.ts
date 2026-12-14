/** Chat plugin Host half. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import { CHAT_POLICY_PATH, parseChatPolicy, type ChatIceServer } from './host-policy.ts'
import { registerAgentBridge } from './agent-bridge.ts'
import { registerDiskFileStore } from './file-store.ts'
import { registerLanDiscovery } from './lan-discovery.ts'
import { registerModelQa } from './model-qa.ts'

/** Deployment settings for the owner-page chat client. */
export interface Config {
  /** Require a fixed secure signaling endpoint and relay-only transport. */
  managed?: boolean
  /** Exact secure peer-chat WebSocket URL, with loopback WS permitted in development. */
  signalingUrl?: string
  /** Explicit ICE endpoints. Managed mode requires authenticated TURN. */
  iceServers?: ChatIceServer[]
  /** Providers the owner can select for a locally approved chat question. */
  modelProviders?: string[]
}

/** Host configuration schema. */
export const Config = z.object({
  managed: z.boolean().default(false),
  signalingUrl: z.string(),
  modelProviders: z.union([z.array(z.string()), z.const(undefined)]),
  iceServers: z.array(z.object({ urls: z.string().required(), username: z.string(), credential: z.string().role('secret') })),
})

/** Publish the policy to the authenticated owner page.
 * @param ctx - Host plugin context.
 * @param config - Deployment settings for signaling and ICE.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const policy = parseChatPolicy({
    managed: config.managed ?? false,
    signalingUrl: config.signalingUrl,
    iceServers: config.iceServers,
  })
  if (policy === null) throw new Error('Invalid peer chat signaling or ICE settings')
  ctx.inject(['connection', 'webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact', path: CHAT_POLICY_PATH,
      handler(request, response) {
        const admission = webCtx.connection.admit(request)
        if ('rejection' in admission) {
          response.writeHead(admission.rejection, { 'cache-control': 'no-store' })
          response.end()
          return
        }
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- other plugins can add non-owner principal kinds.
        const status = admission.peer.principal.kind !== 'owner' ? 403 : request.method !== 'GET' ? 405 : 200
        response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json' })
        response.end(status === 200 ? JSON.stringify(policy) : undefined)
      },
    }), 'peer-chat: deployment policy')
    if (!policy.managed) {
      const fileStore = registerDiskFileStore(webCtx)
      const lan = registerLanDiscovery(webCtx, {
        serveLanFile: async (token, req, res) => {
          const fileId = fileStore.resolveLanToken(token)
          if (!fileId) {
            res.writeHead(404, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'invalid-or-expired-token' }))
            return
          }
          await fileStore.streamToResponse(fileId, req, res, false)
        },
      })
      webCtx.effect(() => webCtx.reflect.provide('nqPeerChatLan', lan), 'peer-chat: lan service')
    }
  })
  ctx.inject(['connection', 'webServer', 'llm', 'agentDefaultModel'], (modelCtx) => {
    registerModelQa(modelCtx, {
      managed: policy.managed,
      ...(config.modelProviders === undefined ? {} : { modelProviders: config.modelProviders }),
    })
    registerAgentBridge(modelCtx, { managed: policy.managed })
  })
}
