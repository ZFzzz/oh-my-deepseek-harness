/** Identify supported design tools without granting access to other sites. */
export function designSite(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:') return undefined
  if (['lanhuapp.com', 'www.lanhuapp.com'].includes(url.hostname)) return 'Lanhu'
  if (['figma.com', 'www.figma.com'].includes(url.hostname)) return 'Figma'
}

/** Resolve a selected frame without passing the page URL or arbitrary parameters to the desktop. */
export function figmaFrame(value) {
  if (designSite(value) !== 'Figma') return undefined
  const url = new URL(value)
  const match = /^\/(?:design|file)\/([A-Za-z0-9]{1,128})(?:\/|$)/u.exec(url.pathname)
  const node = url.searchParams.get('node-id')?.replace('-', ':')
  if (!match || !node || !/^\d{1,16}:\d{1,16}$/u.test(node)) return undefined
  return { file: match[1], node }
}

/** Read a user-selected inspector region, not the canvas or application state. */
export function readDesignSelection() {
  const selected = getSelection()?.toString().trim() ?? ''
  if (selected) return { selected: selected.slice(0, 8001) }
  return { unannotated: document.body.innerText.includes('该设计图无标注') }
}

/** Map a drag in the preview to an edge-clipped, integer bitmap rectangle. */
export function designCrop(bounds, size, start, end) {
  if (bounds.width <= 0 || bounds.height <= 0) return undefined
  const scale = (a, b, start, span, pixels) => {
    const clamp = point => Math.max(0, Math.min(pixels, (point - start) / span * pixels))
    return [Math.floor(clamp(Math.min(a, b))), Math.ceil(clamp(Math.max(a, b)))]
  }
  const [x, right] = scale(start.x, end.x, bounds.left, bounds.width, size.width)
  const [y, bottom] = scale(start.y, end.y, bounds.top, bounds.height, size.height)
  if (right - x < 16 || bottom - y < 16) return undefined
  return { x, y, width: right - x, height: bottom - y }
}

/** Encode a reviewable reference within the desktop connector's advertised image limit. */
export function encodeDesignCrop(source, rect, canvas) {
  const maxEncodedLength = 512 * 1024
  const scale = Math.min(1, 2048 / Math.max(rect.width, rect.height))
  canvas.width = Math.round(rect.width * scale)
  canvas.height = Math.round(rect.height * scale)
  canvas.getContext('2d').drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height)
  for (const [mediaType, quality] of [['image/png'], ['image/jpeg', .94], ['image/jpeg', .82]]) {
    const url = canvas.toDataURL(mediaType, quality)
    const prefix = `data:${mediaType};base64,`
    if (url.startsWith(prefix) && url.length > prefix.length && url.length - prefix.length <= maxEncodedLength) {
      return { mediaType, data: url.slice(prefix.length), width: canvas.width, height: canvas.height }
    }
  }
  throw new Error('design-image-limit')
}

/** Count different RGBA pixels from two equally sized sRGB canvas reads. */
export function countDifferentPixels(reference, candidate) {
  let different = 0
  for (let i = 0; i < reference.length; i += 4) {
    if (reference[i] !== candidate[i] || reference[i + 1] !== candidate[i + 1]
      || reference[i + 2] !== candidate[i + 2] || reference[i + 3] !== candidate[i + 3]) different++
  }
  return different
}
