import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prepareDesktopHome } from '../src/user-home.ts'

describe('Nous·Quest Desktop user home', () => {
  let root: string
  let legacy: string
  let target: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nousquest-user-home-'))
    legacy = join(root, '.dsh')
    target = join(root, '.nqh')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('selects ~/.nqh directly on a clean machine', async () => {
    await expect(prepareDesktopHome({ DSH_HOME: '  ' }, root)).resolves.toEqual({ path: target })
  })

  it('never touches, migrates, or renames an existing ~/.dsh directory', async () => {
    await mkdir(join(legacy, 'sessions'), { recursive: true })
    await writeFile(join(legacy, 'sessions', 'old.jsonl'), 'history')
    await writeFile(join(legacy, '.credentials.yaml'), 'fixture')
    await expect(prepareDesktopHome({}, root)).resolves.toEqual({ path: target })
    await expect(readFile(join(legacy, 'sessions', 'old.jsonl'), 'utf8')).resolves.toBe('history')
    await expect(readFile(join(legacy, '.credentials.yaml'), 'utf8')).resolves.toBe('fixture')
    await expect(lstat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('ignores a DSH_HOME environment variable that points to ~/.dsh', async () => {
    await mkdir(legacy)
    await expect(prepareDesktopHome({ DSH_HOME: legacy }, root)).resolves.toEqual({ path: target })
    await expect(lstat(legacy)).resolves.toBeDefined()
  })

  it('keeps both directories untouched if both already exist', async () => {
    await mkdir(legacy)
    await mkdir(target)
    await writeFile(join(legacy, 'settings.yaml'), 'old')
    await writeFile(join(target, 'settings.yaml'), 'new')
    await expect(prepareDesktopHome({}, root)).resolves.toEqual({ path: target })
    await expect(readFile(join(legacy, 'settings.yaml'), 'utf8')).resolves.toBe('old')
    await expect(readFile(join(target, 'settings.yaml'), 'utf8')).resolves.toBe('new')
  })

  it('honors an explicit NQH_HOME or custom non-.dsh DSH_HOME', async () => {
    await mkdir(legacy)
    const custom = join(root, 'custom')
    const nqhCustom = join(root, 'nqh-custom')
    await expect(prepareDesktopHome({ DSH_HOME: custom }, root)).resolves.toEqual({ path: custom })
    await expect(prepareDesktopHome({ DSH_HOME: custom, NQH_HOME: nqhCustom }, root)).resolves.toEqual({ path: nqhCustom })
    await expect(lstat(legacy)).resolves.toBeDefined()
    await expect(lstat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects a non-directory ~/.nqh without touching ~/.dsh', async () => {
    await mkdir(legacy)
    await writeFile(target, 'existing file')
    await expect(prepareDesktopHome({}, root)).rejects.toThrow('.nqh is not a regular directory')
    await expect(lstat(legacy)).resolves.toBeDefined()
    await expect(readFile(target, 'utf8')).resolves.toBe('existing file')
  })

  it('ignores a symlinked ~/.dsh completely and still defaults to ~/.nqh', async () => {
    const redirected = join(root, 'redirected')
    await mkdir(redirected)
    await symlink(redirected, legacy, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(prepareDesktopHome({}, root)).resolves.toEqual({ path: target })
    expect((await lstat(legacy)).isSymbolicLink()).toBe(true)
  })
})
