import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildOpenDialogOptions,
  rememberPickedPath,
  resetRememberedPickerPaths,
} from '../src/picker-defaults.ts'

describe('Windows anti-stall file/directory dialog defaults', () => {
  const dirs: string[] = []

  afterEach(async () => {
    resetRememberedPickerPaths()
    await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
  })

  it('keeps macOS/Linux dialog options unchanged', () => {
    expect(buildOpenDialogOptions('directory', ['openDirectory', 'createDirectory'], 'darwin')).toEqual({
      properties: ['openDirectory', 'createDirectory'],
    })
    expect(buildOpenDialogOptions('attachment', ['openFile', 'multiSelections'], 'linux')).toEqual({
      properties: ['openFile', 'multiSelections'],
    })
  })

  it('adds local defaultPath and dontAddToRecent on Windows and remembers last folder', async () => {
    const fakeHome = await mkdtemp(join(tmpdir(), 'nq-win-picker-'))
    dirs.push(fakeHome)
    const docsDir = join(fakeHome, 'Documents')
    const projectDir = join(fakeHome, 'project-a')
    await mkdir(docsDir, { recursive: true })
    await mkdir(projectDir, { recursive: true })
    const fileInProject = join(projectDir, 'report.pdf')
    await writeFile(fileInProject, 'demo')

    const initial = buildOpenDialogOptions('attachment', ['openFile', 'multiSelections'], 'win32', fakeHome)
    expect(initial).toEqual({
      defaultPath: docsDir,
      properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    })

    // Remembering a picked file stores its parent folder for the next open.
    rememberPickedPath('attachment', fileInProject, true)
    const afterPick = buildOpenDialogOptions('attachment', ['openFile', 'multiSelections'], 'win32', fakeHome)
    expect(afterPick).toEqual({
      defaultPath: projectDir,
      properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    })

    // Remembering a picked directory stores the directory itself.
    rememberPickedPath('directory', projectDir, false)
    const dirOpts = buildOpenDialogOptions('directory', ['openDirectory', 'createDirectory'], 'win32', fakeHome)
    expect(dirOpts).toEqual({
      defaultPath: projectDir,
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
    })
  })
})
