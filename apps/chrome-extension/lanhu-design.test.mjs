import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { readLanhuArtboard } from './extension/lanhu-design.js'

const dds = { id: 'dds', url: 'https://dds.lanhuapp.com/#/?version_id=design' }
const preview = { id: 'preview', url: 'about:blank' }
const asset = 'https://alipic.lanhuapp.com/artboard.png'

function capture(t, pageHTML) {
  const { window } = new JSDOM()
  t.after(() => window.close())
  const chrome = {
    debugger: {
      attach: async () => {},
      detach: async () => {},
      async sendCommand(_target, method, params) {
        switch (method) {
          case 'Page.getResourceTree': return { frameTree: { frame: dds, childFrames: [{ frame: preview }] } }
          case 'DOM.getFrameOwner': return { backendNodeId: 1 }
          case 'DOM.describeNode': return { node: { attributes: ['id', 'iframePreview'] } }
          case 'Page.enable': return {}
          case 'Page.createIsolatedWorld': return { executionContextId: params.frameId }
          case 'Runtime.evaluate':
            return { result: { value: params.contextId === dds.id
              ? { url: asset, width: 750, height: 1624 }
              : { html: pageHTML, styles: [], pictures: [], width: 750, height: 1624 } } }
          case 'Page.getResourceContent': return { base64Encoded: true, content: 'iVBORw0KGgo=' }
          default: throw new Error('Unexpected method: ' + method)
        }
      },
    },
  }
  for (const [name, value] of Object.entries({ document: window.document, chrome })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else delete globalThis[name]
    })
  }
  return readLanhuArtboard({ id: 1 })
}

test('exports a styled filter button without handlers or form submission', async t => {
  const { html } = await capture(t, '<div class="page"><button class="filter" style="color:red" type="submit" onclick="alert(1)" formaction="/submit"><span>筛选</span></button></div>')
  assert.match(html, /<button class="filter" style="color:red" type="button"><span>筛选<\/span><\/button>/u)
})

test('rejects active content in the preview', async t => {
  await assert.rejects(capture(t, '<div class="page"><script>alert(1)</script></div>'), { message: 'lanhu-layout-unsupported' })
})
