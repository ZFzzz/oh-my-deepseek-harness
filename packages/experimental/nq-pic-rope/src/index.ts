/**
 * NQ picture rope: a durable image clipboard for the rope panel. Captured,
 * pasted, and imported screenshots live under the Harness home; listings stay
 * metadata-only, and identical bytes are served from one retained item. The
 * plugin serves humans through its Remote only — it registers no model tools,
 * because dragging an image into the chat already covers agent use.
 * @module @deepseek-ai/dsh-nq-pic-rope
 */

import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { IMAGE_EXTENSIONS, PicRopeStorageError, PicRopeStore } from './storage.ts'
import type {
  PicRopeAddImageRequest, PicRopeAddImageResult, PicRopeBatchRequest, PicRopeBatchResult,
  PicRopeClearResult, PicRopeGetImageRequest, PicRopeGetImageResult, PicRopeImageItem,
  PicRopeImageMime, PicRopeImageSource, PicRopeListResult, PicRopeRemoveRequest,
  PicRopeRemoveResult,
} from './types.ts'

export type * from './types.ts'
export { IMAGE_EXTENSIONS, PicRopeStorageError, PicRopeStore } from './storage.ts'

/** Validated plugin configuration. */
export interface Config {
  /** When false the plugin mounts inert: no capability, no Remote. */
  enabled?: boolean
  /** Storage root override; defaults to `<dshHome>/pic-rope`. */
  dataRoot?: string
  /** Maximum retained images before adds are refused. */
  maxItems?: number
  /** Maximum decoded size of one image in bytes. */
  maxImageBytes?: number
  /** Maximum total decoded image bytes before adds are refused. */
  maxTotalBytes?: number
  /** Maximum characters in one image label. */
  maxLabelChars?: number
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  dataRoot: z.string(),
  maxItems: z.number().step(1).min(1).max(100_000).default(300),
  maxImageBytes: z.number().step(1).min(1_024).max(256 * 1_024 * 1_024).default(10 * 1_024 * 1_024),
  maxTotalBytes: z.number().step(1).min(1_024).max(16 * 1_024 * 1_024 * 1_024).default(256 * 1_024 * 1_024),
  maxLabelChars: z.number().step(1).min(1).max(10_000).default(120),
}).default({})

/** Resolved retention limits shared by every capability check. */
export interface PicRopeLimits {
  /** Maximum retained images. */
  readonly maxItems: number
  /** Maximum decoded bytes per image. */
  readonly maxImageBytes: number
  /** Maximum total decoded image bytes. */
  readonly maxTotalBytes: number
  /** Maximum characters per label. */
  readonly maxLabelChars: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** NQ picture-rope capability; lifecycle-owned by this plugin. */
    nqPicRope: PicRopeCapability
  }
}

/** Canonical base64: the standard alphabet with at most two trailing pad characters. */
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/
/** Every source the image contract admits. */
const IMAGE_SOURCES: ReadonlySet<string> = new Set<PicRopeImageSource>(['capture', 'paste', 'import'])

/**
 * Decode canonical base64 at the wire boundary.
 * @param dataBase64 - the candidate encoding.
 * @returns the decoded bytes, or undefined when the text is not canonical base64.
 */
export function decodeBase64(dataBase64: string): Buffer | undefined {
  if (dataBase64.length === 0 || dataBase64.length % 4 !== 0 || !BASE64_PATTERN.test(dataBase64)) return undefined
  const bytes = Buffer.from(dataBase64, 'base64')
  // Buffer silently drops invalid characters; the round-trip rejects non-canonical input.
  if (bytes.toString('base64') !== dataBase64) return undefined
  return bytes
}

/** Lowercase SHA-256 of the incoming bytes; the dedupe key. */
function contentHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function isImageMime(value: unknown): value is PicRopeImageMime {
  return typeof value === 'string' && Object.hasOwn(IMAGE_EXTENSIONS, value)
}

function isImageSource(value: unknown): value is PicRopeImageSource {
  return typeof value === 'string' && IMAGE_SOURCES.has(value)
}

/**
 * The picture-rope capability: validated adds, metadata listings, image reads,
 * single and batch removals, and clear over one durable store. Mutations are
 * serialized so concurrent panel calls never interleave index writes, and cap
 * refusals never delete retained user data.
 */
export class PicRopeCapability {
  private queue: Promise<unknown> = Promise.resolve()

  /**
   * @param store - the opened durable store.
   * @param limits - resolved retention limits.
   */
  constructor(private readonly store: PicRopeStore, private readonly limits: PicRopeLimits) {}

  /**
   * List every retained image without bytes.
   * @returns metadata for all retained images, newest first.
   */
  list(): Promise<PicRopeListResult> {
    return this.enqueue(() => Promise.resolve({ items: this.store.list() }))
  }

  /**
   * Store one captured, pasted, or imported image; identical bytes reuse the
   * retained item instead of writing a second copy.
   * @param request - canonical base64 bytes, declared mime, and optional label, dimensions, and source.
   * @returns the stored item, or a typed refusal that wrote nothing.
   */
  async addImage(request: PicRopeAddImageRequest): Promise<PicRopeAddImageResult> {
    return this.enqueue(async () => {
      if (!isImageMime(request.mime)) return { ok: false as const, code: 'invalid-image' as const }
      if (typeof request.dataBase64 !== 'string') return { ok: false as const, code: 'invalid-image' as const }
      const bytes = decodeBase64(request.dataBase64)
      if (bytes === undefined || bytes.length === 0) return { ok: false as const, code: 'invalid-image' as const }
      if (bytes.length > this.limits.maxImageBytes) return { ok: false as const, code: 'image-too-large' as const }
      if (!this.validLabel(request.label)) return { ok: false as const, code: 'invalid-label' as const }
      if (!this.validDimension(request.width) || !this.validDimension(request.height)) {
        return { ok: false as const, code: 'invalid-image' as const }
      }
      const source: PicRopeImageSource = request.source ?? 'import'
      if (!isImageSource(source)) return { ok: false as const, code: 'invalid-image' as const }
      const sha256 = contentHash(bytes)
      const existing = this.store.list().find(candidate => candidate.sha256 === sha256)
      if (existing !== undefined) {
        // A repeated capture is a new use: keep the bytes and identity, move it
        // to the front of the newest-first listing.
        const refreshed: PicRopeImageItem = { ...existing, createdAt: Date.now() }
        try {
          await this.store.save([refreshed, ...this.store.list().filter(candidate => candidate.id !== existing.id)])
        } catch (error: unknown) {
          if (error instanceof PicRopeStorageError) return { ok: false as const, code: 'io-error' as const }
          throw error
        }
        return { ok: true as const, item: refreshed, reused: true }
      }
      if (this.store.list().length >= this.limits.maxItems) return { ok: false as const, code: 'too-many-items' as const }
      if (this.store.totalImageBytes() + bytes.length > this.limits.maxTotalBytes) {
        return { ok: false as const, code: 'storage-full' as const }
      }
      const item: PicRopeImageItem = {
        id: randomUUID(),
        kind: 'image',
        mime: request.mime,
        bytes: bytes.length,
        ...(request.width === undefined ? {} : { width: request.width }),
        ...(request.height === undefined ? {} : { height: request.height }),
        ...(request.label === undefined || request.label === '' ? {} : { label: request.label }),
        source,
        createdAt: Date.now(),
        sha256,
      }
      try {
        await this.store.writeImage(item, bytes)
      } catch (error: unknown) {
        if (error instanceof PicRopeStorageError) return { ok: false as const, code: 'io-error' as const }
        throw error
      }
      try {
        await this.store.save([...this.store.list(), item])
      } catch (error: unknown) {
        if (!(error instanceof PicRopeStorageError)) throw error
        // The index never referenced the file; drop the orphan bytes before reporting.
        await this.store.deleteImages([item])
        return { ok: false as const, code: 'io-error' as const }
      }
      return { ok: true as const, item, reused: false }
    })
  }

  /**
   * Read one stored image back as base64.
   * @param request - the image identity.
   * @returns the re-encoded bytes and mime, or a typed failure.
   */
  async getImage(request: PicRopeGetImageRequest): Promise<PicRopeGetImageResult> {
    return this.enqueue(async () => {
      const item = this.store.list().find(candidate => candidate.id === request.id)
      if (item === undefined) return { ok: false as const, code: 'not-found' as const }
      let bytes: Buffer
      try {
        bytes = await this.store.readImage(item)
      } catch (error: unknown) {
        if (error instanceof PicRopeStorageError) return { ok: false as const, code: 'io-error' as const }
        throw error
      }
      return { ok: true as const, dataBase64: bytes.toString('base64'), mime: item.mime }
    })
  }

  /**
   * Remove one image and its stored bytes.
   * @param request - the image identity.
   * @returns whether a retained image was removed.
   * @throws PicRopeStorageError when the index cannot be written.
   */
  async remove(request: PicRopeRemoveRequest): Promise<PicRopeRemoveResult> {
    return this.enqueue(async () => {
      const items = this.store.list()
      const item = items.find(candidate => candidate.id === request.id)
      if (item === undefined) return { removed: false }
      await this.store.save(items.filter(candidate => candidate.id !== request.id))
      await this.store.deleteImages([item])
      return { removed: true }
    })
  }

  /**
   * Remove many images in one serialized transaction; unknown and duplicate ids are skipped.
   * @param request - target image ids.
   * @returns how many retained images were removed.
   * @throws PicRopeStorageError when the index cannot be written.
   */
  async batch(request: PicRopeBatchRequest): Promise<PicRopeBatchResult> {
    return this.enqueue(async () => {
      const ids = new Set(request.ids)
      const items = this.store.list()
      const found = items.filter(item => ids.has(item.id))
      if (found.length === 0) return { removed: 0 }
      await this.store.save(items.filter(item => !ids.has(item.id)))
      await this.store.deleteImages(found)
      return { removed: found.length }
    })
  }

  /**
   * Remove every retained image and its stored bytes.
   * @returns how many retained images were removed.
   * @throws PicRopeStorageError when the index cannot be written.
   */
  async clear(): Promise<PicRopeClearResult> {
    return this.enqueue(async () => {
      const items = this.store.list()
      if (items.length === 0) return { removed: 0 }
      await this.store.save([])
      await this.store.deleteImages(items)
      return { removed: items.length }
    })
  }

  private validLabel(label: string | undefined): boolean {
    return label === undefined || (typeof label === 'string' && label.length <= this.limits.maxLabelChars)
  }

  private validDimension(value: number | undefined): boolean {
    return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value > 0)
  }

  /** Serialize one mutation behind every earlier call, keeping the queue alive after failures. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }
}

/**
 * Host Remote through which the rope panel lists, reads, and manages retained
 * images. Every call acts on the deployment's own storage root; the browser
 * never supplies a filesystem path.
 */
export class NqPicRopeRemoteService extends TypertRemoteService {
  static inject = ['nqPicRope']

  /**
   * @param ctx - Host context carrying the live rope capability.
   */
  constructor(ctx: Context) {
    super(ctx, 'nqPicRopeRemote', { namespace: 'nqPicRope' })
  }

  /**
   * List every retained image for the panel.
   * @returns metadata-only images, newest first.
   */
  @Remote('list')
  async list(): Promise<PicRopeListResult> {
    return this.ctx.nqPicRope.list()
  }

  /**
   * Store one captured, pasted, or imported image from the panel.
   * @param request - base64 bytes, mime, and optional label, dimensions, and source.
   * @returns the stored or reused item, or a typed refusal.
   */
  @Remote('addImage')
  async addImage(request: PicRopeAddImageRequest): Promise<PicRopeAddImageResult> {
    return this.ctx.nqPicRope.addImage(request)
  }

  /**
   * Read one stored image for preview, copy, or drag-out.
   * @param request - the image identity.
   * @returns base64 bytes and mime, or a typed failure.
   */
  @Remote('image')
  async image(request: PicRopeGetImageRequest): Promise<PicRopeGetImageResult> {
    return this.ctx.nqPicRope.getImage(request)
  }

  /**
   * Remove one retained image.
   * @param request - the image identity.
   * @returns whether a retained image was removed.
   */
  /** Wire name avoids the gateway namespace service's own `remove` member. */
  @Remote('drop')
  async drop(request: PicRopeRemoveRequest): Promise<PicRopeRemoveResult> {
    return this.ctx.nqPicRope.remove(request)
  }

  /**
   * Remove several retained images at once.
   * @param request - target image ids; unknown and duplicate ids are skipped.
   * @returns how many images were removed.
   */
  @Remote('batch')
  async batch(request: PicRopeBatchRequest): Promise<PicRopeBatchResult> {
    return this.ctx.nqPicRope.batch(request)
  }

  /**
   * Remove every retained image.
   * @returns how many images were removed.
   */
  @Remote('clear')
  async clear(): Promise<PicRopeClearResult> {
    return this.ctx.nqPicRope.clear()
  }
}

/** Plugin identity consumed by the Cordis loader. */
export const name = 'nq-pic-rope'

/**
 * Mount the picture rope: open the durable store, provide the capability, and
 * serve the panel Remote. A corrupt index is quarantined and reported loudly
 * instead of silently discarded; version 1 migrations report preserved text
 * and any legacy image files they had to drop.
 * @param ctx - host context receiving the capability and Remote.
 * @param config - optional storage and retention policy.
 */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const resolved = Config(config) as Required<Omit<Config, 'dataRoot'>> & Pick<Config, 'dataRoot'>
  if (!resolved.enabled) return
  const root = resolved.dataRoot ?? join(resolveDshHome(), 'pic-rope')
  const opened = await PicRopeStore.open(root)
  if (opened.quarantined !== undefined) {
    ctx.logger.warn(`nq-pic-rope: index at ${root} was corrupt; preserved it as ${opened.quarantined} and started empty`)
  }
  if (opened.legacyTextFile !== undefined) {
    ctx.logger.info(`nq-pic-rope: preserved legacy text envelopes in ${opened.legacyTextFile}`)
  }
  for (const path of opened.droppedImageFiles) {
    ctx.logger.warn(`nq-pic-rope: dropped a version 1 image whose file was missing or unreadable: ${path}`)
  }
  const capability = new PicRopeCapability(opened.store, {
    maxItems: resolved.maxItems,
    maxImageBytes: resolved.maxImageBytes,
    maxTotalBytes: resolved.maxTotalBytes,
    maxLabelChars: resolved.maxLabelChars,
  })
  ctx.effect(() => ctx.reflect.provide('nqPicRope', capability), 'nq-pic-rope: capability service')
  ctx.plugin(NqPicRopeRemoteService)
}
