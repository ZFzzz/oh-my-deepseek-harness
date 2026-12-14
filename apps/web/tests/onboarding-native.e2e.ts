// The shipped Web surface boots straight into the workspace without account onboarding.
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { acknowledgeReloadConnectionLoss, launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { openSettings, ZH_BROWSER_LOCALE, saveFailureShot } from './support.ts'

const MODE = webSnapshotMode()

describe.skipIf(MODE === 'record')('web e2e: first launch reaches the workspace without an account introduction or login entry', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: ZH_BROWSER_LOCALE })
    // The Desktop marker is what used to enable the introduction overlay.
    await page.addInitScript(() => { Object.defineProperty(globalThis, 'dshDesktop', { value: { protocolVersion: 1 } }) })
    tripwire = watchConsole(page)
  })

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('paints the workspace directly and offers no login entry anywhere', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-onboarding-removed'))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })

    for (const reload of [false, true]) {
      if (reload) {
        const warningsBefore = tripwire.warnings.length
        await page.reload({ waitUntil: 'load' })
        await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
        acknowledgeReloadConnectionLoss(tripwire, warningsBefore)
      }
      // No introduction page, loading surface, or exit animation covers the workspace.
      expect(await page.locator('[data-desktop-onboarding]').count()).toBe(0)
      expect(await page.getByRole('dialog', { name: '开始使用', exact: true }).count()).toBe(0)

      expect(await page.getByRole('button', { name: '设置', exact: true }).count()).toBe(1)
      expect(await page.getByText(/登录|sign in|log in/i).count()).toBe(0)
    }

    // The Models settings surface carries no account login step.
    await openSettings(page, 'zh')
    const settings = page.getByRole('dialog', { name: '设置', exact: true })
    await settings.getByRole('button', { name: '模型', exact: true }).click()
    expect(await page.getByRole('dialog', { name: '开始使用', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: '添加 API Key', exact: true }).count()).toBe(0)
    await page.keyboard.press('Escape')

    expect(tripwire.warnings).toEqual([])
    expect(tripwire.pageErrors).toEqual([])
  })
})
