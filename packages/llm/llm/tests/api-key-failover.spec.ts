import { expect, it, vi } from 'vitest'
import { LlmError, streamWithApiKeyFallback } from '../src/index.ts'
import type { StreamChunk } from '../src/types.ts'

const denial = new LlmError('key rejected', 'AUTH', { status: 401 })
const failed: StreamChunk = { type: 'finish', reason: { kind: 'error', failure: denial.failure } }
const start: StreamChunk = { type: 'block-start', index: 0, blockType: 'text' }

async function* chunks(...values: StreamChunk[]): AsyncGenerator<StreamChunk> {
  for (const value of values) yield await Promise.resolve(value)
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const output: StreamChunk[] = []
  for await (const chunk of stream) output.push(chunk)
  return output
}

it('does not change keys when a response has already started', async () => {
  const attempt = vi.fn(() => chunks(start, failed))
  expect(await collect(streamWithApiKeyFallback([1, 2], undefined, attempt))).toEqual([start, failed])
  expect(attempt).toHaveBeenCalledExactlyOnceWith(1)
})

it('returns the last rejection after trying each key once', async () => {
  const attempt = vi.fn(() => chunks(failed))
  expect(await collect(streamWithApiKeyFallback([1, 2], undefined, attempt))).toEqual([failed])
  expect(attempt.mock.calls).toHaveLength(2)
})

it('does not try a backup if the caller cancels during a rejection', async () => {
  const abort = new AbortController()
  const attempt = vi.fn(() => {
    abort.abort()
    return chunks(failed)
  })
  expect(await collect(streamWithApiKeyFallback([1, 2], abort.signal, attempt))).toEqual([failed])
  expect(attempt).toHaveBeenCalledExactlyOnceWith(1)
})

it('rotates through all backup keys on 404/400/500 model access failures until one succeeds', async () => {
  const okChunk: StreamChunk = { type: 'finish', reason: { kind: 'stop' } }
  const err404: StreamChunk = { type: 'finish', reason: { kind: 'error', failure: new LlmError('model not allowed on key 1', 'PROVIDER_ERROR', { status: 404 }).failure } }
  const err500: StreamChunk = { type: 'finish', reason: { kind: 'error', failure: new LlmError('upstream failed on key 2', 'PROVIDER_ERROR', { status: 500 }).failure } }
  const attempt = vi.fn((key: number) => (key === 1 ? chunks(err404) : key === 2 ? chunks(err500) : chunks(start, okChunk)))

  expect(await collect(streamWithApiKeyFallback([1, 2, 3], undefined, attempt))).toEqual([start, okChunk])
  expect(attempt.mock.calls).toEqual([[1], [2], [3]])
})

it('does not switch keys on context-window overflow or unsupported local content', async () => {
  const overflow: StreamChunk = { type: 'finish', reason: { kind: 'error', failure: new LlmError('too long', 'CONTEXT_WINDOW_EXCEEDED', { status: 400 }).failure } }
  const attempt = vi.fn(() => chunks(overflow))
  expect(await collect(streamWithApiKeyFallback([1, 2], undefined, attempt))).toEqual([overflow])
  expect(attempt).toHaveBeenCalledExactlyOnceWith(1)
})
