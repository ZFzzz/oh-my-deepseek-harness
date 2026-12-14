/**
 * The picture rope catalog source: first-subscriber reads, epoch retirement,
 * mutation readback, typed refusals, image-byte caching and eviction, single-
 * flight deletion, batch removal, clear-all, and connection-reset invalidation.
 */
import { describe, expect, it, vi } from 'vitest'
import type {
  PicRopeAddImageRequest, PicRopeBatchRequest, PicRopeClearResult, PicRopeImageItem,
  PicRopeListResult,
} from '@deepseek-ai/dsh-nq-pic-rope'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { createPicRopeSource, type PicRopeDependencies } from '../src/client/pic-rope-source.ts'

const image: PicRopeImageItem = {
  id: 'img-1', kind: 'image', mime: 'image/png', bytes: 4, width: 12, height: 8,
  source: 'capture', createdAt: 1, sha256: 'a'.repeat(64),
}
const imageBase64 = 'cG5nIQ=='

const okList = (items: readonly PicRopeImageItem[] = [image]): RemoteResult<PicRopeListResult> =>
  ({ ok: true, value: { items } })

const remoteFailure = { ok: false as const, error: new RemoteError('gateway/internal', 'Unavailable', {}) }

function deps(over: Partial<PicRopeDependencies> = {}): PicRopeDependencies {
  return {
    list: () => Promise.resolve(okList()),
    addImage: () => Promise.resolve({ ok: true, value: { ok: true, item: image, reused: false } }),
    image: () => Promise.resolve({ ok: true, value: { ok: true, dataBase64: imageBase64, mime: 'image/png' } }),
    drop: () => Promise.resolve({ ok: true, value: { removed: true } }),
    batch: () => Promise.resolve({ ok: true, value: { removed: 1 } }),
    clear: () => Promise.resolve({ ok: true, value: { removed: 1 } }),
    subscribeReset: () => () => {},
    ...over,
  }
}

/** Subscribe, settle the first read, and hand back the teardown. */
async function opened(source: ReturnType<typeof createPicRopeSource>) {
  const listener = vi.fn()
  const dispose = source.hooks.catalog.subscribe(listener)
  await Promise.resolve()
  await Promise.resolve()
  return { listener, dispose }
}

describe('createPicRopeSource', () => {
  it('reads on the first subscriber and publishes the image catalog', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const source = createPicRopeSource(deps({ list }))
    expect(source.hooks.catalog.getSnapshot().status).toBe('loading')
    expect(source.hooks.catalog.getSnapshot().settled).toBe(false)
    const { dispose } = await opened(source)
    expect(list).toHaveBeenCalledTimes(1)
    const snapshot = source.hooks.catalog.getSnapshot()
    expect(snapshot.status).toBe('ready')
    expect(snapshot.settled).toBe(true)
    expect(snapshot.items).toEqual([image])
    dispose()
  })

  it('keeps the last items on a failed refresh and recovers on retry', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce(okList())
      .mockResolvedValueOnce(remoteFailure)
      .mockResolvedValueOnce(okList([]))
    const source = createPicRopeSource(deps({ list }))
    const { dispose } = await opened(source)
    await source.onRetry()
    const failed = source.hooks.catalog.getSnapshot()
    expect(failed.status).toBe('error')
    expect(failed.items).toEqual([image])
    await source.onRetry()
    expect(source.hooks.catalog.getSnapshot().status).toBe('ready')
    expect(source.hooks.catalog.getSnapshot().items).toEqual([])
    dispose()
  })

  it('treats a transport rejection like a Remote failure', async () => {
    const list = vi.fn().mockRejectedValue(new Error('Disconnected'))
    const source = createPicRopeSource(deps({ list }))
    const { dispose } = await opened(source)
    expect(source.hooks.catalog.getSnapshot().status).toBe('error')
    dispose()
  })

  it('returns the stored image and reads the catalog back after an add', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const addImage = vi.fn((_request: PicRopeAddImageRequest) =>
      Promise.resolve({ ok: true as const, value: { ok: true as const, item: image, reused: false } }))
    const source = createPicRopeSource(deps({ list, addImage }))
    const { dispose } = await opened(source)
    const request: PicRopeAddImageRequest = { dataBase64: imageBase64, mime: 'image/png', source: 'paste', width: 12, height: 8 }
    await expect(source.onAddImage(request)).resolves.toEqual({ added: image })
    expect(addImage).toHaveBeenCalledWith(request)
    expect(list).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('maps typed image refusals without a readback and contains transport failures', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const addImage = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'storage-full' } })
      .mockResolvedValueOnce(remoteFailure)
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createPicRopeSource(deps({ list, addImage }))
    const { dispose } = await opened(source)
    await expect(source.onAddImage({ dataBase64: imageBase64, mime: 'image/png' })).resolves.toEqual({ failed: 'storage-full' })
    await expect(source.onAddImage({ dataBase64: imageBase64, mime: 'image/png' })).resolves.toEqual({ failed: 'transport' })
    await expect(source.onAddImage({ dataBase64: imageBase64, mime: 'image/png' })).resolves.toEqual({ failed: 'transport' })
    expect(list).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('caches image bytes per id until a connection reset', async () => {
    let reset: () => void = () => {}
    const readImage = vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: true as const, dataBase64: imageBase64, mime: 'image/png' as const } }))
    const source = createPicRopeSource(deps({ image: readImage, subscribeReset: (listener) => { reset = listener; return () => {} } }))
    const { dispose } = await opened(source)
    const first = await source.onImage('img-1')
    const second = await source.onImage('img-1')
    expect(readImage).toHaveBeenCalledTimes(1)
    if (!('blob' in first) || !('blob' in second)) throw new Error('image reads failed')
    expect(second.blob).toBe(first.blob)
    reset()
    await Promise.resolve()
    await Promise.resolve()
    await source.onImage('img-1')
    expect(readImage).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('reports missing and failed removals without a readback', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const drop = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { removed: false } })
      .mockResolvedValueOnce(remoteFailure)
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createPicRopeSource(deps({ list, drop }))
    const { dispose } = await opened(source)
    await expect(source.onDrop('gone')).resolves.toBe('missing')
    await expect(source.onDrop('img-1')).resolves.toBe('failed')
    await expect(source.onDrop('img-1')).resolves.toBe('failed')
    expect(list).toHaveBeenCalledTimes(1)
    expect(source.hooks.catalog.getSnapshot().removing).toEqual([])
    dispose()
  })

  it('single-flights concurrent removals of the same id', async () => {
    let settle: (value: RemoteResult<{ removed: boolean }>) => void = () => {}
    const drop = vi.fn(() => new Promise<RemoteResult<{ removed: boolean }>>((resolve) => { settle = resolve }))
    const source = createPicRopeSource(deps({ drop }))
    const { dispose } = await opened(source)
    const first = source.onDrop('img-1')
    expect(source.hooks.catalog.getSnapshot().removing).toEqual(['img-1'])
    await expect(source.onDrop('img-1')).resolves.toBe('pending')
    settle({ ok: true, value: { removed: true } })
    await expect(first).resolves.toBe('removed')
    expect(drop).toHaveBeenCalledTimes(1)
    expect(source.hooks.catalog.getSnapshot().removing).toEqual([])
    dispose()
  })

  it('reads back after an effective batch and evicts removed bytes', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const batch = vi.fn((_request: PicRopeBatchRequest) => Promise.resolve({ ok: true as const, value: { removed: 1 } }))
    const imageRead = vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: true as const, dataBase64: imageBase64, mime: 'image/png' as const } }))
    const source = createPicRopeSource(deps({ list, batch, image: imageRead }))
    const { dispose } = await opened(source)
    await source.onImage('img-1')
    await expect(source.onBatch({ ids: ['img-1'] })).resolves.toEqual({ removed: 1 })
    expect(batch).toHaveBeenCalledWith({ ids: ['img-1'] })
    expect(list).toHaveBeenCalledTimes(2)
    await source.onImage('img-1')
    expect(imageRead).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('skips the readback for a no-op batch and contains transport failures', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const batch = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { removed: 0 } })
      .mockResolvedValueOnce(remoteFailure)
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createPicRopeSource(deps({ list, batch }))
    const { dispose } = await opened(source)
    await expect(source.onBatch({ ids: ['gone'] })).resolves.toEqual({ removed: 0 })
    await expect(source.onBatch({ ids: ['img-1'] })).resolves.toEqual({ failed: 'transport' })
    await expect(source.onBatch({ ids: ['img-1'] })).resolves.toEqual({ failed: 'transport' })
    expect(list).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('clears every image, reports the count, and retires cached bytes', async () => {
    let settle: (value: RemoteResult<PicRopeClearResult>) => void = () => {}
    const list = vi.fn(() => Promise.resolve(okList()))
    const clear = vi.fn(() => new Promise<RemoteResult<PicRopeClearResult>>((resolve) => { settle = resolve }))
    const imageRead = vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: true as const, dataBase64: imageBase64, mime: 'image/png' as const } }))
    const source = createPicRopeSource(deps({ list, clear, image: imageRead }))
    const { dispose } = await opened(source)
    await source.onImage('img-1')
    const pending = source.onClear()
    expect(source.hooks.catalog.getSnapshot().clearing).toBe(true)
    settle({ ok: true, value: { removed: 1 } })
    await expect(pending).resolves.toEqual({ removed: 1 })
    expect(source.hooks.catalog.getSnapshot().clearing).toBe(false)
    expect(list).toHaveBeenCalledTimes(2)
    await source.onImage('img-1')
    expect(imageRead).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('contains clear transport failures and leaves the catalog readable', async () => {
    const clear = vi.fn()
      .mockResolvedValueOnce(remoteFailure)
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createPicRopeSource(deps({ clear }))
    const { dispose } = await opened(source)
    await expect(source.onClear()).resolves.toEqual({ failed: 'transport' })
    await expect(source.onClear()).resolves.toEqual({ failed: 'transport' })
    expect(source.hooks.catalog.getSnapshot().clearing).toBe(false)
    expect(source.hooks.catalog.getSnapshot().status).toBe('ready')
    dispose()
  })

  it('retires the epoch on the last unsubscribe and reads again on resubscribe', async () => {
    let settle: (value: RemoteResult<PicRopeListResult>) => void = () => {}
    const list = vi.fn()
      .mockImplementationOnce(() => new Promise<RemoteResult<PicRopeListResult>>((resolve) => { settle = resolve }))
      .mockImplementation(() => Promise.resolve(okList([])))
    const source = createPicRopeSource(deps({ list }))
    const listener = vi.fn()
    const dispose = source.hooks.catalog.subscribe(listener)
    dispose()
    settle(okList())
    await Promise.resolve()
    await Promise.resolve()
    expect(source.hooks.catalog.getSnapshot().items).toEqual([])
    expect(source.hooks.catalog.getSnapshot().status).toBe('loading')
    const second = await opened(source)
    expect(list).toHaveBeenCalledTimes(2)
    expect(source.hooks.catalog.getSnapshot().status).toBe('ready')
    second.dispose()
  })
})
