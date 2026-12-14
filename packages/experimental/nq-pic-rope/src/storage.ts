/**
 * Durable picture-rope storage: one atomic v2 JSON index beside per-image
 * byte files. The index is the source of truth; image files are written before
 * the index references them and unlinked after the index forgets them, so a
 * crash can leave orphan bytes but never a dangling reference.
 *
 * Version 1 indexes are migrated on open: images survive with a computed
 * content hash, while text envelopes move to a separate legacy JSON file.
 * @module @deepseek-ai/dsh-nq-pic-rope/storage
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PicRopeImageItem, PicRopeImageMime, PicRopeImageSource } from './types.ts'

/** Stored file extension for each accepted image format. */
export const IMAGE_EXTENSIONS: Readonly<Record<PicRopeImageMime, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/** Index format version written by this package. */
const INDEX_VERSION = 2
/** Version 1 parked its text envelopes in the same index; migration moves them here. */
const LEGACY_TEXT_FILE = 'text-envelopes.legacy.json'
/** Item ids are random UUIDs; the durable parser accepts only this filename-safe alphabet. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** Stored content hashes are lowercase SHA-256 hex. */
const SHA256_PATTERN = /^[0-9a-f]{64}$/
/** Every source the image contract admits. */
const IMAGE_SOURCES: ReadonlySet<string> = new Set<PicRopeImageSource>(['capture', 'paste', 'import'])

/** Typed storage failure codes surfaced at mount and on IO faults. */
export type PicRopeStorageErrorCode = 'corrupt-index' | 'io-error'

/** One bounded storage failure; the message names the affected root or file. */
export class PicRopeStorageError extends Error {
  /** Machine-readable failure class. */
  readonly code: PicRopeStorageErrorCode

  /**
   * @param code - failure class.
   * @param message - bounded human-readable explanation.
   * @param cause - underlying filesystem or parse error, when one exists.
   */
  constructor(code: PicRopeStorageErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'PicRopeStorageError'
    this.code = code
  }
}

/** Outcome of opening one storage root. */
export interface PicRopeOpenResult {
  /** The ready store; empty when the index was missing or quarantined. */
  readonly store: PicRopeStore
  /** Quarantined copy of an unreadable index, when one was preserved. */
  readonly quarantined?: string
  /** Legacy text-envelope file written during a version 1 migration. */
  readonly legacyTextFile?: string
  /** Version 1 image files dropped because they were missing or unreadable. */
  readonly droppedImageFiles: readonly string[]
}

/** One text envelope preserved from a version 1 index; never served by the v2 store. */
interface LegacyTextItem {
  readonly id: string
  readonly kind: 'text'
  readonly text: string
  readonly createdAt: number
}

/** A version 1 image before its content hash is computed from the stored file. */
type LegacyImageItem = Omit<PicRopeImageItem, 'source' | 'sha256'>

/** The image and text entries parsed from a version 1 index. */
interface LegacyIndex {
  readonly images: readonly LegacyImageItem[]
  readonly texts: readonly LegacyTextItem[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isPositiveInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value > 0
}

function isImageMime(value: unknown): value is PicRopeImageMime {
  return typeof value === 'string' && Object.hasOwn(IMAGE_EXTENSIONS, value)
}

function isImageSource(value: unknown): value is PicRopeImageSource {
  return typeof value === 'string' && IMAGE_SOURCES.has(value)
}

/** The on-disk path of one image; the id was validated before this call. */
function imagePath(root: string, id: string, mime: PicRopeImageMime): string {
  return join(root, 'images', `${id}.${IMAGE_EXTENSIONS[mime]}`)
}

/** Lowercase SHA-256 of the stored bytes. */
function contentHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Newest first, then identity, so every read and write has one deterministic order. */
function compareItems(left: PicRopeImageItem, right: PicRopeImageItem): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt
  if (left.id === right.id) return 0
  return left.id < right.id ? -1 : 1
}

function sortItems(items: readonly PicRopeImageItem[]): readonly PicRopeImageItem[] {
  return [...items].sort(compareItems)
}

/** Keep the first item for each content hash; later duplicates are dropped. */
function dedupeByHash(items: readonly PicRopeImageItem[]): readonly PicRopeImageItem[] {
  const seen = new Set<string>()
  const kept: PicRopeImageItem[] = []
  for (const item of items) {
    if (seen.has(item.sha256)) continue
    seen.add(item.sha256)
    kept.push(item)
  }
  return kept
}

/** Validate one durable v2 image entry; a tampered index must never yield a path escape. */
function parseImageItem(value: unknown): PicRopeImageItem | undefined {
  if (!isRecord(value)) return undefined
  const { id, kind, mime, bytes, width, height, label, source, createdAt, sha256 } = value
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return undefined
  if (kind !== 'image') return undefined
  if (!isImageMime(mime)) return undefined
  if (!isFiniteNumber(bytes) || !Number.isInteger(bytes) || bytes < 0) return undefined
  if (width !== undefined && !isPositiveInteger(width)) return undefined
  if (height !== undefined && !isPositiveInteger(height)) return undefined
  if (label !== undefined && typeof label !== 'string') return undefined
  if (!isImageSource(source)) return undefined
  if (!isFiniteNumber(createdAt)) return undefined
  if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) return undefined
  return {
    id,
    kind: 'image',
    mime,
    bytes,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(label === undefined ? {} : { label }),
    source,
    createdAt,
    sha256,
  }
}

/** Validate one version 1 image entry; staged and order bookkeeping is discarded. */
function parseLegacyImage(value: unknown): LegacyImageItem | undefined {
  if (!isRecord(value)) return undefined
  const { id, kind, mime, bytes, width, height, label, createdAt } = value
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return undefined
  if (kind !== 'image') return undefined
  if (!isImageMime(mime)) return undefined
  if (!isFiniteNumber(bytes) || !Number.isInteger(bytes) || bytes < 0) return undefined
  if (width !== undefined && !isPositiveInteger(width)) return undefined
  if (height !== undefined && !isPositiveInteger(height)) return undefined
  if (label !== undefined && typeof label !== 'string') return undefined
  if (!isFiniteNumber(createdAt)) return undefined
  return {
    id,
    kind: 'image',
    mime,
    bytes,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(label === undefined ? {} : { label }),
    createdAt,
  }
}

/** Validate one version 1 text envelope before preserving it in the legacy file. */
function parseLegacyText(value: unknown): LegacyTextItem | undefined {
  if (!isRecord(value)) return undefined
  const { id, kind, text, createdAt } = value
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return undefined
  if (kind !== 'text') return undefined
  if (typeof text !== 'string') return undefined
  if (!isFiniteNumber(createdAt)) return undefined
  return { id, kind: 'text', text, createdAt }
}

/** Parse a JSON object, rejecting anything that is not a record. */
function parseDocument(text: string): Record<string, unknown> {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch (error: unknown) {
    throw new PicRopeStorageError('corrupt-index', 'picture-rope index is not valid JSON', error)
  }
  if (!isRecord(document)) {
    throw new PicRopeStorageError('corrupt-index', 'picture-rope index has an unknown version or layout')
  }
  return document
}

/** Parse a version 2 document, keeping the first item for each content hash. */
function parseV2Document(document: Record<string, unknown>): readonly PicRopeImageItem[] {
  if (document.version !== INDEX_VERSION || !Array.isArray(document.items)) {
    throw new PicRopeStorageError('corrupt-index', 'picture-rope index has an unknown version or layout')
  }
  const items: PicRopeImageItem[] = []
  const seenIds = new Set<string>()
  const seenHashes = new Set<string>()
  for (const entry of document.items) {
    const item = parseImageItem(entry)
    if (item === undefined || seenIds.has(item.id)) {
      throw new PicRopeStorageError('corrupt-index', 'picture-rope index contains a malformed or duplicate item')
    }
    seenIds.add(item.id)
    if (seenHashes.has(item.sha256)) continue
    seenHashes.add(item.sha256)
    items.push(item)
  }
  return sortItems(items)
}

/** Parse a version 1 document into images and text envelopes without touching files. */
function parseV1Document(document: Record<string, unknown>): LegacyIndex {
  if (document.version !== 1 || !Array.isArray(document.items)) {
    throw new PicRopeStorageError('corrupt-index', 'picture-rope index has an unknown version or layout')
  }
  const images: LegacyImageItem[] = []
  const texts: LegacyTextItem[] = []
  const seenIds = new Set<string>()
  for (const entry of document.items) {
    const isText = isRecord(entry) && entry.kind === 'text'
    const item = isText ? parseLegacyText(entry) : parseLegacyImage(entry)
    if (item === undefined || seenIds.has(item.id)) {
      throw new PicRopeStorageError('corrupt-index', 'picture-rope index contains a malformed or duplicate item')
    }
    seenIds.add(item.id)
    if (item.kind === 'text') texts.push(item)
    else images.push(item)
  }
  return { images, texts }
}

/** Write one file through a same-directory temporary file and rename. */
async function writeAtomic(path: string, content: string): Promise<void> {
  const tmpPath = `${path}.tmp-${randomUUID()}`
  try {
    await writeFile(tmpPath, content, 'utf8')
    await rename(tmpPath, path)
  } catch (error: unknown) {
    try {
      await unlink(tmpPath)
    } catch (cleanupError: unknown) {
      // The temp file may not exist when writeFile itself failed; residue is harmless.
      void cleanupError
    }
    throw new PicRopeStorageError('io-error', `picture-rope cannot write ${path}`, error)
  }
}

/**
 * The durable image clipboard: an in-memory item list backed by one atomic v2
 * index file and per-image byte files under `<root>/images`.
 */
export class PicRopeStore {
  private items: readonly PicRopeImageItem[]

  private constructor(private readonly root: string, items: readonly PicRopeImageItem[]) {
    this.items = sortItems(items)
  }

  /**
   * Open one storage root, creating missing directories, migrating a version 1
   * index, and quarantining an unreadable index instead of silently discarding it.
   * @param root - absolute storage root; `index.json` and `images/` live inside it.
   * @returns the ready store plus quarantine and migration diagnostics for the mount log.
   * @throws PicRopeStorageError when the root is unusable, migration cannot write, or quarantine fails.
   */
  static async open(root: string): Promise<PicRopeOpenResult> {
    const indexPath = join(root, 'index.json')
    try {
      await mkdir(join(root, 'images'), { recursive: true })
    } catch (error: unknown) {
      throw new PicRopeStorageError('io-error', `picture-rope cannot create storage under ${root}`, error)
    }
    let text: string
    try {
      text = await readFile(indexPath, 'utf8')
    } catch (error: unknown) {
      if (isRecord(error) && error.code === 'ENOENT') {
        return { store: new PicRopeStore(root, []), droppedImageFiles: [] }
      }
      throw new PicRopeStorageError('io-error', `picture-rope cannot read ${indexPath}`, error)
    }
    try {
      const document = parseDocument(text)
      if (document.version === INDEX_VERSION) {
        return { store: new PicRopeStore(root, parseV2Document(document)), droppedImageFiles: [] }
      }
      if (document.version === 1) return await PicRopeStore.migrateV1(root, document)
      throw new PicRopeStorageError('corrupt-index', 'picture-rope index has an unknown version or layout')
    } catch (error: unknown) {
      if (!(error instanceof PicRopeStorageError) || error.code !== 'corrupt-index') throw error
      const quarantined = join(root, `index.corrupt-${String(Date.now())}.json`)
      try {
        await rename(indexPath, quarantined)
      } catch (renameError: unknown) {
        throw new PicRopeStorageError('corrupt-index', `picture-rope index is corrupt and quarantine to ${quarantined} failed`, renameError)
      }
      return { store: new PicRopeStore(root, []), quarantined, droppedImageFiles: [] }
    }
  }

  /** Move a version 1 index to the v2 format, preserving text envelopes beside it. */
  private static async migrateV1(root: string, document: Record<string, unknown>): Promise<PicRopeOpenResult> {
    const parsed = parseV1Document(document)
    const legacyTextFile = parsed.texts.length === 0 ? undefined : join(root, LEGACY_TEXT_FILE)
    if (legacyTextFile !== undefined) {
      const preserved = JSON.stringify({ version: 1, migratedAt: Date.now(), items: parsed.texts }, null, 2)
      await writeAtomic(legacyTextFile, `${preserved}\n`)
    }
    const droppedImageFiles: string[] = []
    const images: PicRopeImageItem[] = []
    for (const image of parsed.images) {
      const path = imagePath(root, image.id, image.mime)
      let bytes: Buffer
      try {
        bytes = await readFile(path)
      } catch (error: unknown) {
        // A missing or unreadable legacy file cannot become a v2 item; report it at mount.
        void error
        droppedImageFiles.push(path)
        continue
      }
      images.push({ ...image, source: 'import', sha256: contentHash(bytes) })
    }
    const store = new PicRopeStore(root, sortItems(dedupeByHash(images)))
    await store.save(store.list())
    return {
      store,
      ...(legacyTextFile === undefined ? {} : { legacyTextFile }),
      droppedImageFiles,
    }
  }

  /**
   * Read the retained images newest first.
   * @returns the current metadata list; image bytes are never included.
   */
  list(): readonly PicRopeImageItem[] {
    return this.items
  }

  /**
   * Sum the decoded sizes of all stored images.
   * @returns total image bytes counted against the storage budget.
   */
  totalImageBytes(): number {
    let total = 0
    for (const item of this.items) total += item.bytes
    return total
  }

  /**
   * Atomically replace the index and adopt the new list on success.
   * @param next - the complete item list after the pending change.
   * @throws PicRopeStorageError when the index cannot be written; the stored list is unchanged.
   */
  async save(next: readonly PicRopeImageItem[]): Promise<void> {
    const indexPath = join(this.root, 'index.json')
    const ordered = sortItems(dedupeByHash(next))
    const document = JSON.stringify({ version: INDEX_VERSION, items: ordered }, null, 2)
    await writeAtomic(indexPath, `${document}\n`)
    this.items = ordered
  }

  /**
   * Write one image file before the index references it.
   * @param item - the image entry whose id and mime name the file.
   * @param bytes - decoded image bytes.
   * @throws PicRopeStorageError when the file cannot be written.
   */
  async writeImage(item: PicRopeImageItem, bytes: Buffer): Promise<void> {
    const path = imagePath(this.root, item.id, item.mime)
    try {
      await writeFile(path, bytes)
    } catch (error: unknown) {
      throw new PicRopeStorageError('io-error', `picture-rope cannot write ${path}`, error)
    }
  }

  /**
   * Read one stored image file.
   * @param item - the image entry whose id and mime name the file.
   * @returns the decoded image bytes.
   * @throws PicRopeStorageError when the file is missing or unreadable.
   */
  async readImage(item: PicRopeImageItem): Promise<Buffer> {
    const path = imagePath(this.root, item.id, item.mime)
    try {
      return await readFile(path)
    } catch (error: unknown) {
      throw new PicRopeStorageError('io-error', `picture-rope cannot read ${path}`, error)
    }
  }

  /**
   * Unlink image files after the index forgot them; missing files are not an error.
   * @param items - the removed image entries whose files should go away.
   */
  async deleteImages(items: readonly PicRopeImageItem[]): Promise<void> {
    for (const item of items) {
      const path = imagePath(this.root, item.id, item.mime)
      try {
        await unlink(path)
      } catch (error: unknown) {
        if (isRecord(error) && error.code === 'ENOENT') continue
        // Orphan bytes after a failed unlink are harmless residue; the index already forgot the item.
        void error
      }
    }
  }
}
