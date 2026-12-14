/**
 * Standalone multi-protocol streaming LLM client for Nous·Quest VS Code extension.
 *
 * Supports:
 *  - `openai-completions` (`/chat/completions`, SSE streaming + reasoning_content + tool_calls)
 *  - `openai-responses` (`/responses`, SSE streaming + reasoning + function_call)
 *  - `anthropic-messages` (`/v1/messages`, SSE streaming + thinking + tool_use)
 *
 * Includes automatic multi-API-key failover and CONTEXT_WINDOW_EXCEEDED classification
 * for progressive history compaction self-rescue.
 */

const { splitApiKeys } = require('./config-store')

const CONTEXT_OVERFLOW_RE = /context[_ ]?(?:length|window)|maximum context|too many tokens|token limit|input is too long|exceeds the context|prompt is too long/iu

class LlmRequestError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, retryableWithNextKey?: boolean }} [opts]
   */
  constructor(message, opts = {}) {
    super(message)
    this.name = 'LlmRequestError'
    this.status = opts.status
    this.code = opts.code || 'LLM_ERROR'
    this.retryableWithNextKey = Boolean(opts.retryableWithNextKey)
  }
}

/**
 * Determine whether an HTTP error warrants failing over to the next configured API key.
 * @param {number} status
 * @param {string} body
 */
function classifyError(status, body) {
  if (CONTEXT_OVERFLOW_RE.test(body)) {
    return { code: 'CONTEXT_WINDOW_EXCEEDED', retryableWithNextKey: false }
  }
  if (status === 401 || status === 403 || status === 402 || status === 429 || status >= 500) {
    return { code: `HTTP_${status}`, retryableWithNextKey: true }
  }
  return { code: `HTTP_${status}`, retryableWithNextKey: false }
}

/**
 * Iterate Server-Sent Events (`data: ...`) from a Fetch ReadableStream.
 * @param {ReadableStream<Uint8Array>} body
 * @param {AbortSignal} [signal]
 */
async function* parseSseStream(body, signal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName = ''
  let dataLines = []

  try {
    while (true) {
      if (signal?.aborted) break
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let nl
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/u, '')
        buffer = buffer.slice(nl + 1)
        if (line === '') {
          if (dataLines.length > 0) {
            yield { event: eventName, data: dataLines.join('\n') }
            eventName = ''
            dataLines = []
          }
          continue
        }
        if (line.startsWith(':')) continue
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart())
        }
      }
    }
    if (dataLines.length > 0) {
      yield { event: eventName, data: dataLines.join('\n') }
    }
  } finally {
    try { reader.releaseLock() } catch {}
  }
}

/**
 * Convert internal conversation messages to OpenAI Chat Completions format.
 * Internal message shape:
 *  - `{ role: 'user', content: string }`
 *  - `{ role: 'assistant', content: string, reasoning?: string, toolCalls?: [{ id, name, arguments }] }`
 *  - `{ role: 'tool', toolCallId: string, name: string, content: string }`
 */
function toOpenAiMessages(systemPrompt, messages) {
  const out = []
  if (systemPrompt) out.push({ role: 'system', content: systemPrompt })
  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', content: msg.content || '' })
    } else if (msg.role === 'assistant') {
      const entry = { role: 'assistant', content: msg.content || null }
      if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {}),
          },
        }))
      }
      out.push(entry)
    } else if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: String(msg.content ?? ''),
      })
    }
  }
  return out
}

/**
 * Convert internal messages to OpenAI Responses API input items.
 */
function toOpenAiResponsesInput(messages) {
  const input = []
  for (const msg of messages) {
    if (msg.role === 'user') {
      input.push({ role: 'user', content: msg.content || '' })
    } else if (msg.role === 'assistant') {
      if (msg.content) {
        input.push({ role: 'assistant', content: msg.content })
      }
      if (Array.isArray(msg.toolCalls)) {
        for (const tc of msg.toolCalls) {
          input.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.name,
            arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {}),
          })
        }
      }
    } else if (msg.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: msg.toolCallId,
        output: String(msg.content ?? ''),
      })
    }
  }
  return input
}

/**
 * Convert internal messages to Anthropic Messages API format (merges adjacent tool_result blocks).
 */
function toAnthropicMessages(messages) {
  const out = []
  for (const msg of messages) {
    if (msg.role === 'user') {
      const prev = out[out.length - 1]
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        prev.content.push({ type: 'text', text: msg.content || '' })
      } else {
        out.push({ role: 'user', content: [{ type: 'text', text: msg.content || '' }] })
      }
    } else if (msg.role === 'assistant') {
      const blocks = []
      if (msg.content) blocks.push({ type: 'text', text: msg.content })
      if (Array.isArray(msg.toolCalls)) {
        for (const tc of msg.toolCalls) {
          let parsedInput = {}
          try {
            parsedInput = typeof tc.arguments === 'string' ? JSON.parse(tc.arguments || '{}') : (tc.arguments || {})
          } catch {}
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: parsedInput })
        }
      }
      if (blocks.length > 0) out.push({ role: 'assistant', content: blocks })
    } else if (msg.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId,
        content: String(msg.content ?? ''),
      }
      const prev = out[out.length - 1]
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        prev.content.push(block)
      } else {
        out.push({ role: 'user', content: [block] })
      }
    }
  }
  return out
}

async function streamOpenAiCompletions({ baseUrl, apiKey, model, systemPrompt, messages, tools, maxTokens, signal, onDelta, fetchImpl }) {
  const url = `${baseUrl.replace(/\/+$/u, '')}/chat/completions`
  const body = {
    model,
    stream: true,
    messages: toOpenAiMessages(systemPrompt, messages),
    ...(maxTokens ? { max_tokens: maxTokens } : {}),
    ...(tools && tools.length > 0 ? {
      tools: tools.map(t => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
    } : {}),
  }

  const headers = { 'content-type': 'application/json', accept: 'text/event-stream' }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    const info = classifyError(res.status, errText)
    throw new LlmRequestError(`请求失败 (${res.status}): ${errText.slice(0, 400) || res.statusText}`, { status: res.status, ...info })
  }

  let text = ''
  let reasoning = ''
  /** @type {Map<number, { id: string, name: string, arguments: string }>} */
  const toolCallsByIndex = new Map()
  let usage = null

  const contentType = (res.headers.get('content-type') || '').toLowerCase()
  if (!contentType.includes('text/event-stream')) {
    const json = await res.json()
    const choice = json?.choices?.[0]?.message || {}
    text = typeof choice.content === 'string' ? choice.content : ''
    reasoning = typeof choice.reasoning_content === 'string' ? choice.reasoning_content : (typeof choice.reasoning === 'string' ? choice.reasoning : '')
    if (reasoning) onDelta?.({ type: 'reasoning', text: reasoning })
    if (text) onDelta?.({ type: 'text', text })
    const toolCalls = Array.isArray(choice.tool_calls)
      ? choice.tool_calls.map((tc, idx) => ({
          id: tc.id || `call_${idx}`,
          name: tc.function?.name || '',
          arguments: tc.function?.arguments || '{}',
        }))
      : []
    return { text, reasoning, toolCalls, usage: json?.usage || null }
  }

  for await (const evt of parseSseStream(res.body, signal)) {
    if (evt.data === '[DONE]') break
    let chunk
    try { chunk = JSON.parse(evt.data) } catch { continue }
    if (chunk.error) {
      const msg = typeof chunk.error === 'string' ? chunk.error : (chunk.error.message || JSON.stringify(chunk.error))
      const info = classifyError(chunk.error.status || 500, msg)
      throw new LlmRequestError(msg, info)
    }
    if (chunk.usage) usage = chunk.usage
    const delta = chunk?.choices?.[0]?.delta
    if (!delta) continue
    const r = delta.reasoning_content ?? delta.reasoning
    if (typeof r === 'string' && r.length > 0) {
      reasoning += r
      onDelta?.({ type: 'reasoning', text: r })
    }
    if (typeof delta.content === 'string' && delta.content.length > 0) {
      text += delta.content
      onDelta?.({ type: 'text', text: delta.content })
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === 'number' ? tc.index : 0
        let entry = toolCallsByIndex.get(idx)
        if (!entry) {
          entry = { id: tc.id || `call_${idx}_${Date.now()}`, name: '', arguments: '' }
          toolCallsByIndex.set(idx, entry)
        }
        if (tc.id) entry.id = tc.id
        if (tc.function?.name) entry.name += tc.function.name
        if (tc.function?.arguments) entry.arguments += tc.function.arguments
      }
    }
  }

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => tc)
    .filter(tc => tc.name)
  return { text, reasoning, toolCalls, usage }
}

async function streamOpenAiResponses({ baseUrl, apiKey, model, systemPrompt, messages, tools, maxTokens, signal, onDelta, fetchImpl }) {
  const url = `${baseUrl.replace(/\/+$/u, '')}/responses`
  const body = {
    model,
    stream: true,
    ...(systemPrompt ? { instructions: systemPrompt } : {}),
    input: toOpenAiResponsesInput(messages),
    ...(maxTokens ? { max_output_tokens: maxTokens } : {}),
    ...(tools && tools.length > 0 ? {
      tools: tools.map(t => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    } : {}),
  }

  const headers = { 'content-type': 'application/json', accept: 'text/event-stream' }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    const info = classifyError(res.status, errText)
    throw new LlmRequestError(`请求失败 (${res.status}): ${errText.slice(0, 400) || res.statusText}`, { status: res.status, ...info })
  }

  let text = ''
  let reasoning = ''
  /** @type {Map<string, { id: string, name: string, arguments: string }>} */
  const callsByItemId = new Map()
  let usage = null

  for await (const evt of parseSseStream(res.body, signal)) {
    if (evt.data === '[DONE]') break
    let chunk
    try { chunk = JSON.parse(evt.data) } catch { continue }
    const type = chunk.type || evt.event
    if (type === 'response.failed' || type === 'error') {
      const msg = chunk.error?.message || chunk.response?.error?.message || JSON.stringify(chunk)
      const info = classifyError(500, msg)
      throw new LlmRequestError(msg, info)
    }
    if (type === 'response.output_text.delta' && typeof chunk.delta === 'string') {
      text += chunk.delta
      onDelta?.({ type: 'text', text: chunk.delta })
    } else if ((type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning.delta') && typeof chunk.delta === 'string') {
      reasoning += chunk.delta
      onDelta?.({ type: 'reasoning', text: chunk.delta })
    } else if (type === 'response.output_item.added' && chunk.item?.type === 'function_call') {
      const key = chunk.item.id || chunk.item.call_id || `call_${callsByItemId.size}`
      callsByItemId.set(key, {
        id: chunk.item.call_id || key,
        name: chunk.item.name || '',
        arguments: chunk.item.arguments || '',
      })
    } else if (type === 'response.function_call_arguments.delta' && chunk.item_id) {
      const entry = callsByItemId.get(chunk.item_id)
      if (entry && typeof chunk.delta === 'string') entry.arguments += chunk.delta
    } else if (type === 'response.output_item.done' && chunk.item?.type === 'function_call') {
      const key = chunk.item.id || chunk.item.call_id
      if (key) {
        callsByItemId.set(key, {
          id: chunk.item.call_id || key,
          name: chunk.item.name || '',
          arguments: chunk.item.arguments || '{}',
        })
      }
    } else if (type === 'response.completed' && chunk.response?.usage) {
      usage = chunk.response.usage
    }
  }

  return { text, reasoning, toolCalls: [...callsByItemId.values()].filter(c => c.name), usage }
}

async function streamAnthropicMessages({ baseUrl, apiKey, model, systemPrompt, messages, tools, maxTokens, signal, onDelta, fetchImpl }) {
  const cleanBase = baseUrl.replace(/\/+$/u, '')
  const url = /\/v1$/u.test(cleanBase) ? `${cleanBase}/messages` : `${cleanBase}/v1/messages`
  const body = {
    model,
    stream: true,
    max_tokens: maxTokens || 8192,
    ...(systemPrompt ? { system: systemPrompt } : {}),
    messages: toAnthropicMessages(messages),
    ...(tools && tools.length > 0 ? {
      tools: tools.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      })),
    } : {}),
  }

  const headers = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'anthropic-version': '2023-06-01',
  }
  if (apiKey) headers['x-api-key'] = apiKey
  const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    const info = classifyError(res.status, errText)
    throw new LlmRequestError(`请求失败 (${res.status}): ${errText.slice(0, 400) || res.statusText}`, { status: res.status, ...info })
  }

  let text = ''
  let reasoning = ''
  /** @type {Map<number, { id: string, name: string, arguments: string }>} */
  const toolBlocks = new Map()
  let usage = null

  for await (const evt of parseSseStream(res.body, signal)) {
    if (!evt.data || evt.data === '[DONE]') continue
    let chunk
    try { chunk = JSON.parse(evt.data) } catch { continue }
    const type = chunk.type || evt.event
    if (type === 'error') {
      const msg = chunk.error?.message || JSON.stringify(chunk)
      const info = classifyError(500, msg)
      throw new LlmRequestError(msg, info)
    }
    if (type === 'content_block_start' && chunk.content_block?.type === 'tool_use') {
      toolBlocks.set(chunk.index, {
        id: chunk.content_block.id || `toolu_${chunk.index}`,
        name: chunk.content_block.name || '',
        arguments: '',
      })
    } else if (type === 'content_block_delta') {
      const delta = chunk.delta || {}
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        text += delta.text
        onDelta?.({ type: 'text', text: delta.text })
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
        reasoning += delta.thinking
        onDelta?.({ type: 'reasoning', text: delta.thinking })
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
        const entry = toolBlocks.get(chunk.index)
        if (entry) entry.arguments += delta.partial_json
      }
    } else if (type === 'message_delta' && chunk.usage) {
      usage = chunk.usage
    }
  }

  const toolCalls = [...toolBlocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => ({ ...tc, arguments: tc.arguments || '{}' }))
    .filter(tc => tc.name)
  return { text, reasoning, toolCalls, usage }
}

/**
 * Stream one LLM turn with automatic multi-API-key failover.
 * @param {{
 *   provider: { protocol: string, baseUrl: string, apiKeys: string[] },
 *   model: string,
 *   systemPrompt: string,
 *   messages: any[],
 *   tools?: any[],
 *   maxTokens?: number,
 *   signal?: AbortSignal,
 *   onDelta?: (delta: { type: 'text' | 'reasoning', text: string }) => void,
 *   fetchImpl?: typeof fetch
 * }} params
 */
async function streamCompletion(params) {
  const { provider, fetchImpl = fetch } = params
  const keys = splitApiKeys(provider.apiKeys)
  const candidates = keys.length > 0 ? keys : ['']

  let lastError = null
  for (let i = 0; i < candidates.length; i += 1) {
    if (params.signal?.aborted) {
      throw new LlmRequestError('已取消生成', { code: 'ABORTED' })
    }
    const apiKey = candidates[i]
    let emittedAny = false
    const wrappedOnDelta = (delta) => {
      emittedAny = true
      params.onDelta?.(delta)
    }

    try {
      const args = {
        baseUrl: provider.baseUrl,
        apiKey,
        model: params.model,
        systemPrompt: params.systemPrompt,
        messages: params.messages,
        tools: params.tools,
        maxTokens: params.maxTokens,
        signal: params.signal,
        onDelta: wrappedOnDelta,
        fetchImpl,
      }
      if (provider.protocol === 'anthropic-messages') {
        return await streamAnthropicMessages(args)
      }
      if (provider.protocol === 'openai-responses') {
        return await streamOpenAiResponses(args)
      }
      return await streamOpenAiCompletions(args)
    } catch (error) {
      if (params.signal?.aborted || (error && error.name === 'AbortError')) {
        throw new LlmRequestError('已停止生成', { code: 'ABORTED' })
      }
      lastError = error
      const canFallback = !emittedAny && i < candidates.length - 1
        && (error instanceof LlmRequestError ? error.retryableWithNextKey : true)
      if (!canFallback) throw error
    }
  }
  throw lastError || new Error('所有 API Key 均请求失败')
}

module.exports = {
  LlmRequestError,
  streamCompletion,
  toOpenAiMessages,
  toAnthropicMessages,
  parseSseStream,
}
