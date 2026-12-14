/**
 * Authoritative image-clipboard listing and mutations for the rope page. All
 * Remote calls go through this source; components never call Remote directly.
 * Image bytes are cached per id because stored bytes never change — only
 * metadata does — and the cache retires on connection reset or unsubscribe.
 * @module @deepseek-ai/dsh-client-ui-pic-rope/client/pic-rope-source
 */

import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  PicRopeAddImageFailure, PicRopeAddImageRequest, PicRopeAddImageResult,
  PicRopeBatchRequest, PicRopeBatchResult, PicRopeClearResult,
  PicRopeGetImageRequest, PicRopeGetImageResult, PicRopeImageFailure,
  PicRopeImageItem, PicRopeListResult, PicRopeRemoveRequest, PicRopeRemoveResult,
} from '@deepseek-ai/dsh-nq-pic-rope'
import { base64ToBlob } from './image-codec.ts'

/** Query state exposed to the picture rope page. */
export interface PicRopeSnapshot {
  /** Every retained image, newest first as reported by the Host. */
  readonly items: readonly PicRopeImageItem[]
  /** Whether the latest authoritative read is pending, settled, or failed. */
  readonly status: 'loading' | 'ready' | 'error'
  /** Whether an authoritative list read has ever succeeded. */
  readonly settled: boolean
  /** Ids whose deletion is in flight. */
  readonly removing: readonly string[]
  /** Whether a clear-all request is in flight. */
  readonly clearing: boolean
}

/** How one image add settled; a refused add stores nothing. */
export type PicRopeAddImageOutcome =
  | { readonly added: PicRopeImageItem }
  | { readonly failed: PicRopeAddImageFailure | 'transport' }

/** How one image read settled; the Blob carries the stored format. */
export type PicRopeImageOutcome =
  | { readonly blob: Blob }
  | { readonly failed: PicRopeImageFailure | 'transport' }

/** How one deletion settled. */
export type PicRopeDropOutcome = 'removed' | 'missing' | 'failed' | 'pending'

/** How one batch removal settled. */
export type PicRopeBatchOutcome =
  | { readonly removed: number }
  | { readonly failed: 'transport' }

/** How one clear-all settled. */
export type PicRopeClearOutcome =
  | { readonly removed: number }
  | { readonly failed: 'transport' }

/** Remote operations and invalidations scoped by the registering entry. */
export interface PicRopeDependencies {
  /** Read every retained image without image bytes. */
  readonly list: () => Promise<RemoteResult<PicRopeListResult>>
  /** Store one captured, pasted, or imported image. */
  readonly addImage: (request: PicRopeAddImageRequest) => Promise<RemoteResult<PicRopeAddImageResult>>
  /** Read one stored image's bytes. */
  readonly image: (request: PicRopeGetImageRequest) => Promise<RemoteResult<PicRopeGetImageResult>>
  /** Remove one image. */
  readonly drop: (request: PicRopeRemoveRequest) => Promise<RemoteResult<PicRopeRemoveResult>>
  /** Remove many images at once; unknown and duplicate ids are skipped. */
  readonly batch: (request: PicRopeBatchRequest) => Promise<RemoteResult<PicRopeBatchResult>>
  /** Remove every retained image. */
  readonly clear: () => Promise<RemoteResult<PicRopeClearResult>>
  /** Subscribe to connection resets that invalidate the listing. */
  readonly subscribeReset: (listener: () => void) => () => void
}

/** Props injected through the picture rope slot. */
export interface PicRopeInjected {
  /** Observable catalog snapshot consumed through the page's `useCatalog` hook. */
  readonly hooks: { readonly catalog: HostObservable<PicRopeSnapshot> }
  /**
   * Store one image, then read the catalog back.
   * @param request - base64 bytes, mime, source, and optional label and dimensions.
   * @returns the stored item, or the typed refusal.
   */
  readonly onAddImage: (request: PicRopeAddImageRequest) => Promise<PicRopeAddImageOutcome>
  /**
   * Read one image's bytes, caching them for later previews and copies.
   * @param id - exact image id shown in this catalog.
   * @returns the decoded Blob, or the typed failure.
   */
  readonly onImage: (id: string) => Promise<PicRopeImageOutcome>
  /**
   * Remove one image after the user confirmed, then read the catalog back.
   * @param id - exact image id shown in this catalog.
   * @returns 'removed' after the acknowledged removal's refreshed query,
   * 'missing' when nothing was retained under the id, 'failed' when the
   * removal was not confirmed, 'pending' when it was already in flight.
   */
  readonly onDrop: (id: string) => Promise<PicRopeDropOutcome>
  /**
   * Remove many images, then read the catalog back.
   * @param request - exact image ids to remove.
   * @returns the removed count, or the transport failure.
   */
  readonly onBatch: (request: PicRopeBatchRequest) => Promise<PicRopeBatchOutcome>
  /**
   * Remove every retained image, then read the catalog back.
   * @returns the removed count, or the transport failure.
   */
  readonly onClear: () => Promise<PicRopeClearOutcome>
  /**
   * Reload the catalog after a query failure.
   * @returns resolution after publishing the read result.
   */
  readonly onRetry: () => Promise<void>
}

/**
 * Create a catalog whose Remote subscriptions follow its framework subscribers.
 * Mutations retain visible items until an authoritative list read succeeds.
 * @param deps - Remote calls and the connection-reset invalidation.
 * @returns observable catalog and the page's action callbacks.
 */
export function createPicRopeSource(deps: PicRopeDependencies): PicRopeInjected {
  let snapshot: PicRopeSnapshot = { items: [], status: 'loading', settled: false, removing: [], clearing: false }
  const listeners = new Set<() => void>()
  const imageCache = new Map<string, Blob>()
  let disposers: readonly (() => void)[] = []
  let epoch = 0
  const publish = (next: PicRopeSnapshot): void => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const read = async (current: number): Promise<void> => {
    let result: RemoteResult<PicRopeListResult>
    try {
      result = await deps.list()
    } catch (_error: unknown) {
      // Transport rejection has the same visible retry path as a Remote failure.
      if (current === epoch) publish({ ...snapshot, status: 'error' })
      return
    }
    if (current !== epoch) return
    publish(result.ok
      ? { ...snapshot, items: result.value.items, status: 'ready', settled: true }
      : { ...snapshot, status: 'error' })
  }
  const refresh = (): Promise<void> => {
    publish({ ...snapshot, status: 'loading' })
    return read(++epoch)
  }
  const invalidate = (): void => {
    imageCache.clear()
    void refresh()
  }
  const addImage = async (request: PicRopeAddImageRequest): Promise<PicRopeAddImageOutcome> => {
    let result: RemoteResult<PicRopeAddImageResult>
    try {
      result = await deps.addImage(request)
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    if (!result.value.ok) return { failed: result.value.code }
    await refresh()
    return { added: result.value.item }
  }
  const image = async (id: string): Promise<PicRopeImageOutcome> => {
    const cached = imageCache.get(id)
    if (cached !== undefined) return { blob: cached }
    let result: RemoteResult<PicRopeGetImageResult>
    try {
      result = await deps.image({ id })
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    if (!result.value.ok) return { failed: result.value.code }
    const blob = base64ToBlob(result.value.dataBase64, result.value.mime)
    imageCache.set(id, blob)
    return { blob }
  }
  const drop = async (id: string): Promise<PicRopeDropOutcome> => {
    if (snapshot.removing.includes(id)) return 'pending'
    publish({ ...snapshot, removing: [...snapshot.removing, id] })
    let result: RemoteResult<PicRopeRemoveResult>
    try {
      result = await deps.drop({ id })
    } catch (_error: unknown) {
      publish({ ...snapshot, removing: snapshot.removing.filter(value => value !== id) })
      return 'failed'
    }
    publish({ ...snapshot, removing: snapshot.removing.filter(value => value !== id) })
    if (!result.ok) return 'failed'
    if (!result.value.removed) return 'missing'
    imageCache.delete(id)
    await refresh()
    return 'removed'
  }
  const batch = async (request: PicRopeBatchRequest): Promise<PicRopeBatchOutcome> => {
    let result: RemoteResult<PicRopeBatchResult>
    try {
      result = await deps.batch(request)
    } catch (_error: unknown) {
      return { failed: 'transport' }
    }
    if (!result.ok) return { failed: 'transport' }
    if (result.value.removed > 0) {
      for (const id of request.ids) imageCache.delete(id)
      await refresh()
    }
    return { removed: result.value.removed }
  }
  const clear = async (): Promise<PicRopeClearOutcome> => {
    if (snapshot.clearing) return { failed: 'transport' }
    publish({ ...snapshot, clearing: true })
    let result: RemoteResult<PicRopeClearResult>
    try {
      result = await deps.clear()
    } catch (_error: unknown) {
      publish({ ...snapshot, clearing: false })
      return { failed: 'transport' }
    }
    if (!result.ok) {
      publish({ ...snapshot, clearing: false })
      return { failed: 'transport' }
    }
    imageCache.clear()
    publish({ ...snapshot, clearing: false })
    await refresh()
    return { removed: result.value.removed }
  }
  return {
    hooks: {
      catalog: {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          if (listeners.size === 1) {
            disposers = [deps.subscribeReset(invalidate)]
            invalidate()
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size !== 0) return
            for (const dispose of disposers) dispose()
            disposers = []
            epoch++
            imageCache.clear()
            snapshot = { ...snapshot, removing: [], clearing: false }
          }
        },
      },
    },
    onAddImage: addImage,
    onImage: image,
    onDrop: drop,
    onBatch: batch,
    onClear: clear,
    onRetry: refresh,
  }
}
