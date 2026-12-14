/**
 * Durable picture-rope storage: v2 round-trips, newest-first ordering, version 1
 * migration, duplicate hashes, corrupt-index quarantine, path-escape rejection,
 * and image file lifecycle in a temp root. Nothing here touches the real DSH home.
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PicRopeStorageError, PicRopeStore } from '../src/storage.ts'
import type { PicRopeImageItem } from '../src/types.ts'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pic-rope-store-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function image(over: Partial<PicRopeImageItem> = {}): PicRopeImageItem {
  return {
    id: 'img-1',
    kind: 'image',
    mime: 'image/png',
    bytes: 4,
    width: 1,
    height: 1,
    label: 'shot',
    source: 'import',
    createdAt: 1_700_000_000_000,
    sha256: HASH_A,
    ...over,
  }
}

function hashOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

describe('PicRopeStore.open', () => {
  it('creates the root and images directory and starts empty', async () => {
    const root = join(dir, 'fresh')
    const opened = await PicRopeStore.open(root)
    expect(opened.quarantined).toBeUndefined()
    expect(opened.legacyTextFile).toBeUndefined()
    expect(opened.droppedImageFiles).toEqual([])
    expect(opened.store.list()).toEqual([])
    expect(await readdir(root)).toContain('images')
  })

  it('round-trips v2 items through the index newest first', async () => {
    const root = join(dir, 'round')
    const older = image({ id: 'older', createdAt: 10, sha256: HASH_A })
    const newer = image({ id: 'newer', createdAt: 20, sha256: HASH_B })
    const first = await PicRopeStore.open(root)
    await first.store.save([older, newer])
    const document: unknown = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
    expect(document).toEqual({ version: 2, items: [newer, older] })
    const second = await PicRopeStore.open(root)
    expect(second.store.list()).toEqual([newer, older])
    expect(second.store.totalImageBytes()).toBe(8)
  })

  it('orders equal timestamps by id', async () => {
    const root = join(dir, 'tie')
    const second = image({ id: 'b-item', createdAt: 5, sha256: HASH_A })
    const first = image({ id: 'a-item', createdAt: 5, sha256: HASH_B })
    const { store } = await PicRopeStore.open(root)
    await store.save([second, first])
    expect(store.list().map(item => item.id)).toEqual(['a-item', 'b-item'])
  })

  it('keeps the first item for a duplicate content hash', async () => {
    const root = join(dir, 'duplicate-hash')
    const first = image({ id: 'first', createdAt: 20, sha256: HASH_A })
    const later = image({ id: 'later', createdAt: 10, sha256: HASH_A })
    const { store } = await PicRopeStore.open(root)
    await store.save([first, later])
    expect(store.list()).toEqual([first])
    const reopened = await PicRopeStore.open(root)
    expect(reopened.store.list()).toEqual([first])
  })

  it('migrates a version 1 index: images keep metadata and gain a hash, text moves aside', async () => {
    const root = join(dir, 'migrate')
    await mkdir(join(root, 'images'), { recursive: true })
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    await writeFile(join(root, 'images', 'img-1.png'), bytes)
    const legacy = {
      version: 1,
      items: [
        {
          id: 'img-1', kind: 'image', mime: 'image/png', bytes: 4, width: 2, height: 3,
          label: 'shot', staged: true, createdAt: 1_700_000_000_000, order: 7,
        },
        { id: 'txt-1', kind: 'text', text: 'line one\n  indented', createdAt: 1_700_000_000_001 },
      ],
    }
    await writeFile(join(root, 'index.json'), JSON.stringify(legacy), 'utf8')

    const opened = await PicRopeStore.open(root)
    expect(opened.quarantined).toBeUndefined()
    expect(opened.droppedImageFiles).toEqual([])
    expect(opened.legacyTextFile).toBe(join(root, 'text-envelopes.legacy.json'))
    expect(opened.store.list()).toEqual([{
      id: 'img-1', kind: 'image', mime: 'image/png', bytes: 4, width: 2, height: 3,
      label: 'shot', source: 'import', createdAt: 1_700_000_000_000, sha256: hashOf(bytes),
    }])

    const legacyText: unknown = JSON.parse(await readFile(join(root, 'text-envelopes.legacy.json'), 'utf8'))
    expect(legacyText).toMatchObject({
      version: 1,
      items: [{ id: 'txt-1', kind: 'text', text: 'line one\n  indented', createdAt: 1_700_000_000_001 }],
    })
    const index: unknown = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
    expect(index).toEqual({ version: 2, items: opened.store.list() })

    const reopened = await PicRopeStore.open(root)
    expect(reopened.legacyTextFile).toBeUndefined()
    expect(reopened.store.list()).toEqual(opened.store.list())
  })

  it('drops version 1 images whose files are missing and reports their paths', async () => {
    const root = join(dir, 'missing-legacy')
    await mkdir(join(root, 'images'), { recursive: true })
    const bytes = Buffer.from([1, 2, 3, 4])
    await writeFile(join(root, 'images', 'kept.png'), bytes)
    const legacy = {
      version: 1,
      items: [
        { id: 'kept', kind: 'image', mime: 'image/png', bytes: 4, createdAt: 2 },
        { id: 'gone', kind: 'image', mime: 'image/png', bytes: 4, createdAt: 1 },
      ],
    }
    await writeFile(join(root, 'index.json'), JSON.stringify(legacy), 'utf8')
    const opened = await PicRopeStore.open(root)
    expect(opened.droppedImageFiles).toEqual([join(root, 'images', 'gone.png')])
    expect(opened.store.list().map(item => item.id)).toEqual(['kept'])
    expect(opened.store.list()[0]?.sha256).toBe(hashOf(bytes))
  })

  it('keeps the first version 1 image for a duplicate content hash', async () => {
    const root = join(dir, 'legacy-duplicate')
    await mkdir(join(root, 'images'), { recursive: true })
    const bytes = Buffer.from([9, 8, 7])
    await writeFile(join(root, 'images', 'first.png'), bytes)
    await writeFile(join(root, 'images', 'second.png'), bytes)
    const legacy = {
      version: 1,
      items: [
        { id: 'first', kind: 'image', mime: 'image/png', bytes: 3, createdAt: 2 },
        { id: 'second', kind: 'image', mime: 'image/png', bytes: 3, createdAt: 1 },
      ],
    }
    await writeFile(join(root, 'index.json'), JSON.stringify(legacy), 'utf8')
    const opened = await PicRopeStore.open(root)
    expect(opened.store.list().map(item => item.id)).toEqual(['first'])
  })

  it('quarantines a corrupt index loudly instead of discarding it', async () => {
    const root = join(dir, 'corrupt')
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'index.json'), '{ not json', 'utf8')
    const { store, quarantined } = await PicRopeStore.open(root)
    expect(store.list()).toEqual([])
    expect(quarantined).toBeDefined()
    expect(quarantined).toMatch(/index\.corrupt-\d+\.json$/u)
    if (quarantined === undefined) return
    expect(await readFile(quarantined, 'utf8')).toBe('{ not json')
    const entries = await readdir(root)
    expect(entries).not.toContain('index.json')
  })

  it.each([
    ['unknown version', JSON.stringify({ version: 99, items: [] })],
    ['v2 path-escaping id', JSON.stringify({ version: 2, items: [image({ id: '../escape' })] })],
    ['v1 path-escaping id', JSON.stringify({ version: 1, items: [{ id: '../escape', kind: 'image', mime: 'image/png', bytes: 4, createdAt: 1 }] })],
    ['v2 unknown mime', JSON.stringify({ version: 2, items: [image({ mime: 'image/bmp' as never })] })],
    ['v2 unknown source', JSON.stringify({ version: 2, items: [image({ source: 'unknown' as never })] })],
    ['v2 duplicate ids', JSON.stringify({ version: 2, items: [image(), image({ sha256: HASH_B })] })],
    ['v2 missing hash', JSON.stringify({ version: 2, items: [image({ sha256: '' })] })],
    ['v1 malformed text entry', JSON.stringify({ version: 1, items: [{ id: 'txt-2', kind: 'text', text: 5, createdAt: 1 }] })],
  ])('quarantines an index with %s', async (_name, document) => {
    const root = join(dir, `bad-${Math.random().toString(36).slice(2)}`)
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'index.json'), document, 'utf8')
    const { store, quarantined } = await PicRopeStore.open(root)
    expect(store.list()).toEqual([])
    expect(quarantined).toBeDefined()
  })
})

describe('PicRopeStore.save', () => {
  it('writes the index atomically and leaves no temp residue', async () => {
    const root = join(dir, 'atomic')
    const { store } = await PicRopeStore.open(root)
    await store.save([image()])
    const entries = await readdir(root)
    expect(entries.filter(name => name.startsWith('index.json.tmp-'))).toEqual([])
    const document: unknown = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
    expect(document).toEqual({ version: 2, items: [image()] })
  })

  it('keeps the stored list unchanged when the rename fails', async () => {
    const root = join(dir, 'blocked')
    const { store } = await PicRopeStore.open(root)
    await store.save([image()])
    // A directory at the index path makes the atomic rename fail.
    await rm(join(root, 'index.json'))
    await mkdir(join(root, 'index.json'))
    await expect(store.save([image({ id: 'img-2', sha256: HASH_B })])).rejects.toBeInstanceOf(PicRopeStorageError)
    expect(store.list()).toEqual([image()])
    const entries = await readdir(root)
    expect(entries.filter(name => name.startsWith('index.json.tmp-'))).toEqual([])
  })
})

describe('PicRopeStore image files', () => {
  it('writes, reads, and deletes image bytes by id and mime', async () => {
    const root = join(dir, 'files')
    const { store } = await PicRopeStore.open(root)
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    await store.writeImage(image(), bytes)
    expect(await readdir(join(root, 'images'))).toEqual(['img-1.png'])
    expect(await store.readImage(image())).toEqual(bytes)
    await store.deleteImages([image()])
    expect(await readdir(join(root, 'images'))).toEqual([])
    // A second delete of the same file is not an error.
    await store.deleteImages([image()])
  })

  it('reports a typed io-error when a referenced file is missing', async () => {
    const root = join(dir, 'missing')
    const { store } = await PicRopeStore.open(root)
    await expect(store.readImage(image())).rejects.toMatchObject({ code: 'io-error' })
  })
})
