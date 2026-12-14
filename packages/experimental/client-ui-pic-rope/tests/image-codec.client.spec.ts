// @vitest-environment jsdom
/**
 * The rope's pure conversions and capture lifecycle: base64 round-trips,
 * export naming, canvas PNG conversion, clipboard payloads, and track
 * teardown on every capture outcome. Browser surfaces jsdom lacks are
 * stubbed so the logic runs without a real clipboard or display picker.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PicRopeImageItem } from '@deepseek-ai/dsh-nq-pic-rope'
import { base64ToBlob, blobToBase64, convertToPng, copyImage, imageFileName } from '../src/client/image-codec.ts'
import { captureScreen, cropFrame, drawVideoFrame } from '../src/client/capture.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** One stored image with overridable naming fields. */
function imageItem(over: Partial<PicRopeImageItem> = {}): PicRopeImageItem {
  return { id: '0123456789abcdef', kind: 'image', mime: 'image/png', bytes: 4, source: 'capture', createdAt: 1, sha256: 'a'.repeat(64), ...over }
}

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

describe('base64 conversions', () => {
  it('round-trips arbitrary bytes through base64 and back into a typed Blob', async () => {
    const bytes = new Uint8Array([0, 1, 2, 128, 255, 65])
    const blob = new Blob([bytes], { type: 'image/webp' })
    const encoded = await blobToBase64(blob)
    expect(encoded).toBe(btoa(String.fromCharCode(...bytes)))
    const decoded = base64ToBlob(encoded, 'image/webp')
    expect(decoded.type).toBe('image/webp')
    expect(new Uint8Array(await decoded.arrayBuffer())).toEqual(bytes)
  })
})

describe('imageFileName', () => {
  it('appends the format extension to a plain label', () => {
    expect(imageFileName(imageItem({ label: '设计稿 v2' }))).toBe('设计稿 v2.png')
  })

  it('never doubles the format extension, including the jpeg alias', () => {
    expect(imageFileName(imageItem({ label: 'shot.png' }))).toBe('shot.png')
    expect(imageFileName(imageItem({ label: 'photo.JPEG', mime: 'image/jpeg' }))).toBe('photo.JPEG')
    expect(imageFileName(imageItem({ label: 'notes.txt' }))).toBe('notes.txt.png')
  })

  it('sanitizes platform-unsafe characters and edge dots', () => {
    expect(imageFileName(imageItem({ label: 'a/b\\c:d*e?f"g<h>i|j' }))).toBe('a_b_c_d_e_f_g_h_i_j.png')
    expect(imageFileName(imageItem({ label: '..dots.. ' }))).toBe('dots.png')
  })

  it('falls back to the id prefix without a usable label', () => {
    expect(imageFileName(imageItem())).toBe('screenshot-01234567.png')
    expect(imageFileName(imageItem({ label: '   ', mime: 'image/gif' }))).toBe('screenshot-01234567.gif')
  })
})

describe('convertToPng', () => {
  it('draws the decoded bitmap at its size and always closes it', async () => {
    const png = new Blob(['png'], { type: 'image/png' })
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 12, height: 8, close })))
    const drawImage = vi.fn()
    const context: Pick<CanvasRenderingContext2D, 'drawImage'> = { drawImage }
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D)
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback: BlobCallback) {
      expect(this.width).toBe(12)
      expect(this.height).toBe(8)
      callback(png)
    })
    const result = await convertToPng(new Blob(['jpeg'], { type: 'image/jpeg' }))
    expect(result).toBe(png)
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
    expect(getContext).toHaveBeenCalledWith('2d')
    expect(toBlob).toHaveBeenCalledTimes(1)
  })

  it('rejects without a 2d context and still closes the bitmap', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 1, height: 1, close })))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    await expect(convertToPng(new Blob(['x']))).rejects.toThrow('2d canvas context unavailable')
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('rejects when PNG encoding yields no blob and still closes the bitmap', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 1, height: 1, close })))
    const context: Pick<CanvasRenderingContext2D, 'drawImage'> = { drawImage: vi.fn() }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => { callback(null) })
    await expect(convertToPng(new Blob(['x']))).rejects.toThrow('PNG encoding failed')
    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe('copyImage', () => {
  it('writes PNG bytes through without conversion', async () => {
    vi.stubGlobal('ClipboardItem', ClipboardItemStub)
    const png = new Blob(['png'], { type: 'image/png' })
    const write = vi.fn((_items: readonly ClipboardItem[]) => Promise.resolve())
    const convert = vi.fn()
    await copyImage(png, { write }, convert)
    expect(convert).not.toHaveBeenCalled()
    expect(write).toHaveBeenCalledTimes(1)
    const payload = write.mock.calls[0]?.[0]?.[0]
    if (payload === undefined) throw new Error('clipboard write had no payload')
    expect(payload).toBeInstanceOf(ClipboardItemStub)
    if (!(payload instanceof ClipboardItemStub)) throw new Error('clipboard payload was not the stub')
    expect(payload.items['image/png']).toBe(png)
  })

  it('converts other formats before the clipboard write', async () => {
    vi.stubGlobal('ClipboardItem', ClipboardItemStub)
    const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' })
    const png = new Blob(['png'], { type: 'image/png' })
    const write = vi.fn((_items: readonly ClipboardItem[]) => Promise.resolve())
    const convert = vi.fn(() => Promise.resolve(png))
    await copyImage(jpeg, { write }, convert)
    expect(convert).toHaveBeenCalledWith(jpeg)
    const payload = write.mock.calls[0]?.[0]?.[0]
    if (payload === undefined) throw new Error('clipboard write had no payload')
    expect(payload).toBeInstanceOf(ClipboardItemStub)
    if (!(payload instanceof ClipboardItemStub)) throw new Error('clipboard payload was not the stub')
    expect(payload.items['image/png']).toBe(png)
  })

  it('propagates a denied clipboard write', async () => {
    vi.stubGlobal('ClipboardItem', ClipboardItemStub)
    const write = vi.fn(() => Promise.reject(new Error('denied')))
    await expect(copyImage(new Blob(['png'], { type: 'image/png' }), { write })).rejects.toThrow('denied')
  })
})

describe('cropFrame', () => {
  it('draws the clamped selection at whole-pixel size and closes the bitmap', async () => {
    const png = new Blob(['crop'], { type: 'image/png' })
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 50, height: 40, close })))
    const drawImage = vi.fn()
    const context: Pick<CanvasRenderingContext2D, 'drawImage'> = { drawImage }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback: BlobCallback) {
      expect(this.width).toBe(50)
      expect(this.height).toBe(40)
      callback(png)
    })
    const frame = { blob: new Blob(['frame'], { type: 'image/png' }), width: 50, height: 40 }
    await expect(cropFrame(frame, { x: -8, y: -6, width: 100, height: 100 })).resolves.toEqual({ blob: png, width: 50, height: 40 })
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 50, 40, 0, 0, 50, 40)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('scales CSS-pixel selections by the device pixel ratio', async () => {
    const png = new Blob(['crop'], { type: 'image/png' })
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 100, height: 100, close })))
    const drawImage = vi.fn()
    const context: Pick<CanvasRenderingContext2D, 'drawImage'> = { drawImage }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback: BlobCallback) {
      expect(this.width).toBe(6)
      expect(this.height).toBe(8)
      callback(png)
    })
    const frame = { blob: new Blob(['frame'], { type: 'image/png' }), width: 100, height: 100 }
    await expect(cropFrame(frame, { x: 1, y: 2, width: 3, height: 4 }, 2)).resolves.toEqual({ blob: png, width: 6, height: 8 })
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 2, 4, 6, 8, 0, 0, 6, 8)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('rejects a rectangle that clamps to empty', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 10, height: 10, close })))
    const frame = { blob: new Blob(['frame'], { type: 'image/png' }), width: 10, height: 10 }
    await expect(cropFrame(frame, { x: 20, y: 20, width: 5, height: 5 })).rejects.toThrow('crop rectangle is empty')
    expect(close).not.toHaveBeenCalled()
  })

  it('rejects without a 2d context and still closes the bitmap', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 10, height: 10, close })))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const frame = { blob: new Blob(['frame'], { type: 'image/png' }), width: 10, height: 10 }
    await expect(cropFrame(frame, { x: 0, y: 0, width: 4, height: 4 })).rejects.toThrow('2d canvas context unavailable')
    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe('captureScreen', () => {
  /** Two tracks whose stop calls the cases observe. */
  function streamOf() {
    const stops = [vi.fn(), vi.fn()]
    const tracks: Pick<MediaStreamTrack, 'stop'>[] = stops.map(stop => ({ stop }))
    const stream: Pick<MediaStream, 'getTracks'> = { getTracks: () => tracks as MediaStreamTrack[] }
    return { stream: stream as MediaStream, stops }
  }

  it('returns the drawn frame and stops every track', async () => {
    const { stream, stops } = streamOf()
    const frame = { blob: new Blob(['png'], { type: 'image/png' }), width: 4, height: 3 }
    const getDisplayMedia = vi.fn(() => Promise.resolve(stream))
    const drawFrame = vi.fn(() => Promise.resolve(frame))
    await expect(captureScreen({ getDisplayMedia, drawFrame })).resolves.toBe(frame)
    expect(getDisplayMedia).toHaveBeenCalledWith({ video: true })
    expect(drawFrame).toHaveBeenCalledWith(stream)
    for (const stop of stops) expect(stop).toHaveBeenCalledTimes(1)
  })

  it('stops every track even when drawing fails', async () => {
    const { stream, stops } = streamOf()
    const drawFrame = vi.fn(() => Promise.reject(new Error('draw failed')))
    await expect(captureScreen({ getDisplayMedia: () => Promise.resolve(stream), drawFrame })).rejects.toThrow('draw failed')
    for (const stop of stops) expect(stop).toHaveBeenCalledTimes(1)
  })

  it('propagates a picker rejection without drawing', async () => {
    const drawFrame = vi.fn()
    const getDisplayMedia = vi.fn(() => Promise.reject(new DOMException('denied', 'NotAllowedError')))
    await expect(captureScreen({ getDisplayMedia, drawFrame })).rejects.toThrow('denied')
    expect(drawFrame).not.toHaveBeenCalled()
  })
})

describe('drawVideoFrame', () => {
  /** A video element stand-in with observable lifecycle calls. */
  function videoStub() {
    return {
      muted: false,
      onloadedmetadata: null as (() => void) | null,
      onerror: null as (() => void) | null,
      srcObject: null as MediaStream | null,
      videoWidth: 320,
      videoHeight: 200,
      play: vi.fn(() => Promise.resolve()),
      remove: vi.fn(),
    }
  }

  function stubElements(video: ReturnType<typeof videoStub>, canvas: {
    width: number
    height: number
    getContext: (kind: string) => unknown
    toBlob: (callback: BlobCallback, mime: string) => void
  }) {
    /* oxlint-disable typescript/no-deprecated -- the DOM shim replaces the real element factory. */
    const create = document.createElement.bind(document)
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video
      if (tag === 'canvas') return canvas
      return create(tag)
    }) as typeof document.createElement)
    /* oxlint-enable typescript/no-deprecated */
    return spy
  }

  it('plays the loaded stream, draws one frame, and detaches the video', async () => {
    const video = videoStub()
    const png = new Blob(['png'], { type: 'image/png' })
    const drawImage = vi.fn()
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toBlob: (callback: BlobCallback) => { callback(png) },
    }
    stubElements(video, canvas)
    const stream = {} as MediaStream
    const pending = drawVideoFrame(stream)
    expect(video.muted).toBe(true)
    expect(video.srcObject).toBe(stream)
    video.onloadedmetadata?.()
    const frame = await pending
    expect(frame).toEqual({ blob: png, width: 320, height: 200 })
    expect(video.play).toHaveBeenCalledTimes(1)
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0)
    expect(video.srcObject).toBeNull()
    expect(video.remove).toHaveBeenCalledTimes(1)
  })

  it('rejects on a video load error and still detaches the video', async () => {
    const video = videoStub()
    const canvas = { width: 0, height: 0, getContext: () => null, toBlob: () => {} }
    stubElements(video, canvas)
    const pending = drawVideoFrame({} as MediaStream)
    video.onerror?.()
    await expect(pending).rejects.toThrow('capture video failed to load')
    expect(video.srcObject).toBeNull()
    expect(video.remove).toHaveBeenCalledTimes(1)
  })

  it('rejects when the frame cannot be encoded', async () => {
    const video = videoStub()
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (callback: BlobCallback) => { callback(null) },
    }
    stubElements(video, canvas)
    const pending = drawVideoFrame({} as MediaStream)
    video.onloadedmetadata?.()
    await expect(pending).rejects.toThrow('frame encoding failed')
    expect(video.remove).toHaveBeenCalledTimes(1)
  })
})
