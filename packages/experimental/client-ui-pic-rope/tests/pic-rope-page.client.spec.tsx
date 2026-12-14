// @vitest-environment jsdom
/**
 * The picture rope page over a fake catalog snapshot: newest-first gallery,
 * click-copy, lightbox preview, import/paste/drop sources, capture crop
 * confirm and cancel, automatic clipboard copy, batch deletion, clear-all,
 * and the desktop screenshot bridge. Browser surfaces jsdom lacks are stubbed.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { PicRopeAddImageRequest, PicRopeBatchRequest, PicRopeImageItem } from '@deepseek-ai/dsh-nq-pic-rope'
import {
  PicRopePage, type DesktopScreenshotBridge, type PicRopePageProps,
} from '../src/client/PicRopePage.tsx'
import type {
  PicRopeAddImageOutcome, PicRopeBatchOutcome, PicRopeClearOutcome, PicRopeDropOutcome,
  PicRopeImageOutcome, PicRopeSnapshot,
} from '../src/client/pic-rope-source.ts'
import { captureScreen, cropFrame } from '../src/client/capture.ts'
import { zh } from '../src/client/locales.ts'

vi.mock('../src/client/capture.ts', () => ({
  captureScreen: vi.fn(),
  drawVideoFrame: vi.fn(),
  cropFrame: vi.fn(),
}))

const pngBlob = new Blob(['png!'], { type: 'image/png' })
const croppedBlob = new Blob(['cropped'], { type: 'image/png' })
const clipboardWrite = vi.fn((_items: readonly ClipboardItem[]) => Promise.resolve())
const getDisplayMedia = vi.fn()
let urlSeq = 0
const createObjectURL = vi.fn(() => `blob:mock-${++urlSeq}`)
const revokeObjectURL = vi.fn()
URL.createObjectURL = createObjectURL
URL.revokeObjectURL = revokeObjectURL

/** A ClipboardItem stand-in that keeps the payload observable. */
class ClipboardItemStub implements ClipboardItem {
  constructor(readonly items: Record<string, Blob>) {}
  readonly presentationStyle = 'unspecified' as const
  get types(): string[] { return Object.keys(this.items) }
  getType(type: string): Promise<Blob> {
    const blob = this.items[type]
    return blob === undefined ? Promise.reject(new Error(`no ${type} payload`)) : Promise.resolve(blob)
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(captureScreen).mockReset()
  vi.mocked(cropFrame).mockReset()
  vi.mocked(cropFrame).mockResolvedValue({ blob: croppedBlob, width: 400, height: 300 })
  clipboardWrite.mockImplementation(() => Promise.resolve())
  createObjectURL.mockImplementation(() => `blob:mock-${++urlSeq}`)
  vi.stubGlobal('ClipboardItem', ClipboardItemStub)
  Object.defineProperty(navigator, 'clipboard', { value: { write: clipboardWrite }, configurable: true })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia }, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (globalThis as typeof globalThis & { dshDesktop?: DesktopScreenshotBridge }).dshDesktop
})

const t: PicRopePageProps['t'] = makeTranslate(zh, commonZh)

/** One stored image with overridable fields. */
function makeImage(over: Partial<PicRopeImageItem> = {}): PicRopeImageItem {
  return {
    id: 'img-1', kind: 'image', mime: 'image/png', bytes: 4, width: 12, height: 8,
    source: 'capture', createdAt: 1_700_000_000_000, sha256: 'a'.repeat(64), ...over,
  }
}

function snapshotOf(items: readonly PicRopeImageItem[], over: Partial<PicRopeSnapshot> = {}): PicRopeSnapshot {
  return { items, status: 'ready', settled: true, removing: [], clearing: false, ...over }
}

interface Actions {
  onAddImage: (request: PicRopeAddImageRequest) => Promise<PicRopeAddImageOutcome>
  onImage: (id: string) => Promise<PicRopeImageOutcome>
  onDrop: (id: string) => Promise<PicRopeDropOutcome>
  onBatch: (request: PicRopeBatchRequest) => Promise<PicRopeBatchOutcome>
  onClear: () => Promise<PicRopeClearOutcome>
  onRetry: () => Promise<void>
}

function actionsOf(over: Partial<Actions> = {}): Actions {
  return {
    onAddImage: vi.fn(() => Promise.resolve({ added: makeImage() })),
    onImage: vi.fn(() => Promise.resolve({ blob: pngBlob })),
    onDrop: vi.fn((): Promise<PicRopeDropOutcome> => Promise.resolve('removed')),
    onBatch: vi.fn(() => Promise.resolve({ removed: 1 })),
    onClear: vi.fn(() => Promise.resolve({ removed: 1 })),
    onRetry: vi.fn(() => Promise.resolve()),
    ...over,
  }
}

const fileDrag = {
  prepare: vi.fn(() => Promise.resolve({ start: () => true, release: vi.fn() })),
  reportFailure: vi.fn(),
}

/** One global-seat hook the rope page never calls; reaching it fails the test. */
function unusedHook(name: string): () => never {
  return () => { throw new Error(`the rope page does not call ${name}`) }
}

function propsOf(snapshot: PicRopeSnapshot, actions: Actions): PicRopePageProps {
  return {
    useCatalog: bindSnapshotSelector(createSnapshotStore(snapshot)),
    ...actions,
    t,
    fileDrag,
    useResource: unusedHook('useResource'),
    useContextMenu: unusedHook('useContextMenu'),
    useSessions: unusedHook('useSessions'),
    useSessionStatus: unusedHook('useSessionStatus'),
    useSessionRetainInfo: unusedHook('useSessionRetainInfo'),
    useSessionAccess: unusedHook('useSessionAccess'),
    usePanelInfo: unusedHook('usePanelInfo'),
    useWorkspaces: unusedHook('useWorkspaces'),
    useWorkspaceAccess: unusedHook('useWorkspaceAccess'),
    useRemoteAccess: unusedHook('useRemoteAccess'),
  }
}

function renderPage(snapshot: PicRopeSnapshot, actions: Actions) {
  return render(<PicRopePage {...propsOf(snapshot, actions)} />)
}

/** The hidden file input behind the import button. */
function fileInputOf(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]')
  if (input === null) throw new Error('import input missing')
  return input as HTMLInputElement
}

/** Start the fallback screen capture and wait for the crop overlay. */
async function openCrop(frame = { blob: pngBlob, width: 800, height: 600 }) {
  vi.mocked(captureScreen).mockResolvedValue(frame)
  fireEvent.click(screen.getByRole('button', { name: zh['header.capture'] }))
  return await screen.findByRole('dialog', { name: zh['capture.overlay'] })
}

/** Drag one normalized selection across the crop image. */
function dragCrop(start: readonly [number, number], end: readonly [number, number]) {
  const image = screen.getByAltText(zh['capture.frameAlt'])
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600))
  fireEvent.pointerDown(image, { pointerId: 1, button: 0, clientX: start[0], clientY: start[1] })
  fireEvent.pointerMove(image, { pointerId: 1, clientX: end[0], clientY: end[1] })
  fireEvent.pointerUp(image, { pointerId: 1, clientX: end[0], clientY: end[1] })
}

describe('PicRopePage gallery', () => {
  it('lists images newest first with dimensions and local relative time', async () => {
    const items = [
      makeImage({ id: 'img-old', label: '旧图', createdAt: 1_700_000_000_000, width: 12, height: 8 }),
      makeImage({ id: 'img-new', label: '新图', createdAt: 1_700_000_100_000, width: 640, height: 480 }),
    ]
    renderPage(snapshotOf(items), actionsOf())
    const first = await screen.findByAltText('图片 新图.png')
    const second = screen.getByAltText('图片 旧图.png')
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('2 张图片')).toBeTruthy()
    expect(screen.getByText('640 × 480')).toBeTruthy()
    expect(screen.getByText('12 × 8')).toBeTruthy()
  })

  it('shows empty, loading, and error states with retry', () => {
    const actions = actionsOf()
    const empty = renderPage(snapshotOf([]), actions)
    expect(screen.getByText(zh['gallery.empty'])).toBeTruthy()
    empty.unmount()

    const loading = renderPage(snapshotOf([], { status: 'loading', settled: false }), actions)
    expect(screen.getByText(zh['list.loading'])).toBeTruthy()
    loading.unmount()

    renderPage(snapshotOf([], { status: 'error', settled: false }), actions)
    expect(screen.getByRole('alert').textContent).toContain(zh['list.error'])
    fireEvent.click(screen.getByRole('button', { name: zh['list.retry'] }))
    expect(actions.onRetry).toHaveBeenCalledTimes(1)
  })

  it('copies a card and reports success or a denied clipboard write', async () => {
    renderPage(snapshotOf([makeImage()]), actionsOf())
    await screen.findByAltText('图片 screenshot-img-1.png')
    fireEvent.click(screen.getByRole('button', { name: zh['card.copy'] }))
    await screen.findByText(zh['copy.done'])
    const payload = clipboardWrite.mock.calls[0]?.[0]?.[0]
    if (payload === undefined) throw new Error('clipboard write had no payload')
    expect(payload).toBeInstanceOf(ClipboardItemStub)
    if (!(payload instanceof ClipboardItemStub)) throw new Error('clipboard payload was not the stub')
    expect(payload.items['image/png']).toBe(pngBlob)

    clipboardWrite.mockRejectedValueOnce(new Error('denied'))
    cleanup()
    renderPage(snapshotOf([makeImage()]), actionsOf())
    await screen.findByAltText('图片 screenshot-img-1.png')
    fireEvent.click(screen.getByRole('button', { name: zh['card.copy'] }))
    await screen.findByText(zh['copy.error'])
  })

  it('opens the lightbox from a card and closes it with Escape', async () => {
    renderPage(snapshotOf([makeImage()]), actionsOf())
    fireEvent.click(await screen.findByAltText('图片 screenshot-img-1.png'))
    const dialog = await screen.findByRole('dialog', { name: zh['preview.dialog'] })
    expect(within(dialog).getByAltText('图片 screenshot-img-1.png')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: zh['preview.dialog'] })).toBeNull() })
  })

  it('deletes one card only after confirmation', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([makeImage()]), actions)
    await screen.findByAltText('图片 screenshot-img-1.png')
    fireEvent.click(screen.getByRole('button', { name: zh['card.delete'] }))
    const dialog = screen.getByRole('dialog', { name: zh['delete.confirmTitle'] })
    fireEvent.click(within(dialog).getByRole('button', { name: zh['delete.confirm'] }))
    await waitFor(() => { expect(actions.onDrop).toHaveBeenCalledWith('img-1') })
  })
})

describe('PicRopePage import and paste', () => {
  it('imports files with the import source', async () => {
    const actions = actionsOf()
    const { container } = renderPage(snapshotOf([]), actions)
    const png = new File(['x'], 'a.png', { type: 'image/png' })
    fireEvent.change(fileInputOf(container), { target: { files: [png] } })
    await waitFor(() => {
      expect(actions.onAddImage).toHaveBeenCalledWith({ dataBase64: btoa('x'), mime: 'image/png', source: 'import' })
    })
  })

  it('refuses unsupported formats and surfaces typed refusals', async () => {
    const actions = actionsOf({ onAddImage: vi.fn(() => Promise.resolve({ failed: 'storage-full' as const })) })
    const { container } = renderPage(snapshotOf([]), actions)
    fireEvent.change(fileInputOf(container), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } })
    await screen.findByText(zh['import.unsupported'])
    expect(actions.onAddImage).not.toHaveBeenCalled()

    fireEvent.change(fileInputOf(container), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } })
    await screen.findByText(zh['add.error.storage-full'])
  })

  it('pastes image files with the paste source', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    const png = new File(['p'], 'p.png', { type: 'image/png' })
    fireEvent.paste(window, { clipboardData: { files: [png] } })
    await waitFor(() => {
      expect(actions.onAddImage).toHaveBeenCalledWith({ dataBase64: btoa('p'), mime: 'image/png', source: 'paste' })
    })
  })

  it('imports dropped image files', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    const png = new File(['d'], 'd.png', { type: 'image/png' })
    fireEvent.drop(screen.getByRole('region', { name: zh['title'] }), { dataTransfer: { files: [png], types: ['Files'] } })
    await waitFor(() => {
      expect(actions.onAddImage).toHaveBeenCalledWith({ dataBase64: btoa('d'), mime: 'image/png', source: 'import' })
    })
  })
})

describe('PicRopePage capture', () => {
  it('confirms a crop, stores it, copies it, and toasts', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    await openCrop()
    dragCrop([100, 100], [500, 400])
    await screen.findByText('400 × 300 像素')
    fireEvent.click(screen.getByRole('button', { name: zh['capture.confirm'] }))
    await waitFor(() => {
      expect(cropFrame).toHaveBeenCalledWith(
        { blob: pngBlob, width: 800, height: 600 },
        { x: 100, y: 100, width: 400, height: 300 },
      )
    })
    await waitFor(() => {
      expect(actions.onAddImage).toHaveBeenCalledWith({
        dataBase64: btoa('cropped'), mime: 'image/png', source: 'capture', width: 400, height: 300,
      })
    })
    expect(clipboardWrite).toHaveBeenCalledTimes(1)
    await screen.findByText(zh['capture.copied'])
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: zh['capture.overlay'] })).toBeNull() })
  })

  it('confirms a drawn selection with a single click inside it', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    await openCrop()
    dragCrop([100, 100], [500, 400])
    const image = screen.getByAltText(zh['capture.frameAlt'])
    fireEvent.pointerDown(image, { pointerId: 2, button: 0, clientX: 300, clientY: 250 })
    fireEvent.pointerUp(image, { pointerId: 2, clientX: 300, clientY: 250 })
    await waitFor(() => { expect(actions.onAddImage).toHaveBeenCalledTimes(1) })
  })

  it('confirms with Enter and still stores the image when clipboard copy fails', async () => {
    clipboardWrite.mockRejectedValueOnce(new Error('denied'))
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    await openCrop()
    dragCrop([0, 0], [800, 600])
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => { expect(actions.onAddImage).toHaveBeenCalledTimes(1) })
    await screen.findByText(zh['copy.error'])
  })

  it('cancels with Escape and does not store anything', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    await openCrop()
    dragCrop([100, 100], [200, 200])
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: zh['capture.overlay'] })).toBeNull() })
    expect(actions.onAddImage).not.toHaveBeenCalled()
  })

  it('keeps confirm disabled when a bare click selects no area', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    await openCrop()
    const image = screen.getByAltText(zh['capture.frameAlt'])
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600))
    fireEvent.pointerDown(image, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 100, clientY: 100 })
    expect((screen.getByRole<HTMLButtonElement>('button', { name: zh['capture.confirm'] })).disabled).toBe(true)
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(actions.onAddImage).not.toHaveBeenCalled()
  })

  it('uses the desktop bridge capture and opens the overlay from a pushed request', async () => {
    const capture = vi.fn(() => Promise.resolve({
      ok: true as const, dataBase64: btoa('desktop'), mime: 'image/png' as const, width: 200, height: 100,
    }))
    const push: { listener: ((request: { source: 'shortcut' | 'tray' }) => void) | null } = { listener: null }
    const bridge: DesktopScreenshotBridge = {
      protocolVersion: 1,
      screenshot: {
        capture,
        onRequest: (listener) => { push.listener = listener; return () => {} },
      },
    }
    ;(globalThis as typeof globalThis & { dshDesktop?: DesktopScreenshotBridge }).dshDesktop = bridge
    const actions = actionsOf()
    renderPage(snapshotOf([]), actions)
    fireEvent.click(screen.getByRole('button', { name: zh['header.capture'] }))
    await screen.findByRole('dialog', { name: zh['capture.overlay'] })
    expect(capture).toHaveBeenCalledTimes(1)
    expect(captureScreen).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })

    push.listener?.({ source: 'shortcut' })
    await screen.findByRole('dialog', { name: zh['capture.overlay'] })
  })

  it('reports a denied desktop capture distinctly', async () => {
    const bridge: DesktopScreenshotBridge = {
      protocolVersion: 1,
      screenshot: {
        capture: () => Promise.resolve({ ok: false as const, code: 'denied' }),
        onRequest: () => () => {},
      },
    }
    ;(globalThis as typeof globalThis & { dshDesktop?: DesktopScreenshotBridge }).dshDesktop = bridge
    renderPage(snapshotOf([]), actionsOf())
    fireEvent.click(screen.getByRole('button', { name: zh['header.capture'] }))
    await screen.findByText(zh['capture.denied'])
  })
})

describe('PicRopePage batch actions', () => {
  const twoImages = [
    makeImage({ id: 'img-1', createdAt: 1_700_000_000_000 }),
    makeImage({ id: 'img-2', createdAt: 1_700_000_100_000 }),
  ]

  it('batch-deletes selected images behind a counted confirmation', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf(twoImages), actions)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 screenshot-img-2.png' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 screenshot-img-1.png' }))
    expect(screen.getByText('已选 2 张')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['batch.delete'] }))
    const dialog = screen.getByRole('dialog', { name: zh['batch.confirmTitle'] })
    expect(dialog.textContent).toContain('2')
    fireEvent.click(within(dialog).getByRole('button', { name: zh['batch.confirm'] }))
    await waitFor(() => {
      expect(actions.onBatch).toHaveBeenCalledWith({ ids: ['img-2', 'img-1'] })
    })
    await waitFor(() => { expect(screen.queryByText('已选 2 张')).toBeNull() })
  })

  it('keeps the selection and reports a failed batch delete', async () => {
    const actions = actionsOf({ onBatch: vi.fn(() => Promise.resolve({ failed: 'transport' as const })) })
    renderPage(snapshotOf(twoImages), actions)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 screenshot-img-1.png' }))
    fireEvent.click(screen.getByRole('button', { name: zh['batch.delete'] }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: zh['batch.confirm'] }))
    await screen.findByText(zh['batch.error'])
    expect(screen.getByText('已选 1 张')).toBeTruthy()
  })

  it('clears every image behind a counted confirmation', async () => {
    const actions = actionsOf()
    renderPage(snapshotOf(twoImages), actions)
    fireEvent.click(screen.getByRole('button', { name: zh['header.clear'] }))
    const dialog = screen.getByRole('dialog', { name: zh['clear.confirmTitle'] })
    expect(dialog.textContent).toContain('2')
    fireEvent.click(within(dialog).getByRole('button', { name: zh['clear.confirm'] }))
    await waitFor(() => { expect(actions.onClear).toHaveBeenCalledTimes(1) })
    await screen.findByText(zh['clear.done'])
  })

  it('disables clear while the rope is empty and reports clear failures', async () => {
    const empty = renderPage(snapshotOf([]), actionsOf())
    expect((screen.getByRole<HTMLButtonElement>('button', { name: zh['header.clear'] })).disabled).toBe(true)
    empty.unmount()

    const actions = actionsOf({ onClear: vi.fn(() => Promise.resolve({ failed: 'transport' as const })) })
    renderPage(snapshotOf([makeImage()]), actions)
    fireEvent.click(screen.getByRole('button', { name: zh['header.clear'] }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: zh['clear.confirm'] }))
    await screen.findByText(zh['clear.error'])
  })

  it('prunes selections when the catalog drops their images', () => {
    const actions = actionsOf()
    const { rerender } = renderPage(snapshotOf(twoImages), actions)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 screenshot-img-1.png' }))
    expect(screen.getByText('已选 1 张')).toBeTruthy()
    rerender(<PicRopePage {...propsOf(snapshotOf([]), actions)} />)
    expect(screen.queryByText('已选 1 张')).toBeNull()
    expect(screen.getByText(zh['gallery.empty'])).toBeTruthy()
  })
})
