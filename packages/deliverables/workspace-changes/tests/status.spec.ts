/** The read-only repository status: porcelain parsing and the served `gitStatus` against real repositories. */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as WorkspaceChanges from '../src/index.ts'
import { parseGitStatus } from '../src/status.ts'
import type { WorkspaceGitStatus } from '../src/types.ts'
import { git, scratchDir } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
  vi.restoreAllMocks()
})

const signal = new AbortController().signal

async function boot(config: Partial<WorkspaceChanges.Config> = {}) {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(LocalFileSystem)
  await ctx.plugin(WorkspaceChanges, config as WorkspaceChanges.Config)
  return ctx
}

/** The status the plugin serves, failing the test when it serves none. */
async function statusOf(ctx: Context, cwd: string): Promise<WorkspaceGitStatus> {
  const value = await ctx.workspaceChanges.gitStatus?.(cwd, signal)
  if (value === undefined) throw new Error('expected a git status')
  return value
}

async function repository(): Promise<string> {
  const cwd = await scratchDir('dsh-workspace-changes-status-', cleanups)
  git(cwd, 'init', '-q', '-b', 'main')
  await writeFile(join(cwd, 'a.txt'), 'a\n')
  await writeFile(join(cwd, 'b.txt'), 'b\n')
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '-q', '-m', 'init')
  return cwd
}

describe('parseGitStatus', () => {
  it('reads a plain branch header', () => {
    expect(parseGitStatus('## main\0', 10)).toEqual({
      branch: 'main', upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0, untrackedFiles: [], truncated: false,
    })
  })

  it('reads upstream tracking with ahead and behind counts', () => {
    const both = parseGitStatus('## main...origin/main [ahead 2, behind 3]\0', 10)
    expect(both).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 2, behind: 3 })
    expect(parseGitStatus('## main...origin/main [ahead 1]\0', 10)).toMatchObject({ ahead: 1, behind: 0 })
    expect(parseGitStatus('## main...origin/main [behind 4]\0', 10)).toMatchObject({ ahead: 0, behind: 4 })
    expect(parseGitStatus('## main...origin/main\0', 10)).toMatchObject({ upstream: 'origin/main', ahead: 0, behind: 0 })
  })

  it('reads a gone upstream without counts', () => {
    expect(parseGitStatus('## main...origin/main [gone]\0', 10)).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0 })
  })

  it('reads a detached HEAD as no branch', () => {
    expect(parseGitStatus('## HEAD (no branch)\0 M a.txt\0', 10)).toMatchObject({ branch: null, upstream: null, changed: 1 })
  })

  it('reads an unborn branch, with or without a gone upstream', () => {
    expect(parseGitStatus('## No commits yet on main\0', 10)).toMatchObject({ branch: 'main', upstream: null, ahead: 0, behind: 0 })
    expect(parseGitStatus('## No commits yet on main...origin/main [gone]\0', 10)).toMatchObject({ branch: 'main', upstream: 'origin/main' })
  })

  it('counts tracked changes and untracked files separately', () => {
    const status = parseGitStatus('## main\0 M a.txt\0M  b.txt\0A  c.txt\0D  d.txt\0UU conflict.txt\0?? u.txt\0', 10)
    expect(status).toMatchObject({ changed: 5, untracked: 1, untrackedFiles: ['u.txt'], truncated: false })
  })

  it('consumes the original path of renames and copies instead of counting it', () => {
    const renamed = parseGitStatus('## main\0R  new.txt\0old.txt\0?? u.txt\0', 10)
    expect(renamed).toMatchObject({ changed: 1, untracked: 1, untrackedFiles: ['u.txt'] })
    const copied = parseGitStatus('## main\0C  copy.txt\0source.txt\0', 10)
    expect(copied).toMatchObject({ changed: 1, untracked: 0, untrackedFiles: [] })
  })

  it('caps the listed untracked paths while counting all of them', () => {
    const status = parseGitStatus('## main\0?? a\0?? b\0?? c\0', 2)
    expect(status).toMatchObject({ untracked: 3, untrackedFiles: ['a', 'b'], truncated: true })
    expect(parseGitStatus('## main\0?? a\0', 2).truncated).toBe(false)
  })

  it('skips ignored entries and reads empty output', () => {
    expect(parseGitStatus('## main\0!! ignored.txt\0', 10)).toMatchObject({ changed: 0, untracked: 0 })
    expect(parseGitStatus('', 10)).toMatchObject({ branch: null, changed: 0, untracked: 0, untrackedFiles: [] })
  })
})

describe('workspaceChanges.gitStatus', () => {
  it('serves the branch, tracked changes, and untracked paths of a repository', async () => {
    const cwd = await repository()
    await writeFile(join(cwd, 'a.txt'), 'a changed\n')
    await writeFile(join(cwd, 'b.txt'), 'b staged\n')
    git(cwd, 'add', 'b.txt')
    await mkdir(join(cwd, 'sub'), { recursive: true })
    await writeFile(join(cwd, 'sub', 'u1.txt'), 'u1\n')
    await writeFile(join(cwd, 'u2.txt'), 'u2\n')
    const ctx = await boot()
    const status = await statusOf(ctx, cwd)
    expect(status).toMatchObject({ branch: 'main', upstream: null, ahead: 0, behind: 0, changed: 2, untracked: 2, truncated: false })
    expect([...status.untrackedFiles].sort()).toEqual(['sub/u1.txt', 'u2.txt'])
  })

  it('reports repository-root-relative paths from a subdirectory', async () => {
    const cwd = await repository()
    await mkdir(join(cwd, 'sub'), { recursive: true })
    await writeFile(join(cwd, 'sub', 'u.txt'), 'u\n')
    const ctx = await boot()
    const status = await statusOf(ctx, join(cwd, 'sub'))
    expect(status.untrackedFiles).toEqual(['sub/u.txt'])
  })

  it('serves no branch for a detached HEAD', async () => {
    const cwd = await repository()
    git(cwd, 'checkout', '-q', '--detach', 'HEAD')
    const ctx = await boot()
    expect((await statusOf(ctx, cwd)).branch).toBeNull()
  })

  it('serves undefined outside a repository', async () => {
    const cwd = await scratchDir('dsh-workspace-changes-status-plain-', cleanups)
    const ctx = await boot()
    expect(await ctx.workspaceChanges.gitStatus?.(cwd, signal)).toBeUndefined()
  })

  it('serves ahead and behind counts against a real upstream', async () => {
    const base = await scratchDir('dsh-workspace-changes-status-upstream-', cleanups)
    const seed = join(base, 'seed')
    const origin = join(base, 'origin.git')
    const work = join(base, 'work')
    const other = join(base, 'other')
    await mkdir(seed)
    git(seed, 'init', '-q', '-b', 'main')
    await writeFile(join(seed, 'a.txt'), 'a\n')
    git(seed, 'add', '-A')
    git(seed, 'commit', '-q', '-m', 'init')
    git(seed, 'clone', '--bare', '-q', seed, origin)
    git(base, 'clone', '-q', origin, work)
    await writeFile(join(work, 'b.txt'), 'b\n')
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', 'local')
    const ctx = await boot()
    expect(await statusOf(ctx, work)).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 1, behind: 0 })
    git(work, 'push', '-q', 'origin', 'main')
    expect(await statusOf(ctx, work)).toMatchObject({ ahead: 0, behind: 0 })
    git(base, 'clone', '-q', origin, other)
    await writeFile(join(other, 'c.txt'), 'c\n')
    git(other, 'add', '-A')
    git(other, 'commit', '-q', '-m', 'remote')
    git(other, 'push', '-q', 'origin', 'main')
    git(work, 'fetch', '-q', 'origin')
    expect(await statusOf(ctx, work)).toMatchObject({ ahead: 0, behind: 1 })
  })

  it('caps untracked paths at maxFiles and flags the truncation', async () => {
    const cwd = await repository()
    for (const name of ['u1.txt', 'u2.txt', 'u3.txt']) await writeFile(join(cwd, name), 'u\n')
    const ctx = await boot({ maxFiles: 2 })
    const status = await statusOf(ctx, cwd)
    expect(status).toMatchObject({ untracked: 3, truncated: true })
    expect(status.untrackedFiles).toHaveLength(2)
  })

  it('serves undefined when git is unavailable', async () => {
    const cwd = await repository()
    const ctx = await boot()
    vi.spyOn(ctx.subprocess, 'resolveExecutable').mockRejectedValue(new Error('git missing'))
    expect(await ctx.workspaceChanges.gitStatus?.(cwd, signal)).toBeUndefined()
  })
})
