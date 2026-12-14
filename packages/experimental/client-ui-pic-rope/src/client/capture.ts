/**
 * Screen capture for the picture rope: ask the user for one display or window
 * through getDisplayMedia, draw a single frame, optionally crop a selected
 * region through a canvas, and stop every track regardless of outcome. The
 * surfaces are injectable so tests drive the lifecycle without a real display
 * picker.
 * @module @deepseek-ai/dsh-client-ui-pic-rope/client/capture
 */

/** One captured frame with its pixel dimensions. */
export interface CapturedFrame {
  /** The frame encoded as PNG. */
  readonly blob: Blob
  /** Frame width in pixels. */
  readonly width: number
  /** Frame height in pixels. */
  readonly height: number
}

/** One crop rectangle in frame pixel coordinates. */
export interface CaptureRect {
  /** Left edge in pixels. */
  readonly x: number
  /** Top edge in pixels. */
  readonly y: number
  /** Rectangle width in pixels. */
  readonly width: number
  /** Rectangle height in pixels. */
  readonly height: number
}

/** The browser surfaces one capture uses; the page supplies the real ones. */
export interface CaptureSurfaces {
  /**
   * Ask the user to share a display, window, or tab.
   * @param constraints - media constraints; the rope asks for video only.
   * @returns the shared stream, or a rejection such as NotAllowedError.
   */
  readonly getDisplayMedia: (constraints: DisplayMediaStreamOptions) => Promise<MediaStream>
  /**
   * Draw one frame from the shared stream.
   * @param stream - the live shared stream.
   * @returns the encoded frame and its dimensions.
   */
  readonly drawFrame: (stream: MediaStream) => Promise<CapturedFrame>
}

/** Bound one number to an inclusive range. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Crop one captured frame through an offscreen canvas.
 * Rect coordinates are CSS pixels unless `devicePixelRatio` is supplied, in
 * which case they are multiplied into frame pixels. Edges are clamped to the
 * frame; a rectangle that clamps to less than one pixel rejects.
 * @param frame - the captured source frame.
 * @param rect - the selected rectangle in frame or CSS pixels.
 * @param devicePixelRatio - optional CSS-to-frame pixel scale; defaults to 1.
 * @returns the cropped PNG frame and its pixel dimensions.
 */
export async function cropFrame(
  frame: CapturedFrame,
  rect: CaptureRect,
  devicePixelRatio = 1,
): Promise<CapturedFrame> {
  const scale = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  const left = clamp(rect.x * scale, 0, frame.width)
  const top = clamp(rect.y * scale, 0, frame.height)
  const right = clamp((rect.x + rect.width) * scale, 0, frame.width)
  const bottom = clamp((rect.y + rect.height) * scale, 0, frame.height)
  const width = Math.round(right - left)
  const height = Math.round(bottom - top)
  if (width < 1 || height < 1) throw new Error('picture rope: crop rectangle is empty')

  const bitmap = await createImageBitmap(frame.blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('picture rope: 2d canvas context unavailable')
    context.drawImage(bitmap, left, top, right - left, bottom - top, 0, 0, width, height)
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result === null) reject(new Error('picture rope: crop encoding failed'))
        else resolve(result)
      }, 'image/png')
    })
    return { blob, width, height }
  } finally {
    bitmap.close()
  }
}

/**
 * Capture one screen frame and stop every shared track afterwards.
 * @param surfaces - the display picker and frame drawer.
 * @returns the captured frame; picker and draw rejections propagate unchanged.
 */
export async function captureScreen(surfaces: CaptureSurfaces): Promise<CapturedFrame> {
  const stream = await surfaces.getDisplayMedia({ video: true })
  try {
    return await surfaces.drawFrame(stream)
  } finally {
    for (const track of stream.getTracks()) track.stop()
  }
}

/**
 * Draw the current frame of one shared video stream into a PNG Blob.
 * @param stream - the live display-capture stream.
 * @returns the frame and its pixel dimensions.
 */
export async function drawVideoFrame(stream: MediaStream): Promise<CapturedFrame> {
  const video = document.createElement('video')
  video.muted = true
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => { resolve() }
      video.onerror = () => { reject(new Error('picture rope: capture video failed to load')) }
      video.srcObject = stream
    })
    await video.play()
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('picture rope: 2d canvas context unavailable')
    context.drawImage(video, 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result === null) reject(new Error('picture rope: frame encoding failed'))
        else resolve(result)
      }, 'image/png')
    })
    return { blob, width: canvas.width, height: canvas.height }
  } finally {
    video.srcObject = null
    video.remove()
  }
}
