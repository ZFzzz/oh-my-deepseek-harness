import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DiskFileStore } from '../src/file-store.ts'
import { LanDiscoveryService } from '../src/lan-discovery.ts'

const dirs: string[] = []
const services: LanDiscoveryService[] = []

afterEach(() => {
  for (const s of services.splice(0)) s.dispose()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nq-peer-chat-files-'))
  dirs.push(dir)
  return dir
}

describe('disk streaming file store (unlimited size + LAN direct pull)', () => {
  it('writes, commits, verifies SHA-256, and reads arbitrary chunks from disk without buffering in RAM', async () => {
    const store = new DiskFileStore(tempDir())
    const chunkA = Buffer.alloc(128 * 1024, 0x61) // 128 KiB 'a'
    const chunkB = Buffer.alloc(64 * 1024, 0x62) // 64 KiB 'b'
    const totalSize = chunkA.byteLength + chunkB.byteLength

    const staged = await store.initFile({ name: 'big-archive.tar.gz', mime: 'application/gzip', size: totalSize })
    await store.writeChunk(staged.fileId, 0, chunkA)
    await store.writeChunk(staged.fileId, chunkA.byteLength, chunkB)
    const committed = await store.commitFile(staged.fileId)

    expect(committed.status).toBe('ready')
    expect(committed.size).toBe(totalSize)
    expect(committed.digest).toMatch(/^[0-9a-f]{64}$/)

    const readBackA = await store.readChunk(committed.fileId, 0, 1024)
    expect(readBackA.equals(chunkA.subarray(0, 1024))).toBe(true)
    const readBackB = await store.readChunk(committed.fileId, chunkA.byteLength, 1024)
    expect(readBackB.equals(chunkB.subarray(0, 1024))).toBe(true)
  })

  it('streams a file directly Host-to-Host over private LAN HTTP and verifies SHA-256', async () => {
    const aliceStore = new DiskFileStore(tempDir())
    const bobStore = new DiskFileStore(tempDir())

    const payload = Buffer.from('A'.repeat(256 * 1024) + 'END-OF-STREAM')
    const staged = await aliceStore.initFile({ name: 'dataset.bin', mime: 'application/octet-stream', size: payload.byteLength })
    await aliceStore.writeChunk(staged.fileId, 0, payload)
    const aliceFile = await aliceStore.commitFile(staged.fileId)
    const token = await aliceStore.issueLanToken(aliceFile.fileId)

    const aliceLan = new LanDiscoveryService({
      disableUdp: true,
      serveLanFile: async (tok, req, res) => {
        const fid = aliceStore.resolveLanToken(tok)
        if (!fid) { res.writeHead(404); res.end(); return }
        await aliceStore.streamToResponse(fid, req, res, false)
      },
    })
    services.push(aliceLan)
    await aliceLan.start()

    const bobFile = await bobStore.pullFromLanPeer({
      ip: '127.0.0.1',
      port: aliceLan.port,
      token,
      name: aliceFile.name,
      mime: aliceFile.mime,
      size: aliceFile.size,
      expectedDigest: aliceFile.digest!,
    })

    expect(bobFile.status).toBe('ready')
    expect(bobFile.digest).toBe(aliceFile.digest)
    const tail = await bobStore.readChunk(bobFile.fileId, payload.byteLength - 13, 13)
    expect(tail.toString('utf8')).toBe('END-OF-STREAM')
  })
})
