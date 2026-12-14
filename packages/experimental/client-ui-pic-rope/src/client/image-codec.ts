/**
 * Pure image conversions for the rope: base64 at the wire boundary, export
 * naming, and clipboard writes. Clipboard APIs only accept PNG reliably, so
 * other formats convert through a canvas before the write.
 * @module @deepseek-ai/dsh-client-ui-pic-rope/client/image-codec
 */

import type { PicRopeImageItem, PicRopeImageMime } from '@deepseek-ai/dsh-nq-pic-rope'

/** Download extension for each accepted image format. */
const EXTENSIONS: Readonly<Record<PicRopeImageMime, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/**
 * Decode canonical base64 image bytes into a typed Blob.
 * @param dataBase64 - the Host's re-encoded image bytes.
 * @param mime - the stored image format.
 * @returns the decoded image as a Blob carrying its format.
 */
export function base64ToBlob(dataBase64: string, mime: PicRopeImageMime): Blob {
  const binary = atob(dataBase64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: mime })
}

/**
 * Encode one Blob as canonical base64 for the addImage wire request.
 * @param blob - the captured or imported image bytes.
 * @returns standard base64 without a data-URL prefix.
 */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * Resolve one platform-safe export filename from the item's label or id.
 * @param item - the stored image whose label and format name the export.
 * @returns a sanitized filename with exactly one format extension.
 */
export function imageFileName(item: PicRopeImageItem): string {
  const extension = EXTENSIONS[item.mime]
  const cleaned = (item.label ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_')
    .replace(/^[. ]+|[. ]+$/gu, '')
  const stem = cleaned === '' ? `screenshot-${item.id.slice(0, 8)}` : cleaned
  const lower = stem.toLowerCase()
  if (lower.endsWith(`.${extension}`) || (extension === 'jpg' && lower.endsWith('.jpeg'))) return stem
  return `${stem}.${extension}`
}

/**
 * Convert any decodable image Blob to PNG through an offscreen canvas.
 * @param blob - the source image in any browser-decodable format.
 * @returns the re-encoded PNG bytes.
 */
export async function convertToPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('picture rope: 2d canvas context unavailable')
    context.drawImage(bitmap, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result === null) reject(new Error('picture rope: PNG encoding failed'))
        else resolve(result)
      }, 'image/png')
    })
  } finally {
    bitmap.close()
  }
}

/** The clipboard write surface the rope uses; injectable so tests observe the payload. */
export interface ImageClipboard {
  /**
   * Write one clipboard payload.
   * @param items - the items to place on the clipboard.
   * @returns resolution after the host accepted the write.
   */
  write(items: readonly ClipboardItem[]): Promise<void>
}

/**
 * Copy one image to the clipboard as PNG, converting other formats first.
 * @param blob - the image bytes to copy.
 * @param clipboard - the host clipboard write surface.
 * @param convert - format conversion used for non-PNG images; defaults to the canvas path.
 * @returns resolution after the clipboard accepted the PNG payload.
 */
export async function copyImage(
  blob: Blob,
  clipboard: ImageClipboard,
  convert: (blob: Blob) => Promise<Blob> = convertToPng,
): Promise<void> {
  const png = blob.type === 'image/png' ? blob : await convert(blob)
  await clipboard.write([new ClipboardItem({ 'image/png': png })])
}
