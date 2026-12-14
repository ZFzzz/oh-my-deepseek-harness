/**
 * Sidecar frame index and reverse tail-page reader for concatenated Zstandard
 * JSONL session logs.
 *
 * The sidecar (`<log>.idx`) is a pure disposable derived cache stamped with
 * the physical file identity (`dev:ino:size:mtimeNs:ctimeNs`). When valid,
 * reading the newest page of a long cold Session (`HistoryController.events`)
 * `pread`s and decompresses only the last 1–3 Zstandard frames covering the
 * requested message window instead of decoding the entire artifact from seq 0.
 *
 * Any mismatch, unsupported case (seeded session, torn final frame, open
 * interrupted turn needing closers, or corrupt bytes) returns `undefined` so
 * callers seamlessly fall back to the full validated decode path.
 *
 * @module dsh-session-persistence-jsonl/frame-index
 */

import { existsSync } from 'node:fs'
import { open, readFile, rename, rm, stat } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BigIntStats } from 'node:fs'
import {
  isAppendSurfaceEvent,
  KNOWN_SESSION_EVENT_TYPES,
  SessionLogOffset,
  SessionSeq,
} from '@deepseek-ai/dsh-session'
import type {
  SessionEvent,
  SessionHeader,
  SessionId,
  SessionLogOffset as SessionLogOffsetType,
  SessionSeqCursor,
} from '@deepseek-ai/dsh-session'
import { assertV4RowAdmission } from '@deepseek-ai/dsh-session-format-v3-to-v4'
import { assertZstdHeaderFrame, SessionLogScanner } from './format.ts'
import { createZstdFrameDecoder, scanZstdFrames, type ZstdFrameRange } from './zstd.ts'

const INDEX_VERSION = 1
const MESSAGE_TYPES = new Set(['user/message', 'assistant/message'])

interface NativeZstdScanResult {
  readonly headerJson: string
  readonly totalEvents: number
  readonly hasOpenTurn: boolean
  readonly frames: readonly ZstdFrameIndexEntry[]
}

interface NativeZstdScannerBinding {
  scanZstdSessionFrames(filePath: string): Promise<NativeZstdScanResult | null>
}

let cachedNativeZstdScanner: NativeZstdScannerBinding | null | undefined

function loadNativeZstdScanner(): NativeZstdScannerBinding | undefined {
  if (process.env.NQ_DISABLE_NATIVE === '1') return undefined
  if (cachedNativeZstdScanner !== undefined) return cachedNativeZstdScanner ?? undefined
  const req = createRequire(import.meta.url)
  const filename = `nq-native.${process.platform}-${process.arch}.node`
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates: string[] = []
  if (process.env.NQ_NATIVE_PATH) candidates.push(process.env.NQ_NATIVE_PATH)
  for (const rel of [
    join(here, '../../../native/nq-native/native', filename),
    join(here, '../../../../packages/native/nq-native/native', filename),
  ]) {
    const unpacked = rel.replace(/\.asar(?=[\\/])/u, '.asar.unpacked')
    if (unpacked !== rel) candidates.push(unpacked)
    candidates.push(rel)
  }
  try {
    const resolved = req.resolve(`@nousquest/nq-native/native/${filename}`)
    const unpacked = resolved.replace(/\.asar(?=[\\/])/u, '.asar.unpacked')
    if (unpacked !== resolved) candidates.unshift(unpacked)
    candidates.unshift(resolved)
  } catch {
    // Optional package not linked in node_modules.
  }
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      const mod = req(candidate) as Partial<NativeZstdScannerBinding>
      if (typeof mod.scanZstdSessionFrames === 'function') {
        cachedNativeZstdScanner = mod as NativeZstdScannerBinding
        return cachedNativeZstdScanner
      }
    } catch {
      // Incompatible ABI or unloadable addon -> fall back to pure TS.
    }
  }
  cachedNativeZstdScanner = null
  return undefined
}

/** Per-frame physical and logical summary stored in the sidecar index. */
export interface ZstdFrameIndexEntry {
  readonly byteOffset: number
  readonly byteLen: number
  readonly firstSeq: number
  readonly eventCount: number
  readonly appendMessageCount: number
  readonly turnStartCount: number
  readonly lastTurnStartSeq: number
}

/** Sidecar index payload persisted beside one current-generation `.jsonl.zstd` file. */
export interface ZstdSessionFrameIndex {
  readonly version: typeof INDEX_VERSION
  readonly fileIdentity: string
  readonly header: SessionHeader
  readonly inheritedEventCount: number
  readonly totalEvents: number
  /** True when the log ends inside an unclosed turn (requires interruptedTurnClosers fallback). */
  readonly hasOpenTurn: boolean
  readonly frames: readonly ZstdFrameIndexEntry[]
}

/** Request for one backwards-paginated tail slice of a cold Session log. */
export interface JsonlTailPageRequest {
  readonly beforeSeq?: number | undefined
  readonly throughSeq?: number | undefined
  readonly maxMessages: number
  readonly turnWindow?: {
    readonly minMessages: number
    readonly minTurns: number
  } | undefined
}

/** Result of one fast tail-page read; `undefined` signals fallback to full decode. */
export interface JsonlTailPageResult {
  readonly header: SessionHeader
  readonly inheritedEventCount: SessionLogOffsetType
  readonly cursor: SessionSeqCursor
  readonly events: readonly SessionEvent[]
  readonly hasMore: boolean
}

export function frameIndexPath(logFilePath: string): string {
  return `${logFilePath}.idx`
}

export function identityStringOf(info: BigIntStats): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

/** Summarize one contiguous batch of events belonging to a single Zstandard frame. */
export function summarizeFrameEvents(
  events: readonly SessionEvent[],
  byteOffset: number,
  byteLen: number,
  fallbackFirstSeq = 0,
): { entry: ZstdFrameIndexEntry; openTurnDelta: 'open' | 'close' | 'unchanged' } {
  let appendMessageCount = 0
  let turnStartCount = 0
  let lastTurnStartSeq = -1
  let openTurnDelta: 'open' | 'close' | 'unchanged' = 'unchanged'
  for (const event of events) {
    if (event.type === 'turn/start') {
      turnStartCount += 1
      lastTurnStartSeq = event.seq
      openTurnDelta = 'open'
    } else if (event.type === 'turn/end') {
      openTurnDelta = 'close'
    } else if (MESSAGE_TYPES.has(event.type) && isAppendSurfaceEvent(event)) {
      appendMessageCount += 1
    }
  }
  const firstSeq = events.length > 0 ? (events[0] as SessionEvent).seq : fallbackFirstSeq
  return {
    entry: {
      byteOffset,
      byteLen,
      firstSeq,
      eventCount: events.length,
      appendMessageCount,
      turnStartCount,
      lastTurnStartSeq,
    },
    openTurnDelta,
  }
}

async function writeIndexAtomicFailSoft(logFilePath: string, index: ZstdSessionFrameIndex): Promise<void> {
  const target = frameIndexPath(logFilePath)
  const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`
  try {
    const handle = await open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(index), 'utf8')
    } finally {
      await handle.close()
    }
    await rename(tmp, target)
  } catch {
    try { await rm(tmp, { force: true }) } catch { /* ignore */ }
  }
}

async function readStoredIndex(
  logFilePath: string,
  expectedIdentity: string,
  expectedId: SessionId,
): Promise<ZstdSessionFrameIndex | undefined> {
  try {
    const raw = await readFile(frameIndexPath(logFilePath), 'utf8')
    const parsed = JSON.parse(raw) as Partial<ZstdSessionFrameIndex>
    if (
      parsed.version !== INDEX_VERSION
      || parsed.fileIdentity !== expectedIdentity
      || typeof parsed.totalEvents !== 'number'
      || typeof parsed.inheritedEventCount !== 'number'
      || typeof parsed.hasOpenTurn !== 'boolean'
      || !Array.isArray(parsed.frames)
      || typeof parsed.header !== 'object'
      || parsed.header === null
      || parsed.header.id !== expectedId
    ) {
      return undefined
    }
    return parsed as ZstdSessionFrameIndex
  } catch {
    return undefined
  }
}

/**
 * Incrementally update the sidecar index after a durable Zstandard append.
 * Fail-soft: any error leaves the authoritative `.jsonl.zstd` log untouched.
 */
export async function updateFrameIndexAfterAppendFailSoft(
  logFilePath: string,
  header: SessionHeader,
  inheritedEventCount: number,
  appendedByteOffset: number,
  appendedByteLen: number,
  events: readonly SessionEvent[],
): Promise<void> {
  if (header.isSeeded || events.length === 0) return
  try {
    const afterInfo = await stat(logFilePath, { bigint: true })
    const afterIdentity = identityStringOf(afterInfo)
    const existingRaw = await readFile(frameIndexPath(logFilePath), 'utf8').catch(() => undefined)
    let frames: ZstdFrameIndexEntry[]
    let totalEvents: number
    let hasOpenTurn: boolean
    if (existingRaw !== undefined) {
      const existing = JSON.parse(existingRaw) as Partial<ZstdSessionFrameIndex>
      if (
        existing.version === INDEX_VERSION
        && Array.isArray(existing.frames)
        && typeof existing.totalEvents === 'number'
        && typeof existing.hasOpenTurn === 'boolean'
        && existing.header?.id === header.id
      ) {
        const lastFrame = existing.frames[existing.frames.length - 1]
        const expectedOffset = lastFrame === undefined ? appendedByteOffset : lastFrame.byteOffset + lastFrame.byteLen
        if (expectedOffset === appendedByteOffset && existing.totalEvents === (events[0] as SessionEvent).seq) {
          frames = [...existing.frames]
          totalEvents = existing.totalEvents
          hasOpenTurn = existing.hasOpenTurn
        } else {
          // Existing index is out of sync; drop it so next read rebuilds cleanly.
          await rm(frameIndexPath(logFilePath), { force: true }).catch(() => {})
          return
        }
      } else {
        await rm(frameIndexPath(logFilePath), { force: true }).catch(() => {})
        return
      }
    } else if ((events[0] as SessionEvent).seq === 0) {
      frames = []
      totalEvents = 0
      hasOpenTurn = false
    } else {
      return
    }
    const { entry, openTurnDelta } = summarizeFrameEvents(events, appendedByteOffset, appendedByteLen, totalEvents)
    frames.push(entry)
    totalEvents += entry.eventCount
    if (openTurnDelta === 'open') hasOpenTurn = true
    else if (openTurnDelta === 'close') hasOpenTurn = false
    await writeIndexAtomicFailSoft(logFilePath, {
      version: INDEX_VERSION,
      fileIdentity: afterIdentity,
      header,
      inheritedEventCount,
      totalEvents,
      hasOpenTurn,
      frames,
    })
  } catch {
    // Fail-soft: derived cache never blocks or fails durable appends.
  }
}

/** Write an initial sidecar index immediately after materializing a fresh Zstd session log. */
export async function writeInitialFrameIndexFailSoft(
  logFilePath: string,
  header: SessionHeader,
  inheritedEventCount: number,
  headerFrameLen: number,
  eventFrameLen: number,
  events: readonly SessionEvent[],
): Promise<void> {
  if (header.isSeeded) return
  try {
    const info = await stat(logFilePath, { bigint: true })
    const frames: ZstdFrameIndexEntry[] = []
    let hasOpenTurn = false
    if (events.length > 0 && eventFrameLen > 0) {
      const { entry, openTurnDelta } = summarizeFrameEvents(events, headerFrameLen, eventFrameLen, 0)
      frames.push(entry)
      hasOpenTurn = openTurnDelta === 'open'
    }
    await writeIndexAtomicFailSoft(logFilePath, {
      version: INDEX_VERSION,
      fileIdentity: identityStringOf(info),
      header,
      inheritedEventCount,
      totalEvents: events.length,
      hasOpenTurn,
      frames,
    })
  } catch {
    // Fail-soft.
  }
}

/**
 * Scan one complete `.jsonl.zstd` artifact to build its sidecar index in a
 * single streaming pass without retaining all decoded events in memory.
 */
async function buildFrameIndex(
  logFilePath: string,
  expectedId: SessionId,
  signal?: AbortSignal,
): Promise<ZstdSessionFrameIndex | undefined> {
  signal?.throwIfAborted()
  const before = await stat(logFilePath, { bigint: true })
  const beforeId = identityStringOf(before)

  // Fast off-main-thread Rust path: reads, scans Zstd frames, and parses minimal
  // seq/type/surfaceOp fields in a background thread without copying the full
  // compressed log or allocating JS event objects on the Node event loop.
  const nativeScanner = loadNativeZstdScanner()
  if (nativeScanner !== undefined) {
    try {
      const scanned = await nativeScanner.scanZstdSessionFrames(logFilePath)
      signal?.throwIfAborted()
      const after = await stat(logFilePath, { bigint: true })
      if (beforeId !== identityStringOf(after)) return undefined
      if (scanned === null) return undefined
      const headerBuf = Buffer.from(`${scanned.headerJson}\n`, 'utf8')
      assertZstdHeaderFrame(headerBuf)
      const header = new SessionLogScanner(headerBuf).header
      if (header.id !== expectedId || header.isSeeded) return undefined
      const index: ZstdSessionFrameIndex = {
        version: INDEX_VERSION,
        fileIdentity: beforeId,
        header,
        inheritedEventCount: 0,
        totalEvents: scanned.totalEvents,
        hasOpenTurn: scanned.hasOpenTurn,
        frames: scanned.frames,
      }
      await writeIndexAtomicFailSoft(logFilePath, index)
      return index
    } catch {
      return undefined
    }
  }

  const bytes = await readFile(logFilePath)
  signal?.throwIfAborted()
  const after = await stat(logFilePath, { bigint: true })
  if (beforeId !== identityStringOf(after)) return undefined

  const { frames, tornStart } = scanZstdFrames(bytes)
  if (frames.length === 0 || tornStart !== undefined) return undefined

  const decoder = createZstdFrameDecoder()
  try {
    const iter = decoder.decode(bytes, frames)
    const first = iter.next()
    if (first.done) return undefined
    assertZstdHeaderFrame(first.value)
    const header = new SessionLogScanner(first.value).header
    if (header.id !== expectedId || header.isSeeded) return undefined

    const entries: ZstdFrameIndexEntry[] = []
    let totalEvents = 0
    let hasOpenTurn = false

    let frameIdx = 1
    for (const plaintext of iter) {
      signal?.throwIfAborted()
      const range = frames[frameIdx] as ZstdFrameRange
      frameIdx += 1
      let pos = 0
      let eventCount = 0
      let appendMessageCount = 0
      let turnStartCount = 0
      let lastTurnStartSeq = -1
      const firstSeq = totalEvents
      while (pos < plaintext.length) {
        const nl = plaintext.indexOf(0x0A, pos)
        if (nl === -1) return undefined // torn JSONL record inside complete frame -> fallback
        const lineText = plaintext.toString('utf8', pos, nl)
        pos = nl + 1
        if (lineText.length === 0) continue
        const row = JSON.parse(lineText) as { seq?: unknown; type?: unknown; surfaceOp?: unknown }
        if (row.seq !== totalEvents) return undefined
        if (row.type === 'turn/start') {
          turnStartCount += 1
          lastTurnStartSeq = totalEvents
          hasOpenTurn = true
        } else if (row.type === 'turn/end') {
          hasOpenTurn = false
        } else if (typeof row.type === 'string' && MESSAGE_TYPES.has(row.type) && row.surfaceOp === 'append') {
          appendMessageCount += 1
        }
        eventCount += 1
        totalEvents += 1
      }
      entries.push({
        byteOffset: range.start,
        byteLen: range.end - range.start,
        firstSeq,
        eventCount,
        appendMessageCount,
        turnStartCount,
        lastTurnStartSeq,
      })
    }

    const index: ZstdSessionFrameIndex = {
      version: INDEX_VERSION,
      fileIdentity: beforeId,
      header,
      inheritedEventCount: 0,
      totalEvents,
      hasOpenTurn,
      frames: entries,
    }
    await writeIndexAtomicFailSoft(logFilePath, index)
    return index
  } catch {
    return undefined
  } finally {
    decoder.close()
  }
}

/** Parse and V4-admit all event rows inside a contiguous range of decompressed Zstd frames. */
function decodeFrameSliceEvents(
  rawBytes: Buffer,
  frames: readonly ZstdFrameIndexEntry[],
  baseByteOffset: number,
  expectedFirstSeq: number,
): SessionEvent[] | undefined {
  const ranges: ZstdFrameRange[] = frames.map(frame => ({
    start: frame.byteOffset - baseByteOffset,
    end: frame.byteOffset - baseByteOffset + frame.byteLen,
  }))
  const decoder = createZstdFrameDecoder()
  const events: SessionEvent[] = []
  let nextSeq = expectedFirstSeq
  try {
    for (const plaintext of decoder.decode(rawBytes, ranges)) {
      let pos = 0
      while (pos < plaintext.length) {
        const nl = plaintext.indexOf(0x0A, pos)
        if (nl === -1) return undefined
        const lineText = plaintext.toString('utf8', pos, nl)
        pos = nl + 1
        if (lineText.length === 0) continue
        const decoded = JSON.parse(lineText) as SessionEvent
        assertV4RowAdmission(decoded, KNOWN_SESSION_EVENT_TYPES)
        if (decoded.seq !== nextSeq) return undefined
        events.push(decoded)
        nextSeq += 1
      }
    }
  } catch {
    return undefined
  } finally {
    decoder.close()
  }
  return events
}

/**
 * Fast tail-page read over a current-generation `.jsonl.zstd` file using its
 * sidecar frame index. Decodes only the trailing Zstd frames needed to satisfy
 * `request.maxMessages` (and optional `turnWindow`), returning `undefined`
 * whenever a fallback to the full validated decode path is safer.
 */
export async function readZstdTailPage(
  logFilePath: string,
  expectedId: SessionId,
  request: JsonlTailPageRequest,
  signal?: AbortSignal,
): Promise<JsonlTailPageResult | undefined> {
  signal?.throwIfAborted()
  let info: BigIntStats
  try {
    info = await stat(logFilePath, { bigint: true })
  } catch {
    return undefined
  }
  const identityStr = identityStringOf(info)
  let index = await readStoredIndex(logFilePath, identityStr, expectedId)
  if (index === undefined) {
    index = await buildFrameIndex(logFilePath, expectedId, signal)
    if (index === undefined) return undefined
  }
  // Open turns need interruptedTurnClosers; seeded sessions need inherited cut validation.
  if (index.hasOpenTurn || index.header.isSeeded) return undefined

  const maxCursor = index.totalEvents - 1
  const cursor: SessionSeqCursor = request.throughSeq === undefined
    ? (maxCursor === -1 ? -1 : SessionSeq(maxCursor))
    : (request.throughSeq === -1 ? -1 : SessionSeq(request.throughSeq))
  if (cursor > maxCursor) return undefined

  const endSeqExclusive = Math.min(cursor + 1, request.beforeSeq ?? cursor + 1)
  if (endSeqExclusive <= 0 || index.frames.length === 0) {
    return {
      header: index.header,
      inheritedEventCount: SessionLogOffset(index.inheritedEventCount),
      cursor,
      events: [],
      hasMore: false,
    }
  }

  // Locate the last frame covering `endSeqExclusive - 1`.
  let endFrameIdx = index.frames.length - 1
  while (endFrameIdx > 0 && (index.frames[endFrameIdx] as ZstdFrameIndexEntry).firstSeq >= endSeqExclusive) {
    endFrameIdx -= 1
  }

  // Walk backwards until we cover the requested message + turn budget.
  let startFrameIdx = endFrameIdx
  let accumMessages = 0
  let accumTurns = 0
  const needMessages = request.maxMessages
  const needTurns = request.turnWindow?.minTurns ?? 0
  const needMinMessages = request.turnWindow?.minMessages ?? 0
  for (let i = endFrameIdx; i >= 0; i -= 1) {
    const frame = index.frames[i] as ZstdFrameIndexEntry
    startFrameIdx = i
    accumMessages += frame.appendMessageCount
    accumTurns += frame.turnStartCount
    const satisfiedByCount = accumMessages >= needMessages
    const satisfiedByTurn = request.turnWindow !== undefined
      && accumTurns >= needTurns
      && accumMessages >= needMinMessages
    if (satisfiedByCount || satisfiedByTurn) break
  }
  // Include 1 extra preceding frame as a safety buffer for sourceEventSeqs crossing a frame boundary.
  if (startFrameIdx > 0) startFrameIdx -= 1

  const selectedFrames = index.frames.slice(startFrameIdx, endFrameIdx + 1)
  const firstFrame = selectedFrames[0] as ZstdFrameIndexEntry
  const lastFrame = selectedFrames[selectedFrames.length - 1] as ZstdFrameIndexEntry
  const spanBytes = (lastFrame.byteOffset + lastFrame.byteLen) - firstFrame.byteOffset

  const handle = await open(logFilePath, 'r')
  const rawSlice = Buffer.allocUnsafe(spanBytes)
  try {
    let filled = 0
    while (filled < spanBytes) {
      signal?.throwIfAborted()
      const { bytesRead } = await handle.read(rawSlice, filled, spanBytes - filled, firstFrame.byteOffset + filled)
      if (bytesRead === 0) return undefined
      filled += bytesRead
    }
  } finally {
    await handle.close()
  }
  signal?.throwIfAborted()

  const decodedEvents = decodeFrameSliceEvents(rawSlice, selectedFrames, firstFrame.byteOffset, firstFrame.firstSeq)
  if (decodedEvents === undefined || decodedEvents.length === 0) return undefined

  const baseSeq = firstFrame.firstSeq
  const localEnd = endSeqExclusive - baseSeq
  if (localEnd <= 0 || localEnd > decodedEvents.length) return undefined

  // Exact same backwards pagination cut as `HistoryController` / `paginate()`.
  let count = 0
  let turns = 0
  let cutSeq = baseSeq
  let cutFound = false
  for (let idx = localEnd - 1; idx >= 0; idx -= 1) {
    const event = decodedEvents[idx] as SessionEvent
    if (request.turnWindow !== undefined && event.type === 'turn/start') {
      turns += 1
      if (count >= request.turnWindow.minMessages && turns >= request.turnWindow.minTurns) {
        cutSeq = event.seq
        cutFound = true
        break
      }
    }
    if (!MESSAGE_TYPES.has(event.type) || !isAppendSurfaceEvent(event)) continue
    count += 1
    let groupStart = event.seq
    const sources = event.sourceEventSeqs
    if (sources !== undefined) {
      for (const source of sources) {
        if (source < groupStart) groupStart = source
      }
    }
    if (count >= request.maxMessages) {
      cutSeq = groupStart
      cutFound = true
      break
    }
  }

  // If a sourceEventSeq reached before our loaded window or budget wasn't met despite earlier frames, fall back cleanly.
  if (cutSeq < baseSeq || (!cutFound && startFrameIdx > 0)) return undefined

  const pageEvents = decodedEvents.slice(cutSeq - baseSeq, localEnd)
  return {
    header: index.header,
    inheritedEventCount: SessionLogOffset(index.inheritedEventCount),
    cursor,
    events: pageEvents,
    hasMore: cutSeq > 0,
  }
}
