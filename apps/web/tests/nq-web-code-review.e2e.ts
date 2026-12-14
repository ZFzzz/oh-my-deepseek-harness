/** Reproduce the shipped local code-review panel through the real Web scaffold. */
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

it('renders the local code-review panel from the shipped NQ Web composition', async (test) => {
  const scaffold = await launchWebScaffold({ profile: { bundles: ['@deepseek-ai/dsh-nq-web'], packages: [], hmr: false } })
  test.onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  test.onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const errors: string[] = []
  page.on('console', message => errors.push(`console.${message.type()}: ${message.text()}`))
  page.on('pageerror', error => errors.push(`pageerror: ${error.stack ?? error.message}`))

  await page.goto(scaffold.authenticatedUrl)
  const reviewEntry = page.getByRole('button', { name: 'Code review', exact: true })
  await reviewEntry.waitFor({ state: 'visible', timeout: 20_000 })
  await reviewEntry.click()
  try {
    await page.getByText(/Project directory/u).waitFor({ state: 'visible', timeout: 10_000 })
    await page.getByRole('button', { name: /Choose a directory/u }).first().waitFor({ state: 'visible' })
    const start = page.getByRole('button', { name: 'Start review', exact: true })
    await start.waitFor({ state: 'visible' })
    expect(await start.isDisabled()).toBe(true)
  } catch (error: unknown) {
    throw new Error(`Review panel did not render. body=${await page.locator('body').innerText()}\n${errors.join('\n')}`, { cause: error })
  }
  expect(errors).toEqual([])
})
