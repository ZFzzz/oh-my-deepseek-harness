/** Host-side streaming LLM chat, full local Agent task runner, and Agent-to-Agent (A2A) tool bridge. */
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { createAssistantMessage, createUserMessage, type RequestMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const CHAT_AI_PATH = '/nq-peer-chat/chat-ai'
export const AGENT_RUN_PATH = '/nq-peer-chat/agent-run'
export const AGENT_CANCEL_PATH = '/nq-peer-chat/agent-cancel'
export const BRIDGE_PEERS_PATH = '/nq-peer-chat/bridge/peers'
export const BRIDGE_EVENTS_PATH = '/nq-peer-chat/bridge/events'
export const BRIDGE_RESULT_PATH = '/nq-peer-chat/bridge/result'

const MAX_BODY_BYTES = 128 * 1024
const MAX_CHAT_TURNS = 24
const MAX_TEXT_CHARS = 16_000
const DEFAULT_RUN_TIMEOUT_MS = 180_000
const KEEPALIVE_MS = 20_000

export interface BridgePeerInfo {
  peerId: string
  displayName: string
  connected: boolean
  approved: boolean
  remoteApproved: boolean
  allowChatModels: boolean
  allowRemoteAgent: boolean
  models: Array<{ provider: string; model: string }>
}

export interface BridgeCallResult {
  callId: string
  ok: boolean
  text?: string
  steps?: string[]
  mode?: 'agent' | 'model'
  modelName?: string
  error?: string
}

interface PendingBridgeCall {
  resolve: (result: BridgeCallResult) => void
  timer: ReturnType<typeof setTimeout>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function replyJson(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function writeSse(res: ServerResponse, event: string, data: object): void {
  if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) { req.resume(); return null }
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return null }
}

/** In-memory Host <-> Browser bridge allowing local Nous·Quest Agents to call remote peer Agents over E2EE WebRTC. */
export class PeerAgentBridge {
  private peers: BridgePeerInfo[] = []
  private sseClients = new Set<ServerResponse>()
  private pendingCalls = new Map<string, PendingBridgeCall>()
  private keepaliveTimer?: ReturnType<typeof setInterval>

  constructor() {
    this.keepaliveTimer = setInterval(() => {
      for (const client of this.sseClients) {
        if (!client.writableEnded) client.write(': keepalive\n\n')
      }
    }, KEEPALIVE_MS)
    this.keepaliveTimer.unref?.()
  }

  updatePeers(peers: BridgePeerInfo[]): void {
    this.peers = peers.slice(0, 128)
  }

  listPeers(): BridgePeerInfo[] {
    return this.peers.map(peer => ({ ...peer, models: peer.models.map(m => ({ ...m })) }))
  }

  findPeer(query: string): BridgePeerInfo | undefined {
    const trimmed = query.trim()
    if (!trimmed) return undefined
    const exactId = this.peers.find(p => p.peerId === trimmed)
    if (exactId) return exactId
    const lower = trimmed.toLowerCase()
    const exactName = this.peers.find(p => p.displayName.toLowerCase() === lower)
    if (exactName) return exactName
    return this.peers.find(p => p.displayName.toLowerCase().includes(lower) || p.peerId.startsWith(lower))
  }

  attachSse(res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-store',
      connection: 'keep-alive',
    })
    this.sseClients.add(res)
    writeSse(res, 'ready', { ok: true })
    res.on('close', () => { this.sseClients.delete(res) })
  }

  hasClient(): boolean {
    return this.sseClients.size > 0
  }

  /** Dispatch a remote Agent/Model call to the browser PeerChatClient and await its E2EE result. */
  async invokeRemote(
    peerId: string,
    task: string,
    mode: 'agent' | 'model',
    signal?: AbortSignal,
    timeoutMs = DEFAULT_RUN_TIMEOUT_MS,
  ): Promise<BridgeCallResult> {
    if (this.sseClients.size === 0) {
      return {
        callId: '',
        ok: false,
        error: 'Peer Chat UI is not open in this session; open the Peer Chat panel to bridge P2P connections.',
      }
    }
    const callId = randomUUID()
    return new Promise<BridgeCallResult>((resolve) => {
      const cleanup = () => {
        const entry = this.pendingCalls.get(callId)
        if (entry) {
          clearTimeout(entry.timer)
          this.pendingCalls.delete(callId)
        }
        signal?.removeEventListener('abort', onAbort)
      }
      const finish = (result: BridgeCallResult) => {
        cleanup()
        resolve(result)
      }
      const onAbort = () => {
        for (const client of this.sseClients) writeSse(client, 'cancel', { callId })
        finish({ callId, ok: false, error: 'Cancelled by caller' })
      }
      const timer = setTimeout(() => {
        for (const client of this.sseClients) writeSse(client, 'cancel', { callId })
        finish({ callId, ok: false, error: `Remote peer agent timed out after ${Math.round(timeoutMs / 1000)}s` })
      }, timeoutMs)
      this.pendingCalls.set(callId, { resolve: finish, timer })
      if (signal?.aborted) { onAbort(); return }
      signal?.addEventListener('abort', onAbort, { once: true })
      for (const client of this.sseClients) {
        writeSse(client, 'call', { callId, peerId, task, mode })
      }
    })
  }

  completeCall(result: BridgeCallResult): boolean {
    const pending = this.pendingCalls.get(result.callId)
    if (!pending) return false
    pending.resolve(result)
    return true
  }

  dispose(): void {
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer)
    for (const [callId, entry] of this.pendingCalls) {
      clearTimeout(entry.timer)
      entry.resolve({ callId, ok: false, error: 'Bridge disposed' })
    }
    this.pendingCalls.clear()
    for (const client of this.sseClients) {
      try { client.end() } catch { /* ignore */ }
    }
    this.sseClients.clear()
  }
}

async function resolveModelSelection(
  ctx: Context,
  requestedProvider?: string,
  requestedModel?: string,
): Promise<{ provider: string; model: string } | null> {
  const providers = ctx.llm.listProviders()
  if (requestedProvider && requestedModel && providers.some(p => p.id === requestedProvider)) {
    try {
      const list = await ctx.llm.listModels(requestedProvider)
      if (list.some(m => m.id === requestedModel)) return { provider: requestedProvider, model: requestedModel }
    } catch { /* fallback below */ }
  }
  const def = ctx.agentDefaultModel.defaultSelection()
  if (def && providers.some(p => p.id === def.provider)) {
    return { provider: def.provider, model: def.model }
  }
  for (const p of providers) {
    try {
      const list = await ctx.llm.listModels(p.id)
      if (list[0]) return { provider: p.id, model: list[0].id }
    } catch { /* continue */ }
  }
  return null
}

/** Register Host AI chat streaming, local Agent runner, and global A2A tools (`peer_list_agents`, `peer_call_agent`). */
export function registerAgentBridge(ctx: Context, options: { managed: boolean }): PeerAgentBridge {
  const bridge = new PeerAgentBridge()
  const activeRuns = new Map<string, AbortController>()

  const authorize = (req: IncomingMessage, res: ServerResponse): boolean => {
    const admission = ctx.connection.admit(req)
    if ('rejection' in admission) { replyJson(res, admission.rejection, { error: 'unauthorized' }); return false }
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    if (admission.peer.principal.kind !== 'owner') { replyJson(res, 403, { error: 'forbidden' }); return false }
    return true
  }

  ctx.effect(() => {
    if (options.managed) return () => { bridge.dispose() }

    const disposers = [
      // 1. Streaming LLM chat for both sides' models participating in Peer Chat / Group Chat
      ctx.webServer.register({
        kind: 'exact',
        path: CHAT_AI_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body) || !Array.isArray(body.messages) || body.messages.length === 0) {
            replyJson(res, 400, { error: 'invalid-request' }); return
          }
          const requestId = typeof body.requestId === 'string' && body.requestId.length > 0 ? body.requestId : randomUUID()
          const selection = await resolveModelSelection(
            ctx,
            typeof body.provider === 'string' ? body.provider : undefined,
            typeof body.model === 'string' ? body.model : undefined,
          )
          if (!selection) { replyJson(res, 503, { error: 'no-model-available' }); return }

          const messages: RequestMessage[] = []
          for (const raw of body.messages.slice(-MAX_CHAT_TURNS)) {
            if (!isRecord(raw) || typeof raw.text !== 'string' || !raw.text.trim()) continue
            const text = raw.text.slice(0, MAX_TEXT_CHARS)
            if (raw.role === 'assistant') {
              messages.push(createAssistantMessage({
                content: [{ type: 'text', text }],
                source: { provider: selection.provider, model: selection.model },
              }))
            } else {
              messages.push({ role: 'user', content: [{ type: 'text', text }] })
            }
          }
          if (messages.length === 0) { replyJson(res, 400, { error: 'empty-messages' }); return }

          const systemPrompt = typeof body.systemPrompt === 'string' && body.systemPrompt.trim()
            ? body.systemPrompt.slice(0, 4000)
            : 'You are an AI assistant participating in a Nous·Quest peer-to-peer chat. Respond clearly, concisely, and helpfully in the same language as the conversation.'

          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-store',
            connection: 'keep-alive',
          })

          const controller = new AbortController()
          activeRuns.set(requestId, controller)
          const timer = setTimeout(() => { controller.abort() }, DEFAULT_RUN_TIMEOUT_MS)
          res.on('close', () => { controller.abort() })

          writeSse(res, 'start', { requestId, provider: selection.provider, model: selection.model })
          let fullText = ''
          try {
            for await (const chunk of ctx.llm.stream({
              provider: selection.provider,
              model: selection.model,
              system: systemPrompt,
              messages,
              maxTokens: 4096,
              purpose: 'peer-chat',
              signal: controller.signal,
            })) {
              if (controller.signal.aborted) break
              if (chunk.type === 'text-delta') {
                fullText += chunk.text
                writeSse(res, 'delta', { text: chunk.text })
              }
            }
            if (controller.signal.aborted) {
              writeSse(res, 'error', { error: 'cancelled' })
            } else {
              writeSse(res, 'done', { text: fullText, provider: selection.provider, model: selection.model })
            }
          } catch (error) {
            writeSse(res, 'error', { error: error instanceof Error ? error.message : String(error) })
          } finally {
            clearTimeout(timer)
            activeRuns.delete(requestId)
            if (!res.writableEnded) res.end()
          }
        },
      }),

      // 2. Full local Nous·Quest Agent execution (with tools!) for remote peer usage & A2A calls
      ctx.webServer.register({
        kind: 'exact',
        path: AGENT_RUN_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body) || typeof body.task !== 'string' || !body.task.trim()) {
            replyJson(res, 400, { error: 'invalid-task' }); return
          }
          const requestId = typeof body.requestId === 'string' && body.requestId.length > 0 ? body.requestId : randomUUID()
          const task = body.task.trim().slice(0, MAX_TEXT_CHARS)
          const selection = await resolveModelSelection(
            ctx,
            typeof body.provider === 'string' ? body.provider : undefined,
            typeof body.model === 'string' ? body.model : undefined,
          )
          if (!selection) { replyJson(res, 503, { error: 'no-model-available' }); return }

          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-store',
            connection: 'keep-alive',
          })

          const controller = new AbortController()
          activeRuns.set(requestId, controller)
          const timer = setTimeout(() => { controller.abort() }, DEFAULT_RUN_TIMEOUT_MS)
          res.on('close', () => { controller.abort() })

          const steps: string[] = []
          let fullText = ''
          const agents = ctx.get('agents')

          if (agents) {
            writeSse(res, 'start', { requestId, mode: 'agent', provider: selection.provider, model: selection.model })
            let handle: Awaited<ReturnType<typeof agents.create>> | undefined
            try {
              handle = await agents.create({
                sessionId: SessionId(randomUUID()),
                meta: { origin: 'subagent' },
                agentOptions: { provider: selection.provider, model: selection.model },
                signal: controller.signal,
              })
              const activeHandle = handle
              let currentStepText = ''
              const seenToolCalls = new Set<string>()
              const onAbort = () => { activeHandle.agent.cancel({ kind: 'user' }) }
              controller.signal.addEventListener('abort', onAbort, { once: true })

              activeHandle.agent.ctx.on('agent/assistant-stream', ({ frame }) => {
                if (frame.type === 'start') {
                  currentStepText = ''
                } else if (frame.type === 'chunk') {
                  if (frame.chunk.type === 'text-delta') {
                    currentStepText += frame.chunk.text
                    writeSse(res, 'delta', { text: frame.chunk.text })
                  } else if (frame.chunk.type === 'tool-call-delta' && frame.chunk.name && !seenToolCalls.has(frame.chunk.id)) {
                    seenToolCalls.add(frame.chunk.id)
                    const label = `调用工具: ${frame.chunk.name}`
                    steps.push(label)
                    writeSse(res, 'step', { label })
                  }
                } else if (frame.type === 'end' && currentStepText.trim()) {
                  fullText = currentStepText
                }
              })

              activeHandle.agent.followup(createUserMessage({
                content: [{ type: 'text', text: task }],
                source: { kind: 'user' },
              }))
              await activeHandle.agent.whenIdle()
              controller.signal.removeEventListener('abort', onAbort)

              if (controller.signal.aborted) {
                writeSse(res, 'error', { error: 'cancelled' })
              } else {
                writeSse(res, 'done', {
                  text: fullText || currentStepText || '(Agent completed without text output)',
                  steps,
                  mode: 'agent',
                  provider: selection.provider,
                  model: selection.model,
                })
              }
            } catch (error) {
              writeSse(res, 'error', { error: error instanceof Error ? error.message : String(error) })
            } finally {
              clearTimeout(timer)
              activeRuns.delete(requestId)
              if (handle) await handle.dispose().catch(() => {})
              if (!res.writableEnded) res.end()
            }
            return
          }

          // Graceful fallback to direct LLM stream when Agent registry isn't active
          writeSse(res, 'start', { requestId, mode: 'llm', provider: selection.provider, model: selection.model })
          try {
            for await (const chunk of ctx.llm.stream({
              provider: selection.provider,
              model: selection.model,
              messages: [{ role: 'user', content: [{ type: 'text', text: task }] }],
              maxTokens: 4096,
              purpose: 'peer-chat',
              signal: controller.signal,
            })) {
              if (controller.signal.aborted) break
              if (chunk.type === 'text-delta') {
                fullText += chunk.text
                writeSse(res, 'delta', { text: chunk.text })
              }
            }
            if (controller.signal.aborted) writeSse(res, 'error', { error: 'cancelled' })
            else writeSse(res, 'done', { text: fullText, steps, mode: 'llm', provider: selection.provider, model: selection.model })
          } catch (error) {
            writeSse(res, 'error', { error: error instanceof Error ? error.message : String(error) })
          } finally {
            clearTimeout(timer)
            activeRuns.delete(requestId)
            if (!res.writableEnded) res.end()
          }
        },
      }),

      // 3. Cancel active chat-ai / agent-run stream
      ctx.webServer.register({
        kind: 'exact',
        path: AGENT_CANCEL_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body) || typeof body.requestId !== 'string') { replyJson(res, 400, { error: 'invalid-request' }); return }
          const active = activeRuns.get(body.requestId)
          if (active) active.abort()
          replyJson(res, 200, { cancelled: true })
        },
      }),

      // 4. Bridge peer capability list sync (Browser -> Host)
      ctx.webServer.register({
        kind: 'exact',
        path: BRIDGE_PEERS_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body) || !Array.isArray(body.peers)) { replyJson(res, 400, { error: 'invalid-peers' }); return }
          const sanitized: BridgePeerInfo[] = []
          for (const item of body.peers.slice(0, 128)) {
            if (!isRecord(item) || typeof item.peerId !== 'string' || typeof item.displayName !== 'string') continue
            sanitized.push({
              peerId: item.peerId,
              displayName: item.displayName.slice(0, 100),
              connected: item.connected === true,
              approved: item.approved === true,
              remoteApproved: item.remoteApproved === true,
              allowChatModels: item.allowChatModels === true,
              allowRemoteAgent: item.allowRemoteAgent === true,
              models: Array.isArray(item.models)
                ? item.models.filter((m): m is { provider: string; model: string } =>
                    isRecord(m) && typeof m.provider === 'string' && typeof m.model === 'string').slice(0, 32)
                : [],
            })
          }
          bridge.updatePeers(sanitized)
          replyJson(res, 200, { count: sanitized.length })
        },
      }),

      // 5. Bridge SSE events (Host -> Browser) to forward A2A tool calls over E2EE WebRTC
      ctx.webServer.register({
        kind: 'exact',
        path: BRIDGE_EVENTS_PATH,
        handler: (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'GET') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          bridge.attachSse(res)
        },
      }),

      // 6. Bridge result callback (Browser -> Host)
      ctx.webServer.register({
        kind: 'exact',
        path: BRIDGE_RESULT_PATH,
        handler: async (req, res) => {
          if (!authorize(req, res)) return
          if (req.method !== 'POST') { replyJson(res, 405, { error: 'method-not-allowed' }); return }
          const body = await readJsonBody(req)
          if (!isRecord(body) || typeof body.callId !== 'string' || typeof body.ok !== 'boolean') {
            replyJson(res, 400, { error: 'invalid-result' }); return
          }
          const matched = bridge.completeCall({
            callId: body.callId,
            ok: body.ok,
            ...(typeof body.text === 'string' ? { text: body.text } : {}),
            ...(Array.isArray(body.steps) ? { steps: body.steps.filter((s): s is string => typeof s === 'string') } : {}),
            ...(body.mode === 'agent' || body.mode === 'model' ? { mode: body.mode } : {}),
            ...(typeof body.modelName === 'string' ? { modelName: body.modelName } : {}),
            ...(typeof body.error === 'string' ? { error: body.error } : {}),
          })
          replyJson(res, 200, { matched })
        },
      }),
    ]

    return () => {
      for (const controller of activeRuns.values()) controller.abort()
      activeRuns.clear()
      for (const dispose of disposers) dispose()
      bridge.dispose()
    }
  }, 'peer-chat: agent bridge routes')

  // Register global Agent-to-Agent tools so our main Nous·Quest Agent can directly discover & invoke connected peer Agents!
  if (!options.managed) {
    ctx.inject(['tools'], (toolCtx) => {
      toolCtx.effect(() => toolCtx.tools.register(defineTool({
        name: 'peer_list_agents',
        description:
          'List connected Peer Chat (互联聊天) devices and their available remote AI models / remote Agent capabilities. '
          + 'Call this before `peer_call_agent` when the user asks you to consult or delegate a task to another colleague/device\'s Nous·Quest Agent.',
        parameters: {},
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              bridgeConnected: { type: 'boolean', required: true },
              peers: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    peerId: { type: 'string', required: true },
                    displayName: { type: 'string', required: true },
                    connected: { type: 'boolean', required: true },
                    allowChatModels: { type: 'boolean', required: true },
                    allowRemoteAgent: { type: 'boolean', required: true },
                    models: { type: 'array', required: true, items: { type: 'string' } },
                  },
                },
              },
            },
          },
          render: (_args, value) => [{
            type: 'text',
            text: value.peers.length === 0
              ? 'No connected peer devices in Peer Chat right now.'
              : value.peers.map(p =>
                  `- ${p.displayName} (${p.peerId.slice(0, 12)}…) | ${p.connected ? 'online' : 'offline'} | remoteAgent=${p.allowRemoteAgent} | chatModels=${p.allowChatModels} | models=[${p.models.join(', ')}]`,
                ).join('\n'),
          }],
        },
        execute: async () => ({
          bridgeConnected: bridge.hasClient(),
          peers: bridge.listPeers().map(p => ({
            peerId: p.peerId,
            displayName: p.displayName,
            connected: p.connected && p.approved && p.remoteApproved,
            allowChatModels: p.allowChatModels,
            allowRemoteAgent: p.allowRemoteAgent,
            models: p.models.map(m => `${m.provider}/${m.model}`),
          })),
        }),
      })), 'peer-chat: tool peer_list_agents')

      toolCtx.effect(() => toolCtx.tools.register(defineTool({
        name: 'peer_call_agent',
        description:
          'Delegate a task or question directly to a connected peer\'s Nous·Quest Agent (or remote LLM) over end-to-end encrypted P2P WebRTC. '
          + 'Use `peer_list_agents` first to find the peer\'s display name or peerId.',
        parameters: {
          peer: {
            type: 'string',
            required: true,
            description: 'Target peer displayName or peerId from peer_list_agents.',
          },
          task: {
            type: 'string',
            required: true,
            description: 'Clear task prompt or question for the remote peer Agent to execute or answer.',
          },
          mode: {
            type: 'string',
            enum: ['agent', 'model'],
            description: 'agent (default) runs the peer\'s full Nous·Quest Agent with tools; model asks only the peer\'s LLM.',
          },
          timeoutSec: {
            type: 'integer',
            description: 'Optional timeout in seconds (10 to 300, default 180).',
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean', required: true },
              peerName: { type: 'string', required: true },
              mode: { type: 'string', required: true },
              answer: { type: 'string', required: true },
              steps: { type: 'array', required: true, items: { type: 'string' } },
              error: { type: 'string' },
            },
          },
          render: (_args, value) => [{
            type: 'text',
            text: value.ok
              ? `[Remote ${value.mode} @ ${value.peerName}]\n${value.steps.length ? `Steps: ${value.steps.join(' -> ')}\n\n` : ''}${value.answer}`
              : `Remote call to ${value.peerName} failed: ${value.error ?? 'unknown error'}`,
          }],
        },
        execute: async (rawArgs, exec) => {
          const peerQuery = rawArgs.peer
          const task = rawArgs.task
          const mode = rawArgs.mode === 'model' ? 'model' : 'agent'
          const timeoutMs = Math.min(Math.max(rawArgs.timeoutSec ?? 180, 10), 300) * 1000
          const target = bridge.findPeer(peerQuery)
          if (!target) {
            return {
              ok: false,
              peerName: peerQuery,
              mode,
              answer: '',
              steps: [],
              error: `Peer "${peerQuery}" not found. Call peer_list_agents to see connected peers.`,
            }
          }
          if (!target.connected || !target.approved || !target.remoteApproved) {
            return {
              ok: false,
              peerName: target.displayName,
              mode,
              answer: '',
              steps: [],
              error: `Peer "${target.displayName}" is currently offline or not paired.`,
            }
          }
          const result = await bridge.invokeRemote(target.peerId, task, mode, exec.signal, timeoutMs)
          return {
            ok: result.ok,
            peerName: target.displayName,
            mode: result.mode ?? mode,
            answer: result.text ?? '',
            steps: result.steps ?? [],
            ...(result.error ? { error: result.error } : {}),
          }
        },
      })), 'peer-chat: tool peer_call_agent')
    })
  }

  return bridge
}
