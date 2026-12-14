/** Host endpoint carrying deployment policy to the authenticated chat panel. */
export const CHAT_POLICY_PATH = '/nq-peer-chat/policy'

/** TURN credentials or STUN endpoints configured for the chat transport. */
export interface ChatIceServer {
  /** STUN or TURN URL. */
  readonly urls: string
  /** TURN account name. */
  readonly username?: string
  /** TURN password. Install short-lived credentials where feasible. */
  readonly credential?: string
}

/** Deployment scope applied before connecting to any signaling service. */
export type ChatPolicy =
  | { managed: false; signalingUrl?: string; iceServers?: ChatIceServer[] }
  | { managed: true; signalingUrl: string; iceServers: ChatIceServer[] }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const ICE_URL = /^(stun|stuns|turn|turns):(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]+)?(?:\?transport=(?:udp|tcp))?$/i

function parseIce(servers: unknown, managed: boolean): ChatIceServer[] | null {
  if (servers === undefined && !managed) return []
  if (!Array.isArray(servers) || servers.length > 8 || (managed && servers.length === 0)) return null
  const result: ChatIceServer[] = []
  for (const server of servers) {
    if (!record(server) || typeof server.urls !== 'string' || !ICE_URL.test(server.urls)) return null
    const isTurn = /^turns?:/i.test(server.urls)
    if (managed && !isTurn) return null
    if (isTurn) {
      if (typeof server.username !== 'string' || server.username.length === 0
        || typeof server.credential !== 'string' || server.credential.length === 0) return null
      result.push({ urls: server.urls, username: server.username, credential: server.credential })
    } else {
      result.push({ urls: server.urls })
    }
  }
  return result
}

/** Validate the trusted boot object again on the receiving side.
 * @param value - Host policy from configuration or the authenticated endpoint.
 * @returns Usable policy, or null when validation fails.
 */
export function parseChatPolicy(value: unknown): ChatPolicy | null {
  if (!record(value) || typeof value.managed !== 'boolean') return null
  const iceServers = parseIce(value.iceServers, value.managed)
  if (iceServers === null) return null
  if (!value.managed && value.signalingUrl === undefined) return { managed: false, iceServers }
  if (typeof value.signalingUrl !== 'string' || value.signalingUrl.length > 2048) return null
  const url = URL.parse(value.signalingUrl)
  if (url === null || url.username || url.password || url.search || url.hash || url.pathname !== '/peer-chat') return null
  const localDev = url.protocol === 'ws:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'wss:' && (value.managed || !localDev)) return null
  return value.managed
    ? { managed: true, signalingUrl: url.href, iceServers }
    : { managed: false, signalingUrl: url.href, iceServers }
}
