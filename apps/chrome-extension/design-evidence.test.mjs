import assert from 'node:assert/strict'
import { test } from 'node:test'
import { designCrop, designSite, encodeDesignCrop, figmaFrame } from './extension/design-evidence.js'

test('restricts design evidence to supported HTTPS hosts', () => {
  assert.equal(designSite('https://lanhuapp.com/web/#/detail'), 'Lanhu')
  assert.equal(designSite('https://www.figma.com/design/example'), 'Figma')
  assert.equal(designSite('https://figma.com.evil.test/design/example'), undefined)
  assert.equal(designSite('http://figma.com/design/example'), undefined)
})

test('takes only a valid frame key and node ID from a Figma URL', () => {
  assert.deepEqual(figmaFrame('https://www.figma.com/design/FileKey/Draft?node-id=2-81&t=unneeded'), { file: 'FileKey', node: '2:81' })
  assert.deepEqual(figmaFrame('https://figma.com/file/FileKey?node-id=2%3A81'), { file: 'FileKey', node: '2:81' })
  assert.equal(figmaFrame('https://www.figma.com/design/FileKey/Draft'), undefined)
  assert.equal(figmaFrame('https://www.figma.com/design/FileKey/Draft?node-id=../../x'), undefined)
})

test('crops screenshot pixels at preview scale, including reversed and clipped drags', () => {
  const bounds = { left: 10, top: 20, width: 250, height: 125 }
  const size = { width: 1000, height: 500 }
  assert.deepEqual(designCrop(bounds, size, { x: 280, y: 120 }, { x: 60, y: 16 }), { x: 200, y: 0, width: 800, height: 400 })
  assert.equal(designCrop(bounds, size, { x: 60, y: 60 }, { x: 61, y: 61 }), undefined)
})

test('keeps PNG where possible and reports the actual submitted crop format', () => {
  const source = {}
  const rect = { x: 20, y: 0, width: 4096, height: 512 }
  const canvas = {
    getContext: () => ({ drawImage: (...args) => assert.deepEqual(args, [source, 20, 0, 4096, 512, 0, 0, 2048, 256]) }),
    toDataURL: type => 'data:' + type + ';base64,iVBORw0KGgo=',
  }
  assert.deepEqual(encodeDesignCrop(source, rect, canvas), { mediaType: 'image/png', data: 'iVBORw0KGgo=', width: 2048, height: 256 })
  canvas.toDataURL = type => type === 'image/png' ? 'data:image/png;base64,' + 'A'.repeat(512 * 1024 + 4) : 'data:image/jpeg;base64,/9j/AA=='
  assert.equal(encodeDesignCrop(source, rect, canvas).mediaType, 'image/jpeg')
  canvas.toDataURL = type => 'data:' + type + ';base64,' + 'A'.repeat(512 * 1024 + 4)
  assert.throws(() => encodeDesignCrop(source, rect, canvas), { message: 'design-image-limit' })
})
