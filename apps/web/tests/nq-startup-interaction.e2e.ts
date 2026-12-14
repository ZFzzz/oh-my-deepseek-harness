import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'

const assets = new URL('../../../vendor/dsh-startup-screen/lib/', import.meta.url)

it.each(['confirm', 'skip'] as const)('releases the app on the first %s interaction', async (interaction) => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.clock.install()
    await page.setContent('<div id="root"><button id="app-button">Open chat</button></div>')
    await page.addStyleTag({ path: fileURLToPath(new URL('splash.css', assets)) })
    await page.evaluate((interaction) => {
      Object.assign(window, {
        __DSH_STARTUP__: { enabled: true, mode: 'always', sound: false, voice: false, voiceSource: 'tts', allowSkip: true },
      })
      let clicked: string | undefined
      const observer = new MutationObserver(() => {
        const button = document.querySelector<HTMLButtonElement>('.dsu-action.dsu-in .dsu-btn')
        if (!button || button.textContent === clicked) return
        clicked = button.textContent
        if (interaction === 'confirm') button.click()
        else document.querySelector<HTMLButtonElement>('.dsu-skip')?.click()
      })
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
      window.addEventListener('dsh-startup:done', () => observer.disconnect(), { once: true })
    }, interaction)
    await page.addScriptTag({ path: fileURLToPath(new URL('splash.js', assets)) })
    await expect(page.locator('#dsh-startup-root').count()).resolves.toBe(1)
    await page.clock.runFor(25_000)
    expect(await page.locator('#dsh-startup-root').count()).toBe(0)
    expect(await page.locator('html').evaluate(node => node.classList.contains('dsu-lock'))).toBe(false)
    await page.getByRole('button', { name: 'Open chat' }).click({ trial: true })
  } finally {
    await browser.close()
  }
})
