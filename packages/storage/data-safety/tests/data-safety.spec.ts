import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import {
  apply as storageDomainApply,
  Config as storageDomainConfig,
  inject as storageDomainInject,
  name as storageDomainName,
} from '@deepseek-ai/dsh-storage-domain'
import {
  apply as storageJsonApply,
  Config as storageJsonConfig,
  inject as storageJsonInject,
  name as storageJsonName,
} from '@deepseek-ai/dsh-storage-json'
import { createTar, readTar, TarFormatError } from '../src/tar.ts'
import { applyRestore, inspectBackupArchive, RestoreFailure } from '../src/backup.ts'
import {
  apply, Config, inject, name,
  type NqDataSafetyController,
} from '../src/index.ts'
import type { BackupManifest, ConfirmationToken } from '../src/types.ts'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

interface Bench {
  ctx: Context
  home: string
  capability: NqDataSafetyController
}

async function setup(options: {
  home?: string
  liveSessions?: boolean
  memory?: {
    search: (input: { ownerId: string }) => Promise<{ record: { id: string } }[]>
    forget: (owner: string, id: string) => Promise<boolean>
  }
  config?: Record<string, unknown>
} = {}): Promise<Bench> {
  const storageRoot = await tempRoot('dsh-data-safety-storage-')
  const home = options.home ?? await tempRoot('dsh-data-safety-home-')
  const ctx = new Context()
  await ctx.plugin(Storage)
  await ctx.plugin(
    { name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root: storageRoot },
  )
  await ctx.plugin({
    name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig,
  }, { backend: 'json' })
  if (options.liveSessions === true) {
    ctx.provide('sessions', { list: () => [{}], flush: async () => true } as never)
  }
  if (options.memory !== undefined) ctx.provide('nqMemory', options.memory as never)
  await ctx.plugin({ name, inject, apply, Config }, { home, ...options.config })
  const capability = Reflect.get(ctx, 'nqDataSafety') as NqDataSafetyController
  return { ctx, home, capability }
}

async function seedHome(home: string): Promise<void> {
  await mkdir(join(home, 'sessions', 'workspace-a'), { recursive: true })
  await writeFile(join(home, 'sessions', 'workspace-a', 'log.jsonl'), '{"type":"turn/start"}\n')
  await mkdir(join(home, 'storages', 'nq_memory', 'records'), { recursive: true })
  await writeFile(join(home, 'storages', 'nq_memory', 'records', 'mem_one.json'), '{"id":"mem_one"}')
  await writeFile(join(home, 'storages', 'schedule.json'), '{"tasks":[]}')
  await mkdir(join(home, 'storages', 'cost-meter'), { recursive: true })
  await writeFile(join(home, 'storages', 'cost-meter', 'ledger.json'), '{"entries":[]}')
  await mkdir(join(home, 'profiles'), { recursive: true })
  await writeFile(join(home, 'profiles', 'default.json'), '{}')
  await mkdir(join(home, 'logs'), { recursive: true })
  await writeFile(join(home, 'logs', 'host.log'), 'line\n')
}

describe('USTAR writer/reader', () => {
  it('round-trips files, directories, and long split paths', () => {
    const longPath = `${'nested/'.repeat(20)}file.txt`
    const entries = [
      { path: 'manifest.json', bytes: new TextEncoder().encode('{}') },
      { path: 'sessions', bytes: new Uint8Array(0), directory: true },
      { path: longPath, bytes: new TextEncoder().encode('payload') },
    ]
    const archive = createTar(entries)
    const read = readTar(archive)
    expect(read.map(entry => entry.path)).toEqual(['manifest.json', 'sessions', longPath])
    expect(new TextDecoder().decode(read[2]!.bytes)).toBe('payload')
    expect(read[1]!.directory).toBe(true)
  })

  it('rejects traversal, absolute paths, symlinks, and corrupted checksums', () => {
    expect(() => createTar([{ path: '../escape', bytes: new Uint8Array(0) }])).toThrow(TarFormatError)
    expect(() => createTar([{ path: '/absolute', bytes: new Uint8Array(0) }])).toThrow(TarFormatError)
    const archive = createTar([{ path: 'ok.txt', bytes: new TextEncoder().encode('x') }])
    const symlink = new Uint8Array(archive)
    symlink[156] = 0x32
    expect(() => readTar(symlink)).toThrow(TarFormatError)
    const corrupted = new Uint8Array(archive)
    corrupted[0] = corrupted[0] === 0x6f ? 0x70 : 0x6f
    expect(() => readTar(corrupted)).toThrow(TarFormatError)
    expect(() => readTar(archive.subarray(0, 600))).toThrow(TarFormatError)
  })
})

describe('backup', () => {
  it('archives every layer with a verifiable manifest and download staging', async () => {
    const { ctx, home, capability } = await setup()
    await seedHome(home)
    const result = await capability.backup({})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.archive.layers).toEqual(['sessions', 'memory', 'ledger', 'profiles', 'skills'])
    expect(result.archive.fileCount).toBe(5)
    expect(result.archive.warnings).toEqual([])
    const staged = await readFile(join(home, 'data-safety-staging', `${result.archive.archiveId}.tar.gz`))
    const { manifest } = await inspectBackupArchive(new Uint8Array(staged))
    expect(manifest.files.map(file => file.path)).toContain('sessions/workspace-a/log.jsonl')
    expect(manifest.files.map(file => file.path)).toContain('storages/schedule.json')
    expect(capability.archiveFile(result.archive.archiveId)?.filename).toBe(result.archive.filename)
    expect(capability.archiveFile('../escape')).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('honors layer selection, empty homes, and invalid layer lists', async () => {
    const { ctx, home, capability } = await setup()
    expect((await capability.backup({})).ok).toBe(false)
    await seedHome(home)
    const selected = await capability.backup({ layers: ['memory'] })
    expect(selected.ok).toBe(true)
    if (selected.ok) expect(selected.archive.fileCount).toBe(1)
    expect(await capability.backup({ layers: [] })).toEqual({ ok: false, code: 'invalid-layers' })
    expect(await capability.backup({ layers: ['sessions', 'sessions'] })).toEqual({ ok: false, code: 'invalid-layers' })
    expect(await capability.backup({ layers: ['cache' as never] })).toEqual({ ok: false, code: 'invalid-layers' })
    await ctx.fiber.dispose()
  })

  it('warns about live sessions and flushes them best-effort', async () => {
    const flushed: unknown[] = []
    const storageRoot = await tempRoot('dsh-data-safety-storage-')
    const home = await tempRoot('dsh-data-safety-home-')
    const ctx = new Context()
    await ctx.plugin(Storage)
    await ctx.plugin(
      { name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root: storageRoot },
    )
    await ctx.plugin({ name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig }, { backend: 'json' })
    ctx.provide('sessions', {
      list: () => [{ id: 's1' }],
      flush: async (session: unknown) => { flushed.push(session); return true },
    } as never)
    await ctx.plugin({ name, inject, apply, Config }, { home })
    const capability = Reflect.get(ctx, 'nqDataSafety') as NqDataSafetyController
    await seedHome(home)
    const result = await capability.backup({})
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.archive.warnings).toEqual(['live-sessions'])
    expect(flushed).toHaveLength(1)
    await ctx.fiber.dispose()
  })
})

describe('restore', () => {
  it('restores a confirmed upload and keeps move-aside copies', async () => {
    const { ctx, home, capability } = await setup()
    await seedHome(home)
    const backup = await capability.backup({})
    expect(backup.ok).toBe(true)
    if (!backup.ok) return
    const bytes = new Uint8Array(await readFile(join(home, 'data-safety-staging', `${backup.archive.archiveId}.tar.gz`)))
    await writeFile(join(home, 'sessions', 'workspace-a', 'log.jsonl'), 'mutated\n')
    const upload = await capability.stageUpload(bytes)
    expect(upload.ok).toBe(true)
    if (!upload.ok) return
    expect(upload.summary.overwrite).toContain('sessions')
    const prepared = await capability.prepareRestore({ uploadId: upload.summary.uploadId })
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    const executed = await capability.executeRestore({ uploadId: upload.summary.uploadId, token: prepared.token })
    expect(executed.ok).toBe(true)
    if (!executed.ok) return
    expect(executed.restoredLayers).toEqual(['sessions', 'memory', 'ledger', 'profiles'])
    expect(executed.keptBackups.length).toBeGreaterThan(0)
    expect(await readFile(join(home, 'sessions', 'workspace-a', 'log.jsonl'), 'utf8')).toBe('{"type":"turn/start"}\n')
    await ctx.fiber.dispose()
  })

  it('refuses unknown uploads, invalid/reused/expired/wrong-kind tokens, and live sessions', async () => {
    const { ctx, home, capability } = await setup()
    await seedHome(home)
    const backup = await capability.backup({})
    if (!backup.ok) throw new Error('backup failed')
    const bytes = new Uint8Array(await readFile(join(home, 'data-safety-staging', `${backup.archive.archiveId}.tar.gz`)))
    const upload = await capability.stageUpload(bytes)
    if (!upload.ok) throw new Error('upload failed')
    const uploadId = upload.summary.uploadId
    expect(await capability.prepareRestore({ uploadId: 'upload-missing' })).toEqual({ ok: false, code: 'unknown-upload' })
    expect(await capability.executeRestore({ uploadId: 'upload-missing', token: { kind: 'restore', target: 'upload-missing', token: 'x', expiresAt: Date.now() + 1000 } }))
      .toEqual({ ok: false, code: 'unknown-upload', rolledBack: false })
    const prepared = await capability.prepareRestore({ uploadId })
    if (!prepared.ok) throw new Error('prepare failed')
    const forged: ConfirmationToken = { ...prepared.token, token: 'forged' }
    expect(await capability.executeRestore({ uploadId, token: forged })).toEqual({ ok: false, code: 'token-invalid', rolledBack: false })
    const expired: ConfirmationToken = { ...prepared.token, expiresAt: Date.now() - 1 }
    expect(await capability.executeRestore({ uploadId, token: expired })).toEqual({ ok: false, code: 'token-expired', rolledBack: false })
    const clearToken = await capability.prepareClear({ layer: 'cache' })
    if (!clearToken.ok) throw new Error('clear prepare failed')
    expect(await capability.executeRestore({ uploadId, token: clearToken.token })).toEqual({ ok: false, code: 'token-invalid', rolledBack: false })
    expect(await capability.executeRestore({ uploadId, token: prepared.token })).toMatchObject({ ok: true })
    const reused = await capability.executeRestore({ uploadId, token: prepared.token })
    expect(reused).toEqual({ ok: false, code: 'unknown-upload', rolledBack: false })
    await ctx.fiber.dispose()
  })

  it('blocks restore preparation and execution while sessions are live', async () => {
    const { ctx, home, capability } = await setup({ liveSessions: true })
    await seedHome(home)
    const backup = await capability.backup({})
    if (!backup.ok) throw new Error('backup failed')
    const bytes = new Uint8Array(await readFile(join(home, 'data-safety-staging', `${backup.archive.archiveId}.tar.gz`)))
    const upload = await capability.stageUpload(bytes)
    if (!upload.ok) throw new Error('upload failed')
    expect(upload.summary.warnings).toEqual(['live-sessions'])
    expect(await capability.prepareRestore({ uploadId: upload.summary.uploadId })).toEqual({ ok: false, code: 'live-sessions' })
    await ctx.fiber.dispose()
  })

  it('rejects garbage, oversized, foreign-path, and hash-mismatched archives', async () => {
    const { ctx, capability } = await setup({ config: { maxUploadBytes: 1_048_576 } })
    expect(await capability.stageUpload(new TextEncoder().encode('not gzip'))).toEqual({ ok: false, code: 'invalid-archive' })
    expect(await capability.stageUpload(new Uint8Array(1_048_577))).toEqual({ ok: false, code: 'too-large' })
    const { gzip } = await import('node:zlib')
    const { promisify } = await import('node:util')
    const gzipAsync = promisify(gzip)
    const foreign = new Uint8Array(await gzipAsync(createTar([
      { path: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify({
        format: 'nq-data-safety-backup', version: 1, createdAt: 1, layers: ['sessions'],
        files: [{ path: '.credentials.yaml', bytes: 1, sha256: 'a'.repeat(64) }], skipped: [],
      })) },
      { path: '.credentials.yaml', bytes: new TextEncoder().encode('x') },
    ])))
    expect(await capability.stageUpload(foreign)).toEqual({ ok: false, code: 'invalid-archive' })
    const manifest: BackupManifest = {
      format: 'nq-data-safety-backup', version: 1, createdAt: 1, layers: ['sessions'],
      files: [{ path: 'sessions/a.jsonl', bytes: 1, sha256: 'b'.repeat(64) }], skipped: [],
    }
    const mismatched = new Uint8Array(await gzipAsync(createTar([
      { path: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify(manifest)) },
      { path: 'sessions/a.jsonl', bytes: new TextEncoder().encode('x') },
    ])))
    expect(await capability.stageUpload(mismatched)).toEqual({ ok: false, code: 'invalid-archive' })
    await ctx.fiber.dispose()
  })

  it('rolls back completed moves when a later move fails', async () => {
    const home = await tempRoot('dsh-data-safety-home-')
    await mkdir(join(home, 'sessions'), { recursive: true })
    await writeFile(join(home, 'sessions', 'original.jsonl'), 'original\n')
    const extractDir = await tempRoot('dsh-data-safety-extract-')
    await mkdir(join(extractDir, 'sessions'), { recursive: true })
    await writeFile(join(extractDir, 'sessions', 'restored.jsonl'), 'restored\n')
    const manifest: BackupManifest = {
      format: 'nq-data-safety-backup', version: 1, createdAt: 1, layers: ['sessions', 'profiles'],
      files: [
        { path: 'sessions/restored.jsonl', bytes: 9, sha256: 'c'.repeat(64) },
        { path: 'profiles/missing.json', bytes: 2, sha256: 'd'.repeat(64) },
      ],
      skipped: [],
    }
    let failure: unknown
    try {
      await applyRestore({ home, homeDisplay: '$DSH_HOME', extractDir, manifest })
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(RestoreFailure)
    expect((failure as RestoreFailure).rolledBack).toBe(true)
    expect(await readFile(join(home, 'sessions', 'original.jsonl'), 'utf8')).toBe('original\n')
    expect((await readdir(home)).filter(name => name.includes('pre-restore'))).toEqual([])
  })
})

describe('clear', () => {
  it('clears sessions and cache only after a confirmed token', async () => {
    const { ctx, home, capability } = await setup()
    await seedHome(home)
    const prepared = await capability.prepareClear({ layer: 'sessions' })
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.impact.entries).toBe(1)
    expect(prepared.impact.displayPaths).toEqual(['$DSH_HOME/sessions'])
    expect(await capability.executeClear({ layer: 'sessions', token: { ...prepared.token, token: 'forged' } }))
      .toEqual({ ok: false, code: 'token-invalid' })
    expect(await capability.executeClear({ layer: 'sessions', token: prepared.token })).toEqual({ ok: true, layer: 'sessions', removed: 1 })
    expect(await readdir(join(home, 'sessions'))).toEqual([])
    const cache = await capability.prepareClear({ layer: 'cache' })
    if (!cache.ok) throw new Error('cache prepare failed')
    expect(await capability.executeClear({ layer: 'cache', token: cache.token })).toEqual({ ok: true, layer: 'cache', removed: 1 })
    expect(await readdir(join(home, 'logs'))).toEqual([])
    expect(await capability.prepareClear({ layer: 'unknown' as never })).toEqual({ ok: false, code: 'invalid-layer' })
    await ctx.fiber.dispose()
  })

  it('refuses session clear while live and memory clear without the capability', async () => {
    const live = await setup({ liveSessions: true })
    expect(await live.capability.prepareClear({ layer: 'sessions' })).toEqual({ ok: false, code: 'live-sessions' })
    await live.ctx.fiber.dispose()
    const { ctx, capability } = await setup()
    expect(await capability.prepareClear({ layer: 'memory' })).toEqual({ ok: false, code: 'memory-unavailable' })
    await ctx.fiber.dispose()
  })

  it('forgets every memory record through the nq-memory capability', async () => {
    const records = [{ record: { id: 'mem_one' } }, { record: { id: 'mem_two' } }]
    const forgotten: string[] = []
    const { ctx, capability } = await setup({
      memory: {
        search: async () => records.filter(entry => !forgotten.includes(entry.record.id)),
        forget: async (_owner, id) => { forgotten.push(id); return true },
      },
    })
    const prepared = await capability.prepareClear({ layer: 'memory' })
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.impact.entries).toBe(2)
    expect(await capability.executeClear({ layer: 'memory', token: prepared.token })).toEqual({ ok: true, layer: 'memory', removed: 2 })
    expect(forgotten).toEqual(['mem_one', 'mem_two'])
    await ctx.fiber.dispose()
  })
})

describe('privacy and status', () => {
  it('withholds telemetry fail-closed while privacy mode is on', async () => {
    const { ctx, capability } = await setup()
    const dispatch = (record: unknown): unknown =>
      (ctx as unknown as { waterfall: (name: string, ...args: unknown[]) => unknown })
        .waterfall('session-telemetry/record', record, () => record)
    const record = { channel: 'ledger', time: 1 }
    expect(dispatch(record)).toBe(record)
    const enabled = await capability.setPrivacy({ enabled: true })
    expect(enabled).toEqual({ ok: true, privacy: { enabled: true, updatedAt: expect.any(Number), memoryWriteSuppression: 'unsupported' } })
    expect(capability.privacyEnabled()).toBe(true)
    expect(() => dispatch(record)).toThrow('privacy mode')
    await capability.setPrivacy({ enabled: false })
    expect(dispatch(record)).toBe(record)
    await ctx.fiber.dispose()
  })

  it('reports layers, staging counts, and credential facts without reading contents', async () => {
    const { ctx, home, capability } = await setup()
    await seedHome(home)
    await writeFile(join(home, '.credentials.yaml'), 'secret: do-not-read\n')
    const status = await capability.status()
    expect(status.home).toBe('$DSH_HOME')
    expect(status.layers.find(layer => layer.layer === 'sessions')).toMatchObject({ present: true, files: 1 })
    expect(status.layers.find(layer => layer.layer === 'skills')).toMatchObject({ present: false, files: 0 })
    expect(status.credentials).toEqual({
      storage: 'plaintext-yaml',
      location: '$DSH_HOME/.credentials.yaml',
      fileMode: '0600',
      exists: true,
      encryptedAtRest: false,
      osKeychain: false,
      gaps: ['encryption-at-rest', 'os-keychain-integration'],
    })
    expect(status.privacy).toEqual({ enabled: false, updatedAt: 0, memoryWriteSuppression: 'unsupported' })
    await capability.backup({ layers: ['sessions'] })
    expect((await capability.status()).staging.archives).toBe(1)
    await ctx.fiber.dispose()
  })

  it('exposes the owner-only Remote face with typed rejections', async () => {
    const { ctx, home } = await setup()
    await seedHome(home)
    const remote = Reflect.get(ctx, 'nqDataSafetyRemote') as {
      status: () => Promise<{ ok: boolean }>
      backup: (request: { layers?: string[] }) => Promise<{ ok: boolean }>
      prepareClear: (request: { layer: string }) => Promise<{ ok: boolean }>
    }
    expect((await remote.status()).ok).toBe(true)
    expect((await remote.backup({ layers: ['nope'] })).ok).toBe(false)
    expect((await remote.prepareClear({ layer: 'memory' })).ok).toBe(false)
    await ctx.fiber.dispose()
  })
})
