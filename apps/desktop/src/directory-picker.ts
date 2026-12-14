/** Window-owned workspace directory dialogs for the local Desktop renderer. */

import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { DESKTOP_IPC, assertDesktopSender } from './ipc.ts'
import { buildOpenDialogOptions, rememberPickedPath } from './picker-defaults.ts'

/**
 * Install the application-lifetime directory picker IPC handler.
 * @param getWindow - Current local application window; shell pages and subframes cannot open dialogs.
 */
export function installDesktopDirectoryPicker(getWindow: () => BrowserWindow | undefined): void {
  const pending = new WeakMap<BrowserWindow, Promise<string | null>>()
  ipcMain.handle(DESKTOP_IPC.directoryPick, async (event) => {
    const window = getWindow()
    if (window === undefined || window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('dsh desktop: rejected directory picker from an unowned renderer')
    }
    assertDesktopSender(event, ['app'])
    const existing = pending.get(window)
    if (existing !== undefined) return existing
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    const result = dialog.showOpenDialog(
      window,
      buildOpenDialogOptions('directory', ['openDirectory', 'createDirectory']),
    ).then(
      ({ canceled, filePaths }) => {
        const picked = window.isDestroyed() || canceled ? null : filePaths[0] ?? null
        rememberPickedPath('directory', picked, false)
        return picked
      },
    ).finally(() => { pending.delete(window) })
    pending.set(window, result)
    return result
  })
  ipcMain.handle(DESKTOP_IPC.reviewTargetPick, async (event, kind: unknown) => {
    const window = getWindow()
    if (window === undefined || window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('dsh desktop: rejected review picker from an unowned renderer')
    }
    assertDesktopSender(event, ['app'])
    if (kind !== 'file' && kind !== 'directory') throw new Error('dsh desktop: invalid review target kind')
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    const result = await dialog.showOpenDialog(
      window,
      buildOpenDialogOptions('review', [kind === 'file' ? 'openFile' : 'openDirectory']),
    )
    const picked = window.isDestroyed() || result.canceled ? null : result.filePaths[0] ?? null
    rememberPickedPath('review', picked, kind === 'file')
    return picked
  })
}
