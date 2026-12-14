/**
 * Durable-store tests: artifact layout, atomic writes, reload, stale-run
 * normalization, retention pruning, and report export. All paths are temp
 * directories.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RunStore, type StoredRunMeta } from '../src/store.ts'
import type { ReviewReport } from '../src/types.ts'

/** One complete report fixture. */
function reportFixture(verdict: ReviewReport['verdict'] = 'needs-changes'): ReviewReport {
  return {
    schemaVersion: 1,
    verdict,
    target: {
      source: 'local', repository: '/repo', baseCommit: 'base', headCommit: 'head',
      changedFiles: ['a.ts'], files: [{ path: 'a.ts', status: 'modified', additions: 1, deletions: 0 }],
      diff: 'diff --git a/a.ts b/a.ts', diffSha256: 'hash',
    },
    findings: [],
    checks: [],
    gaps: [{ code: 'checks-not-run', message: 'No checks configured.' }],
    summary: 'Verdict: needs-changes. no retained findings.',
    provenance: { backend: 'ocr', provider: 'deepseek', model: 'chat', startedAt: 1, finishedAt: 2, durationMs: 1, filesReviewed: 1, totalTokens: 10 },
    generatedAt: 2,
  }
}

/** One meta fixture. */
function metaFixture(runId: string, startedAt: number, overrides: Partial<StoredRunMeta> = {}): StoredRunMeta {
  return { runId, workspacePath: '/repo', state: 'succeeded', startedAt, finishedAt: startedAt + 1, verdict: 'needs-changes', findingCount: 0, summary: 'ok', backend: 'ocr', ...overrides }
}

let dir: string
let store: RunStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nq-store-'))
  store = new RunStore(join(dir, 'runs'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('RunStore', () => {
  it('writes meta, report, markdown, and diff without staging files', async () => {
    await store.write(metaFixture('run-1', 10), reportFixture(), 'diff text')
    const runDir = join(store.root, 'run-1')
    for (const file of ['meta.json', 'report.json', 'report.md', 'diff.patch']) expect(existsSync(join(runDir, file))).toBe(true)
    const entries = await readdir(runDir)
    expect(entries.some(entry => entry.endsWith('.tmp'))).toBe(false)
    const meta = JSON.parse(await readFile(join(runDir, 'meta.json'), 'utf8')) as Record<string, unknown>
    expect(meta['verdict']).toBe('needs-changes')
    expect(meta['diff']).toBeUndefined()
    expect(await readFile(join(runDir, 'diff.patch'), 'utf8')).toBe('diff text')
    expect(await readFile(join(runDir, 'report.md'), 'utf8')).toContain('# Code review report')
    expect(await store.readReport('run-1', 'json')).toContain('"schemaVersion": 1')
    expect(await store.readReport('run-1', 'markdown')).toContain('## Findings')
    expect(await store.readReport('missing', 'json')).toBeUndefined()
  })

  it('reloads reports and normalizes a run left running by a previous process', async () => {
    await store.write(metaFixture('done', 20, { verdict: 'block' }), reportFixture('block'))
    await store.write(metaFixture('interrupted', 10, { state: 'running', finishedAt: undefined }), undefined, 'diff')
    const loaded = store.loadSync()
    expect(loaded.map(run => run.meta.runId)).toEqual(['done', 'interrupted'])
    expect(loaded[0]?.meta.verdict).toBe('block')
    expect(store.readReportSync('done')?.verdict).toBe('block')
    expect(loaded[1]?.meta.state).toBe('cancelled')
    expect(loaded[1]?.meta.finishedAt).toBeTypeOf('number')
  })

  it('marks a succeeded run with no report artifact as a write failure', async () => {
    const runDir = join(store.root, 'no-report')
    await mkdir(runDir, { recursive: true })
    await writeFile(join(runDir, 'meta.json'), JSON.stringify(metaFixture('no-report', 7)))
    const loaded = store.loadSync()
    expect(loaded[0]?.meta.state).toBe('failed')
    expect(loaded[0]?.meta.failure).toEqual({ code: 'report-write-failed', message: 'The stored run has no report artifact.' })
  })

  it('retains the newest twenty runs and deletes older directories', async () => {
    for (let index = 0; index < 22; index += 1) await store.write(metaFixture(`run-${String(index).padStart(2, '0')}`, index), reportFixture())
    const loaded = store.loadSync()
    expect(loaded).toHaveLength(20)
    expect(loaded[0]?.meta.runId).toBe('run-21')
    expect(loaded[19]?.meta.runId).toBe('run-02')
    expect(existsSync(join(store.root, 'run-00'))).toBe(false)
    expect(existsSync(join(store.root, 'run-01'))).toBe(false)
  })

  it('skips corrupt metadata and supports explicit pruning', async () => {
    const corrupt = join(store.root, 'corrupt')
    await mkdir(corrupt, { recursive: true })
    await writeFile(join(corrupt, 'meta.json'), '{not json')
    await store.write(metaFixture('keep', 5), reportFixture())
    await store.write(metaFixture('drop', 6), reportFixture())
    expect(store.loadSync().map(run => run.meta.runId)).toEqual(['drop', 'keep'])
    expect(existsSync(corrupt)).toBe(false)
    store.pruneTo(['keep'])
    expect(existsSync(join(store.root, 'drop'))).toBe(false)
    expect(existsSync(join(store.root, 'keep'))).toBe(true)
    await mkdir(corrupt, { recursive: true })
    store.pruneTo(['keep', 'corrupt'])
    expect(existsSync(corrupt)).toBe(true)
  })
})
