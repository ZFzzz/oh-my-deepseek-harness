/**
 * Windowed physical reads for one stored generation. A window read decodes only
 * the bytes from the header through the last record the requested logical slice
 * needs, feeds them to the same {@link SessionLogScanner} a full read uses, and
 * lets the format catalog validate the decoded prefix. Bytes past the window
 * stay undecoded, so a first-page read of a long Session costs the header frame
 * plus the frames covering that page instead of the whole artifact.
 *
 * A read that reaches the artifact end is the full read: it keeps the complete
 * trailing-record check, the torn-final-frame recovery, and the inherited-cut
 * derivation of the non-windowed path.
 *
 * @module dsh-session-persistence-jsonl/window
 */

import type { BigIntStats } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { open, stat } from 'node:fs/promises'
import type { SessionEvent, SessionHeader, SessionLogOffset as SessionLogOffsetType } from '@deepseek-ai/dsh-session'
import { assertZstdHeaderFrame, SessionLogScanner } from './format.ts'
import type { JsonlCompression } from './format.ts'
import { createZstdFrameDecoder, decompressZstdPrefix, scanZstdFrames } from './zstd.ts'

/** Bytes requested by the first read; one durable batch frame is far smaller. */
const FIRST_CHUNK_BYTES = 64 * 1024
/** Largest chunk requested by one subsequent read. */
const MAX_CHUNK_BYTES = 1024 * 1024

/** One logical window request against a stored generation. */
export interface JsonlWindowRequest {
  /** Absolute path of the selected generation. */
  readonly path: string
  /** Physical encoding of that generation. */
  readonly compression: JsonlCompression
  /** First logical event index to retain. */
  readonly offset: number
  /** Maximum number of events to retain; `Number.MAX_SAFE_INTEGER` reads the rest. */
  readonly length: number
  /** Optional cancellation observed between chunk reads and frame decodes. */
  readonly signal?: AbortSignal | undefined
}

/** The validated logical prefix one window read decoded. */
export interface JsonlWindowRead {
  /** Header line the artifact carries. */
  readonly meta: SessionHeader
  /** Inherited cut the decoded prefix declares; `0` for an unseeded prefix. */
  readonly inheritedEventCount: SessionLogOffsetType
  /** Decoded contiguous prefix, in log order; the caller slices the window out of it. */
  readonly events: SessionEvent[]
  /**
   * Whether the decode reached the artifact end. Only then is `events` the
   * whole logical log and the trailing-record check meaningful.
   */
  readonly complete: boolean
  /** Physical offset of an interrupted final append, when the decode reached one. */
  readonly tornTruncateTo: number | undefined
  /** Events recovered from that interrupted append, in log order. */
  readonly recoveredTail: SessionEvent[]
  /** Physical identity the read verified on both sides; the revision of what it decoded. */
  readonly identity: WindowFileIdentity
}

/** Physical file version a window read proved stable. */
export interface WindowFileIdentity {
  /** Device number. */
  readonly dev: bigint
  /** Inode number. */
  readonly ino: bigint
  /** File size in bytes. */
  readonly size: bigint
  /** Modification time in nanoseconds. */
  readonly mtimeNs: bigint
  /** Change time in nanoseconds. */
  readonly ctimeNs: bigint
}

/** Sequential reader that grows its buffer geometrically (amortized O(N)) and reports the file end. */
class GrowingSource {
  private storage: Buffer = Buffer.allocUnsafe(FIRST_CHUNK_BYTES)
  private length = 0
  private finished = false
  private chunkBytes = FIRST_CHUNK_BYTES

  /** @param handle - open read handle positioned at the file start. */
  constructor(private readonly handle: FileHandle) {}

  /** Bytes read so far, from offset 0. */
  get bytes(): Buffer {
    return this.storage.subarray(0, this.length)
  }

  /** Whether the file end has been reached. */
  get eof(): boolean {
    return this.finished
  }

  /**
   * Append the next chunk using amortized capacity doubling instead of O(N^2) Buffer.concat.
   * @returns whether new bytes were appended; `false` at the file end.
   */
  async more(): Promise<boolean> {
    if (this.finished) return false
    const needed = this.length + this.chunkBytes
    if (needed > this.storage.length) {
      let nextCapacity = Math.max(this.storage.length * 2, needed)
      while (nextCapacity < needed) nextCapacity *= 2
      const grown = Buffer.allocUnsafe(nextCapacity)
      if (this.length > 0) this.storage.copy(grown, 0, 0, this.length)
      this.storage = grown
    }
    const { bytesRead } = await this.handle.read(this.storage, this.length, this.chunkBytes, null)
    if (bytesRead === 0) {
      this.finished = true
      return false
    }
    this.length += bytesRead
    this.chunkBytes = Math.min(this.chunkBytes * 2, MAX_CHUNK_BYTES)
    return true
  }
}

/**
 * Whether the decoded prefix covers the requested window and can be finished.
 * A seeded generation also needs its inherited end-seed marker, because the
 * finish step derives the inherited cut from it.
 * @param scanner - scanner fed with the decoded prefix so far.
 * @param target - exclusive event index the window needs.
 * @returns true once `finish()` can report this prefix.
 */
function windowSatisfied(scanner: SessionLogScanner, target: number): boolean {
  if (scanner.checkpoint().eventCount < target) return false
  return !scanner.header.isSeeded || scanner.sawInheritedMarker
}

/** Decoded prefix plus what the reader learned about the end of the artifact. */
interface DecodedPrefix {
  readonly scanner: SessionLogScanner
  /** Whether the decode consumed every byte of the artifact. */
  readonly reachedEnd: boolean
  /** Physical offset of an incomplete final frame or line, when the end was reached. */
  readonly tornStart: number | undefined
  /** Event count the complete records reached before any recovered tail. */
  readonly committedEvents: number
}

/**
 * Decode Zstandard frames until the buffered bytes satisfy the window or reach the file end.
 * @param source - growing reader over the artifact.
 * @param target - exclusive event index the window needs.
 * @param signal - optional cancellation.
 * @returns the decoded prefix, or undefined for an empty file.
 */
async function decodeZstdPrefix(
  source: GrowingSource,
  target: number,
  signal?: AbortSignal,
): Promise<DecodedPrefix | undefined> {
  let scanFrom = 0
  let scanner: SessionLogScanner | undefined
  for (;;) {
    if (scanner !== undefined && windowSatisfied(scanner, target)) {
      return {
        scanner, reachedEnd: false, tornStart: undefined, committedEvents: scanner.checkpoint().eventCount,
      }
    }
    const scanned = scanZstdFrames(source.bytes.subarray(scanFrom))
    const frames = scanned.frames.map(frame => ({ start: frame.start + scanFrom, end: frame.end + scanFrom }))
    if (frames.length > 0) {
      // Each decoder instance decodes one contiguous run of frames, so a round
      // closes its decoder instead of restarting a spent one. Decoding stops at
      // the frame that satisfies the window, leaving later frames unread.
      const decoder = createZstdFrameDecoder()
      let consumed = 0
      try {
        for (const plaintext of decoder.decode(source.bytes, frames)) {
          signal?.throwIfAborted()
          if (scanner === undefined) {
            assertZstdHeaderFrame(plaintext)
            scanner = new SessionLogScanner(plaintext)
          } else {
            scanner.write(plaintext)
          }
          consumed += 1
          if (windowSatisfied(scanner, target)) break
        }
      } finally {
        decoder.close()
      }
      const last = frames[consumed - 1] as { end: number }
      scanFrom = last.end
      continue
    }
    if (!source.eof) {
      await source.more()
      continue
    }
    if (scanner === undefined) return undefined
    const complete = scanner.checkpoint()
    if (complete.committedBytes !== complete.inputBytes) {
      throw new Error('corrupt Zstandard session log: complete frame contains a torn JSONL record')
    }
    return {
      scanner,
      reachedEnd: true,
      // Bytes past the last complete frame are an interrupted final append.
      tornStart: scanFrom < source.bytes.length ? scanFrom : undefined,
      committedEvents: complete.eventCount,
    }
  }
}

/**
 * Decode lines until the buffered bytes satisfy the window or reach the file end.
 * @param source - growing reader over the artifact.
 * @param target - exclusive event index the window needs.
 * @param signal - optional cancellation.
 * @returns the decoded prefix, and the byte offset a torn final line starts at.
 */
async function decodeRawPrefix(
  source: GrowingSource,
  target: number,
  signal?: AbortSignal,
): Promise<DecodedPrefix> {
  let fed = 0
  let scanner: SessionLogScanner | undefined
  for (;;) {
    const bytes = source.bytes
    const headerEnd = scanner === undefined ? bytes.indexOf(0x0A, fed) : -1
    if (headerEnd !== -1) {
      scanner = new SessionLogScanner(bytes.subarray(0, headerEnd + 1))
      fed = headerEnd + 1
      continue
    }
    if (scanner === undefined) {
      if (source.eof) throw new Error('empty or header-less session log')
      await source.more()
      continue
    }
    signal?.throwIfAborted()
    if (windowSatisfied(scanner, target)) {
      return { scanner, reachedEnd: false, tornStart: undefined, committedEvents: scanner.checkpoint().eventCount }
    }
    if (fed < bytes.length) {
      // The scanner retains its own copy of a trailing partial record, so bytes
      // already handed over are never read again.
      scanner.write(bytes.subarray(fed, bytes.length))
      fed = bytes.length
      continue
    }
    if (source.eof) {
      // A torn raw tail is one incomplete line; the scanner never counted it.
      const complete = scanner.checkpoint()
      return {
        scanner,
        reachedEnd: true,
        tornStart: complete.committedBytes < bytes.length ? complete.committedBytes : undefined,
        committedEvents: complete.eventCount,
      }
    }
    await source.more()
  }
}

/**
 * Decode one window from one already-open artifact, without a stability check.
 * @param handle - open read handle positioned at the file start.
 * @param compression - physical encoding of the artifact.
 * @param target - exclusive event index the window needs.
 * @param signal - optional cancellation.
 * @returns the decoded prefix facts.
 */
async function decodeWindow(
  handle: FileHandle,
  compression: JsonlCompression,
  target: number,
  signal?: AbortSignal,
): Promise<Omit<JsonlWindowRead, 'identity'>> {
  const source = new GrowingSource(handle)
  const decoded = compression === 'zstd'
    ? await decodeZstdPrefix(source, target, signal)
    : await decodeRawPrefix(source, target, signal)
  signal?.throwIfAborted()
  if (decoded === undefined) throw new Error('empty or header-less Zstandard session log')
  if (compression === 'zstd' && decoded.reachedEnd && decoded.tornStart !== undefined) {
    // An interrupted final append never resolved, but the complete records
    // already flushed into its frame are real emitted events.
    const recovered = await decompressZstdPrefix(source.bytes.subarray(decoded.tornStart))
    signal?.throwIfAborted()
    decoded.scanner.write(recovered)
  }
  const artifact = decoded.scanner.finish()
  return {
    meta: artifact.meta,
    inheritedEventCount: artifact.inheritedEventCount,
    events: artifact.events,
    complete: decoded.reachedEnd,
    tornTruncateTo: decoded.reachedEnd ? decoded.tornStart : undefined,
    // A torn raw tail is one incomplete JSONL line, so it recovers no record.
    recoveredTail: compression === 'zstd' ? artifact.events.slice(decoded.committedEvents) : [],
  }
}

/**
 * Whether two stat results describe the same physical file version.
 * @param left - earlier snapshot.
 * @param right - later snapshot.
 * @returns true when device, inode, size, and nanosecond timestamps all agree.
 */
function sameIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs
}

/**
 * Read one logical window of a stored generation.
 *
 * The length of the returned prefix bounds what the read validates: a prefix
 * that reaches the artifact end is validated exactly as a full read validates
 * it, while a prefix that stops earlier validates every decoded row and
 * predecessor relationship but does not see damage past the window.
 * @param request - artifact path, encoding, window, and cancellation.
 * @returns the decoded prefix, and whether it is the whole logical log.
 */
export async function readJsonlWindow(request: JsonlWindowRequest): Promise<JsonlWindowRead> {
  const { path, compression, offset, length, signal } = request
  signal?.throwIfAborted()
  const target = length >= Number.MAX_SAFE_INTEGER - offset ? Number.MAX_SAFE_INTEGER : offset + length
  // A window read of an append-only artifact serves the bytes it read; the
  // bounded retry only guards against the artifact being replaced under it.
  let before = await stat(path, { bigint: true })
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted()
    const handle = await open(path, 'r')
    let decoded: Omit<JsonlWindowRead, 'identity'>
    try {
      decoded = await decodeWindow(handle, compression, target, signal)
    } finally {
      await handle.close()
    }
    signal?.throwIfAborted()
    const after = await stat(path, { bigint: true })
    if (sameIdentity(before, after)) return { ...decoded, identity: after }
    // A replaced or still-moving artifact: the retry serves the prefix the
    // pre-read identity committed to.
    if (attempt === 1) return { ...decoded, identity: before }
    before = after
  }
}

/**
 * Read only the header record of a stored generation.
 * @param path - absolute path of the selected generation.
 * @param compression - physical encoding of that generation.
 * @param signal - optional cancellation.
 * @returns the header line, including its trailing newline.
 */
export async function readJsonlHeaderRecord(
  path: string,
  compression: JsonlCompression,
  signal?: AbortSignal,
): Promise<Buffer> {
  signal?.throwIfAborted()
  const handle = await open(path, 'r')
  try {
    const source = new GrowingSource(handle)
    if (compression === 'zstd') {
      const decoder = createZstdFrameDecoder()
      try {
        for (;;) {
          signal?.throwIfAborted()
          const remaining = source.bytes
          const { frames } = scanZstdFrames(remaining, 1)
          const headerFrame = frames[0]
          if (headerFrame === undefined) {
            if (source.eof) throw new Error('empty or header-less Zstandard session log')
            await source.more()
            continue
          }
          for (const plaintext of decoder.decode(remaining, frames)) {
            signal?.throwIfAborted()
            assertZstdHeaderFrame(plaintext)
            return Buffer.from(plaintext)
          }
          /* v8 ignore next -- one structurally complete frame always yields one plaintext. */
          throw new Error('empty or header-less Zstandard session log')
        }
      } finally {
        decoder.close()
      }
    }
    for (;;) {
      signal?.throwIfAborted()
      const headerEnd = source.bytes.indexOf(0x0A)
      if (headerEnd !== -1) return Buffer.from(source.bytes.subarray(0, headerEnd + 1))
      if (source.eof) throw new Error('empty or header-less session log')
      await source.more()
    }
  } finally {
    await handle.close()
  }
}
