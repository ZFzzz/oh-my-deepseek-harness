/** Exercise the desktop helper's actual resize dialog inside isolated Chromium. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const helper = new URL('../../../vendor/dsh-pet/runtime/electron-helper/', import.meta.url)
const html = await readFile(new URL('index.html', helper), 'utf8')
const markup = html.match(/<template id="pet-size-template">[\s\S]*?<\/template>/)?.[0]
assert.ok(markup)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 200, height: 260 } })
  await page.setContent((html.match(/<style>[\s\S]*?<\/style>/)?.[0] ?? '') + markup)
  await page.evaluate(() => {
    window.PetSprite = class {
      pet = { id: 'lulu', size: 462 }
      inputBusy() { return this.sizeDialog?.open === true }
      syncInputBusy() {}
      setInteractive() {}
      visibleClampRect() { return { x: 0, y: 0, w: innerWidth, h: innerHeight } }
    }
    window.__dshPetDebug = {}
    window.S = { PET_REF_WIDTH: 462 }
    window.BASE = 'https://fixture.invalid'
    window.requests = []
    window.fetch = async (_url, init) => {
      window.requests.push(JSON.parse(init.body))
      return Response.json(window.requests.length === 1 ? { ok: false } : { main: {} })
    }
  })
  await page.addScriptTag({ content: await readFile(new URL('sprite/menu.js', helper), 'utf8') })
  await page.evaluate(() => new window.PetSprite().onMenuAction({ action: 'set-size' }))
  const dialog = page.getByRole('dialog', { name: '宠物大小' })
  const input = dialog.getByRole('spinbutton')
  const save = dialog.getByRole('button', { name: '保存' })
  assert.equal(await input.inputValue(), '100')
  assert.ok((await dialog.boundingBox()).width <= 192)
  await input.fill('301')
  await save.click()
  assert.deepEqual(await page.evaluate(() => window.requests), [])
  await input.fill('137')
  await save.click()
  await dialog.getByRole('status').getByText(/未能确认/).waitFor()
  await dialog.getByRole('button', { name: '恢复 100%' }).click()
  assert.equal(await input.inputValue(), '100')
  await input.fill('137')
  await save.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.requests), [{ id: 'lulu', percent: 137 }, { id: 'lulu', percent: 137 }])
  console.log('Desktop pet size dialog validates, retries after a rejected save, and preserves the selected pet')
} finally {
  await browser.close()
}
