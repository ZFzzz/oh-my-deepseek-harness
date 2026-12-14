/** Verify catalog queries and preference edits against the shipped memory Host and browser plugin. */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type {} from '@deepseek-ai/dsh-nq-memory'
import { launchWebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

it('pages through durable memory and finds archived records outside the first page', async () => {
  const scaffold = await launchWebScaffold({
    profile: {
      packages: [],
      hmr: false,
      bundles: ['@deepseek-ai/dsh-nq-web'],
    },
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
  })
  onTestFinished(() => scaffold.close())
  const memory = scaffold.ctx.nqMemory
  const identity = { ownerId: 'local', sessionId: 'memory-browser-fixture', channel: 'web' }
  const archived = await memory.save({
    ...identity, projectKey: 'a'.repeat(64), layer: 'long', title: '旧版部署流程', content: '使用离线镜像', status: 'archived',
  })
  for (let index = 0; index < 51; index++) {
    await memory.save({ ...identity, layer: 'long', title: `Release ${index}`, content: 'Release notes' })
  }
  const browser = await chromium.launch()
  try {
    const page = await newEnglishPage(browser)
    try {
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name: 'Memory', exact: true }).click()
      const list = page.getByRole('list', { name: 'Memory list' })
      await expect.poll(() => list.getByRole('listitem').count()).toBe(50)
      await page.getByRole('button', { name: 'Next page' }).click()
      await expect.poll(() => list.getByRole('listitem').count()).toBe(1)
      await page.getByPlaceholder('Search titles, content, or tags…').fill('离线镜像')
      await page.getByText('No matching memory.', { exact: true }).waitFor()
      await page.getByRole('switch', { name: 'Include archived' }).click()
      await list.getByRole('button', { name: /旧版部署流程/ }).click()
      await page.getByRole('switch', { name: 'Pause memory for this project' }).click()
      await expect.poll(() => memory.listPausedProjects('local')).toEqual(['a'.repeat(64)])
      await page.getByText('Paused projects', { exact: true }).click()
      await page.getByRole('button', { name: 'Resume memory' }).click()
      await expect.poll(() => memory.listPausedProjects('local')).toEqual([])
      // The archived record is not live, so the fresh-session preview excludes it.
      await page.getByRole('button', { name: 'Verify new-chat recall' }).click()
      await page.getByText('A new chat will not recall this memory (no lexical overlap or scope mismatch)').waitFor()
      await page.getByRole('tab', { name: 'Cross-project preference' }).click()
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect.poll(async () => (await memory.listAll('local')).find(record => record.id === archived.id)?.pinned).toBe(true)
    } catch (error: unknown) {
      await saveFailureShot(page, 'web-e2e-nq-memory-center')
      throw error
    }
  } finally {
    await browser.close()
  }
})
