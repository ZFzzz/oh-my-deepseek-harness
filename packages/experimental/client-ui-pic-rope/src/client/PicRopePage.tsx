/**
 * The picture rope page: one newest-first image clipboard with a built-in
 * screen capture and crop overlay. Captured crops are stored and copied to the
 * system clipboard; pasted and imported files join the same gallery. Cards
 * copy, preview, drag out, or delete; checkboxes delete several at once. All
 * Remote traffic goes through the injected source callbacks.
 * @module @deepseek-ai/dsh-client-ui-pic-rope/client/PicRopePage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import {
  Button, Checkbox, DraggableImage, IconCopyOutlineRegular,
  IconFolderOpenOutlineRegular, IconFullscreenOutlineRegular, IconTrashOutlineRegular,
  ImageLightbox, Modal, Toast, relativeTime, type RelativeTime,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { FileDragActions } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {
  PicRopeAddImageFailure, PicRopeImageItem, PicRopeImageMime,
} from '@deepseek-ai/dsh-nq-pic-rope'
import { base64ToBlob, blobToBase64, copyImage, imageFileName } from './image-codec.ts'
import {
  captureScreen, cropFrame, drawVideoFrame, type CaptureRect, type CapturedFrame,
} from './capture.ts'
import type { PicRopeImageOutcome, PicRopeInjected } from './pic-rope-source.ts'
import type { PicRopeKey } from './locales.ts'
import css from './PicRopePage.module.css'

/** Root-scoped picture rope props derived from the framework and injected actions. */
export type PicRopePageProps = PropsRuntime<'main'>
  & InjectFace<PicRopeInjected>
  & PropsLocale<'pic.rope'>
  & { readonly fileDrag: FileDragActions }

/** One full frame pushed by the desktop host. */
export interface DesktopScreenshotFrame {
  /** Canonical base64 PNG bytes. */
  readonly dataBase64: string
  /** Fixed PNG format. */
  readonly mime: 'image/png'
  /** Frame width in pixels. */
  readonly width: number
  /** Frame height in pixels. */
  readonly height: number
}

/** Desktop screenshot bridge the Electron host may expose on `globalThis.dshDesktop`. */
export type DesktopScreenshotBridge = {
  /** Bridge protocol version; this page understands version 1 and later. */
  readonly protocolVersion: number
  /** Native full-frame capture, when the host provides one. */
  readonly screenshot?: {
    /**
     * Capture one full screen frame.
     * @returns base64 PNG bytes with dimensions, or a typed refusal code.
     */
    capture(): Promise<
      | { readonly ok: true; readonly dataBase64: string; readonly mime: 'image/png'; readonly width: number; readonly height: number }
      | { readonly ok: false; readonly code: string }
    >
    /**
     * Subscribe to host capture requests from a shortcut or tray action.
     * @param listener - receives the request source; the page starts capture itself.
     * @returns the unsubscribe callback.
     */
    onRequest(listener: (request: { readonly source: 'shortcut' | 'tray' }) => void): () => void
  }
}

/** Image formats the Host accepts; imports outside this set are refused locally. */
const ACCEPTED_MIMES: readonly PicRopeImageMime[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/** Localized failure key for each typed add refusal. */
const ADD_ERROR_KEYS: Readonly<Record<PicRopeAddImageFailure | 'transport', PicRopeKey>> = {
  'invalid-image': 'add.error.invalid-image',
  'invalid-label': 'add.error.invalid-label',
  'too-many-items': 'add.error.too-many-items',
  'image-too-large': 'add.error.image-too-large',
  'storage-full': 'add.error.storage-full',
  'io-error': 'add.error.io-error',
  'transport': 'add.error.transport',
}

/** Normalized selection in 0..1 coordinates over the captured frame. */
interface NormalizedRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** Active pointer drag state inside the crop overlay. */
interface CropDrag {
  readonly pointerId: number
  readonly startX: number
  readonly startY: number
  readonly confirm: boolean
}

/** The desktop bridge exposes screenshot capture only from protocol version 1. */
function desktopBridge(): DesktopScreenshotBridge | undefined {
  const value = (globalThis as typeof globalThis & { dshDesktop?: DesktopScreenshotBridge }).dshDesktop
  return value !== undefined && value.protocolVersion >= 1 ? value : undefined
}

/**
 * Whether one MIME type belongs to the Host's accepted image allowlist.
 * @param value - the file's declared MIME type.
 * @returns true when the Host can store the format.
 */
function isAcceptedMime(value: string): value is PicRopeImageMime {
  return ACCEPTED_MIMES.some(mime => mime === value)
}

/**
 * Bound one number to an inclusive range.
 * @param value - the raw value.
 * @param min - inclusive lower bound.
 * @param max - inclusive upper bound.
 * @returns the bounded value.
 */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Format one instant for the reader's own locale and time zone.
 * @param instant - Unix milliseconds.
 * @returns the localized date and time.
 */
function formatInstant(instant: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(instant)
}

/**
 * Resolve the localized relative-time phrase for one instant.
 * @param instant - Unix milliseconds.
 * @param t - the page translator.
 * @returns the compact relative-time phrase.
 */
function relativeTimeText(instant: number, t: PicRopePageProps['t']): string {
  const bucket: RelativeTime = relativeTime(instant, Date.now())
  switch (bucket.unit) {
    case 'now': return t('time.now')
    case 'minutes': return t('time.minutes', { count: bucket.n })
    case 'hours': return t('time.hours', { count: bucket.n })
    case 'days': return t('time.days', { count: bucket.n })
    case 'months': return t('time.months', { count: bucket.n })
    case 'years': return t('time.years', { count: bucket.n })
  }
}

/**
 * Read an image file's pixel dimensions without making the import depend on them.
 * @param file - the image file about to be stored.
 * @returns width and height when the browser can decode the file, otherwise empty fields.
 */
async function readFileDimensions(file: File): Promise<{ width?: number; height?: number }> {
  if (typeof createImageBitmap !== 'function') return {}
  try {
    const bitmap = await createImageBitmap(file)
    const dimensions = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return dimensions
  } catch (_error: unknown) {
    // The Host still validates the bytes; the card simply omits dimensions.
    return {}
  }
}

/**
 * Load one image's bytes through the source, tracking the settled outcome.
 * @param id - the image identity to read.
 * @param onImage - the source's cached image read.
 * @returns the decoded Blob once ready, or the failure flag.
 */
function useImageBlob(id: string, onImage: (id: string) => Promise<PicRopeImageOutcome>): { blob: Blob | null; failed: boolean } {
  const [state, setState] = useState<{ blob: Blob | null; failed: boolean }>({ blob: null, failed: false })
  useEffect(() => {
    let active = true
    setState({ blob: null, failed: false })
    void onImage(id).then((outcome) => {
      if (!active) return
      setState('blob' in outcome ? { blob: outcome.blob, failed: false } : { blob: null, failed: true })
    })
    return () => { active = false }
  }, [id, onImage])
  return state
}

/**
 * Own one object URL for a Blob's lifetime, revoking it on replacement.
 * @param blob - the bytes to address, or null while loading.
 * @returns the object URL, or null without bytes.
 */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (blob === null) {
      setUrl(null)
      return
    }
    const created = URL.createObjectURL(blob)
    setUrl(created)
    return () => { URL.revokeObjectURL(created) }
  }, [blob])
  return url
}

/**
 * Convert one pointer position into normalized image coordinates.
 * @param clientX - viewport x coordinate.
 * @param clientY - viewport y coordinate.
 * @param bounds - the displayed image's bounding box.
 * @returns normalized x and y inside the displayed image.
 */
function normalizedPoint(clientX: number, clientY: number, bounds: DOMRect): { x: number; y: number } {
  return {
    x: bounds.width <= 0 ? 0 : clamp((clientX - bounds.left) / bounds.width, 0, 1),
    y: bounds.height <= 0 ? 0 : clamp((clientY - bounds.top) / bounds.height, 0, 1),
  }
}

/**
 * Sort two normalized points into one non-negative rectangle.
 * @param start - drag anchor.
 * @param end - current pointer position.
 * @returns the normalized rectangle.
 */
function normalizedRect(start: { x: number; y: number }, end: { x: number; y: number }): NormalizedRect {
  return {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    right: Math.max(start.x, end.x),
    bottom: Math.max(start.y, end.y),
  }
}

/**
 * Convert one normalized rectangle into whole frame pixels.
 * @param rect - normalized selection.
 * @param frame - the captured frame being cropped.
 * @returns the integer crop rectangle.
 */
function frameRect(rect: NormalizedRect, frame: CapturedFrame): CaptureRect {
  return {
    x: Math.round(rect.left * frame.width),
    y: Math.round(rect.top * frame.height),
    width: Math.round((rect.right - rect.left) * frame.width),
    height: Math.round((rect.bottom - rect.top) * frame.height),
  }
}

/** Props for the full-viewport crop overlay. */
interface CropOverlayProps {
  readonly frame: CapturedFrame
  readonly t: PicRopePageProps['t']
  readonly busy: boolean
  readonly onCancel: () => void
  readonly onConfirm: (rect: CaptureRect) => void
}

/**
 * Render the full-viewport capture crop: drag a rectangle, confirm with the
 * button or Enter, and cancel with Escape. A drag smaller than one pixel is
 * discarded, so a bare click never stores an empty image.
 * @param props - captured frame, localized copy, busy state, and callbacks.
 * @returns the dimmed crop overlay.
 */
function CropOverlay({ frame, t, busy, onCancel, onConfirm }: CropOverlayProps) {
  const [selection, setSelection] = useState<NormalizedRect | null>(null)
  const dragRef = useRef<CropDrag | null>(null)
  const url = useObjectUrl(frame.blob)
  const pixels = selection === null ? null : frameRect(selection, frame)
  const canConfirm = !busy && pixels !== null && pixels.width > 0 && pixels.height > 0
  const confirm = useCallback((): void => {
    if (pixels === null || pixels.width < 1 || pixels.height < 1) return
    onConfirm(pixels)
  }, [onConfirm, pixels])

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      } else if (event.key === 'Enter' && canConfirm) {
        event.preventDefault()
        confirm()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [canConfirm, confirm, onCancel])

  const finishDrag = (event: ReactPointerEvent<HTMLImageElement>): void => {
    const drag = dragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (typeof event.currentTarget.hasPointerCapture === 'function'
      && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (drag.confirm) {
      confirm()
      return
    }
    setSelection((current) => {
      if (current === null) return null
      const rect = frameRect(current, frame)
      return rect.width < 1 || rect.height < 1 ? null : current
    })
  }

  return (
    <div className={css.cropOverlay} role="dialog" aria-modal="true" aria-label={t('capture.overlay')}>
      <div className={css.cropStage}>
        <div className={css.cropFrame}>
          {url === null
            ? <p className={css.cropLoading} role="status">{t('card.loading')}</p>
            : (
              <>
                <img
                  className={css.cropImage}
                  src={url}
                  alt={t('capture.frameAlt')}
                  draggable={false}
                  onPointerDown={(event) => {
                    if (busy || event.button !== 0) return
                    const point = normalizedPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
                    const inside = selection !== null
                      && point.x >= selection.left && point.x <= selection.right
                      && point.y >= selection.top && point.y <= selection.bottom
                    dragRef.current = { pointerId: event.pointerId, startX: point.x, startY: point.y, confirm: inside }
                    if (inside) return
                    setSelection({ left: point.x, top: point.y, right: point.x, bottom: point.y })
                    if (typeof event.currentTarget.setPointerCapture === 'function') {
                      event.currentTarget.setPointerCapture(event.pointerId)
                    }
                  }}
                  onPointerMove={(event) => {
                    const drag = dragRef.current
                    if (drag === null || drag.pointerId !== event.pointerId || drag.confirm) return
                    const point = normalizedPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
                    setSelection(normalizedRect({ x: drag.startX, y: drag.startY }, point))
                  }}
                  onPointerUp={finishDrag}
                  onPointerCancel={() => { dragRef.current = null }}
                />
                {selection !== null && (
                  <div
                    className={css.cropSelection}
                    style={{
                      left: `${String(selection.left * 100)}%`,
                      top: `${String(selection.top * 100)}%`,
                      width: `${String((selection.right - selection.left) * 100)}%`,
                      height: `${String((selection.bottom - selection.top) * 100)}%`,
                    }}
                    aria-hidden="true"
                  />
                )}
              </>
            )}
        </div>
      </div>
      <div className={css.cropBar}>
        <div className={css.cropMeta}>
          <p className={css.cropHint}>{t('capture.hint')}</p>
          <p className={css.cropSize} role="status">
            {pixels === null ? t('capture.noSelection') : t('capture.size', { width: pixels.width, height: pixels.height })}
          </p>
        </div>
        <div className={css.cropActions}>
          <Button size="sm" variant="outline" onClick={onCancel}>{t('capture.cancel')}</Button>
          <Button size="sm" variant="primary" disabled={!canConfirm} onClick={confirm}>{t('capture.confirm')}</Button>
        </div>
      </div>
    </div>
  )
}

/** One gallery card's presentation and action callbacks. */
interface GalleryCardProps {
  readonly item: PicRopeImageItem
  readonly selected: boolean
  readonly removing: boolean
  readonly fileDrag: FileDragActions
  readonly t: PicRopePageProps['t']
  readonly onImage: (id: string) => Promise<PicRopeImageOutcome>
  readonly onCopy: (blob: Blob) => Promise<void>
  readonly onSelect: (next: boolean) => void
  readonly onPreview: () => void
  readonly onDelete: () => void
}

/**
 * Render one stored image: the preview opens the lightbox, dragging exports
 * the original file, and the footer copies or deletes.
 * @param props - stored item, selection, drag surface, and action callbacks.
 * @returns the gallery card.
 */
function GalleryCard({
  item, selected, removing, fileDrag, t, onImage, onCopy, onSelect, onPreview, onDelete,
}: GalleryCardProps) {
  const { blob, failed } = useImageBlob(item.id, onImage)
  const url = useObjectUrl(blob)
  const name = imageFileName(item)
  const original = useMemo(() => blob === null ? undefined : new File([blob], name, { type: blob.type }), [blob, name])
  const dimensions = item.width !== undefined && item.height !== undefined
    ? `${String(item.width)} × ${String(item.height)}`
    : t('image.dimensionsUnknown')
  const openFromKeyboard = (event: ReactKeyboardEvent<HTMLImageElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onPreview()
  }
  return (
    <article className={css.card} data-selected={selected || undefined}>
      <div className={css.cardHead}>
        <Checkbox
          className={css.cardCheck}
          checked={selected}
          onChange={onSelect}
          label={t('card.select', { name })}
        />
      </div>
      {url !== null && blob !== null
        ? (
          <DraggableImage
            className={css.cardImage}
            fileDrag={fileDrag}
            src={url}
            name={name}
            original={original}
            alt={t('image.alt', { name })}
            title={t('image.alt', { name })}
            role="button"
            tabIndex={0}
            onClick={onPreview}
            onKeyDown={openFromKeyboard}
          />
        )
        : <div className={css.cardFallback} role="status">{failed ? t('card.error') : t('card.loading')}</div>}
      <div className={css.cardMeta}>
        <span>{dimensions}</span>
        <span title={formatInstant(item.createdAt)}>{relativeTimeText(item.createdAt, t)}</span>
      </div>
      <div className={css.cardActions}>
        <Button
          size="sm"
          variant="outline"
          icon={<IconCopyOutlineRegular size={14} />}
          aria-label={t('card.copy')}
          title={t('card.copy')}
          disabled={blob === null}
          onClick={() => { if (blob !== null) void onCopy(blob) }}
        />
        <Button
          size="sm"
          variant="outline"
          icon={<IconTrashOutlineRegular size={14} />}
          aria-label={t('card.delete')}
          title={t('card.delete')}
          disabled={removing}
          onClick={onDelete}
        />
      </div>
    </article>
  )
}

/** The lightbox's item and lifecycle callbacks. */
interface PreviewHostProps {
  readonly item: PicRopeImageItem
  readonly t: PicRopePageProps['t']
  readonly onImage: (id: string) => Promise<PicRopeImageOutcome>
  readonly onClose: () => void
  readonly onFail: () => void
}

/**
 * Load one image and show it in the document-level lightbox; a failed read
 * reports through the page notice and closes the preview.
 * @param props - the previewed item and lifecycle callbacks.
 * @returns the lightbox once the bytes are ready, otherwise nothing.
 */
function PreviewHost({ item, t, onImage, onClose, onFail }: PreviewHostProps) {
  const { blob, failed } = useImageBlob(item.id, onImage)
  const url = useObjectUrl(blob)
  useEffect(() => {
    if (failed) {
      onFail()
      onClose()
    }
  }, [failed, onFail, onClose])
  if (url === null) return null
  return (
    <ImageLightbox
      src={url}
      alt={t('image.alt', { name: imageFileName(item) })}
      labels={{ dialog: t('preview.dialog'), close: t('preview.close') }}
      onClose={onClose}
    />
  )
}

/**
 * Render the image clipboard: header capture/import/clear actions, a
 * newest-first gallery, multi-select deletion, a lightbox preview, and the
 * capture crop overlay.
 * @param props - framework catalog snapshot, localized copy, drag surface, and action callbacks.
 * @returns the picture rope page.
 */
export function PicRopePage(props: PicRopePageProps) {
  const { useCatalog, onAddImage, onImage, onDrop, onBatch, onClear, onRetry, t, fileDrag } = props
  const catalog = useCatalog(snapshot => snapshot)
  const { items, status, settled, removing, clearing } = catalog
  const [notice, setNotice] = useState<PicRopeKey | null>(null)
  const [toast, setToast] = useState<{ key: PicRopeKey; seq: number } | null>(null)
  const [importing, setImporting] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [savingCrop, setSavingCrop] = useState(false)
  const [frame, setFrame] = useState<CapturedFrame | null>(null)
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set())
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [batchConfirm, setBatchConfirm] = useState(false)
  const [clearConfirm, setClearConfirm] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const toastSeq = useRef(0)

  const images = useMemo(
    () => [...items].sort((left, right) => right.createdAt - left.createdAt),
    [items],
  )
  const previewItem = previewId === null ? undefined : images.find(item => item.id === previewId)

  // Refreshes and deletions elsewhere retire selections and open views that
  // reference items the catalog no longer carries.
  useEffect(() => {
    setSelection((current) => {
      const next = new Set<string>()
      for (const id of current) if (images.some(image => image.id === id)) next.add(id)
      return next.size === current.size ? current : next
    })
    if (previewId !== null && !images.some(image => image.id === previewId)) setPreviewId(null)
  }, [images, previewId])

  const showToast = useCallback((key: PicRopeKey): void => {
    toastSeq.current += 1
    setToast({ key, seq: toastSeq.current })
  }, [])

  const copyBlob = useCallback(async (blob: Blob): Promise<void> => {
    // Insecure contexts and jsdom omit navigator.clipboard entirely.
    /* oxlint-disable-next-line typescript/no-unnecessary-condition */
    if (!navigator.clipboard?.write) {
      setNotice('copy.error')
      return
    }
    try {
      await copyImage(blob, navigator.clipboard)
    } catch (_error: unknown) {
      // A denied write or a missing ClipboardItem surfaces as the copy notice.
      setNotice('copy.error')
      return
    }
    setNotice('copy.done')
  }, [])

  const importFiles = useCallback(async (files: readonly File[], source: 'paste' | 'import'): Promise<void> => {
    if (files.length === 0) return
    const accepted = files.filter((file): file is File & { type: PicRopeImageMime } => isAcceptedMime(file.type))
    if (accepted.length === 0) {
      setNotice('import.unsupported')
      return
    }
    setImporting(true)
    try {
      for (const file of accepted) {
        const dataBase64 = await blobToBase64(file)
        const dimensions = await readFileDimensions(file)
        const outcome = await onAddImage({ dataBase64, mime: file.type, source, ...dimensions })
        if ('failed' in outcome) {
          setNotice(ADD_ERROR_KEYS[outcome.failed])
          return
        }
      }
      if (accepted.length < files.length) setNotice('import.unsupported')
    } catch (_error: unknown) {
      // Unreadable file bytes surface as the generic save failure.
      setNotice('add.error.io-error')
    } finally {
      setImporting(false)
    }
  }, [onAddImage])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const files = [...(event.clipboardData?.files ?? [])]
      if (files.length === 0) return
      event.preventDefault()
      void importFiles(files, 'paste')
    }
    window.addEventListener('paste', onPaste)
    return () => { window.removeEventListener('paste', onPaste) }
  }, [importFiles])

  const startCapture = useCallback(async (): Promise<void> => {
    setCapturing(true)
    try {
      const bridge = desktopBridge()
      if (bridge?.screenshot?.capture !== undefined) {
        const captured = await bridge.screenshot.capture()
        if (!captured.ok) {
          setNotice(captured.code === 'denied' || captured.code === 'cancelled' ? 'capture.denied' : 'capture.error')
          return
        }
        setFrame({ blob: base64ToBlob(captured.dataBase64, captured.mime), width: captured.width, height: captured.height })
        return
      }
      // Insecure contexts and jsdom omit mediaDevices entirely.
      /* oxlint-disable-next-line typescript/no-unnecessary-condition */
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setNotice('capture.error')
        return
      }
      const captured = await captureScreen({
        getDisplayMedia: constraints => navigator.mediaDevices.getDisplayMedia(constraints),
        drawFrame: drawVideoFrame,
      })
      setFrame(captured)
    } catch (error: unknown) {
      setNotice(error instanceof DOMException && error.name === 'NotAllowedError' ? 'capture.denied' : 'capture.error')
    } finally {
      setCapturing(false)
    }
  }, [])

  // A desktop shortcut or tray action asks the page to start its own capture;
  // the Host sends the request only, so an unhandled request changes nothing.
  useEffect(() => {
    const bridge = desktopBridge()
    if (bridge?.screenshot?.onRequest === undefined) return
    return bridge.screenshot.onRequest(() => { void startCapture() })
  }, [startCapture])

  const saveCrop = useCallback(async (rect: CaptureRect): Promise<void> => {
    if (frame === null) return
    setSavingCrop(true)
    try {
      const cropped = await cropFrame(frame, rect)
      const dataBase64 = await blobToBase64(cropped.blob)
      const outcome = await onAddImage({
        dataBase64,
        mime: 'image/png',
        source: 'capture',
        width: cropped.width,
        height: cropped.height,
      })
      if ('failed' in outcome) {
        setNotice(ADD_ERROR_KEYS[outcome.failed])
        return
      }
      setFrame(null)
      // Insecure contexts and jsdom omit navigator.clipboard entirely.
      /* oxlint-disable-next-line typescript/no-unnecessary-condition */
      if (!navigator.clipboard?.write) {
        setNotice('copy.error')
        return
      }
      try {
        await copyImage(cropped.blob, navigator.clipboard)
        showToast('capture.copied')
      } catch (_error: unknown) {
        // The image is already stored; only the clipboard write failed.
        setNotice('copy.error')
      }
    } catch (error: unknown) {
      setNotice(error instanceof DOMException && error.name === 'NotAllowedError' ? 'capture.denied' : 'capture.error')
    } finally {
      setSavingCrop(false)
    }
  }, [frame, onAddImage, showToast])

  const confirmDelete = async (): Promise<void> => {
    const id = confirmDeleteId
    if (id === null) return
    const outcome = await onDrop(id)
    setConfirmDeleteId(null)
    if (outcome === 'failed') setNotice('delete.error')
  }

  const runBatchDelete = async (): Promise<void> => {
    const ids = [...selection]
    if (ids.length === 0) return
    const outcome = await onBatch({ ids })
    if ('failed' in outcome) {
      setNotice('batch.error')
      return
    }
    setSelection(new Set())
    setBatchConfirm(false)
  }

  const clearAll = async (): Promise<void> => {
    const outcome = await onClear()
    setClearConfirm(false)
    if ('failed' in outcome) {
      setNotice('clear.error')
      return
    }
    setSelection(new Set())
    setPreviewId(null)
    setNotice(outcome.removed > 0 ? 'clear.done' : 'clear.empty')
  }

  const closePreview = useCallback(() => { setPreviewId(null) }, [])
  const failPreview = useCallback(() => { setNotice('card.error') }, [])
  const cancelCrop = useCallback(() => { if (!savingCrop) setFrame(null) }, [savingCrop])

  return (
    <div className={css.page}>
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          <header className={css.heading}>
            <div className={css.headingText}>
              <h1 className={css.title}>{t('title')}</h1>
              <p className={css.subtitle}>{t('subtitle')}</p>
            </div>
            <div className={css.headerActions}>
              <Button
                variant="primary"
                size="sm"
                icon={<IconFullscreenOutlineRegular size={16} />}
                disabled={capturing || savingCrop}
                onClick={() => { void startCapture() }}
              >
                {capturing ? t('capture.pending') : t('header.capture')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<IconFolderOpenOutlineRegular size={16} />}
                disabled={importing}
                onClick={() => { fileInput.current?.click() }}
              >
                {importing ? t('import.pending') : t('header.import')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<IconTrashOutlineRegular size={16} />}
                disabled={images.length === 0 || clearing}
                onClick={() => { setClearConfirm(true) }}
              >
                {t('header.clear')}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])]
                  event.target.value = ''
                  void importFiles(files, 'import')
                }}
              />
            </div>
          </header>

          {notice !== null && <p className={css.notice} role="status">{t(notice)}</p>}
          {status === 'error' && (
            <div className={css.error} role="alert">
              <span>{t('list.error')}</span>
              <Button size="sm" variant="outline" onClick={() => { void onRetry() }}>{t('list.retry')}</Button>
            </div>
          )}
          {!settled && status === 'loading' && <p className={css.loading} role="status">{t('list.loading')}</p>}

          <section
            className={css.panel}
            aria-label={t('title')}
            onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
            onDrop={(event) => {
              event.preventDefault()
              void importFiles([...event.dataTransfer.files], 'import')
            }}
          >
            <div className={css.toolbar}>
              <p className={css.hint}>{t('gallery.hint')}</p>
              <span className={css.count}>{t('gallery.count', { count: images.length })}</span>
            </div>
            {selection.size > 0 && (
              <div className={css.batchBar}>
                <span>{t('selection.count', { count: selection.size })}</span>
                <Button size="sm" variant="outline" onClick={() => { setSelection(new Set()) }}>
                  {t('selection.clear')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<IconTrashOutlineRegular size={16} />}
                  onClick={() => { setBatchConfirm(true) }}
                >
                  {t('batch.delete')}
                </Button>
              </div>
            )}
            {images.length === 0
              ? settled && <p className={css.empty}>{t('gallery.empty')}</p>
              : (
                <div className={css.grid}>
                  {images.map(item => (
                    <GalleryCard
                      key={item.id}
                      item={item}
                      selected={selection.has(item.id)}
                      removing={removing.includes(item.id)}
                      fileDrag={fileDrag}
                      t={t}
                      onImage={onImage}
                      onCopy={copyBlob}
                      onSelect={(next) => {
                        setSelection((current) => {
                          const updated = new Set(current)
                          if (next) updated.add(item.id)
                          else updated.delete(item.id)
                          return updated
                        })
                      }}
                      onPreview={() => { setPreviewId(item.id) }}
                      onDelete={() => { setConfirmDeleteId(item.id) }}
                    />
                  ))}
                </div>
              )}
          </section>
        </div>
      </div>

      {previewItem !== undefined && (
        <PreviewHost item={previewItem} t={t} onImage={onImage} onClose={closePreview} onFail={failPreview} />
      )}
      {frame !== null && (
        <CropOverlay
          frame={frame}
          t={t}
          busy={savingCrop}
          onCancel={cancelCrop}
          onConfirm={(rect) => { void saveCrop(rect) }}
        />
      )}
      {toast !== null && (
        <Toast key={toast.seq} text={t(toast.key)} tone="success" onDone={() => { setToast(null) }} />
      )}

      <Modal
        open={confirmDeleteId !== null}
        onClose={() => { setConfirmDeleteId(null) }}
        title={t('delete.confirmTitle')}
        description={t('delete.confirmBody')}
        closeLabel={t('delete.cancel')}
        tone="warning"
        footer={(
          <>
            <Button data-modal-autofocus onClick={() => { setConfirmDeleteId(null) }}>{t('delete.cancel')}</Button>
            <Button variant="outline" onClick={() => { void confirmDelete() }}>{t('delete.confirm')}</Button>
          </>
        )}
      />
      <Modal
        open={batchConfirm}
        onClose={() => { setBatchConfirm(false) }}
        title={t('batch.confirmTitle')}
        description={t('batch.confirmBody', { count: selection.size })}
        closeLabel={t('batch.cancel')}
        tone="warning"
        footer={(
          <>
            <Button data-modal-autofocus onClick={() => { setBatchConfirm(false) }}>{t('batch.cancel')}</Button>
            <Button variant="outline" onClick={() => { void runBatchDelete() }}>{t('batch.confirm')}</Button>
          </>
        )}
      />
      <Modal
        open={clearConfirm}
        onClose={() => { setClearConfirm(false) }}
        title={t('clear.confirmTitle')}
        description={t('clear.confirmBody', { count: images.length })}
        closeLabel={t('clear.cancel')}
        tone="warning"
        footer={(
          <>
            <Button data-modal-autofocus onClick={() => { setClearConfirm(false) }}>{t('clear.cancel')}</Button>
            <Button variant="outline" onClick={() => { void clearAll() }}>{t('clear.confirm')}</Button>
          </>
        )}
      />
    </div>
  )
}
