/** Resumption and coverage of bounded patch reviews with no live model credentials. */
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseReviewDiff, reviewSlice } from '../src/chrome-pr-diff.ts'
import { createChromePRReview } from '../src/chrome-pr-review.ts'

function patch(count: number): string {
  return [
    'diff --git a/src/main.ts b/src/main.ts',
    '--- a/src/main.ts', '+++ b/src/main.ts', `@@ -0,0 +1,${count} @@`,
    ...Array.from({ length: count }, (_, i) => `+export const x${i + 1} = '${'z'.repeat(160)}'`), '',
  ].join('\n')
}

it('does not count a cut hunk and preserves deletion and addition addresses', () => {
  expect(parseReviewDiff(patch(3).replace(/^\+export const x3.*\n/mu, ''))).toBeUndefined()
  expect(parseReviewDiff(patch(3).replace('@@ -0,0 +1,3 @@', '@@ -0,0 +1,2 @@'))).toBeUndefined()
  const diff = parseReviewDiff('--- a/a.ts\n+++ b/a.ts\n@@ -8 +8 @@\n-old\n+new\n')!
  expect(reviewSlice(diff, 0, 128, 10)).toEqual({
    end: 2, first: { file: 'a.ts', old: 8 }, last: { file: 'a.ts', new: 8 },
    input: 'file "a.ts"\n8 - "-old"\n- 8 "+new"\n',
  })
  expect(reviewSlice(diff, 0, 1, 10)).toBeUndefined()
})

it('continues a sealed review after lost acknowledgement and desktop restart, then covers the tail', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nousquest-pr-review-'))
  const id = randomUUID()
  const selection = { provider: 'fixture', model: 'short' }
  const prompts = new Map<string, { request: string; text: string }>()
  let modelCalls = 0
  let submissions = 0
  const host = {
    fail: (code: string): never => { throw new Error(code) },
    async invoke(method: string, args?: object) {
      switch (method) {
        case 'session/modelCatalog':
          expect(args).toBeUndefined()
          return { default: selection, groups: [{ id: 'fixture', models: [{ id: 'short', contextWindow: 4096 }] }] }
        case 'session/create':
          return args
        case 'session/selectModel':
          expect(args).toMatchObject({ ...selection, saveDefault: false })
          return { selected: selection }
        case 'session/rename':
          return {}
        case 'session/prompt': {
          const { sessionId, requestId, content } = args as { sessionId: string; requestId: string; content: { text: string }[] }
          const text = content[0]!.text
          expect(text).not.toContain('export const x40 =') // fixture has only 39 lines
          expect(Buffer.byteLength(text)).toBeLessThan(4096 * 0.65)
          submissions++
          const previous = prompts.get(sessionId)
          if (previous) {
            expect(previous).toEqual({ request: requestId, text })
            return { accepted: true }
          }
          modelCalls++
          prompts.set(sessionId, { request: requestId, text })
          if (submissions === 1) throw new Error('host-transport-unavailable')
          return { accepted: true }
        }
        default: throw new Error(method)
      }
    },
    async poll(sessionId: string, turn: { request: string; accepted: boolean }) {
      const prompt = prompts.get(sessionId)
      expect(prompt?.request).toEqual(turn.request)
      if (modelCalls === 1) {
        if (!turn.accepted) throw new Error('turn-outcome-unknown')
        return { done: true, kind: 'max-tokens', text: 'Truncated' }
      }
      return { done: true, kind: 'completed', text: 'No issue in range.\nNQ_REVIEW_DONE' }
    },
  }
  try {
    let handle = createChromePRReview(directory, host)
    const diff = patch(39)
    const source = { kind: 'patch' as const, language: 'en' as const, label: 'fixture.diff', chunks: 2, digest: createHash('sha256').update(diff).digest('hex') }
    const first = { op: 'pr-put' as const, id, source, index: 0, text: diff.slice(0, 240) }
    const final = { ...first, index: 1, text: diff.slice(240) }
    await expect(handle(final)).rejects.toThrow('pr-upload-order')
    expect(await handle(first)).toMatchObject({ captured: 1, sealed: false })
    await expect(handle({ ...first, text: 'changed' })).rejects.toThrow('pr-snapshot-changed')
    await expect(handle({ op: 'pr-step', id })).rejects.toThrow('pr-upload-incomplete')
    handle = createChromePRReview(directory, host)
    expect(await handle(first)).toMatchObject({ captured: 1 })
    expect(await handle(final)).toMatchObject({ captured: 2, sealed: true })
    await expect(handle({ op: 'pr-step', id })).rejects.toThrow('host-transport-unavailable')
    handle = createChromePRReview(directory, host)
    expect(await handle({ op: 'pr-step', id })).toMatchObject({ status: 'paused', reviewed: 0, issue: { code: 'pr-outcome-unknown' } })
    expect(await handle({ op: 'pr-retry', id })).toMatchObject({ status: 'waiting', reviewed: 0 })
    expect(modelCalls).toBe(1)
    expect(submissions).toBe(2)
    expect(await handle({ op: 'pr-step', id })).toMatchObject({ status: 'ready', reviewed: 0 })
    expect(await handle({ op: 'pr-step', id })).toMatchObject({ status: 'waiting', reviewed: 0 })
    const firstBatch = await handle({ op: 'pr-step', id })
    expect(firstBatch).toMatchObject({ status: 'ready', batches: 1 })
    expect(prompts.get([...prompts.keys()][1]!)?.text).not.toContain('export const x8 =')
    handle = createChromePRReview(directory, host)
    expect(await handle({ op: 'pr-get', id })).toEqual(firstBatch)
    for (let pass = 0; pass < 50; pass++) {
      const next = await handle({ op: 'pr-step', id })
      if ('status' in next && next.status === 'done') break
    }
    const result = await handle({ op: 'pr-get', id })
    expect(result).toMatchObject({ status: 'done', reviewed: 39, rows: 39 })
    if (!('batches' in result) || typeof result.batches !== 'number') throw new Error('missing review count')
    let nextLine = 1
    for (let index = 0; index < result.batches; index++) {
      const batch = await handle({ op: 'pr-result', id, index })
      expect(batch).toMatchObject({ first: { new: nextLine }, text: 'No issue in range.' })
      if (!('last' in batch) || typeof batch.last !== 'object' || batch.last === null || !('new' in batch.last) || typeof batch.last.new !== 'number') throw new Error('missing last line')
      nextLine = batch.last.new + 1
    }
    expect(nextLine).toBe(40)
    const path = join(directory, 'pr-reviews', id, 'snapshot.txt')
    expect(await readFile(path, 'utf8')).toEqual(diff)
    await writeFile(path, diff.replace(/x39/u, 'y39'))
    await expect(handle({ op: 'pr-get', id })).rejects.toThrow('pr-snapshot-changed')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
