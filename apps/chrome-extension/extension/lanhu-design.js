import { countDifferentPixels } from './design-evidence.js'

const maxPixels = 16_000_000
const maxAssetBytes = 24 * 1024 * 1024
const ddsOrigin = 'https://dds.lanhuapp.com'
const assetHosts = new Set(['alipic.lanhuapp.com', 'lanhu-oss-proxy.lanhuapp.com', 'lanhu-dds-backend.oss-cn-beijing.aliyuncs.com'])

function assetURL(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !assetHosts.has(url.hostname)) {
    throw new Error('lanhu-asset-origin')
  }
  return url.href
}

function frames(tree) {
  return [tree, ...(tree.childFrames ?? []).flatMap(frames)]
}

function ddsFrame(frame) {
  const url = new URL(frame.url)
  const route = (frame.urlFragment ?? url.hash).split('?')[1]
  return url.origin === ddsOrigin && new URLSearchParams(route).has('version_id')
}

async function frameOwnerIs(command, frameId, id) {
  const { backendNodeId } = await command('DOM.getFrameOwner', { frameId })
  const { node } = await command('DOM.describeNode', { backendNodeId })
  const attributes = node.attributes ?? []
  return attributes.some((value, index) => index % 2 === 0 && value === 'id' && attributes[index + 1] === id)
}

async function findPreview(command, frameTree) {
  for (const { frame } of frameTree.childFrames ?? []) {
    if (await frameOwnerIs(command, frame.id, 'iframePreview')) return frame
  }
}

/** Runs in the DDS document's isolated world. */
function readReference() {
  const image = document.querySelector('.design-preview img')
  if (!image?.complete || !image.naturalWidth) return null
  return { url: image.currentSrc, width: image.naturalWidth, height: image.naturalHeight }
}

/** Runs in the generated preview's isolated world. Preserve inline declarations and grouping. */
function readLayout() {
  const page = document.querySelector('body > .page')
  if (!page) return null
  const bounds = page.getBoundingClientRect()
  const styles = [...document.styleSheets].map(sheet => [...sheet.cssRules].map(rule => rule.cssText).join('\n'))
  const pictures = [...page.querySelectorAll('img')].map(image => ({ url: image.currentSrc, loaded: image.complete && image.naturalWidth > 0 }))
  return { html: page.outerHTML, styles, pictures, width: bounds.width, height: bounds.height }
}

async function evaluate(command, frameId, fn, args = []) {
  const { executionContextId } = await command('Page.createIsolatedWorld', { frameId, worldName: 'nousquest-lanhu' })
  const result = await command('Runtime.evaluate', {
    contextId: executionContextId, expression: '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')',
    returnByValue: true, awaitPromise: true,
  })
  if (result.exceptionDetails) throw new Error('lanhu-read-failed')
  return result.result.value
}

async function withDebugger(tabId, run) {
  const target = { tabId }
  try {
    await chrome.debugger.attach(target, '1.3')
  } catch (error) {
    throw new Error('lanhu-debugger-busy', { cause: error })
  }
  const send = (method, params, sessionId) => chrome.debugger.sendCommand(sessionId ? { ...target, sessionId } : target, method, params)
  try { return await run(send) }
  finally {
    await chrome.debugger.detach(target).catch(error => console.debug('Nous·Quest Lanhu detach:', error.name))
  }
}

async function readDDSTree(tab, send) {
  const { frameTree } = await send('Page.getResourceTree')
  if (ddsFrame(frameTree.frame)) return { command: send, dds: frameTree }
  for (const entry of frameTree.childFrames ?? []) {
    if (ddsFrame(entry.frame) && await frameOwnerIs(send, entry.frame.id, 'dds')) return { command: send, dds: entry }
  }

  // Chromium places a cross-site DDS frame in a separate debugger target.
  const sessions = []
  const onEvent = (source, method, params) => {
    if (source.tabId === tab.id && !source.sessionId && method === 'Target.attachedToTarget'
      && params.targetInfo.type === 'iframe' && ddsFrame(params.targetInfo)) sessions.push(params.sessionId)
  }
  chrome.debugger.onEvent.addListener(onEvent)
  try {
    await send('Target.setAutoAttach', {
      autoAttach: true, flatten: true, waitForDebuggerOnStart: false, filter: [{ type: 'iframe' }],
    })
    for (const sessionId of sessions) {
      const command = (method, params) => send(method, params, sessionId)
      const { frameTree: dds } = await command('Page.getResourceTree')
      if (ddsFrame(dds.frame) && await frameOwnerIs(send, dds.frame.id, 'dds')) {
        return { command, dds }
      }
    }
  } finally { chrome.debugger.onEvent.removeListener(onEvent) }
  throw new Error('lanhu-open-code')
}

function resourceIndex(tree) {
  const index = new Map()
  for (const { frame, resources } of frames(tree)) {
    for (const entry of resources ?? []) {
      if (entry.type === 'Image' || entry.type === 'Font') index.set(entry.url, frame.id)
    }
  }
  return index
}

function assetMime(content) {
  const bytes = atob(content.slice(0, 16))
  if (bytes.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (bytes.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (bytes.startsWith('RIFF') && bytes.slice(8) === 'WEBP') return 'image/webp'
  if (bytes.startsWith('GIF87a') || bytes.startsWith('GIF89a')) return 'image/gif'
  if (bytes.startsWith('wOF2')) return 'font/woff2'
  if (bytes.startsWith('wOFF')) return 'font/woff'
  if (bytes.startsWith('OTTO')) return 'font/otf'
  if (bytes.startsWith('\0\x01\0\0')) return 'font/ttf'
  throw new Error('lanhu-asset-content')
}

async function readAssets(command, index, urls, previewId) {
  let size = 0
  const images = new Map()
  for (const url of urls) {
    const canonical = assetURL(url)
    const frameId = index.get(canonical) ?? previewId
    const cached = await command('Page.getResourceContent', { frameId, url: canonical })
      .catch(error => {
        throw new Error('lanhu-asset-cache', { cause: error })
      })
    const content = cached.base64Encoded && cached.content
    if (!content) throw new Error('lanhu-asset-content')
    size += content.length
    if (size > maxAssetBytes * 4 / 3) throw new Error('lanhu-design-limit')
    images.set(url, 'data:' + assetMime(content) + ';base64,' + content)
  }
  return images
}

function isArtboardSize(width, height) {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width <= 8192 && height <= 8192 && width * height <= maxPixels
}

function parseLayout(layout) {
  if (!layout || !isArtboardSize(layout.width, layout.height)) throw new Error('lanhu-preview-unavailable')
  if (layout.html.length > 1_500_000 || layout.styles.join('').length > 512_000 || layout.pictures.length > 512) {
    throw new Error('lanhu-design-limit')
  }
  const template = document.createElement('template')
  template.innerHTML = layout.html
  const page = template.content.firstElementChild
  if (template.content.children.length !== 1 || !page?.classList.contains('page')) throw new Error('lanhu-preview-unavailable')
  const urls = new Set()
  const urlsInCSS = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/giu
  const collect = value => {
    for (const match of value.matchAll(urlsInCSS)) urls.add(match[1] ?? match[2] ?? match[3])
  }
  for (const style of layout.styles) collect(style)
  let imageIndex = 0
  for (const element of [page, ...page.querySelectorAll('*')]) {
    if (!['DIV', 'SPAN', 'P', 'IMG', 'BR', 'B', 'STRONG', 'I', 'EM', 'UL', 'OL', 'LI', 'BUTTON'].includes(element.tagName)) {
      throw new Error('lanhu-layout-unsupported')
    }
    for (const attribute of [...element.attributes]) {
      if (!['style', 'class', 'id', 'src', 'alt', 'width', 'height', 'title', 'dir', 'lang'].includes(attribute.name)) {
        element.removeAttribute(attribute.name)
      }
    }
    const inline = element.getAttribute('style')
    if (inline) collect(inline)
    if (element.tagName === 'IMG') {
      const image = layout.pictures[imageIndex++]
      if (!image?.loaded) throw new Error('lanhu-asset-decode')
      element.setAttribute('src', image.url)
      urls.add(image.url)
    } else {
      element.removeAttribute('src')
    }
    if (element.tagName === 'BUTTON') element.setAttribute('type', 'button')
  }
  return {
    urls,
    makeHTML(images) {
      const embed = value => value.replaceAll(urlsInCSS, (_whole, a, b, c) => {
        const image = images.get(a ?? b ?? c)
        if (!image) throw new Error('lanhu-asset-unavailable')
        return 'url("' + image + '")'
      })
      for (const image of page.querySelectorAll('img')) image.src = images.get(image.getAttribute('src'))
      for (const element of [page, ...page.querySelectorAll('[style]')]) {
        if (element.hasAttribute('style')) element.setAttribute('style', embed(element.getAttribute('style')))
      }
      const css = layout.styles.map(embed).join('\n').replaceAll(/<\/style/giu, '<\\/style')
      const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"
      return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp
        + '"><title>Nous·Quest · Lanhu</title><style>' + css + '</style></head><body>' + page.outerHTML + '</body></html>'
    },
  }
}

/** Read markup and already-loaded raster assets from the selected Lanhu code preview. */
export async function readLanhuArtboard(tab) {
  return withDebugger(tab.id, async send => {
    const { command, dds } = await readDDSTree(tab, send)
    await command('Page.enable')
    const preview = await findPreview(command, dds)
    if (!preview) throw new Error('lanhu-preview-unavailable')
    const [reference, layout] = await Promise.all([
      evaluate(command, dds.frame.id, readReference),
      evaluate(command, preview.id, readLayout),
    ])
    if (!reference || !isArtboardSize(reference.width, reference.height)) throw new Error('lanhu-preview-unavailable')
    const source = parseLayout(layout)
    const scale = reference.width / layout.width
    if (scale !== reference.height / layout.height || scale < 1 || scale > 4) throw new Error('lanhu-reference-size')
    const index = resourceIndex(dds)
    index.set(assetURL(reference.url), dds.frame.id)
    const images = await readAssets(command, index, new Set([...source.urls, reference.url]), preview.id)
    return {
      html: source.makeHTML(images), reference: images.get(reference.url), width: layout.width, height: layout.height,
      referenceWidth: reference.width, referenceHeight: reference.height, assets: source.urls.size,
    }
  })
}

/** Report readiness without waiting for decode callbacks in an inactive tab. */
function renderState() {
  const page = document.querySelector('body > .page')
  if (!page?.getBoundingClientRect().width) return 'invalid'
  const images = [...document.images]
  if (images.some(image => image.complete && !image.naturalWidth)) return 'invalid'
  if (images.some(image => !image.complete) || document.fonts.status === 'loading') return 'pending'
  if ([...document.fonts].some(font => font.status === 'error')) return 'invalid'
  return 'ready'
}

async function renderLocal({ html, width, height, referenceWidth }) {
  const tab = await chrome.tabs.create({ active: false, url: 'about:blank' })
  try {
    return await withDebugger(tab.id, async command => {
      const { frameTree } = await command('Page.getFrameTree')
      const { id } = frameTree.frame
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: referenceWidth / width, mobile: false })
      await command('Page.setDocumentContent', { frameId: id, html })
      const deadline = Date.now() + 10_000
      for (;;) {
        const state = await evaluate(command, id, renderState)
        if (state === 'ready') break
        if (state !== 'pending' || Date.now() >= deadline) throw new Error('lanhu-render-failed')
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      const image = await command('Page.captureScreenshot', {
        format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 },
      })
      return 'data:image/png;base64,' + image.data
    })
  } finally {
    await chrome.tabs.remove(tab.id).catch(error => console.debug('Nous·Quest preview cleanup:', error.name))
  }
}

async function decodeImage(url) {
  return createImageBitmap(await (await fetch(url)).blob())
}

/** Compare the local render and the source image at the source image's native resolution. */
export async function compareLanhuArtboard(source) {
  const { reference, referenceWidth: width, referenceHeight: height } = source
  const render = await renderLocal(source)
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const read = async url => {
    const image = await decodeImage(url)
    try {
      if (image.width !== width || image.height !== height) throw new Error('lanhu-reference-size')
      context.clearRect(0, 0, width, height)
      context.drawImage(image, 0, 0)
      return context.getImageData(0, 0, width, height).data
    } finally { image.close() }
  }
  const original = await read(reference)
  const pixels = await read(render)
  const different = countDifferentPixels(original, pixels)
  const diff = context.createImageData(width, height)
  for (let offset = 0; offset < pixels.length; offset += 4) {
    let delta = 0
    for (let channel = 0; channel < 4; channel++) {
      delta = Math.max(delta, Math.abs(original[offset + channel] - pixels[offset + channel]))
    }
    diff.data[offset] = delta ? 255 : 0
    diff.data[offset + 1] = delta ? 255 - delta : 0
    diff.data[offset + 3] = delta ? 255 : 0
  }
  context.putImageData(diff, 0, 0)
  return { different, total: width * height, diff: await canvas.convertToBlob({ type: 'image/png' }), render }
}
