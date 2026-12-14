/** Desktop-owned file grants and streamed attachment uploads. */
import { randomUUID } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { Readable } from 'node:stream'
import { dialog, ipcMain, nativeImage, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { assertDesktopSender, DESKTOP_IPC } from './ipc.ts'
import { buildOpenDialogOptions, rememberPickedPath } from './picker-defaults.ts'
import { forwardWebRequest } from './web-document.ts'

export function installAttachmentPicker(
  getWindow: () => BrowserWindow | undefined,
  getHost: () => { url: string; cookie: string } | undefined,
): (request: Request) => Promise<Response> {
  const grants = new Map<string, { path: string; owner: Electron.WebContents; upload?: AbortController }>()
  const watching = new WeakSet<BrowserWindow>()
  let picking = false
  function owner(event: IpcMainInvokeEvent): BrowserWindow {
    assertDesktopSender(event, ['app'])
    const window = getWindow()
    if (window === undefined || window.isDestroyed() || window.webContents !== event.sender
      || event.senderFrame !== event.sender.mainFrame) throw new Error('Attachment picker requires the application frame')
    return window
  }
  ipcMain.handle(DESKTOP_IPC.attachmentPick, async (event) => {
    const window = owner(event)
    if (picking) return []
    picking = true
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog(
        window,
        buildOpenDialogOptions('attachment', ['openFile', 'multiSelections']),
      )
      if (canceled || window.isDestroyed()) return []
      rememberPickedPath('attachment', filePaths[0], true)
      const files = []
      for (const path of filePaths) {
        const info = await stat(path).catch(() => undefined)
        if (info?.isFile() !== true) continue
        const token = randomUUID()
        grants.set(token, { path, owner: event.sender })
        files.push({ token, name: basename(path), size: info.size })
      }
      if (!watching.has(window)) {
        watching.add(window)
        window.once('closed', () => {
          for (const [token, grant] of grants) {
            if (grant.owner !== event.sender) continue
            grant.upload?.abort()
            grants.delete(token)
          }
        })
      }
      return files
    } finally {
      picking = false
    }
  })
  ipcMain.handle(DESKTOP_IPC.attachmentUpload, async (event, token: string, sessionId: string, mediaType?: string) => {
    owner(event)
    const grant = grants.get(token)
    const host = getHost()
    if (grant?.owner !== event.sender || host === undefined || typeof sessionId !== 'string'
      || (mediaType !== undefined && !['image/png', 'image/webp', 'image/jpeg', 'image/gif'].includes(mediaType))) {
      throw new Error('Invalid native attachment upload')
    }
    grant.upload?.abort()
    const controller = new AbortController()
    grant.upload = controller
    try {
      await using file = await open(grant.path, 'r')
      const info = await file.stat()
      controller.signal.throwIfAborted()
      if (!info.isFile()) throw new Error('Attachment is no longer a file')
      const bytes = file.createReadStream({ autoClose: false, signal: controller.signal })
      let loaded = 0
      let reported = 0
      async function* chunks() {
        for await (const chunk of bytes) {
          loaded += chunk.length
          const now = Date.now()
          if (now - reported >= 100 || loaded === info.size) {
            reported = now
            if (!event.sender.isDestroyed()) event.sender.send(DESKTOP_IPC.attachmentProgress, token, { loaded, total: info.size })
          }
          yield chunk as Uint8Array
        }
      }
      const url = new URL('dsh-app://app/api/session/uploadFileBinary')
      url.searchParams.set('sessionId', sessionId)
      url.searchParams.set('name', basename(grant.path))
      if (mediaType !== undefined) url.searchParams.set('mediaType', mediaType)
      const options = {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: Readable.toWeb(Readable.from(chunks())) as ReadableStream<Uint8Array>,
        duplex: 'half',
        signal: controller.signal,
      } as const
      const response = await forwardWebRequest(new Request(url, options), host.url, host.cookie)
      if (response.status !== 200) throw new Error(`Native attachment upload returned HTTP ${response.status}`)
      return await response.json()
    } finally {
      if (grant.upload === controller) delete grant.upload
    }
  })
  for (const [channel, release] of [[DESKTOP_IPC.attachmentCancel, false], [DESKTOP_IPC.attachmentRelease, true]] as const) {
    ipcMain.handle(channel, (event, token: string) => {
      owner(event)
      const grant = grants.get(token)
      if (grant?.owner !== event.sender) return
      grant.upload?.abort()
      if (release) grants.delete(token)
    })
  }
  return async (request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    const token = new URL(request.url).searchParams.get('token')
    const grant = token === null ? undefined : grants.get(token)
    if (grant === undefined || grant.owner !== getWindow()?.webContents
      || !/\.(png|jpe?g|webp|gif)$/iu.test(grant.path)) return new Response(null, { status: 404 })
    try {
      const thumbnail = await nativeImage.createThumbnailFromPath(grant.path, { width: 144, height: 144 })
      return new Response(Uint8Array.from(thumbnail.toPNG()), {
        headers: { 'content-type': 'image/png', 'cache-control': 'no-store' },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  }
}
