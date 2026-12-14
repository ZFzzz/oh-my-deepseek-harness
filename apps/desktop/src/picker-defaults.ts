/**
 * Fast local default paths and Windows shell-dialog options for Electron
 * `dialog.showOpenDialog` calls.
 *
 * On Windows (especially corporate cloud desktops with mapped network drives,
 * OneDrive, or antivirus shell extensions), calling `showOpenDialog` without a
 * `defaultPath` opens Quick Access / This PC and stalls for several seconds
 * enumerating remote shares and thumbnails. Providing an existing local
 * `defaultPath` plus `dontAddToRecent` (`FOS_DONTADDTORECENT`) avoids that
 * freeze while leaving macOS/Linux dialog behavior unchanged.
 */

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { OpenDialogOptions } from 'electron'

export type PickerKind = 'directory' | 'attachment' | 'review'

const lastDirectories = new Map<PickerKind, string>()

function isExistingDirectory(candidate: string | undefined): candidate is string {
  if (!candidate) return false
  try {
    return existsSync(candidate) && statSync(candidate).isDirectory()
  } catch {
    return false
  }
}

/** Remember the last selected local folder for one picker kind. */
export function rememberPickedPath(kind: PickerKind, pickedPath: string | null | undefined, isFile: boolean): void {
  if (!pickedPath) return
  const folder = isFile ? dirname(pickedPath) : pickedPath
  if (isExistingDirectory(folder)) {
    lastDirectories.set(kind, folder)
  }
}

/** Clear remembered directories (used by unit tests). */
export function resetRememberedPickerPaths(): void {
  lastDirectories.clear()
}

/** Resolve a fast, guaranteed-local starting folder on Windows. */
export function resolveWindowsDefaultPath(
  kind: PickerKind,
  home: string = homedir(),
  checkDir: (candidate: string | undefined) => boolean = isExistingDirectory,
): string | undefined {
  const remembered = lastDirectories.get(kind)
  if (checkDir(remembered)) return remembered
  const documents = join(home, 'Documents')
  if (checkDir(documents)) return documents
  if (checkDir(home)) return home
  return undefined
}

/**
 * Build Electron `showOpenDialog` options with Windows anti-stall tuning
 * (`defaultPath` + `dontAddToRecent`) while leaving POSIX platforms untouched.
 */
export function buildOpenDialogOptions(
  kind: PickerKind,
  properties: NonNullable<OpenDialogOptions['properties']>,
  platform: NodeJS.Platform = process.platform,
  home?: string,
  checkDir?: (candidate: string | undefined) => boolean,
): OpenDialogOptions {
  if (platform !== 'win32') {
    return { properties: [...properties] }
  }
  const winProperties: NonNullable<OpenDialogOptions['properties']> = properties.includes('dontAddToRecent')
    ? [...properties]
    : [...properties, 'dontAddToRecent']
  const defaultPath = resolveWindowsDefaultPath(kind, home, checkDir)
  return defaultPath === undefined
    ? { properties: winProperties }
    : { defaultPath, properties: winProperties }
}
