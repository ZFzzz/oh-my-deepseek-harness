/**
 * Picture-rope capability and plugin: base64 wire validation, hashed dedupe,
 * capped adds, newest-first listing, single and batch removal, clear,
 * serialized concurrent writes, and the Cordis mount with durable persistence
 * across remounts. Nothing here touches the real DSH home; every store lives in
 * a temp root.
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeBase64, PicRopeCapability, type PicRopeLimits } from '../src/index.ts'
import * as NqPicRope from '../src/index.ts'
import { PicRopeStorageError, PicRopeStore } from '../src/storage.ts'
import type { PicRopeImageItem } from '../src/types.ts'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pic-rope-plugin-'))
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(dir, { recursive: true, force: true })
})

/** Four-byte PNG-signature stand-in; the store never decodes image content. */
const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')

function base64Of(...values: number[]): string {
  return Buffer.from(values).toString('base64')
}

const LIMITS: PicRopeLimits = {
  maxItems: 300,
  maxImageBytes: 10 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxLabelChars: 120,
}

async function capability(over: Partial<PicRopeLimits> = {}): Promise<PicRopeCapability> {
  const { store } = await PicRopeStore.open(join(dir, 'data'))
  return new PicRopeCapability(store, { ...LIMITS, ...over })
}

/** Add one image and narrow the typed result to the stored item. */
async function addImage(rope: PicRopeCapability, over: Partial<{ dataBase64: string; label: string }> = {}): Promise<PicRopeImageItem> {
  const result = await rope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png', ...over })
  if (!result.ok) throw new Error(`expected addImage to succeed, got ${result.code}`)
  return result.item
}

function hashOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

describe('decodeBase64', () => {
  it('decodes canonical base64 and round-trips the bytes', () => {
    const bytes = decodeBase64(PNG_BASE64)
    expect(bytes).toBeDefined()
    expect([...(bytes as Buffer)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(decodeBase64('AA==')?.length).toBe(1)
  })

  it.each(['', 'A', 'ABC', 'A===', 'AB=C', 'a b==', 'QR==', '****'])('refuses non-canonical input %j', (input) => {
    expect(decodeBase64(input)).toBeUndefined()
  })
})

describe('PicRopeCapability.addImage', () => {
  it('stores the image, computes its hash, and reads the bytes back', async () => {
    const rope = await capability()
    const item = await rope.addImage({
      dataBase64: PNG_BASE64, mime: 'image/png', label: 'shot', width: 12, height: 34, source: 'capture',
    })
    expect(item).toMatchObject({
      ok: true,
      reused: false,
      item: {
        kind: 'image',
        mime: 'image/png',
        bytes: 4,
        width: 12,
        height: 34,
        label: 'shot',
        source: 'capture',
        sha256: hashOf(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
      },
    })
    if (!item.ok) return
    expect((await rope.list()).items).toEqual([item.item])
    const read = await rope.getImage({ id: item.item.id })
    expect(read).toEqual({ ok: true, dataBase64: PNG_BASE64, mime: 'image/png' })
    expect(await readdir(join(dir, 'data', 'images'))).toEqual([`${item.item.id}.png`])
  })

  it('defaults the source to import and omits an empty label', async () => {
    const rope = await capability()
    const item = await addImage(rope, { label: '' })
    expect(item.source).toBe('import')
    expect(item.label).toBeUndefined()
  })

  it('reuses an identical image without writing another file', async () => {
    const rope = await capability()
    const first = await addImage(rope)
    const second = await rope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png' })
    expect(second).toMatchObject({ ok: true, reused: true, item: { id: first.id } })
    expect((await rope.list()).items).toHaveLength(1)
    expect(await readdir(join(dir, 'data', 'images'))).toEqual([`${first.id}.png`])
  })

  it('reuses an identical image even at the item cap', async () => {
    const rope = await capability({ maxItems: 1 })
    const kept = await addImage(rope)
    expect(await rope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png' })).toMatchObject({ ok: true, reused: true, item: { id: kept.id } })
  })

  it.each([
    ['invalid-image', { mime: 'image/bmp' as never }],
    ['invalid-image', { dataBase64: 'not base64!' }],
    ['invalid-image', { dataBase64: '' }],
    ['invalid-image', { width: 0 }],
    ['invalid-image', { height: -2 }],
    ['invalid-image', { width: 1.5 }],
    ['invalid-label', { label: 'x'.repeat(121) }],
  ])('refuses %s without writing anything', async (code, over) => {
    const rope = await capability()
    const result = await rope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png', ...over })
    expect(result).toEqual({ ok: false, code })
    expect((await rope.list()).items).toEqual([])
    expect(await readdir(join(dir, 'data', 'images'))).toEqual([])
  })

  it('refuses images beyond the per-image and total budgets', async () => {
    const rope = await capability({ maxImageBytes: 3, maxTotalBytes: 100 })
    expect(await rope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png' })).toEqual({ ok: false, code: 'image-too-large' })
    const roomy = await capability({ maxTotalBytes: 6 })
    await addImage(roomy)
    expect(await roomy.addImage({ dataBase64: base64Of(1, 2, 3, 4), mime: 'image/png' })).toEqual({ ok: false, code: 'storage-full' })
    expect((await roomy.list()).items).toHaveLength(1)
  })

  it('refuses adds at the item cap without deleting retained data', async () => {
    const rope = await capability({ maxItems: 1 })
    const kept = await addImage(rope)
    expect(await rope.addImage({ dataBase64: base64Of(1, 2, 3, 4), mime: 'image/png' })).toEqual({ ok: false, code: 'too-many-items' })
    expect((await rope.list()).items).toEqual([kept])
  })

  it('reports io-error and drops the orphan file when the index write fails', async () => {
    const root = join(dir, 'blocked')
    const { store } = await PicRopeStore.open(root)
    // A directory at index.json makes the atomic rename fail after the image write.
    await mkdir(join(root, 'index.json'))
    const rope = new PicRopeCapability(store, LIMITS)
    expect(await rope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png' })).toEqual({ ok: false, code: 'io-error' })
    expect(await readdir(join(root, 'images'))).toEqual([])
    expect(store.list()).toEqual([])
  })

  it('lists the newest image first', async () => {
    vi.useFakeTimers()
    const rope = await capability()
    vi.setSystemTime(1_000)
    const older = await addImage(rope, { dataBase64: base64Of(1) })
    vi.setSystemTime(2_000)
    const newer = await addImage(rope, { dataBase64: base64Of(2) })
    expect((await rope.list()).items).toEqual([newer, older])
  })
})

describe('PicRopeCapability.getImage', () => {
  it('refuses unknown ids', async () => {
    const rope = await capability()
    expect(await rope.getImage({ id: 'missing' })).toEqual({ ok: false, code: 'not-found' })
  })

  it('reports io-error when the stored file disappeared', async () => {
    const rope = await capability()
    const item = await addImage(rope)
    await rm(join(dir, 'data', 'images', `${item.id}.png`))
    expect(await rope.getImage({ id: item.id })).toEqual({ ok: false, code: 'io-error' })
  })
})

describe('PicRopeCapability.remove', () => {
  it('removes an image with its file', async () => {
    const rope = await capability()
    const item = await addImage(rope)
    expect(await rope.remove({ id: item.id })).toEqual({ removed: true })
    expect(await readdir(join(dir, 'data', 'images'))).toEqual([])
    expect(await rope.remove({ id: item.id })).toEqual({ removed: false })
    expect((await rope.list()).items).toEqual([])
  })

  it('throws a typed storage error when the index cannot be written', async () => {
    const root = join(dir, 'blocked-remove')
    const { store } = await PicRopeStore.open(root)
    const rope = new PicRopeCapability(store, LIMITS)
    const item = await addImage(rope)
    await rm(join(root, 'index.json'))
    await mkdir(join(root, 'index.json'))
    await expect(rope.remove({ id: item.id })).rejects.toBeInstanceOf(PicRopeStorageError)
    expect(store.list()).toEqual([item])
  })
})

describe('PicRopeCapability.batch', () => {
  it('removes deduplicated ids, skips unknown ones, and deletes image files', async () => {
    const rope = await capability()
    const first = await addImage(rope, { dataBase64: base64Of(1) })
    const second = await addImage(rope, { dataBase64: base64Of(2) })
    const third = await addImage(rope, { dataBase64: base64Of(3) })
    expect(await rope.batch({ ids: [first.id, first.id, 'missing'] })).toEqual({ removed: 1 })
    expect(new Set(await readdir(join(dir, 'data', 'images')))).toEqual(new Set([`${second.id}.png`, `${third.id}.png`]))
    expect(await rope.batch({ ids: ['missing'] })).toEqual({ removed: 0 })
    expect(new Set((await rope.list()).items.map(item => item.id))).toEqual(new Set([second.id, third.id]))
  })
})

describe('PicRopeCapability.clear', () => {
  it('removes every image and its files', async () => {
    const rope = await capability()
    await addImage(rope, { dataBase64: base64Of(1) })
    await addImage(rope, { dataBase64: base64Of(2) })
    expect(await rope.clear()).toEqual({ removed: 2 })
    expect((await rope.list()).items).toEqual([])
    expect(await readdir(join(dir, 'data', 'images'))).toEqual([])
    expect(await rope.clear()).toEqual({ removed: 0 })
  })
})

describe('PicRopeCapability concurrency', () => {
  it('serializes concurrent distinct adds', async () => {
    const rope = await capability()
    const results = await Promise.all(Array.from({ length: 5 }, (_, index) =>
      rope.addImage({ dataBase64: base64Of(index + 1), mime: 'image/png' })))
    const items = results.flatMap(result => (result.ok ? [result.item] : []))
    expect(items).toHaveLength(5)
    expect(new Set(items.map(item => item.id)).size).toBe(5)
    expect((await rope.list()).items).toHaveLength(5)
  })

  it('serializes concurrent identical adds into one retained item', async () => {
    const rope = await capability()
    const results = await Promise.all(Array.from({ length: 5 }, () =>
      rope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png' })))
    const items = results.flatMap(result => (result.ok ? [result.item] : []))
    expect(new Set(items.map(item => item.id)).size).toBe(1)
    expect((await rope.list()).items).toHaveLength(1)
  })
})

describe('plugin mount', () => {
  async function boot(config: NqPicRope.Config): Promise<Context> {
    const ctx = new Context()
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(NqPicRope, config)
    return ctx
  }

  it('exposes validated defaults without a text-size knob', () => {
    const resolved = NqPicRope.Config({})
    expect(resolved).toMatchObject({
      enabled: true,
      maxItems: 300,
      maxImageBytes: 10 * 1024 * 1024,
      maxTotalBytes: 256 * 1024 * 1024,
      maxLabelChars: 120,
    })
    expect(Object.hasOwn(resolved, 'maxTextChars')).toBe(false)
  })

  it('provides the capability and the Remote service', async () => {
    const ctx = await boot({ dataRoot: join(dir, 'mounted') })
    try {
      expect(ctx.nqPicRope).toBeInstanceOf(PicRopeCapability)
      expect(ctx.get('nqPicRopeRemote')).toBeDefined()
      const result = await ctx.nqPicRope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png' })
      expect(result.ok).toBe(true)
    } finally { await ctx.fiber.dispose() }
  })

  it('stays inert when disabled', async () => {
    const ctx = await boot({ enabled: false, dataRoot: join(dir, 'disabled') })
    try {
      expect(ctx.nqPicRope).toBeUndefined()
      expect(ctx.get('nqPicRopeRemote')).toBeUndefined()
    } finally { await ctx.fiber.dispose() }
  })

  it('persists images across remounts of the same data root', async () => {
    const root = join(dir, 'persistent')
    const first = await boot({ dataRoot: root })
    const added = await first.nqPicRope.addImage({ dataBase64: PNG_BASE64, mime: 'image/png', label: 'kept' })
    expect(added.ok).toBe(true)
    await first.fiber.dispose()
    const second = await boot({ dataRoot: root })
    try {
      const items = (await second.nqPicRope.list()).items
      expect(items).toHaveLength(1)
      expect(items[0]?.label).toBe('kept')
    } finally { await second.fiber.dispose() }
  })

  it('quarantines a corrupt index at mount and logs the loss loudly', async () => {
    const root = join(dir, 'corrupt-mount')
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'index.json'), '{ broken', 'utf8')
    const ctx = new Context()
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    try {
      await ctx.plugin(TypertRegistry)
      await ctx.plugin(NqPicRope, { dataRoot: root })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]?.[0]).toContain('corrupt')
      expect((await ctx.nqPicRope.list()).items).toEqual([])
      expect((await readdir(root)).some(entry => entry.startsWith('index.corrupt-'))).toBe(true)
    } finally { await ctx.fiber.dispose() }
  })

  it('logs version 1 text preservation and dropped image files at mount', async () => {
    const root = join(dir, 'migrate-mount')
    await mkdir(join(root, 'images'), { recursive: true })
    const bytes = Buffer.from([4, 3, 2, 1])
    await writeFile(join(root, 'images', 'kept.png'), bytes)
    const legacy = {
      version: 1,
      items: [
        { id: 'kept', kind: 'image', mime: 'image/png', bytes: 4, createdAt: 2 },
        { id: 'gone', kind: 'image', mime: 'image/png', bytes: 4, createdAt: 1 },
        { id: 'txt', kind: 'text', text: 'note', createdAt: 3 },
      ],
    }
    await writeFile(join(root, 'index.json'), JSON.stringify(legacy), 'utf8')
    const ctx = new Context()
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const info = vi.spyOn(ctx.logger, 'info').mockImplementation(() => {})
    try {
      await ctx.plugin(TypertRegistry)
      await ctx.plugin(NqPicRope, { dataRoot: root })
      expect(info.mock.calls.some(call => String(call[0]).includes('text-envelopes.legacy.json'))).toBe(true)
      expect(warn.mock.calls.some(call => String(call[0]).includes('gone.png'))).toBe(true)
      const items = (await ctx.nqPicRope.list()).items
      expect(items.map(item => item.id)).toEqual(['kept'])
    } finally { await ctx.fiber.dispose() }
  })
})
