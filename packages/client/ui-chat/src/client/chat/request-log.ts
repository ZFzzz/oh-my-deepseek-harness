/** Metadata-only request history derived from the loaded durable session events. */
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-compaction'
import type {} from '@deepseek-ai/dsh-llm-retry'
import { assistantStreamFirstTokenTime } from '@deepseek-ai/dsh-llm/assistant-stream'
import type { LlmFailure } from '@deepseek-ai/dsh-llm/types'
import { recalledMemories, type RecalledMemory } from './memory-recall.ts'

function memorySnapshot(source: unknown): readonly RecalledMemory[] | undefined {
  if (typeof source !== 'object' || source === null || !('kind' in source) || source.kind !== 'runtime-context') return undefined
  if (!('form' in source) || source.form !== 'snapshot' || !('sections' in source) || !Array.isArray(source.sections)) return []
  for (const section of source.sections as readonly unknown[]) {
    if (typeof section === 'object' && section !== null && 'name' in section && section.name === 'nq:durable-memory'
      && 'text' in section && typeof section.text === 'string') {
      return recalledMemories(section.text)
    }
  }
  return []
}

interface RequestLogRow {
  readonly seq: number
  readonly time: number
  readonly turn: number | null
  readonly step?: number | undefined
  readonly kind: 'response' | 'attempt' | 'turn-error' | 'retry' | 'tool' | 'compaction' | 'prune' | 'checkpoint' | 'attachments'
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly promptTokens?: number
  readonly cacheReadTokens?: number
  readonly outputTokens?: number
  readonly contextWindow?: number | undefined
  readonly code?: string | undefined
  readonly status?: number | undefined
  readonly requestId?: string | undefined
  readonly toolArgumentDiagnostics?: LlmFailure['toolArgumentDiagnostics']
  readonly memories?: readonly RecalledMemory[]
  readonly failed?: boolean
  readonly operation?: string | undefined
  readonly operationId?: string
  readonly durationMs?: number | undefined
  readonly preStepMs?: number
  readonly stepToFirstTokenMs?: number
  readonly turnToFirstTokenMs?: number
  readonly attachments?: { readonly images: number; readonly files: number; readonly bytes: number; readonly imageTypes: readonly string[] }
  readonly retry?: number
  readonly delayMs?: number
  readonly shadowedTokens?: number | undefined
}

function failureFields(failure: LlmFailure | undefined) {
  const diagnostics = failure?.toolArgumentDiagnostics
  return {
    code: failure?.code, status: failure?.status, requestId: failure?.requestId,
    ...diagnostics == null ? {} : {
      toolArgumentDiagnostics: {
        transport: diagnostics.transport,
        ...diagnostics.finishReason === undefined ? {} : { finishReason: diagnostics.finishReason },
        ...diagnostics.outputLimit === undefined ? {} : { outputLimit: diagnostics.outputLimit },
        fragments: diagnostics.fragments,
        characters: diagnostics.characters,
      },
    },
  }
}

/**
 * Collect model, tool, and compaction activity newest first.
 * @param entries - contiguous window of the current session.
 * @param checkpoints - include completed turn and settled step markers.
 * @returns Diagnostic metadata without provider error bodies, prompts, or attachment payloads.
 */
export function requestLog(entries: readonly SessionEventLikeEntry[], checkpoints = false): readonly RequestLogRow[] {
  const rows: RequestLogRow[] = []
  const calls = new Map<string, { name: string; time: number; turn: number; step: number }>()
  const compactions = new Map<string, { time?: number; summary?: { provider: string; model: string; shadowedTokens: number } }>()
  let completedStep: { turn: number; step: number } | undefined
  let activeTurn: number | null = null
  let turnStart: number | undefined
  let reportedFirstToken = false
  let stepStart: { turn: number; step: number; time: number; preStepMs?: number } | undefined
  let memories: readonly RecalledMemory[] = []
  let route: { provider: string; model: string; contextWindow?: number | undefined } | undefined
  for (const entry of entries) {
    if (entry.type !== 'event') continue
    const event = entry.event
    const { seq, time } = event
    if (event.type === 'turn/start') {
      activeTurn = event.data.turn
      turnStart = time
      stepStart = undefined
      reportedFirstToken = false
      completedStep = undefined
    } else if (event.type === 'step/start') {
      const { turn, step } = event.data
      if (activeTurn !== turn) {
        turnStart = undefined
        reportedFirstToken = false
      }
      const preStepMs = activeTurn === turn && turnStart !== undefined && stepStart === undefined && time >= turnStart
        ? time - turnStart : undefined
      stepStart = { turn, step, time, ...(preStepMs === undefined ? {} : { preStepMs }) }
      activeTurn = turn
      completedStep = undefined
    } else if (event.type === 'user/message') {
      memories = memorySnapshot(event.data.source) ?? memories
      if (event.surfaceOp === 'append' && event.data.source.kind === 'user') {
        let images = 0
        let files = 0
        let bytes = 0
        const imageTypes = new Set<string>()
        for (const block of event.data.content) {
          if (block.type === 'image') {
            images += 1
            imageTypes.add(block.attachment.mediaType)
          } else if (block.type === 'file') {
            files += 1
          } else continue
          bytes += block.attachment.bytes
        }
        if (images + files > 0) rows.push({ seq, time, turn: activeTurn, kind: 'attachments',
          attachments: { images, files, bytes, imageTypes: [...imageTypes].sort() } })
      }
    } else if (event.type === 'request/context') {
      const { provider, model, contextWindow } = event.data
      route = { provider, model, contextWindow }
    } else if (event.type === 'request/header') {
      const { provider, model } = event.data.header.config
      if (route?.provider !== provider || route.model !== model) route = { provider, model }
    } else if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
      const { turn, step, stream } = event.data
      const reason = stream.at(-1)
      const finish = reason?.type === 'chunk' && reason.chunk.type === 'finish' ? reason.chunk.reason : undefined
      const committed = event.type === 'assistant/message'
      const source = committed ? event.data.message.source : route
      const lastUsage = stream.findLast(record => record.type === 'chunk' && record.chunk.type === 'usage')
      const usage = (committed ? event.data.usage : undefined)
        ?? (lastUsage?.type === 'chunk' && lastUsage.chunk.type === 'usage' ? lastUsage.chunk.usage : undefined)
      const failed = finish?.kind === 'error' || finish?.kind === 'aborted'
      if (committed && !event.data.interrupted && !failed) completedStep = { turn, step }
      const matchingRoute = route?.provider === source?.provider && route?.model === source?.model
      const timing = stepStart?.turn === turn && stepStart.step === step ? stepStart : undefined
      const firstToken = timing === undefined ? undefined : assistantStreamFirstTokenTime(stream)
      const stepToFirstTokenMs = firstToken !== undefined && timing !== undefined && firstToken >= timing.time
        ? firstToken - timing.time : undefined
      const turnToFirstTokenMs = !reportedFirstToken && turnStart !== undefined && activeTurn === turn
        && firstToken !== undefined && firstToken >= turnStart ? firstToken - turnStart : undefined
      if (turnToFirstTokenMs !== undefined) reportedFirstToken = true
      rows.push({ seq, time, turn, step,
        kind: event.type === 'assistant/message' ? 'response' : 'attempt',
        provider: source?.provider, model: source?.model,
        contextWindow: matchingRoute ? route?.contextWindow : undefined,
        ...(timing?.preStepMs === undefined ? {} : { preStepMs: timing.preStepMs }),
        ...(stepToFirstTokenMs === undefined ? {} : { stepToFirstTokenMs }),
        ...(turnToFirstTokenMs === undefined ? {} : { turnToFirstTokenMs }),
        ...(usage === undefined ? {} : {
          outputTokens: usage.outputTokens,
          promptTokens: usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0),
          ...(usage.cacheReadTokens === undefined ? {} : { cacheReadTokens: usage.cacheReadTokens }),
        }),
        ...(memories.length === 0 ? {} : { memories }),
        ...failureFields(failed ? finish.failure : undefined),
        ...(failed ? { failed: true } : {}),
      })
    } else if (event.type === 'llm/retry') {
      const { turn, step, provider, retry, delayMs, failure, retryId } = event.data
      rows.push({ seq, time, turn, step, kind: 'retry', provider, retry, delayMs, operationId: retryId,
        ...failureFields(failure), failed: true })
    } else if (event.type === 'tool/call') {
      const { callId, name, turn, step } = event.data
      calls.set(callId, { name, time, turn, step })
    } else if (event.type === 'tool/result' && event.surfaceOp === 'append') {
      const { turn, step, message, error } = event.data
      if (message.isError === true && completedStep?.turn === turn && completedStep.step === step) completedStep = undefined
      const call = calls.get(message.toolCallId)
      calls.delete(message.toolCallId)
      const paired = call?.turn === turn && call.step === step ? call : undefined
      rows.push({ seq, time, turn, step, kind: 'tool', operation: paired?.name, operationId: message.toolCallId,
        durationMs: paired === undefined ? undefined : Math.max(0, time - paired.time),
        code: error?.code, failed: message.isError === true })
    } else if (event.type === 'compaction/start') {
      compactions.set(event.data.compactionId, { time })
    } else if (event.type === 'compaction/summary') {
      const { compactionId, provider, model, shadowedTokenCount } = event.data
      compactions.set(compactionId, { ...compactions.get(compactionId), summary: { provider, model, shadowedTokens: shadowedTokenCount } })
    } else if (event.type === 'compaction/end') {
      const { compactionId, turn, error } = event.data
      const started = compactions.get(compactionId)
      compactions.delete(compactionId)
      rows.push({ seq, time, turn, kind: 'compaction', operationId: compactionId, ...started?.summary,
        durationMs: started?.time === undefined ? undefined : Math.max(0, time - started.time), failed: error !== undefined })
    } else if (event.type === 'compaction/prune') {
      rows.push({ seq, time, turn: activeTurn, kind: 'prune', shadowedTokens: event.data.shadowedTokenCount })
    } else if (event.type === 'step/end') {
      const { turn, step } = event.data
      if (checkpoints && completedStep?.turn === turn && completedStep.step === step) {
        rows.push({ seq, time, turn, step, kind: 'checkpoint' })
      }
      completedStep = undefined
    } else if (event.type === 'turn/end') {
      activeTurn = null
      turnStart = undefined
      stepStart = undefined
      if (event.data.reason.kind === 'completed' && checkpoints) {
        rows.push({ seq, time, turn: event.data.turn, kind: 'checkpoint' })
      }
      if (event.data.reason.kind === 'interrupted') {
        rows.push({ seq, time, turn: event.data.turn, kind: 'turn-error', failed: true, code: 'TURN_INTERRUPTED' })
        continue
      }
      if (event.data.reason.kind !== 'error') continue
      // Admission can fail before routing, so the preceding model is not evidence for this row.
      rows.push({ seq, time, turn: event.data.turn, kind: 'turn-error', failed: true,
        ...failureFields(event.data.reason.error) })
    }
  }
  return rows.reverse()
}

/**
 * Build a diagnostic export without message bodies, provider errors, or memory metadata.
 * @param sessionId - the session the loaded window belongs to.
 * @param rows - filtered diagnostic rows from the loaded window.
 * @param hasMore - whether older session events have not been loaded.
 * @returns a JSON-serializable export.
 */
export function requestLogExport(sessionId: string, rows: readonly RequestLogRow[], hasMore: boolean) {
  return {
    sessionId,
    hasMore,
    rows: rows.map(({ memories: _memories, ...row }) => row),
  }
}

/**
 * Summarize recorded turn-to-first-token times using nearest-rank percentiles.
 * @param rows - filtered diagnostic rows; only the first token per turn qualifies.
 * @returns Sample count and percentiles, or undefined without a recorded sample.
 */
export function requestLogLatency(rows: readonly RequestLogRow[]): { count: number; p50: number; p95: number } | undefined {
  const samples = rows.flatMap(row => row.turnToFirstTokenMs === undefined ? [] : [row.turnToFirstTokenMs])
    .sort((left, right) => left - right)
  const p50 = samples[Math.ceil(samples.length * 0.50) - 1]
  const p95 = samples[Math.ceil(samples.length * 0.95) - 1]
  return p50 === undefined || p95 === undefined ? undefined : { count: samples.length, p50, p95 }
}

interface RequestLogCacheSample {
  readonly provider: string
  readonly model: string
  input: number
  cached: number
  measured: number
  total: number
}

/**
 * Sum cache-read and input tokens for completed responses, separately for each model route.
 * @param rows - filtered diagnostic rows; retries are displayed but excluded from totals.
 * @returns sample counts and totals for routes that reported cache reads.
 */
export function requestLogCacheSamples(rows: readonly RequestLogRow[]): readonly RequestLogCacheSample[] {
  const routes = new Map<string, RequestLogCacheSample>()
  for (const row of rows) {
    const { provider, model, cacheReadTokens, promptTokens } = row
    if (row.kind !== 'response' || row.failed === true || provider === undefined || model === undefined) continue
    const key = JSON.stringify([provider, model])
    let route = routes.get(key)
    if (route === undefined) {
      route = { provider, model, input: 0, cached: 0, measured: 0, total: 0 }
      routes.set(key, route)
    }
    route.total += 1
    if (cacheReadTokens === undefined || promptTokens === undefined || promptTokens <= 0) continue
    route.input += promptTokens
    route.cached += cacheReadTokens
    route.measured += 1
  }
  return [...routes.values()].filter(route => route.measured > 0)
}

/**
 * Match a diagnostic row by identifiers, status, or its local or ISO timestamp.
 * @param row - diagnostic metadata to search.
 * @param query - trimmed, lowercase query.
 * @returns whether the row matches the query.
 */
export function requestLogMatchesSearch(row: RequestLogRow, query: string): boolean {
  if (query === '' || String(row.turn) === query) return true
  return [row.provider, row.model, row.operation, row.operationId, row.code, row.requestId,
    row.toolArgumentDiagnostics?.transport, row.toolArgumentDiagnostics?.finishReason,
    row.status === undefined ? undefined : `HTTP ${row.status}`, `#${row.seq}`,
    new Date(row.time).toLocaleString(), new Date(row.time).toISOString(),
    ...(row.memories?.flatMap(memory => [memory.id, memory.title, memory.sourceChannel]) ?? [])]
    .some(value => value?.toLowerCase().includes(query))
}
