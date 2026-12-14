/** Pet-pack imports through the assembled settings page and its real Host endpoint. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { openSettings, saveFailureShot } from './support.ts'

it('imports a ZIP as an editable pet and retains its configuration on repeated import', async () => {
  const scaffold = await launchWebScaffold({ profile: {
    packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/nq-pet', import.meta.url)) }],
    bundles: ['@deepseek-ai/dsh-nq-pet'],
  } })
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
  const tripwire = watchConsole(page)
  try {
    const clip = await readFile(new URL('../../../vendor/dsh-pet/assets/pet/lulu-animation/待机呼吸.webm', import.meta.url))
    const config = {
      pets: [{ id: 'test-pet', name: '导入测试宠物', size: 180 }],
      animations: { idle: ['呼吸'], turn: [], drag: [], clicks: [], moves: { default: {}, actions: [] }, categories: [], events: { balance: ['呼吸'] } },
    }
    // A real import must cross the ordinary HTTP body cap, which stays unchanged for other routes.
    const archive = zipSync({ 'pet/test-pet-config.json': strToU8(JSON.stringify(config)),
      'pet/test-pet-animation/呼吸.webm': clip, 'receipt-padding.bin': new Uint8Array(11 * 1024 * 1024) }, { level: 0 })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await openSettings(page, 'zh')
    const dialog = page.getByRole('dialog', { name: '设置' })
    await dialog.getByRole('button', { name: '桌宠配置', exact: true }).click()
    const settings = dialog.locator('.dsh-pet-cfg')
    await settings.getByRole('button', { name: '导入宠物 ZIP', exact: true }).waitFor()
    await compareOrRefreshGolden(fileURLToPath(new URL('./expected/pet-pack-import/entry.expected.md', import.meta.url)),
      await captureStableAria(page, '.dsh-pet-cfg__card:has(input[type="file"])', scaffold.workspaceCwd), webSnapshotMode())
    const choose = async (buffer: Buffer): Promise<void> => {
      page.once('dialog', prompt => { void prompt.accept() })
      const selected = page.waitForEvent('filechooser')
      await settings.getByRole('button', { name: '导入宠物 ZIP', exact: true }).click()
      await (await selected).setFiles({ name: 'pet.zip', mimeType: 'application/zip', buffer })
    }
    await choose(Buffer.from('invalid'))
    await expect.poll(() => settings.getByRole('alert').textContent()).toMatch(/有效的宠物素材 ZIP/u)
    const completed = page.waitForResponse(response => response.url().endsWith('/packs/import') && response.status() === 200)
    await choose(Buffer.from(archive))
    const result = await (await completed).json() as { ok: boolean; ids: string[]; existing: boolean }
    expect(result.ok).toBe(true)
    expect(result.existing).toBe(false)
    expect(result.ids).toHaveLength(1)
    await settings.getByRole('button', { name: `${result.ids[0]} (1)`, exact: true }).click()
    await settings.getByRole('button', { name: /^导入测试宠物 \(/u }).waitFor()
    const asset = await page.request.get(new URL(`dsh-pet-7340/thumb/${result.ids[0]}/呼吸.webm`, scaffold.authenticatedUrl).href)
    expect(asset.status()).toBe(200)
    expect(await asset.body()).toEqual(clip)
    await settings.locator('input[type="text"]').first().fill('保存后的宠物名字')
    const saved = page.waitForResponse(response => response.url().endsWith('/pet-config') && response.request().method() === 'POST')
    await settings.getByRole('button', { name: '保存', exact: true }).first().click()
    expect((await saved).ok()).toBe(true)
    const repeated = page.waitForResponse(response => response.url().endsWith('/packs/import') && response.status() === 200)
    await choose(Buffer.from(archive))
    expect(await (await repeated).json()).toEqual({ ok: true, ids: result.ids, existing: true })
    await expect.poll(() => settings.locator('input[type="text"]').first().inputValue()).toBe('保存后的宠物名字')
    await page.setViewportSize({ width: 390, height: 844 })
    await settings.getByRole('button', { name: '导入宠物 ZIP', exact: true }).waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: '.nq/pet-import-mobile.png', fullPage: true })
    expect(tripwire.pageErrors).toEqual([])
  } catch (error) {
    await saveFailureShot(page, 'pet-pack-import')
    throw error
  } finally {
    try { await browser.close() } finally { await scaffold.close() }
  }
}, 120_000)
