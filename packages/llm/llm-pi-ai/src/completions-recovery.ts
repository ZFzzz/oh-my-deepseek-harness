/** Recover a failed Chat Completions tool stream through the agent's request-error hook. */

import type { Context } from '@deepseek-ai/cordis'
import type { RequestErrorAction } from '@deepseek-ai/dsh-agent'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

/** A completed Chat Completions stream contains invalid tool arguments. */
export const INVALID_TOOL_STREAM = 'INVALID_TOOL_STREAM'

/** Consume a non-streaming retry reserved for an agent request. */
export type TakeCompletionsRecovery = (request: GenerateOptions) => boolean

/**
 * Reserve one non-streaming retry per failed agent step, under its turn signal.
 * @param ctx - the adapter plugin context that owns the listener and reservations.
 * @returns a function that consumes the reservation before dispatching the retry.
 */
export function registerCompletionsRecovery(ctx: Context): TakeCompletionsRecovery {
  const reservations = new WeakMap<AbortSignal, {
    turn: number
    step: number
    provider: string
    sessionId: GenerateOptions['sessionId']
    pending: boolean
  }>()
  ctx.on('agent/request-error', ({ agent, turn, step, provider, failure, retryPolicy, signal }, next): Promise<RequestErrorAction> => {
    if (failure.code !== INVALID_TOOL_STREAM || signal.aborted) return next()
    if (retryPolicy?.mode === 'normal'
      && (retryPolicy.maxRetries === 0 || !retryPolicy.retryableCodes.includes('MALFORMED_RESPONSE'))) return next()
    const previous = reservations.get(signal)
    if (previous?.turn === turn && previous.step === step) return next()
    reservations.set(signal, { turn, step, provider, sessionId: agent.session.id, pending: true })
    return Promise.resolve({ kind: 'retry' })
  })
  return ({ signal, provider, sessionId }) => {
    if (signal === undefined || signal.aborted) return false
    const reservation = reservations.get(signal)
    if (reservation?.pending !== true || reservation.provider !== provider || reservation.sessionId !== sessionId) return false
    reservation.pending = false
    return true
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function invalidResponse(): Error {
  return new Error('Non-streaming recovery did not return a valid Chat Completions response.')
}

function hasName(value: Record<string, unknown> | undefined): boolean {
  return typeof value?.['name'] === 'string' && value['name'].length > 0
}

/**
 * Preserve pi-ai's request serialization, auth, and response validation while
 * exchanging one standard non-streaming Chat Completions response.
 * @param input - the OpenAI SDK's authorized request destination.
 * @param init - the OpenAI SDK's request options, including its cancellation signal.
 * @returns a local SSE representation for pi-ai, or the upstream HTTP error response.
 */
export const fetchNonStreamingCompletion: typeof fetch = async (input, init) => {
  if (typeof init?.body !== 'string') throw new Error('Non-streaming recovery requires a serialized Chat Completions request.')
  const payload = record(JSON.parse(init.body))
  if (payload?.['stream'] !== true) throw new Error('Non-streaming recovery requires a Chat Completions stream request.')
  const { stream_options: _streamOptions, ...request } = payload
  const headers = new Headers(init.headers)
  headers.set('accept', 'application/json')
  headers.delete('content-length')
  const response = await fetch(input, { ...init, headers, body: JSON.stringify({ ...request, stream: false }) })
  if (!response.ok) return response
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    await response.body?.cancel()
    throw new Error('The provider returned an event stream for the non-streaming recovery request.')
  }
  let decoded: unknown
  try {
    decoded = await response.json()
  } catch (error) {
    if (error instanceof SyntaxError) throw invalidResponse()
    throw error
  }
  const completion = record(decoded)
  const choices = completion?.['choices']
  const choice = Array.isArray(choices) ? record(choices[0]) : undefined
  const message = record(choice?.['message'])
  const reason = choice?.['finish_reason']
  if (completion === undefined || message === undefined || typeof reason !== 'string' || reason.length === 0) throw invalidResponse()
  const calls = message['tool_calls']
  if (calls !== undefined && calls !== null && !Array.isArray(calls)) throw invalidResponse()
  if (reason === 'tool_calls' && (!Array.isArray(calls) || calls.length === 0)) throw invalidResponse()
  const callIds = new Set<string>()
  const toolCalls = Array.isArray(calls) ? calls.map((value: unknown, index) => {
    const call = record(value)
    const id = call?.['id']
    if (call === undefined || typeof id !== 'string' || id.length === 0 || callIds.has(id)) throw invalidResponse()
    const fn = record(call['function'])
    const custom = record(call['custom'])
    const args = fn?.['arguments']
    const hasFunction = call['type'] === 'function' && hasName(fn) && typeof args === 'string' && args.trim().length > 0
    const hasCustom = call['type'] === 'custom' && hasName(custom) && typeof custom?.['input'] === 'string'
    if (!hasFunction && !hasCustom) throw invalidResponse()
    callIds.add(id)
    return { ...call, index }
  }) : undefined
  const frame = {
    id: completion['id'],
    model: completion['model'],
    usage: completion['usage'],
    choices: [{ index: 0, finish_reason: reason, usage: choice?.['usage'], delta: { ...message, tool_calls: toolCalls } }],
  }
  const sseHeaders = new Headers(response.headers)
  sseHeaders.set('content-type', 'text/event-stream')
  sseHeaders.delete('content-length')
  sseHeaders.delete('content-encoding')
  return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, {
    status: response.status, statusText: response.statusText, headers: sseHeaders,
  })
}
