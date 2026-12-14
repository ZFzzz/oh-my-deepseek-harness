/**
 * Windowed reads: a read handle decodes only the prefix a requested slice
 * needs, and that slice must be identical to the slice of a full read. The
 * suite pins the physical encodings, cross-frame windows, out-of-range
 * windows, torn tails, and revision invalidation.
 */

import { Context } from '@deepseek-ai/cordis'
import {
  SessionId, SessionLogOffset, SESSION_FORMAT_VERSION,
} from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { SessionFormatUnsupportedError } from '@deepseek-ai/dsh-session-persistence'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eventLine, generationLogPath, toHeaderLine } from '../src/format.ts'
import { compressZstdFrame } from '../src/zstd.ts'

const SESSION_ID = SessionId('window-read')
/** Rows per frame: the runtime appends one frame per durable batch. */
const ROWS_PER_FRAME = 4
/** Complete-turn rows: turn open, step open, user message, step close, turn close. */
const EVENTS_PER_TURN = 5

const modes = ['zstd', 'none'] as const
let root: string
const contexts: Context[] = []

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'dsh-window-read-')) })
afterEach(async () => {
  try {
    for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

async function mount(compression: typeof modes[number]): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(JsonlSessionPersistence, { root, compression })
  return ctx
}

function meta(id: SessionId = SESSION_ID, seeded = false): SessionHeader {
  return {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: 1000,
    isSeeded: seeded,
    delegationDepth: 0,
  }
}

/**
 * Build one closed turn: heading events plus the two messages every turn pairs.
 * @param turn - one-based turn number.
 * @param firstSeq - seq of the first event.
 * @returns the turn's events in log order.
 */
function turn(turn: number, firstSeq: number): SessionEvent[] {
  return [
    { type: 'turn/start', seq: firstSeq, time: firstSeq, data: { turn } },
    { type: 'step/start', seq: firstSeq + 1, time: firstSeq + 1, data: { turn, step: 1 } },
    { type: 'user/message', seq: firstSeq + 2, time: firstSeq + 2, surfaceOp: 'append', data: {
      id: `user-${String(turn)}`,
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: `Question ${String(turn)}` }],
    } },
    { type: 'step/end', seq: firstSeq + 3, time: firstSeq + 3, data: { turn, step: 1 } },
    { type: 'turn/end', seq: firstSeq + 4, time: firstSeq + 4, data: { turn, reason: { kind: 'completed' } } },
  ] as SessionEvent[]
}

/**
 * Label one filler row by its seq so every row's text stays unique.
 * @param seq - the row's log position.
 * @returns the row label.
 */
function index0(seq: number): string {
  return `row ${String(seq)}`
}

/**
 * Build `turns` closed turns starting at seq 0.
 * @param turns - number of turns.
 * @returns the session's committed events.
 */
function log(turns: number): SessionEvent[] {
  return Array.from({ length: turns }, (_, index) => turn(index + 1, index * EVENTS_PER_TURN)).flat()
}

/**
 * Write one generation artifact in the configured physical encoding.
 * @param compression - physical encoding of the fixture.
 * @param rows - the artifact's events.
 * @param options - per-frame row count, header override, and raw byte suffix.
 * @returns the written path.
 */
async function store(
  compression: typeof modes[number],
  rows: readonly SessionEvent[],
  options: {
    rowsPerFrame?: number
    header?: SessionHeader
    tail?: Buffer
    inheritedEventCount?: number
  } = {},
): Promise<string> {
  const header = options.header ?? meta()
  const path = generationLogPath(root, header.cwd, header.id, SESSION_FORMAT_VERSION, compression)
  await mkdir(dirname(path), { recursive: true })
  const first = `${JSON.stringify(toHeaderLine(
    header,
    options.inheritedEventCount === undefined ? undefined : SessionLogOffset(options.inheritedEventCount),
  ))}\n`
  const perFrame = options.rowsPerFrame ?? ROWS_PER_FRAME
  const chunks = [first]
  for (let index = 0; index < rows.length; index += perFrame) {
    chunks.push(`${rows.slice(index, index + perFrame).map(row => eventLine(row)).join('\n')}\n`)
  }
  const bytes = compression === 'none'
    ? Buffer.from(chunks.join(''))
    : Buffer.concat(await Promise.all(chunks.map(chunk => compressZstdFrame(chunk))))
  await writeFile(path, options.tail === undefined ? bytes : Buffer.concat([bytes, options.tail]))
  return path
}

/**
 * Read one window through a fresh read handle.
 * @param ctx - mounted persistence backend.
 * @param offset - first logical event index.
 * @param length - maximum events; omitted reads the rest.
 * @param id - stored session to read.
 * @returns the window's events.
 */
async function window(
  ctx: Context,
  offset: number,
  length?: number,
  id: SessionId = SESSION_ID,
): Promise<readonly SessionEvent[]> {
  const handle = await ctx.sessionPersistence.open(id, 'read')
  try {
    const result = length === undefined ? await handle.read(offset) : await handle.read(offset, length)
    return result.events
  } finally {
    await handle.close()
  }
}

describe.each(modes)('windowed reads (%s)', (compression) => {
  it('returns the same events a full read slices for every window', async () => {
    const rows = log(6)
    await store(compression, rows)
    const ctx = await mount(compression)
    const full = await window(ctx, 0)
    expect(full).toEqual(rows)
    for (let offset = 0; offset <= rows.length + 1; offset += 1) {
      for (const length of [0, 1, 3, ROWS_PER_FRAME, ROWS_PER_FRAME + 1, rows.length]) {
        expect(await window(ctx, offset, length)).toEqual(rows.slice(offset, offset + length))
      }
      expect(await window(ctx, offset)).toEqual(rows.slice(offset))
    }
  })

  it('crosses frame boundaries without repeating or dropping records', async () => {
    const rows = log(8)
    await store(compression, rows, { rowsPerFrame: 3 })
    const ctx = await mount(compression)
    // Frame 0 holds 3 rows, so [1, 5) starts inside one frame and ends inside the next.
    expect(await window(ctx, 1, 4)).toEqual(rows.slice(1, 5))
    expect(await window(ctx, 2, 7)).toEqual(rows.slice(2, 9))
    expect(await window(ctx, 0, 3)).toEqual(rows.slice(0, 3))
  })

  it('returns an empty window at or past the end and keeps the aliasing state', async () => {
    const rows = log(3)
    await store(compression, rows)
    const ctx = await mount(compression)
    const handle = await ctx.sessionPersistence.open(SESSION_ID, 'read')
    try {
      expect(await handle.read(rows.length)).toEqual({ eventState: 'shared-frozen', events: [] })
      expect(await handle.read(rows.length + 5, 10)).toEqual({ eventState: 'shared-frozen', events: [] })
      expect((await handle.read(rows.length - 1, 1)).events).toEqual(rows.slice(-1))
    } finally {
      await handle.close()
    }
  })

  it('rejects negative and fractional window arguments', async () => {
    await store(compression, log(2))
    const ctx = await mount(compression)
    const handle = await ctx.sessionPersistence.open(SESSION_ID, 'read')
    try {
      await expect(handle.read(-1, 1)).rejects.toThrow(TypeError)
      await expect(handle.read(0, -1)).rejects.toThrow(TypeError)
      await expect(handle.read(0.5, 1)).rejects.toThrow(TypeError)
    } finally {
      await handle.close()
    }
  })

  it('serves the committed prefix and never the torn tail', async () => {
    const rows = log(3)
    const torn = compression === 'none'
      ? Buffer.from('{"type":"turn/start"')
      : (await compressZstdFrame('{"type":"turn/start"')).subarray(0, -1)
    await store(compression, rows, { tail: torn })
    const ctx = await mount(compression)
    expect(await window(ctx, 0)).toEqual(rows)
    expect(await window(ctx, 2, 10)).toEqual(rows.slice(2, 12))
    expect(await window(ctx, rows.length, 1)).toEqual([])
  })

  it('decodes across several read rounds of a large artifact', async () => {
    // Filler text keeps every frame well past the first 64 KiB read chunk, so a
    // late window and a full read both need several decoding rounds.
    const filler = 'filler '.repeat(24)
    const rows = Array.from({ length: 120 }, (_, index) => turn(index + 1, index * EVENTS_PER_TURN))
      .flat()
      .map(row => row.type === 'user/message'
        ? { ...row, data: { ...row.data, content: [{ type: 'text', text: `${index0(row.seq)} ${filler}` }] } }
        : row) as SessionEvent[]
    await store(compression, rows, { rowsPerFrame: 40 })
    const ctx = await mount(compression)
    const full = await window(ctx, 0)
    expect(full).toEqual(rows)
    const tail = rows.length - 7
    expect(await window(ctx, tail, 7)).toEqual(rows.slice(tail))
    expect(await window(ctx, 5, 40)).toEqual(rows.slice(5, 45))
  })

  it('derives the inherited cut of a seeded generation inside the window', async () => {
    const header = meta(SESSION_ID, true)
    const inherited = [
      { type: 'user/message', seq: 0, time: 1, surfaceOp: 'append', data: {
        id: 'inherited', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Earlier' }],
      } },
      { type: 'session/end-seed', seq: 1, time: 2, data: { inherited: true } },
    ] as SessionEvent[]
    const rows = [...inherited, ...turn(1, 2)]
    await store(compression, rows, { header, inheritedEventCount: 1 })
    const ctx = await mount(compression)
    const handle = await ctx.sessionPersistence.open(SESSION_ID, 'read')
    try {
      expect(handle.inheritedEventCount).toBe(SessionLogOffset(1))
      // The window starts after the marker; the cut still comes from the body.
      expect((await handle.read(2, 2)).events).toEqual(rows.slice(2, 4))
      expect((await handle.read(0, 1)).events).toEqual(rows.slice(0, 1))
    } finally {
      await handle.close()
    }
  })
})

describe('windowed reads (revision and damage)', () => {
  it('observes an append that lands after the handle opened', async () => {
    const rows = log(2)
    const path = await store('zstd', rows)
    const ctx = await mount('zstd')
    const handle = await ctx.sessionPersistence.open(SESSION_ID, 'read')
    try {
      expect((await handle.read(0, 4)).events).toEqual(rows.slice(0, 4))
      const appended = turn(3, 10)
      await appendFile(path, await compressZstdFrame(`${appended.map(row => eventLine(row)).join('\n')}\n`))
      expect((await handle.read(10, 5)).events).toEqual(appended)
      expect((await handle.read(0)).events).toEqual([...rows, ...appended])
    } finally {
      await handle.close()
    }
  })

  it('serves a window from a write handle after its own append', async () => {
    const rows = log(3)
    await store('none', rows)
    const ctx = await mount('none')
    const writer = await ctx.sessionPersistence.open(SESSION_ID, 'write')
    try {
      const appended = turn(4, rows.length)
      await writer.append(appended)
      // The append moved this handle's known length to the new end; a windowed
      // read must not read that as a shrink.
      expect((await writer.read(0, 3)).events).toEqual(rows.slice(0, 3))
      expect((await writer.read(rows.length, 5)).events).toEqual(appended)
      expect((await writer.read(0)).events).toEqual([...rows, ...appended])
    } finally {
      await writer.close()
    }
  })

  it('rejects a log that shrank below a previously observed window', async () => {
    const rows = log(4)
    const path = await store('none', rows)
    const ctx = await mount('none')
    const handle = await ctx.sessionPersistence.open(SESSION_ID, 'read')
    try {
      expect((await handle.read(0, 16)).events).toHaveLength(16)
      await writeFile(path, `${JSON.stringify(toHeaderLine(meta()))}\n${rows.slice(0, 4).map(row => eventLine(row)).join('\n')}\n`)
      // A window serves what the log still holds; only a read that reaches the
      // end proves the log shrank below the earlier prefix.
      expect((await handle.read(0, 2)).events).toEqual(rows.slice(0, 2))
      await expect(handle.read(0)).rejects.toThrow('shrank below a previously observed prefix')
    } finally {
      await handle.close()
    }
  })

  it('reports damage inside the requested window through the read, not the open', async () => {
    const rows = log(2)
    await store('none', rows)
    const ctx = await mount('none')
    const path = generationLogPath(root, undefined, SESSION_ID, SESSION_FORMAT_VERSION, 'none')
    await appendFile(path, `${JSON.stringify({ type: 'future/required', seq: 10, time: 11, data: {} })}\n`)
    const handle = await ctx.sessionPersistence.open(SESSION_ID, 'read')
    try {
      // The committed prefix before the foreign row still reads.
      expect((await handle.read(0, 4)).events).toEqual(rows.slice(0, 4))
      await expect(handle.read(0)).rejects.toBeInstanceOf(SessionFormatUnsupportedError)
    } finally {
      await handle.close()
    }
  })

  it('rejects a complete frame that ends inside a JSONL record', async () => {
    const rows = log(1)
    const path = await store('zstd', rows)
    await appendFile(path, await compressZstdFrame('{"type":"turn/start"'))
    const ctx = await mount('zstd')
    const handle = await ctx.sessionPersistence.open(SESSION_ID, 'read')
    try {
      await expect(handle.read(0)).rejects.toThrow(/complete frame contains a torn JSONL record/)
    } finally {
      await handle.close()
    }
  })

  it('keeps a historical generation unchanged while serving windows', async () => {
    const rows = log(2)
    const path = generationLogPath(root, undefined, SESSION_ID, 3, 'none')
    await mkdir(dirname(path), { recursive: true })
    const header = { type: 'session', version: 3, id: SESSION_ID, createdAt: 1000, isSeeded: false, delegationDepth: 0 }
    await writeFile(path, [JSON.stringify(header), ...rows.map(row => JSON.stringify(row))].join('\n') + '\n')
    const original = await readFile(path)
    const ctx = await mount('none')
    expect(await window(ctx, 0, 2)).toEqual(rows.slice(0, 2))
    expect(await window(ctx, 6, 2)).toEqual(rows.slice(6, 8))
    expect(await readFile(path)).toEqual(original)
  })
})
