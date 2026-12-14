// Real-composition acceptance for the shipped Web settings surface without account UI.
import { chromium, type Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { saveFailureShot } from './support.ts'

const MODE = webSnapshotMode()

describe.skipIf(MODE === 'record')('web e2e: the shipped surface has no account sign-in entry', () => {
  let scaffold: WebScaffold
  let browser: Browser

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    browser = await chromium.launch()
  })

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('opens Settings directly without an Account section or sign-in entry', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'en-US', colorScheme: 'dark' })
    onTestFinished(() => context.close())
    const page = await context.newPage()
    const tripwire = watchConsole(page)
    onTestFailed(() => saveFailureShot(page, 'web-e2e-account-login-removed'))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })

    await page.getByRole('button', { name: 'Settings', exact: true }).waitFor({ state: 'visible' })
    expect(await page.getByRole('button', { name: /account menu|sign in|log in/i }).count()).toBe(0)
    expect(await page.getByRole('link', { name: /sign in|log in/i }).count()).toBe(0)

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.waitFor()
    expect(await settings.getByRole('region', { name: 'Account', exact: true }).count()).toBe(0)
    expect(await settings.getByText(/sign in|log in/i).count()).toBe(0)
    await settings.getByRole('button', { name: 'Close', exact: true }).click()
    await settings.waitFor({ state: 'detached' })

    expect(tripwire.pageErrors).toEqual([])
  }, 90_000)
})
