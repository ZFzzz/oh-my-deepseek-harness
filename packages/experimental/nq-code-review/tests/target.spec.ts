/**
 * Target resolution tests through the injected Git seam: working tree, one
 * commit, both range forms, diff statistics, the content hash, and head-source
 * reads. No repository is spawned.
 */
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createSourceReader, GitFailureError, resolveTarget, type ProcessResult, type ProcessRunner,
} from '../src/target.ts'
import { fail, ok, processRunner } from './helpers.ts'

const diff = [
  'diff --git a/a.ts b/a.ts',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -1,2 +1,3 @@',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  '+const c = 4',
  'diff --git a/b.ts b/b.ts',
  '--- a/b.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-removed',
  'diff --git a/old.ts b/new.ts',
  'similarity index 100%',
  'rename from old.ts',
  'rename to new.ts',
].join('\n')

const nameStatus = 'M\ta.ts\nD\tb.ts\nR100\told.ts\tnew.ts\n'

/** Route one fake Git invocation by its literal argv. */
function gitRouter(table: Readonly<Record<string, ProcessResult>>, fallback: ProcessResult = fail(1, 'unexpected command')): ProcessRunner {
  return processRunner(argv => table[argv.join(' ')] ?? fallback).runner
}

describe('resolveTarget', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nq-target-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('freezes the working tree against HEAD and merges untracked paths', async () => {
    const runner = gitRouter({
      'git rev-parse HEAD': ok('headsha\n'),
      'git diff --no-ext-diff --unified=3 HEAD': ok(diff),
      'git diff --name-status --find-renames HEAD': ok(nameStatus),
      'git status --porcelain': ok('?? z.ts\n M a.ts\n'),
    })
    const resolved = await resolveTarget({ workspacePath: dir, target: { kind: 'working' }, runner, signal: new AbortController().signal })
    expect(resolved.sourceMode).toBe('working-tree')
    expect(resolved.target).toMatchObject({
      source: 'local',
      repository: dir,
      baseCommit: 'headsha',
      headCommit: 'headsha',
      diff,
      diffSha256: createHash('sha256').update(diff).digest('hex'),
    })
    expect(resolved.target.changedFiles).toEqual(['a.ts', 'b.ts', 'new.ts', 'z.ts'])
    expect(resolved.target.files).toEqual([
      { path: 'a.ts', status: 'modified', additions: 2, deletions: 1 },
      { path: 'b.ts', status: 'deleted', additions: 0, deletions: 1 },
      { path: 'new.ts', status: 'renamed', additions: 0, deletions: 0 },
      { path: 'z.ts', status: 'added', additions: 0, deletions: 0 },
    ])
  })

  it('keeps a real leading a/ or b/ directory in name-status paths', async () => {
    const runner = gitRouter({
      'git rev-parse HEAD': ok('headsha\n'),
      'git diff --no-ext-diff --unified=3 HEAD': ok(''),
      'git diff --name-status --find-renames HEAD': ok('M\ta/file.ts\nM\tb/other.ts\n'),
      'git status --porcelain': ok(''),
    })
    const resolved = await resolveTarget({ workspacePath: dir, target: { kind: 'working' }, runner, signal: new AbortController().signal })
    expect(resolved.target.changedFiles).toEqual(['a/file.ts', 'b/other.ts'])
  })

  it('allows an empty working-tree diff', async () => {
    const runner = gitRouter({
      'git rev-parse HEAD': ok('same\n'),
      'git diff --no-ext-diff --unified=3 HEAD': ok(''),
      'git diff --name-status --find-renames HEAD': ok(''),
      'git status --porcelain': ok(''),
    })
    const resolved = await resolveTarget({ workspacePath: dir, target: { kind: 'working' }, runner, signal: new AbortController().signal })
    expect(resolved.target.changedFiles).toEqual([])
    expect(resolved.target.diff).toBe('')
    expect(resolved.target.diffSha256).toBe(createHash('sha256').update('').digest('hex'))
  })

  it('resolves one commit through its parent', async () => {
    const runner = gitRouter({
      'git rev-parse abc^': ok('basesha\n'),
      'git rev-parse abc': ok('headsha\n'),
      'git diff --no-ext-diff --unified=3 basesha..headsha': ok(diff),
      'git diff --name-status --find-renames basesha..headsha': ok(nameStatus),
    })
    const resolved = await resolveTarget({ workspacePath: dir, target: { kind: 'commit', commit: 'abc' }, runner, signal: new AbortController().signal })
    expect(resolved.sourceMode).toBe('committed')
    expect(resolved.target.baseCommit).toBe('basesha')
    expect(resolved.target.headCommit).toBe('headsha')
  })

  it('resolves a committed range from two refs', async () => {
    const runner = gitRouter({
      'git rev-parse main': ok('basesha\n'),
      'git rev-parse feature': ok('headsha\n'),
      'git diff --no-ext-diff --unified=3 basesha..headsha': ok(diff),
      'git diff --name-status --find-renames basesha..headsha': ok(nameStatus),
    })
    const resolved = await resolveTarget({ workspacePath: dir, target: { kind: 'range', from: 'main', to: 'feature' }, runner, signal: new AbortController().signal })
    expect(resolved.sourceMode).toBe('committed')
    expect(resolved.target.baseCommit).toBe('basesha')
    expect(resolved.target.headCommit).toBe('headsha')
  })

  it('treats a range without an end as base plus the working tree', async () => {
    const runner = gitRouter({
      'git rev-parse main': ok('basesha\n'),
      'git rev-parse HEAD': ok('headsha\n'),
      'git diff --no-ext-diff --unified=3 basesha': ok(diff),
      'git diff --name-status --find-renames basesha': ok(nameStatus),
      'git status --porcelain': ok(''),
    })
    const resolved = await resolveTarget({ workspacePath: dir, target: { kind: 'range', from: 'main' }, runner, signal: new AbortController().signal })
    expect(resolved.sourceMode).toBe('working-tree')
    expect(resolved.target.baseCommit).toBe('basesha')
    expect(resolved.target.headCommit).toBe('headsha')
  })

  it('reports a failed Git command with its bounded stderr tail', async () => {
    const runner = gitRouter({ 'git rev-parse HEAD': fail(128, `fatal: not a git repository${'x'.repeat(5000)}`) })
    await expect(resolveTarget({ workspacePath: dir, target: { kind: 'working' }, runner, signal: new AbortController().signal }))
      .rejects.toBeInstanceOf(GitFailureError)
  })
})

describe('createSourceReader', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nq-source-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads the working-tree file from disk', async () => {
    await writeFile(join(dir, 'a.ts'), 'export const a = 1\n')
    const reader = createSourceReader(processRunner(() => fail(1)).runner)
    const content = await reader({
      workspacePath: dir,
      target: {
        source: 'local', repository: dir, baseCommit: 'h', headCommit: 'h', changedFiles: ['a.ts'],
        files: [], diff: '', diffSha256: 'x',
      },
      sourceMode: 'working-tree',
      path: 'a.ts',
      signal: new AbortController().signal,
    })
    expect(content).toBe('export const a = 1\n')
  })

  it('reads a committed path through git show and reports a missing path', async () => {
    const fake = processRunner(argv => argv.join(' ') === 'git show head:a.ts' ? ok('content\n') : fail(128, 'missing'))
    const reader = createSourceReader(fake.runner)
    const target = {
      source: 'local' as const, repository: dir, baseCommit: 'base', headCommit: 'head', changedFiles: ['a.ts', 'b.ts'],
      files: [], diff: '', diffSha256: 'x',
    }
    expect(await reader({ workspacePath: dir, target, sourceMode: 'committed', path: 'a.ts', signal: new AbortController().signal })).toBe('content\n')
    expect(await reader({ workspacePath: dir, target, sourceMode: 'committed', path: 'b.ts', signal: new AbortController().signal })).toBeUndefined()
  })

  it('rejects parent escapes before reading', async () => {
    const fake = processRunner(() => ok('secret'))
    const reader = createSourceReader(fake.runner)
    const content = await reader({
      workspacePath: dir,
      target: { source: 'local', repository: dir, baseCommit: 'h', headCommit: 'h', changedFiles: [], files: [], diff: '', diffSha256: 'x' },
      sourceMode: 'committed',
      path: '../secret',
      signal: new AbortController().signal,
    })
    expect(content).toBeUndefined()
    expect(fake.calls).toHaveLength(0)
  })
})
