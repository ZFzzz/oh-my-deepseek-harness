/** Diagnostic metadata from recorded requests and terminal failures. */
import { describe, expect, it } from 'vitest'
import type { SessionLiveEventEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { createUserMessage, ProviderRequestId } from '@deepseek-ai/dsh-llm'
import type { LlmFailure } from '@deepseek-ai/dsh-llm/types'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import { requestLog, requestLogCacheSamples, requestLogExport, requestLogLatency, requestLogMatchesSearch } from '../src/client/chat/request-log.ts'

function entry(event: SessionEvent): SessionLiveEventEntry {
  return { type: 'event', event }
}

const failure = {
  code: 'IMAGE_URL_REJECTED', status: 400, requestId: ProviderRequestId('request-400'), message: 'provider response with private content',
} satisfies LlmFailure

const route = entry({ type: 'request/context', seq: SessionSeq(1), time: 1000, data: {
  provider: 'local-gateway', model: 'vision', contextWindow: 256_000,
} })

describe('request log', () => {
  it('uses recorded start times and the first emitted token of each loaded turn', () => {
    const turn = entry({ type: 'turn/start', seq: SessionSeq(1), time: 1000, data: { turn: 1 } })
    const step = entry({ type: 'step/start', seq: SessionSeq(2), time: 1030, data: { turn: 1, step: 1 } })
    const attempt = (seq: number, time: number) => entry({
      type: 'assistant/attempt', seq: SessionSeq(seq), time: time + 10,
      data: { turn: 1, step: 1, stream: [{ type: 'text-chunks', index: 0, time0: time, dt: [10], texts: ['', 'token'] }] },
    })
    const rows = requestLog([turn, step, attempt(3, 1100), attempt(4, 1200)])
    expect(rows[1]).toMatchObject({ preStepMs: 30, stepToFirstTokenMs: 80, turnToFirstTokenMs: 110 })
    expect(rows[0]?.turnToFirstTokenMs).toBeUndefined()
    expect(requestLogLatency(rows)).toEqual({ count: 1, p50: 110, p95: 110 })
    expect(requestLogLatency(requestLog([step, attempt(4, 1200)]))).toBeUndefined()
  })

  it('exports attachment counts and media types without identifiers or filenames', () => {
    const message = createUserMessage({ source: { kind: 'user' }, content: [
      { type: 'image', attachment: {
        attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`), mediaType: 'image/png',
        bytes: 25, width: 32, height: 32, name: 'private.png',
      } },
      { type: 'file', attachment: { attachmentId: AttachmentId(`sha256:${'b'.repeat(64)}`), bytes: 15, name: 'private.txt' } },
    ] })
    const rows = requestLog([entry({ type: 'user/message', seq: SessionSeq(2), time: 2000, surfaceOp: 'append', data: message })])
    const exported = requestLogExport('session-1', rows, false)
    expect(exported.rows).toEqual([{ seq: 2, time: 2000, turn: null, kind: 'attachments',
      attachments: { images: 1, files: 1, bytes: 40, imageTypes: ['image/png'] } }])
    expect(JSON.stringify(exported)).not.toMatch(/sha256|private/)
  })

  it('shows a rejected attempt with its route and HTTP fields without the provider response', () => {
    const attempt = entry({ type: 'assistant/attempt', seq: SessionSeq(2), time: 2000, data: {
      turn: 1, step: 1, stream: [{ type: 'chunk', time: 2000, chunk: {
        type: 'finish', reason: { kind: 'error', failure },
      } }],
    } })
    expect(requestLog([route, attempt])).toEqual([{
      seq: 2, time: 2000, turn: 1, step: 1, kind: 'attempt', provider: 'local-gateway', model: 'vision',
      contextWindow: 256_000, failed: true, code: 'IMAGE_URL_REJECTED', status: 400, requestId: 'request-400',
    }])
  })

  it('includes provider-aborted attempts in failures and redacts their payload on export', () => {
    const attempt = entry({ type: 'assistant/attempt', seq: SessionSeq(2), time: 2000, data: {
      turn: 1, step: 1, stream: [{ type: 'chunk', time: 2000, chunk: {
        type: 'finish', reason: { kind: 'aborted', failure: { ...failure, code: 'ABORTED' } },
      } }],
    } })
    const rows = requestLog([route, attempt]).filter(row => row.failed === true)
    expect(rows).toMatchObject([{ provider: 'local-gateway', model: 'vision', code: 'ABORTED', requestId: 'request-400' }])
    const exported = requestLogExport('session-1', rows, false)
    expect(exported.rows).toMatchObject([{ failed: true, code: 'ABORTED' }])
    expect(JSON.stringify(exported)).not.toContain(failure.message)
  })

  it('exports only diagnostic metadata for a rejected tool-call response', () => {
    const diagnostics = {
      transport: 'streaming', finishReason: 'tool_calls', outputLimit: 1024, fragments: 2, characters: 81,
    } as const
    const attempt = entry({ type: 'assistant/attempt', seq: SessionSeq(2), time: 2000, data: {
      turn: 1, step: 1, stream: [{ type: 'chunk', time: 2000, chunk: {
        type: 'finish', reason: { kind: 'error', failure: {
          code: 'INVALID_TOOL_STREAM', message: 'Private provider content',
          toolArgumentDiagnostics: { ...diagnostics, ...{ raw: 'private job parameters' } },
        } },
      } }],
    } })
    const rows = requestLog([route, attempt])
    expect(rows.filter(row => requestLogMatchesSearch(row, 'tool_calls'))).toHaveLength(1)
    const exported = requestLogExport('session-1', rows, false)
    expect(exported.rows[0]?.toolArgumentDiagnostics).toEqual(diagnostics)
    expect(JSON.stringify(exported)).not.toMatch(/private/i)
  })

  it('shows only metadata for the active recalled memories and clears it with the next snapshot', () => {
    const memory = { id: 'mem_pref', title: 'Reply language', sourceChannel: 'web', content: 'Prefer Chinese' }
    const message = createUserMessage({ content: [], source: { kind: 'user' } })
    const snapshot = entry({ type: 'user/message', seq: SessionSeq(2), time: 2000, surfaceOp: 'append', data: Object.assign({}, message, {
      source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'nq:durable-memory', text: `- ${JSON.stringify(memory)}` }] },
    }) })
    const cleared = entry({ type: 'user/message', seq: SessionSeq(4), time: 4000, surfaceOp: 'append', data: Object.assign({}, createUserMessage({
      content: [], source: { kind: 'user' },
    }), { source: { kind: 'runtime-context' } }) })
    const attempt = (seq: number) => entry({ type: 'assistant/attempt', seq: SessionSeq(seq), time: seq * 1000, data: {
      turn: 1, step: 1, stream: [],
    } })
    const rows = requestLog([route, snapshot, attempt(3), cleared, attempt(5)])
    expect(rows[1]?.memories).toEqual([{ id: 'mem_pref', title: 'Reply language', sourceChannel: 'web' }])
    expect(rows[0]?.memories).toBeUndefined()
    const exported = requestLogExport('session-1', rows, true)
    expect(exported).toMatchObject({ sessionId: 'session-1', hasMore: true, rows: [{ seq: 5 }, { seq: 3 }] })
    expect(JSON.stringify(exported)).not.toContain('mem_pref')
    expect(JSON.stringify(exported)).not.toContain('Prefer Chinese')
  })

  it('preserves zero cache hits and excludes checkpoints from the ordinary request log', () => {
    const rows = [route, entry({ type: 'assistant/attempt', seq: SessionSeq(2), time: 2000, data: {
      turn: 1, step: 1, stream: [{ type: 'chunk', time: 2000, chunk: {
        type: 'usage', usage: { inputTokens: 800, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 200 },
      } }],
    } }), entry({ type: 'turn/end', seq: SessionSeq(3), time: 3000, data: {
      turn: 1, reason: { kind: 'completed' },
    } })]
    expect(requestLog(rows)).toMatchObject([{ kind: 'attempt', promptTokens: 1000, cacheReadTokens: 0 }])
    expect(requestLog(rows, true)).toMatchObject([{ kind: 'checkpoint', seq: 3 }, { kind: 'attempt' }])
  })

  it('does not assign a terminal failure to the previous request model', () => {
    const ended = entry({ type: 'turn/end', seq: SessionSeq(3), time: 3000, data: {
      turn: 2, reason: { kind: 'error', error: failure },
    } })
    expect(requestLog([route, ended])).toEqual([{
      seq: 3, time: 3000, turn: 2, kind: 'turn-error', failed: true, code: 'IMAGE_URL_REJECTED', status: 400, requestId: 'request-400',
    }])
  })

  it('lists an interrupted turn as a failure without offering it as a completed checkpoint', () => {
    const ended = entry({ type: 'turn/end', seq: SessionSeq(3), time: 3000, data: {
      turn: 2, reason: { kind: 'interrupted' },
    } })
    expect(requestLog([route, ended], true)).toEqual([{
      seq: 3, time: 3000, turn: 2, kind: 'turn-error', failed: true, code: 'TURN_INTERRUPTED',
    }])
  })

  it('compares committed cache samples by route without treating missing counters as misses', () => {
    const row = { ...requestLog([entry({ type: 'assistant/attempt', seq: SessionSeq(2), time: 2000,
      data: { turn: 1, step: 1, stream: [] },
    })])[0]!, kind: 'response' as const, provider: 'local', model: 'one' }
    const samples = requestLogCacheSamples([
      { ...row, promptTokens: 1_000, cacheReadTokens: 940 },
      { ...row, promptTokens: 1_000, cacheReadTokens: 0 },
      { ...row, promptTokens: 9_999 },
      { ...row, kind: 'attempt', promptTokens: 8_000, cacheReadTokens: 0 },
      { ...row, model: 'two', promptTokens: 2_000, cacheReadTokens: 1_900 },
    ])
    expect(samples).toEqual([
      { provider: 'local', model: 'one', input: 2_000, cached: 940, measured: 2, total: 3 },
      { provider: 'local', model: 'two', input: 2_000, cached: 1_900, measured: 1, total: 1 },
    ])
  })

  it('matches a request by date or provider', () => {
    const ended = entry({ type: 'turn/end', seq: SessionSeq(3), time: 3000, data: {
      turn: 2, reason: { kind: 'error', error: failure },
    } })
    const [row] = requestLog([route, ended])
    expect(requestLogMatchesSearch(row!, '1970-01-01')).toBe(true)
    expect(requestLogMatchesSearch(row!, 'request-400')).toBe(true)
    expect(requestLogMatchesSearch(row!, 'other-provider')).toBe(false)
  })
})
