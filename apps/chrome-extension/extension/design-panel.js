import { countDifferentPixels, designCrop, designSite, encodeDesignCrop, figmaFrame, readDesignSelection } from './design-evidence.js'
import { compareLanhuArtboard, readLanhuArtboard } from './lanhu-design.js'

/** Own design previews in the panel; only an explicitly attached crop enters the composer. */
export function registerDesignPanel({ el, text, current, injected, native, onClick, feedback, addEvidence, showPreview }) {
  const source = el('design-source')
  const attributes = el('design-attributes')
  const cropPreview = el('design-crop')
  const attached = el('design-attached')
  const compareInput = el('design-compare-file')
  const compareResult = el('design-compare-result')
  let revision = 0
  let drag
  let crop
  let image
  let frameSource
  let attachedFrame
  let lanhuResult
  let referenceRect
  let comparison = 0
  const urlOf = item => 'data:' + item.mediaType + ';base64,' + item.data
  const clearImage = () => {
    image = undefined
    attached.hidden = true
    attached.removeAttribute('src')
  }
  function clearFrameAttachment() {
    attachedFrame = undefined
    el('design-frame-attached').hidden = true
  }

  onClick('design-frame-read', async () => {
    const { tab, site } = await page()
    const sample = revision
    const button = el('design-frame-read')
    button.disabled = true
    try {
      if (site === 'Lanhu') {
        lanhuResult = undefined
        el('lanhu-result').hidden = true
        feedback(text('lanhuLoading'))
        const source = await readLanhuArtboard(tab)
        const verifyPage = async () => {
          const latest = await current()
          if (sample !== revision || latest.id !== tab.id || latest.url !== tab.url) throw new Error('page-changed')
        }
        await verifyPage()
        const result = await compareLanhuArtboard(source)
        await verifyPage()
        lanhuResult = { source, result }
        el('lanhu-summary').textContent = text('lanhuSummary', [source.width, source.height, source.assets,
          result.different.toLocaleString(), result.total.toLocaleString(), (100 * result.different / result.total).toFixed(2),
          source.referenceWidth, source.referenceHeight])
        el('lanhu-result').hidden = false
        feedback()
        return
      }
      const target = figmaFrame(tab.url)
      if (!target) throw new Error('figma-select-frame')
      const status = await native({ op: 'status' })
      if (status.figmaDesign !== true) throw new Error('connector-version')
      feedback(text('figmaLoading'))
      const result = await native({ op: 'figma-design', ...target })
      const latest = await current()
      if (sample !== revision || latest.id !== tab.id || latest.url !== tab.url) throw new Error('page-changed')
      if (typeof result?.source !== 'string' || !result.source) throw new Error('figma-unavailable')
      frameSource = result.source
      el('design-frame-json').value = JSON.stringify(JSON.parse(frameSource), null, 2)
      el('design-frame-result').hidden = false
      feedback()
    } finally { button.disabled = false }
  }, 'designReadFailed')

  function download(file, name) {
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }

  const dataBlob = async url => (await fetch(url)).blob()
  const saves = [
    ['html', ({ source }) => new Blob([source.html], { type: 'text/html' }), () => 'nousquest-lanhu.html'],
    ['render', ({ result }) => dataBlob(result.render), () => 'nousquest-lanhu-render.png'],
    ['diff', ({ result }) => result.diff, () => 'nousquest-lanhu-diff.png'],
    ['reference', ({ source }) => dataBlob(source.reference), file => 'nousquest-lanhu-original.' + file.type.split('/')[1]],
  ]
  for (const [id, readFile, filename] of saves) {
    onClick('lanhu-save-' + id, async () => {
      const candidate = lanhuResult
      if (!candidate) return
      const file = await readFile(candidate)
      await page()
      if (candidate !== lanhuResult) throw new Error('page-changed')
      download(file, filename(file))
    }, 'pageAccess')
  }

  onClick('design-frame-attach', async () => {
    const candidate = frameSource
    await page()
    if (!candidate || candidate !== frameSource) throw new Error('page-changed')
    attachedFrame = candidate
    el('design-frame-attached').hidden = false
    showPreview()
  }, 'pageAccess')

  function clearCrop() {
    drag = crop = undefined
    for (const preview of [source, cropPreview]) {
      preview.hidden = true
      preview.removeAttribute('src')
    }
    el('design-image-attach').hidden = true
    el('design-zoom-note').hidden = true
    clearComparison()
  }

  function clearComparison() {
    comparison++
    referenceRect = undefined
    compareInput.value = ''
    compareResult.textContent = ''
    el('design-compare').hidden = true
  }

  async function page() {
    const tab = await current()
    const site = designSite(tab.url)
    if (!site) throw new Error('design-page')
    return { tab, site }
  }

  onClick('design-read', async () => {
    await page()
    const revisionAtRead = revision
    const result = await injected(readDesignSelection)
    if (revisionAtRead !== revision) throw new Error('page-changed')
    if (result?.selected?.length > attributes.maxLength) throw new Error('design-text-limit')
    if (result?.selected) attributes.value = result.selected
    feedback(text(result?.selected ? 'designTextReady' : result?.unannotated ? 'designUnannotated' : 'designNoSelection'))
  }, 'pageAccess')

  onClick('design-text-attach', async () => {
    const { site } = await page()
    const value = attributes.value.trim()
    if (!value) throw new Error('design-no-text')
    if (value.length > attributes.maxLength) throw new Error('design-text-limit')
    if (!addEvidence(text('designEvidence', site), value, { allowTruncation: false })) throw new Error('design-text-limit')
  }, 'pageAccess')

  onClick('design-capture', async () => {
    const { tab } = await page()
    clearCrop()
    const sample = ++revision
    let changed = false
    const onActivated = active => { if (active.windowId === tab.windowId && active.tabId !== tab.id) changed = true }
    const onUpdated = (id, update) => { if (id === tab.id && (update.url || update.status === 'loading')) changed = true }
    chrome.tabs.onActivated.addListener(onActivated)
    chrome.tabs.onUpdated.addListener(onUpdated)
    try {
      const capture = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
      const currentTab = await current()
      if (changed || sample !== revision || tab.id !== currentTab.id || tab.url !== currentTab.url) throw new Error('page-changed')
      source.src = capture
      source.hidden = false
      el('design-zoom-note').hidden = false
    } finally {
      chrome.tabs.onActivated.removeListener(onActivated)
      chrome.tabs.onUpdated.removeListener(onUpdated)
    }
  }, 'designCaptureFailed')

  source.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || !source.naturalWidth) return
    event.preventDefault()
    source.setPointerCapture(event.pointerId)
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
  })
  source.addEventListener('pointercancel', () => { drag = undefined })
  source.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return
    const rect = designCrop(source.getBoundingClientRect(), { width: source.naturalWidth, height: source.naturalHeight }, drag,
      { x: event.clientX, y: event.clientY })
    drag = crop = undefined
    clearComparison()
    cropPreview.hidden = el('design-image-attach').hidden = true
    cropPreview.removeAttribute('src')
    if (!rect) return feedback(text('designCropSmall'), true)
    referenceRect = rect
    el('design-compare').hidden = false
    compareResult.textContent = text('designReferenceSize', [rect.width, rect.height])
    try {
      crop = encodeDesignCrop(source, rect, document.createElement('canvas'))
      cropPreview.src = urlOf(crop)
      cropPreview.hidden = el('design-image-attach').hidden = false
      feedback(text('designImageReady', [crop.width, crop.height, crop.mediaType === 'image/png' ? 'PNG' : 'JPEG']))
    } catch (error) {
      feedback(text(error.message === 'design-image-limit' ? 'designImageLimit' : 'designCaptureFailed'), true)
    }
  })

  compareInput.addEventListener('change', async () => {
    const selected = ++comparison
    const rect = referenceRect
    const file = compareInput.files[0]
    compareInput.value = ''
    if (!rect || !file) return
    compareResult.textContent = text('designReferenceSize', [rect.width, rect.height])
    if (file.type !== 'image/png' || file.size > 32 * 1024 * 1024 || rect.width * rect.height > 8_000_000) {
      compareResult.textContent = text('designCompareInvalid')
      return
    }
    let candidate
    try {
      // Check the PNG's declared dimensions before decoding a local image.
      const header = new DataView(await file.slice(0, 24).arrayBuffer())
      if (selected !== comparison) return
      if (header.byteLength !== 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a
        || header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) throw new Error('invalid-png')
      const width = header.getUint32(16)
      const height = header.getUint32(20)
      if (width !== rect.width || height !== rect.height) {
        compareResult.textContent = text('designCompareSize', [rect.width, rect.height, width, height])
        return
      }
      candidate = await createImageBitmap(file)
      await page()
      if (selected !== comparison) return
      if (candidate.width !== width || candidate.height !== height) throw new Error('invalid-png')
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(source, rect.x, rect.y, width, height, 0, 0, width, height)
      const reference = ctx.getImageData(0, 0, width, height).data
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(candidate, 0, 0)
      const different = countDifferentPixels(reference, ctx.getImageData(0, 0, width, height).data)
      compareResult.textContent = text('designCompareResult', [different.toLocaleString(), (width * height).toLocaleString()])
    } catch (error) {
      if (selected === comparison) compareResult.textContent = text(error.message === 'page-changed' ? 'pageChanged' : 'designCompareInvalid')
    } finally {
      candidate?.close()
    }
  })

  onClick('design-image-attach', async () => {
    const candidate = crop
    await page()
    if (!candidate || candidate !== crop) throw new Error('page-changed')
    const { mediaType, data } = candidate
    image = { mediaType, data }
    attached.src = urlOf(image)
    attached.hidden = false
    showPreview()
  }, 'pageAccess')

  return {
    image: () => image,
    clearImage,
    frame: () => attachedFrame,
    clearFrameAttachment,
    clear() {
      revision++
      attributes.value = ''
      clearCrop()
      clearImage()
      clearFrameAttachment()
      frameSource = undefined
      lanhuResult = undefined
      el('lanhu-result').hidden = true
      el('design-frame-json').value = ''
      el('design-frame-result').hidden = true
      el('design').open = false
    },
  }
}
