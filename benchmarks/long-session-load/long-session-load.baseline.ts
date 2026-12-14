/**
 * Read-only baseline for "opening a long Session": stage timings and memory for
 * one synthetic current-generation Session, measured through the production
 * persistence service. Prints one JSON report per requested size.
 *
 * Usage: tsx --expose-gc benchmarks/long-session-load/long-session-load.baseline.ts 5000 20000
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { zstdDecompressSync } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import {
  createAssistantMessage,
  createToolResultMessage,
  createUserMessage,
  ToolCallId,
} from '@deepseek-ai/dsh-llm'
import SessionStore, {
  interruptedTurnClosers,
  SESSION_FORMAT_VERSION,
  Session,
  SessionId,
  SessionLogOffset,
  SessionPreparation,
} from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import {
  eventLine,
  generationLogFilename,
  toHeaderLine,
} from '../../packages/session/session-persistence-jsonl/src/format.ts'
import { compressZstdFrame, scanZstdFrames } from '../../packages/session/session-persistence-jsonl/src/zstd.ts'

/** Session identity and fixed cwd of the synthetic workload. */
const SESSION_ID = 'bench-long-session'
const SESSION_CWD = '/bench'
/** Physical rows per Zstandard frame: the runtime appends one frame per durable batch. */
const ROWS_PER_FRAME = 500
/** First-screen window a client asks for; matches the shipped history page size. */
const FIRST_PAGE_EVENTS = 400
/** Every sixth turn carries one tool call/result round trip. */
const TOOL_EVERY = 6
/** Median source for each phase. */
const REPEATS = 3
/** Fixed creation time so fixtures are byte-stable across runs. */
const CREATED_AT = 1_700_000_000_000

interface PhaseStats {
  readonly samples: readonly number[]
  readonly median: number
  readonly min: number
  readonly max: number
}

interface SizeReport {
  readonly messages: number
  readonly turns: number
  readonly events: number
  readonly logicalBytes: number
  readonly compressedBytes: number
  readonly frames: number
  readonly buildMs: number
  readonly phases: Readonly<Record<string, PhaseStats>>
  readonly attribution: Readonly<Record<string, number>>
  readonly memoryMb: Readonly<Record<string, number>>
  readonly notes: readonly string[]
}

/** Deterministic user prose; the length is a reviewer-chosen constant. */
function userText(turn: number): string {
  return `Review synthetic change ${String(turn)}: keep ordering, validate output. ` + '检查增量渲染与投影恢复。 '.repeat(8)
}

/** Deterministic assistant prose. */
function assistantText(turn: number): string {
  return `Synthetic answer ${String(turn)}. ` + 'Preserve ordering and validate the reconstruction path. '.repeat(12)
}

/** Deterministic tool result body. */
function toolText(turn: number): string {
  return `Synthetic tool output ${String(turn)}.\n` + 'ok: processed 12 files\n'.repeat(20)
}

/**
 * Build one current-generation event log in memory.
 * @param messages - total user+assistant messages; two messages form one closed turn.
 * @returns the session's committed events in seq order.
 */
function buildEvents(messages: number): SessionEvent[] {
  const turns = Math.max(1, Math.round(messages / 2))
  const session = Session.create(SessionId(SESSION_ID))
  for (let turn = 1; turn <= turns; turn += 1) {
    session.append('turn/start', { turn })
    session.append('step/start', { turn, step: 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: userText(turn) }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const tool = turn % TOOL_EVERY === 0
    const callId = ToolCallId(`bench-call-${String(turn)}`)
    session.append('assistant/message', {
      turn,
      step: 1,
      stream: [],
      message: createAssistantMessage({
        source: { provider: 'bench', model: 'bench' },
        content: tool
          ? [
              { type: 'text', text: assistantText(turn) },
              { type: 'tool-call' as const, id: callId, name: 'bench_tool', arguments: '{"path":"src/x.ts"}' },
            ]
          : [{ type: 'text', text: assistantText(turn) }],
      }),
      usage: { inputTokens: 4000, outputTokens: 800 },
    }, { surfaceOp: 'append' })
    if (tool) {
      const call = session.append('tool/call', {
        turn, step: 1, callId, name: 'bench_tool', arguments: '{"path":"src/x.ts"}',
      })
      session.append('tool/result', {
        turn,
        step: 1,
        message: createToolResultMessage({
          callId,
          isError: false,
          content: [{ type: 'text', text: toolText(turn) }],
        }),
      }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] })
    }
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return [...session.snapshotEvents()]
}

/** Facts of one written fixture. */
interface FixtureFacts {
  readonly events: number
  readonly turns: number
  readonly logicalBytes: number
  readonly compressedBytes: number
  readonly frames: number
  readonly path: string
  readonly buildMs: number
}

/**
 * Materialize one synthetic Session as concatenated checksummed Zstandard frames.
 * @param root - private persistence root.
 * @param messages - total user+assistant messages.
 * @returns the written physical facts.
 */
async function writeFixture(root: string, messages: number): Promise<FixtureFacts> {
  const started = performance.now()
  const events = buildEvents(messages)
  const header: SessionHeader = {
    version: SESSION_FORMAT_VERSION,
    id: SessionId(SESSION_ID),
    createdAt: CREATED_AT,
    cwd: SESSION_CWD,
    isSeeded: false,
    delegationDepth: 0,
  } as SessionHeader
  const directory = join(root, '--bench--', SESSION_ID)
  await mkdir(directory, { recursive: true })
  const path = join(directory, generationLogFilename(SESSION_FORMAT_VERSION, 'zstd'))
  const frames: Buffer[] = []
  let logicalBytes = 0
  let compressedBytes = 0
  let frameCount = 0
  const headerLine = `${JSON.stringify(toHeaderLine(header))}\n`
  logicalBytes += Buffer.byteLength(headerLine)
  const headerFrame = await compressZstdFrame(headerLine)
  frames.push(headerFrame)
  compressedBytes += headerFrame.byteLength
  frameCount += 1
  for (let index = 0; index < events.length; index += ROWS_PER_FRAME) {
    const batch = events.slice(index, index + ROWS_PER_FRAME)
    const text = `${batch.map(event => eventLine(event)).join('\n')}\n`
    logicalBytes += Buffer.byteLength(text)
    const frame = await compressZstdFrame(text)
    frames.push(frame)
    compressedBytes += frame.byteLength
    frameCount += 1
  }
  await writeFile(path, Buffer.concat(frames))
  return {
    events: events.length,
    turns: Math.max(1, Math.round(messages / 2)),
    logicalBytes,
    compressedBytes,
    frames: frameCount,
    path,
    buildMs: performance.now() - started,
  }
}

function collectGarbage(): void {
  const gc = (globalThis as typeof globalThis & { gc?: () => void }).gc
  gc?.()
}

function memoryMb(): Record<string, number> {
  const usage = process.memoryUsage()
  const round = (bytes: number): number => Math.round(bytes / 104_857.6) / 10
  return {
    heapUsedMb: round(usage.heapUsed),
    externalMb: round(usage.external),
    rssMb: round(usage.rss),
    peakRssMb: round(process.resourceUsage().maxRSS * 1024),
  }
}

function summarize(samples: readonly number[]): PhaseStats {
  const sorted = [...samples].sort((left, right) => left - right)
  return {
    samples,
    median: sorted[Math.floor(sorted.length / 2)] as number,
    min: sorted[0] as number,
    max: sorted[sorted.length - 1] as number,
  }
}

/**
 * Sample one synchronous or asynchronous phase.
 * @param run - the phase body.
 * @param repeats - sample count.
 * @returns rounded per-sample timings plus their median.
 */
async function sample(run: () => Promise<unknown> | unknown, repeats = REPEATS): Promise<PhaseStats> {
  const samples: number[] = []
  for (let index = 0; index < repeats; index += 1) {
    collectGarbage()
    const started = performance.now()
    await run()
    samples.push(Math.round((performance.now() - started) * 10) / 10)
  }
  return summarize(samples)
}

/**
 * Mount one isolated persistence Host over a private root.
 * @param root - persistence root holding the fixture.
 * @returns the initialized plugin context.
 */
async function mountHost(root: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SessionStore)
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'zstd' })
  return ctx
}

/**
 * Sample a phase that must not reuse a prior decode: every sample mounts a fresh Host,
 * because the backend memoizes one decoded log per process revision.
 * @param root - persistence root holding the fixture.
 * @param run - the timed body; receives its private context.
 * @param repeats - sample count.
 * @returns per-sample timings plus their median.
 */
async function sampleCold(
  root: string,
  run: (ctx: Context) => Promise<unknown>,
  repeats = REPEATS,
  prepare?: (ctx: Context) => Promise<unknown>,
): Promise<PhaseStats> {
  const samples: number[] = []
  for (let index = 0; index < repeats; index += 1) {
    const ctx = await mountHost(root)
    try {
      await prepare?.(ctx)
      collectGarbage()
      const started = performance.now()
      await run(ctx)
      samples.push(Math.round((performance.now() - started) * 10) / 10)
    } finally {
      await ctx.fiber.dispose()
    }
  }
  return summarize(samples)
}

/**
 * Measure one synthetic size end to end.
 * @param messages - total user+assistant messages.
 * @returns the report for this size.
 */
async function measureSize(messages: number): Promise<SizeReport> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-long-session-'))
  const notes: string[] = []
  try {
    const fixture = await writeFixture(root, messages)
    const ctx = await mountHost(root)
    const id = SessionId(SESSION_ID)
    const baselineMemory = memoryMb()
    const phases: Record<string, PhaseStats> = {}
    phases.mount = await sample(async () => { await (await mountHost(root)).fiber.dispose() })
    phases.list = await sample(async () => { await ctx.sessionPersistence.list() })
    phases.stat = await sample(async () => { await ctx.sessionPersistence.stat(id) })
    phases.openRead = await sampleCold(root, async cold => {
      const handle = await cold.sessionPersistence.open(id, 'read')
      await handle.close()
    })
    phases.firstPageCold = await sampleCold(root, async cold => {
      const handle = await cold.sessionPersistence.open(id, 'read')
      await handle.read(0, FIRST_PAGE_EVENTS)
      await handle.close()
    })
    const tailReader = (cold: Context) => cold.sessionPersistence as unknown as {
      readTailPage?: (sessionId: SessionId, req: { maxMessages: number }) => Promise<unknown>
    }
    if (typeof tailReader(ctx).readTailPage === 'function') {
      phases.tailPageBuildAndReadCold = await sampleCold(root, async cold => {
        await rm(`${fixture.path}.idx`, { force: true })
        await tailReader(cold).readTailPage!(id, { maxMessages: 50 })
      })
      // Ensure index exists before sampling indexed tail-page cold reads.
      await tailReader(ctx).readTailPage!(id, { maxMessages: 50 })
      phases.tailPageIndexedCold = await sampleCold(root, async cold => {
        await tailReader(cold).readTailPage!(id, { maxMessages: 50 })
      })
    }
    let lastRead: Awaited<ReturnType<Awaited<ReturnType<typeof ctx.sessionPersistence.open>>['read']>> | undefined
    const readMemoryBefore = memoryMb()
    phases.fullReadCold = await sampleCold(root, async cold => {
      const handle = await cold.sessionPersistence.open(id, 'read')
      lastRead = await handle.read()
      await handle.close()
    })
    const openUntimed = async (cold: Context): Promise<void> => {
      const handle = await cold.sessionPersistence.open(id, 'read')
      await handle.close()
    }
    phases.readPageAfterOpen = await sampleCold(root, async cold => {
      const handle = await cold.sessionPersistence.open(id, 'read')
      const page = await handle.read(0, FIRST_PAGE_EVENTS)
      await handle.close()
      return page
    }, REPEATS, openUntimed)
    phases.readFullAfterOpen = await sampleCold(root, async cold => {
      const handle = await cold.sessionPersistence.open(id, 'read')
      const result = await handle.read()
      await handle.close()
      return result
    }, REPEATS, openUntimed)
    const readMemoryAfter = memoryMb()
    phases.fullReadWarm = await sample(async () => {
      const handle = await ctx.sessionPersistence.open(id, 'read')
      const result = await handle.read()
      await handle.close()
      return result
    })
    phases.firstPageWarm = await sample(async () => {
      const handle = await ctx.sessionPersistence.open(id, 'read')
      const page = await handle.read(0, FIRST_PAGE_EVENTS)
      await handle.close()
      return page
    })
    if (lastRead === undefined) throw new Error('full read produced no result')
    const reopened = await ctx.sessionPersistence.open(id, 'read')
    const seedEvents = [...lastRead.events, ...interruptedTurnClosers(lastRead.events)]
    const meta = structuredClone(reopened.header)
    const inheritedEventCount = reopened.inheritedEventCount
    await reopened.close()
    const eventState = lastRead.eventState
    phases.restore = await sample(async () => {
      const preparation = SessionPreparation.create(ctx.sessions.prepare(id, {
        seed: seedEvents,
        meta,
        inheritedEventCount,
        eventState,
      }))
      return preparation
    })
    const preparation = SessionPreparation.create(ctx.sessions.prepare(id, {
      seed: seedEvents,
      meta,
      inheritedEventCount,
      eventState,
    }))
    phases.projection = await sample(async () => {
      return ctx.sessionProjections.hydrate(preparation.session, {}, seedEvents, SessionLogOffset(0))
    })
    const afterMemory = memoryMb()

    const attribution: Record<string, number> = {}
    const fileStarted = performance.now()
    const raw = await readFile(fixture.path)
    attribution.readFileMs = Math.round((performance.now() - fileStarted) * 10) / 10
    const { frames } = scanZstdFrames(raw)
    const plaintext = frames.map(frame => zstdDecompressSync(raw.subarray(frame.start, frame.end)))
    const decompressed = Buffer.concat(plaintext)
    attribution.decompressedBytes = decompressed.byteLength
    attribution.frames = frames.length
    const decompressSamples: number[] = []
    for (let index = 0; index < REPEATS; index += 1) {
      const started = performance.now()
      for (const frame of frames) zstdDecompressSync(raw.subarray(frame.start, frame.end))
      decompressSamples.push(Math.round((performance.now() - started) * 10) / 10)
    }
    phases.decompress = summarize(decompressSamples)
    const parseSamples: number[] = []
    let rows = 0
    for (let index = 0; index < REPEATS; index += 1) {
      const started = performance.now()
      rows = 0
      let offset = 0
      while (offset < decompressed.length) {
        const newline = decompressed.indexOf(0x0A, offset)
        const end = newline === -1 ? decompressed.length : newline
        if (end > offset) {
          JSON.parse(decompressed.subarray(offset, end).toString('utf8'))
          rows += 1
        }
        offset = end + 1
      }
      parseSamples.push(Math.round((performance.now() - started) * 10) / 10)
    }
    attribution.rows = rows
    phases.parse = summarize(parseSamples)

    if (typeof (globalThis as { gc?: () => void }).gc !== 'function') {
      notes.push('gc unavailable: memory deltas include uncollected garbage; rerun with --expose-gc')
    }
    if (fixture.events !== lastRead.events.length) {
      notes.push(`event count mismatch: fixture ${String(fixture.events)} vs read ${String(lastRead.events.length)}`)
    }
    notes.push('projection phase registers no projection definitions here, so it measures the empty registry, not the shipped title/stats/outline folds')
    notes.push('client first screen not measured: Web/Client bundles and several Host packages have no built lib in this tree')
    notes.push('page cache is warm from fixture creation; numbers are warm-cache, single-process baselines')
    return {
      messages,
      turns: fixture.turns,
      events: fixture.events,
      logicalBytes: fixture.logicalBytes,
      compressedBytes: fixture.compressedBytes,
      frames: fixture.frames,
      buildMs: Math.round(fixture.buildMs),
      phases,
      attribution,
      memoryMb: {
        heapBeforeMb: baselineMemory.heapUsedMb ?? 0,
        heapAfterMb: afterMemory.heapUsedMb ?? 0,
        heapDeltaMb: Math.round(((afterMemory.heapUsedMb ?? 0) - (baselineMemory.heapUsedMb ?? 0)) * 10) / 10,
        coldReadHeapDeltaMb: Math.round(((readMemoryAfter.heapUsedMb ?? 0) - (readMemoryBefore.heapUsedMb ?? 0)) * 10) / 10,
        coldReadPeakRssMb: readMemoryAfter.peakRssMb ?? 0,
        peakRssMb: afterMemory.peakRssMb ?? 0,
        fileMb: Math.round(fixture.compressedBytes / 104_857.6) / 10,
      },
      notes,
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const sizes = process.argv.slice(2).map(value => Number(value)).filter(value => Number.isFinite(value) && value > 0)
if (sizes.length === 0) throw new Error('usage: long-session-load.baseline.ts <messages> [messages...]')
for (const size of sizes) {
  const report = await measureSize(size)
  process.stdout.write(`${JSON.stringify(report)}\n`)
}
