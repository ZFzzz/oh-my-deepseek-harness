import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isNqNativeAvailable, createNativeWorkspaceIndex, scanZstdSessionFramesNative } from '../src/index.ts'
import { WorkspaceFileSearch } from '../../../context/file-reference-local/src/search.ts'
import { readZstdTailPage, frameIndexPath } from '../../../session/session-persistence-jsonl/src/frame-index.ts'
import { eventLine, toHeaderLine } from '../../../session/session-persistence-jsonl/src/format.ts'
import { compressZstdFrame } from '../../../session/session-persistence-jsonl/src/zstd.ts'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'

const tempDirs: string[] = []

afterEach(async () => {
  delete process.env.NQ_DISABLE_NATIVE
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('nq-native Rust accelerator', () => {
  it('loads the compiled native addon and indexes/ranks a real workspace without readdir mocks', async () => {
    expect(isNqNativeAvailable()).toBe(true)
    const root = await mkdtemp(join(tmpdir(), 'nq-native-search-'))
    tempDirs.push(root)
    await mkdir(join(root, 'src'), { recursive: true })
    await mkdir(join(root, '.hidden'), { recursive: true })
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(root, 'README.md'), 'readme')
    await writeFile(join(root, 'src', 'tspc-helper.ts'), 'helper')
    await writeFile(join(root, 'src', 'tui.spec.ts'), 'test')
    await writeFile(join(root, '.hidden', 'secret.txt'), 'secret')
    await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), 'ignored')
    try {
      await symlink(join(root, 'src', 'tui.spec.ts'), join(root, 'linked.ts'))
    } catch { /* ignore on platforms without symlink permission */ }

    const nativeIdx = createNativeWorkspaceIndex(root, ['.git', 'node_modules'], 1000)
    expect(nativeIdx).toBeDefined()
    const stats = await nativeIdx!.scan()
    expect(stats.count).toBeGreaterThanOrEqual(6)

    const files = new WorkspaceFileSearch(root, {
      maxResults: 10,
      maxEntries: 1000,
      excludedDirectories: ['.git', 'node_modules'],
    })
    const signal = new AbortController().signal

    expect(await files.list('tspc', signal)).toEqual([
      { path: 'src/tspc-helper.ts', kind: 'file' },
      { path: 'src/tui.spec.ts', kind: 'file' },
    ])
    expect(await files.list('secret', signal)).toEqual([])
    expect(await files.list('.hidden', signal)).toEqual([
      { path: '.hidden', kind: 'directory' },
      { path: '.hidden/secret.txt', kind: 'file' },
    ])
    expect(await files.list('index.js', signal)).toEqual([])

    // Verify stale-while-revalidate on invalidate()
    await writeFile(join(root, 'fresh-native.ts'), 'fresh')
    files.invalidate()
    expect(await files.list('fresh-native', signal)).toEqual([])
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(await files.list('fresh-native', signal)).toEqual([
      { path: 'fresh-native.ts', kind: 'file' },
    ])

    // Verify deterministic cap on tiny maxEntries
    const capped = new WorkspaceFileSearch(root, {
      maxResults: 10,
      maxEntries: 2,
      excludedDirectories: ['.git', 'node_modules'],
    })
    expect(await capped.list('README', signal)).toEqual([
      { path: 'README.md', kind: 'file' },
    ])

    files.dispose()
    capped.dispose()
  })

  it('scans multi-frame .jsonl.zstd session logs off-thread and matches TS fallback tail-page output', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nq-native-zstd-'))
    tempDirs.push(dir)
    const id = SessionId('sess-native-zstd-1')
    const logPath = join(dir, 'sess-native-zstd-1.jsonl.zstd')

    const header: SessionHeader = {
      version: SESSION_FORMAT_VERSION,
      id,
      createdAt: 1_700_000_000_000,
      isSeeded: false,
      delegationDepth: 0,
    }
    const frames: Buffer[] = [
      await compressZstdFrame(`${JSON.stringify(toHeaderLine(header))}\n`),
    ]
    let seq = 0
    for (let turn = 1; turn <= 5; turn += 1) {
      const turnEvents = [
        { type: 'turn/start', seq: seq++, time: 1_700_000_000_000 + turn, data: { turn } },
        { type: 'step/start', seq: seq++, time: 1_700_000_000_010 + turn, data: { turn, step: 1 } },
        {
          type: 'user/message',
          seq: seq++,
          time: 1_700_000_000_020 + turn,
          surfaceOp: 'append',
          data: {
            id: `user-${turn}`,
            role: 'user',
            source: { kind: 'user' },
            content: [{ type: 'text', text: `hello ${turn}` }],
          },
        },
        { type: 'step/end', seq: seq++, time: 1_700_000_000_030 + turn, data: { turn, step: 1 } },
        { type: 'turn/end', seq: seq++, time: 1_700_000_000_040 + turn, data: { turn, reason: { kind: 'completed' } } },
      ] as SessionEvent[]
      frames.push(await compressZstdFrame(`${turnEvents.map(e => eventLine(e)).join('\n')}\n`))
    }
    await writeFile(logPath, Buffer.concat(frames))

    const nativeScan = await scanZstdSessionFramesNative(logPath)
    expect(nativeScan).toBeDefined()
    expect(nativeScan!.totalEvents).toBe(25)
    expect(nativeScan!.hasOpenTurn).toBe(false)
    expect(nativeScan!.frames).toHaveLength(5)

    // Cold read via Rust native scanner
    const nativePage = await readZstdTailPage(logPath, id, { maxMessages: 2 })
    expect(nativePage).toBeDefined()
    expect(nativePage!.cursor).toBe(24)
    expect(nativePage!.hasMore).toBe(true)
    expect(nativePage!.events.map(e => e.seq)).toEqual([17, 18, 19, 20, 21, 22, 23, 24])

    // Remove .idx and compare against pure-TS fallback
    await rm(frameIndexPath(logPath), { force: true })
    process.env.NQ_DISABLE_NATIVE = '1'
    const tsPage = await readZstdTailPage(logPath, id, { maxMessages: 2 })
    expect(tsPage).toEqual(nativePage)
  })
})
