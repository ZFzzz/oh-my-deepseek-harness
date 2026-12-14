import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DESKTOP_IPC } from '../src/ipc.ts'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
  handle: vi.fn((channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => {
    electron.handlers.set(channel, handler)
  }),
  showOpenDialog: vi.fn(),
  createThumbnailFromPath: vi.fn(),
}))
const web = vi.hoisted(() => ({ forward: vi.fn() }))

vi.mock('electron', () => ({
  ipcMain: { handle: electron.handle }, dialog: { showOpenDialog: electron.showOpenDialog },
  nativeImage: { createThumbnailFromPath: electron.createThumbnailFromPath },
}))
vi.mock('../src/web-document.ts', () => ({ forwardWebRequest: web.forward }))
const { installAttachmentPicker } = await import('../src/attachment-picker.ts')

let root = ''
afterEach(async () => { if (root !== '') await rm(root, { recursive: true, force: true }); root = '' })
beforeEach(() => { vi.resetAllMocks(); electron.handlers.clear() })

async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'dsh-attachment-picker-'))
  const path = join(root, 'image.png')
  await writeFile(path, Buffer.from('streamed-image-bytes'))
  const frame = { url: 'dsh-app://app/' }
  const closed = vi.fn()
  const sender = { mainFrame: frame, isDestroyed: vi.fn(() => false), send: vi.fn() }
  const window = {
    webContents: sender,
    isDestroyed: vi.fn(() => false),
    once: vi.fn((_event: string, callback: () => void) => { closed.mockImplementation(callback) }),
  }
  const event = { sender, senderFrame: frame } as unknown as IpcMainInvokeEvent
  const preview = installAttachmentPicker(() => window as unknown as BrowserWindow, () => ({ url: 'https://host.test', cookie: 'host=secret' }))
  const handler = (channel: string) => {
    const value = electron.handlers.get(channel)
    if (value === undefined) throw new Error(`missing handler: ${channel}`)
    return value
  }
  electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [path, join(root, 'missing')] })
  const files = await handler(DESKTOP_IPC.attachmentPick)(event) as { token: string; name: string; size: number }[]
  return { path, event, sender, window, closed, preview, handler, files }
}

describe('Desktop native attachment picker', () => {
  it('streams the selected file to the Host and reports progress', async () => {
    const f = await fixture()
    expect(f.files).toHaveLength(1)
    expect(f.files[0]).toMatchObject({ name: 'image.png', size: Buffer.byteLength('streamed-image-bytes') })
    web.forward.mockImplementation(async (request: Request, url: string, cookie: string) => {
      expect(url).toBe('https://host.test')
      expect(cookie).toBe('host=secret')
      expect(request.method).toBe('POST')
      expect(request.headers.get('content-type')).toBe('application/octet-stream')
      expect(new URL(request.url).searchParams).toMatchObject(new URLSearchParams({
        sessionId: 'session-one', name: 'image.png', mediaType: 'image/png',
      }))
      expect(Buffer.from(await request.arrayBuffer()).toString()).toBe('streamed-image-bytes')
      return Response.json({ attachmentId: 'host-file-1' })
    })

    await expect(f.handler(DESKTOP_IPC.attachmentUpload)(f.event, f.files[0]!.token, 'session-one', 'image/png'))
      .resolves.toEqual({ attachmentId: 'host-file-1' })
    expect(f.sender.send).toHaveBeenCalledWith(DESKTOP_IPC.attachmentProgress, f.files[0]!.token, {
      loaded: Buffer.byteLength('streamed-image-bytes'), total: Buffer.byteLength('streamed-image-bytes'),
    })
  })

  it('rejects grants owned by another window and releases them when the owner closes', async () => {
    const f = await fixture()
    const foreign = { ...f.event, sender: {} } as IpcMainInvokeEvent
    await expect(f.handler(DESKTOP_IPC.attachmentUpload)(foreign, f.files[0]!.token, 'session-one'))
      .rejects.toThrow('application frame')
    const response = await f.preview(new Request(`dsh-app://app/native-attachment/preview?token=${f.files[0]!.token}`))
    expect(response.status).toBe(404)
    f.closed()
    await expect(f.handler(DESKTOP_IPC.attachmentUpload)(f.event, f.files[0]!.token, 'session-one'))
      .rejects.toThrow('Invalid native attachment upload')
  })

  it('cancels the active streamed request and removes the grant on release', async () => {
    const f = await fixture()
    let captured: Request | undefined
    web.forward.mockImplementation((request: Request) => new Promise((_resolve, reject) => {
      captured = request
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
    }))
    const uploading = f.handler(DESKTOP_IPC.attachmentUpload)(f.event, f.files[0]!.token, 'session-one') as Promise<unknown>
    await vi.waitFor(() => expect(captured).toBeDefined())
    await f.handler(DESKTOP_IPC.attachmentCancel)(f.event, f.files[0]!.token)
    await expect(uploading).rejects.toBeDefined()
    expect(captured?.signal.aborted).toBe(true)
    await f.handler(DESKTOP_IPC.attachmentRelease)(f.event, f.files[0]!.token)
    await expect(f.handler(DESKTOP_IPC.attachmentUpload)(f.event, f.files[0]!.token, 'session-one'))
      .rejects.toThrow('Invalid native attachment upload')
  })
})
