/**
 * ui-pic-rope browser half on a real cordis Context with fake Remote, access,
 * and file-drag faces: the panel and sidebar entry mount together only while
 * the Peer may read nqPicRope/list, the inject face routes every operation
 * through the nqPicRope Remote, and the node half stays inert.
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { StaticRemoteAccess, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyLocale, inject as localeInject } from '@deepseek-ai/dsh-client-locale/client'
import type {
  PicRopeAddImageRequest, PicRopeAddImageResult, PicRopeBatchRequest, PicRopeBatchResult,
  PicRopeClearResult, PicRopeGetImageRequest, PicRopeGetImageResult, PicRopeImageItem,
  PicRopeListResult, PicRopeRemoveRequest, PicRopeRemoveResult,
} from '@deepseek-ai/dsh-nq-pic-rope'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { apply, inject } from '../src/client/index.ts'
import type { PicRopeInjected } from '../src/client/pic-rope-source.ts'

const Empty = () => null

/** One image the stub Remote lists. */
const image: PicRopeImageItem = {
  id: 'img-1', kind: 'image', mime: 'image/png', bytes: 4, width: 12, height: 8,
  source: 'capture', createdAt: 1, sha256: 'a'.repeat(64),
}

/** The nqPicRope Remote methods the cases stub. */
interface RemoteStubInput {
  list?: () => Promise<RemoteResult<PicRopeListResult>>
  addImage?: (request: PicRopeAddImageRequest) => Promise<RemoteResult<PicRopeAddImageResult>>
  image?: (request: PicRopeGetImageRequest) => Promise<RemoteResult<PicRopeGetImageResult>>
  drop?: (request: PicRopeRemoveRequest) => Promise<RemoteResult<PicRopeRemoveResult>>
  batch?: (request: PicRopeBatchRequest) => Promise<RemoteResult<PicRopeBatchResult>>
  clear?: () => Promise<RemoteResult<PicRopeClearResult>>
}

/** Contributions the fake Gateway mounted, reset per context. */
let mounted: TypertRemoteContribution[] = []
/** The disposer every fake mount returns. */
const unmount = vi.fn(async () => {})

// A Service preserves the associated namespace lookup used by the real Gateway.
class RemoteStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'remote')
  }
  async $mount(contribution: TypertRemoteContribution) {
    mounted.push(contribution)
    return unmount
  }
}

async function baseContext(
  remote: RemoteStubInput,
  allows: (action: string) => boolean = () => true,
): Promise<Context> {
  mounted = []
  unmount.mockClear()
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  new StaticRemoteAccess(ctx, allows)
  new RemoteStub(ctx)
  await ctx.plugin({ apply(provider: Context) {
    provider.provide('remote.nqPicRope', {
      list: remote.list ?? (() => Promise.resolve({ ok: true, value: { items: [image] } })),
      addImage: remote.addImage ?? (() => Promise.resolve({ ok: true, value: { ok: true, item: image, reused: false } })),
      image: remote.image ?? (() => Promise.resolve({ ok: true, value: { ok: true, dataBase64: 'cG5nIQ==', mime: 'image/png' } })),
      drop: remote.drop ?? (() => Promise.resolve({ ok: true, value: { removed: true } })),
      batch: remote.batch ?? (() => Promise.resolve({ ok: true, value: { removed: 1 } })),
      clear: remote.clear ?? (() => Promise.resolve({ ok: true, value: { removed: 1 } })),
    } as never)
    provider.provide('fileDrag', {
      actions: {
        prepare: () => Promise.resolve({ start: () => true, release: () => {} }),
        reportFailure: () => {},
      },
      read: () => undefined,
    } as never)
  } }).await()
  ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
  ctx.slots.register({
    name: 'root',
    children: {
      main: { kind: 'keyed', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
    },
  } as never, Empty)
  return ctx
}

function injectedFace(entry: StoredEntry): PicRopeInjected & { fileDrag: unknown } {
  const face = entry.inject?.()
  if (face === undefined) throw new Error('main entry does not expose an inject face')
  return {
    hooks: face['hooks'] as PicRopeInjected['hooks'],
    onAddImage: face['onAddImage'] as PicRopeInjected['onAddImage'],
    onImage: face['onImage'] as PicRopeInjected['onImage'],
    onDrop: face['onDrop'] as PicRopeInjected['onDrop'],
    onBatch: face['onBatch'] as PicRopeInjected['onBatch'],
    onClear: face['onClear'] as PicRopeInjected['onClear'],
    onRetry: face['onRetry'] as PicRopeInjected['onRetry'],
    fileDrag: face['fileDrag'],
  }
}

describe('ui-pic-rope browser plugin', () => {
  it('mounts the page and sidebar entry when the Peer may read the rope', async () => {
    const ctx = await baseContext({})
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      expect(mounted).toHaveLength(1)
      const main = ctx.slots.entries('main')
      const rail = ctx.slots.entries('sidebar.panellist')
      expect(main).toHaveLength(1)
      expect(main[0]!.options.key).toBe('pic-rope')
      expect(rail).toHaveLength(1)
      expect(rail[0]!.options.id).toBe('pic-rope')
      expect(rail[0]!.options.order).toBe(17)
      expect(ctx.locale.bind('pic.rope')('panel')).not.toBe('panel')
      expect(injectedFace(main[0]!).fileDrag).toBeDefined()
    } finally { await ctx.fiber.dispose() }
  })

  it('mounts nothing when the Peer may not read the picture rope', async () => {
    const ctx = await baseContext({}, action => action !== 'nqPicRope/list')
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      expect(ctx.slots.entries('main')).toEqual([])
      expect(ctx.slots.entries('sidebar.panellist')).toEqual([])
    } finally { await ctx.fiber.dispose() }
  })

  it('routes the inject face through the nqPicRope Remote and refreshes after writes', async () => {
    const list = vi.fn(() => Promise.resolve({ ok: true as const, value: { items: [image] } }))
    const addImage = vi.fn((_request: PicRopeAddImageRequest) => Promise.resolve({
      ok: true as const,
      value: { ok: true as const, item: image, reused: false },
    }))
    const drop = vi.fn((_request: PicRopeRemoveRequest) => Promise.resolve({ ok: true as const, value: { removed: true } }))
    const batch = vi.fn((_request: PicRopeBatchRequest) => Promise.resolve({ ok: true as const, value: { removed: 1 } }))
    const clear = vi.fn(() => Promise.resolve({ ok: true as const, value: { removed: 1 } }))
    const ctx = await baseContext({ list, addImage, drop, batch, clear })
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      const face = injectedFace(ctx.slots.entries('main')[0]!)
      const dispose = face.hooks.catalog.subscribe(vi.fn())
      await face.onRetry()
      expect(list).toHaveBeenCalledTimes(2)
      expect(face.hooks.catalog.getSnapshot().items).toEqual([image])

      const request: PicRopeAddImageRequest = { dataBase64: 'cG5nIQ==', mime: 'image/png', source: 'import' }
      await expect(face.onAddImage(request)).resolves.toEqual({ added: image })
      expect(addImage).toHaveBeenCalledWith(request)
      expect(list).toHaveBeenCalledTimes(3)

      await expect(face.onDrop('img-1')).resolves.toBe('removed')
      expect(drop).toHaveBeenCalledWith({ id: 'img-1' })
      expect(list).toHaveBeenCalledTimes(4)

      await expect(face.onBatch({ ids: ['img-1'] })).resolves.toEqual({ removed: 1 })
      expect(batch).toHaveBeenCalledWith({ ids: ['img-1'] })
      expect(list).toHaveBeenCalledTimes(5)

      await expect(face.onClear()).resolves.toEqual({ removed: 1 })
      expect(clear).toHaveBeenCalledTimes(1)
      expect(list).toHaveBeenCalledTimes(6)
      dispose()
    } finally { await ctx.fiber.dispose() }
  })

  it('caches image bytes read through the nqPicRope Remote', async () => {
    const readImage = vi.fn((_request: PicRopeGetImageRequest) =>
      Promise.resolve({ ok: true as const, value: { ok: true as const, dataBase64: 'cG5nIQ==', mime: 'image/png' as const } }))
    const ctx = await baseContext({ image: readImage })
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      const face = injectedFace(ctx.slots.entries('main')[0]!)
      const dispose = face.hooks.catalog.subscribe(vi.fn())
      await face.onRetry()
      const first = await face.onImage('img-1')
      const second = await face.onImage('img-1')
      expect(readImage).toHaveBeenCalledTimes(1)
      expect(readImage).toHaveBeenCalledWith({ id: 'img-1' })
      if (!('blob' in first) || !('blob' in second)) throw new Error('image reads failed')
      expect(first.blob.type).toBe('image/png')
      expect(second.blob).toBe(first.blob)
      dispose()
    } finally { await ctx.fiber.dispose() }
  })

  it('retires the catalog subscription when the plugin disposes', async () => {
    const list = vi.fn(() => Promise.resolve({ ok: true as const, value: { items: [image] } }))
    const ctx = await baseContext({ list })
    await ctx.plugin({ inject: [...inject], apply }).await()
    const face = injectedFace(ctx.slots.entries('main')[0]!)
    const dispose = face.hooks.catalog.subscribe(vi.fn())
    await face.onRetry()
    const reads = list.mock.calls.length
    await ctx.fiber.dispose()
    expect(unmount).toHaveBeenCalledTimes(1)
    // The late unsubscribe after disposal must not throw or read again.
    dispose()
    await Promise.resolve()
    expect(list.mock.calls.length).toBe(reads)
  })
})
