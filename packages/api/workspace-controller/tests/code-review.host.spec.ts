import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { diffStat, fileDiff, listBranches } from '../src/code-review.ts'
import { findReviewReportHtml } from '../src/code-review-controller.ts'

let directory: string
function git(...args: string[]): string {
  return execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8' }).trim()
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dsh-review-'))
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Review test')
  git('config', 'user.email', 'review@example.test')
  git('commit', '-qm', 'Base', '--allow-empty')
  git('switch', '-qc', 'feature')
  await writeFile(join(directory, 'reviewed.txt'), 'change\n')
  git('add', 'reviewed.txt')
  git('commit', '-qm', 'Feature')
})

afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

it('uses the current branch and automatic base and returns frozen commit IDs', async () => {
  expect(await listBranches(directory)).toMatchObject({
    current: 'refs/heads/feature',
    automaticBase: 'refs/heads/main',
  })
  const review = await diffStat(directory, {})
  expect(review.base).toBe(git('rev-parse', 'main'))
  expect(review.head).toBe(git('rev-parse', 'feature'))
  expect(review.stat).toContain('reviewed.txt')
})

it('honors selectable overrides and rejects arbitrary Git revision expressions', async () => {
  expect((await diffStat(directory, { base: 'refs/heads/feature' })).stat).toBe('')
  await expect(diffStat(directory, { base: 'HEAD~1' })).rejects.toThrow('Select an existing base')
})

it('uses full two-dot diff so all differences between base and head are included without merge-base filtering', async () => {
  git('switch', '-q', 'main')
  await writeFile(join(directory, 'base-only.txt'), 'main side change\n')
  git('add', 'base-only.txt')
  git('commit', '-qm', 'Advance main')
  git('switch', '-q', 'feature')

  const review = await diffStat(directory, { base: 'refs/heads/main', head: 'refs/heads/feature' })
  expect(review.stat).toContain('reviewed.txt')
  expect(review.stat).toContain('base-only.txt')
  expect(review.files?.map(f => f.path).sort()).toEqual(['base-only.txt', 'reviewed.txt'])

  const detail = await fileDiff(directory, { base: review.base, head: review.head, path: 'reviewed.txt' })
  expect(detail.binary).toBe(false)
  expect(detail.truncated).toBe(false)
  expect(detail.patch).toContain('+change')
})

it('finds nested review-reports/review-*/report.html and prefers the newest report', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-review-report-'))
  try {
    const olderDir = join(root, 'review-reports', 'review-20261209-100000-aaaa')
    const newerDir = join(root, 'review-reports', 'review-20261209-100500-bbbb')
    await mkdir(olderDir, { recursive: true })
    await mkdir(newerDir, { recursive: true })
    const olderHtml = join(olderDir, 'report.html')
    const newerHtml = join(newerDir, 'report.html')
    await writeFile(olderHtml, '<html>old</html>')
    await writeFile(newerHtml, '<html>new</html>')
    await utimes(olderHtml, 1_700_000_000, 1_700_000_000)
    await utimes(newerHtml, 1_700_000_500, 1_700_000_500)

    const found = await findReviewReportHtml(root, new AbortController().signal)
    expect(found).toBe(newerHtml)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
