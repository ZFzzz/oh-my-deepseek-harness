/** Read the next request's recorded web declarations after using the shipped composer. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage } from './support.ts'

it.skipIf(webSnapshotMode() === 'record')('switches both web tools for the current chat and restores the button on reload', async (test) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-web-access-'))
  test.onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const replayOverride = join(dir, 'model.json')
  const extraOverlayPath = join(dir, 'test.yml')
  await writeFile(extraOverlayPath, '- id: optional-session-title-all-prompts\n  disabled: true\n')
  await writeFile(replayOverride, JSON.stringify(['offline response', 'online response'].map(text => ({
    kind: 'chunks', chunks: [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text } },
      { type: 'finish', reason: { kind: 'stop' } },
    ],
  }))))
  const searchKey = credentialRef('TEST_WEB_ACCESS_KEY')
  const scaffold = await launchWebScaffold({
    profile: { bundles: ['@deepseek-ai/dsh-nq-web'], packages: [], hmr: false },
    agentPresets: { default: 'nq-standard' },
    deepSeekWebApi: { apiKeyEnv: searchKey },
    replayFixture: join(dir, 'override-only.jsonl'), replayOverride, extraOverlayPath,
  })
  test.onTestFinished(() => scaffold.close())
  await scaffold.ctx.credentials.set(searchKey, 'fixture-key')
  const browser = await chromium.launch()
  test.onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const toggle = page.getByRole('button', { name: 'Web access for this chat' })
  const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
  await toggle.waitFor({ timeout: 12000 })
  expect(await toggle.getAttribute('aria-pressed')).toBe('true')
  await composer.fill('offline request')
  await toggle.click()
  await expect.poll(() => toggle.getAttribute('aria-pressed')).toBe('false')
  expect(await composer.innerText()).toBe('offline request')

  const send = async (reply: string) => {
    const settled = scaffold.whenTurnSettled()
    await composer.press('Enter')
    const session = scaffold.ctx.sessions.get(await settled)
    await page.getByText(reply, { exact: true }).waitFor()
    const header = session?.requestHeader()
    expect(header).toBeDefined()
    return header?.tools?.map(tool => tool.name) ?? []
  }
  const offline = await send('offline response')
  await page.reload()
  await toggle.waitFor()
  expect(await toggle.getAttribute('aria-pressed')).toBe('false')
  await toggle.click()
  await expect.poll(() => toggle.getAttribute('aria-pressed')).toBe('true')
  await composer.fill('online request')
  const online = await send('online response')
  const webTools = (names: string[]) => names.filter(name => name === 'web_fetch' || name === 'web_search').sort()
  expect({ offline: webTools(offline), online: webTools(online) }).toMatchInlineSnapshot(`
    {
      "offline": [],
      "online": [
        "web_fetch",
        "web_search",
      ],
    }
  `)
})
