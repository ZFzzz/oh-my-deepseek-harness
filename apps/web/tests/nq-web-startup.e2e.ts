/** Verify first-run startup and on-demand model configuration in the Nous·Quest Web profile. */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, launchWebScaffold, webSnapshotMode,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, openSettings, saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('./expected/nq-web-startup', import.meta.url))
const MODE = webSnapshotMode()

it.skipIf(MODE === 'record')('makes product instructions available to the active chat model', async (test) => {
  const replayDir = await mkdtemp(join(tmpdir(), 'nq-web-product-help-'))
  test.onTestFinished(() => rm(replayDir, { recursive: true, force: true }))
  const replayOverride = join(replayDir, 'override.json')
  const overlay = join(replayDir, 'without-title.yml')
  await writeFile(overlay, '- id: optional-session-title-all-prompts\n  disabled: true\n')
  const args = JSON.stringify({ name: 'nousquest-help' })
  const reply = 'Open Model management, then choose Add provider.'
  await writeFile(replayOverride, JSON.stringify([
    { kind: 'chunks', chunks: [
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 0, id: 'help', name: 'skill', argumentsDelta: args },
      { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'help', name: 'skill', arguments: args } },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ] },
    { kind: 'chunks', chunks: [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text: reply } },
      { type: 'finish', reason: { kind: 'stop' } },
    ] },
  ]))
  const scaffold = await launchWebScaffold({
    profile: { bundles: ['@deepseek-ai/dsh-nq-web'], packages: [], hmr: false },
    agentPresets: { default: 'nq-standard' },
    replayFixture: join(replayDir, 'override-only.jsonl'),
    replayOverride,
    extraOverlayPath: overlay,
  })
  test.onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  test.onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)

  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
  await composer.fill('/nousquest-help')
  await page.getByRole('listbox', { name: 'Trigger suggestions' })
    .getByRole('option', { name: /nousquest-help/ }).waitFor()

  const settled = scaffold.whenTurnSettled()
  await composer.fill('念启怎么添加模型供应商？')
  await composer.press('Enter')
  const session = scaffold.ctx.sessions.get(await settled)
  await page.getByText(reply, { exact: true }).waitFor()
  const events = session?.snapshotEvents() ?? []
  expect(events.some(event => event.type === 'user/message' && event.data.source.kind === 'skill-catalog'
    && event.data.source.entries.some(entry => entry.name === 'nousquest-help'))).toBe(true)
  const guide = events.flatMap(event => event.type === 'tool/result' && !event.data.message.isError
    ? event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []).join('\n')
  expect(guide).toContain('<skill_content name="nousquest-help">')
  expect(guide).toContain('「加载模型列表」')
})

it.skipIf(MODE === 'record')('loads the bundled diagram skill from the standard chat composer', async (test) => {
  const replayDir = await mkdtemp(join(tmpdir(), 'nq-web-diagram-skill-'))
  test.onTestFinished(() => rm(replayDir, { recursive: true, force: true }))
  const replayOverride = join(replayDir, 'override.json')
  const reply = 'Diagram instructions received.'
  await writeFile(replayOverride, JSON.stringify([{ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: reply } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] }]))
  const scaffold = await launchWebScaffold({
    profile: { bundles: ['@deepseek-ai/dsh-nq-web'], packages: [], hmr: false },
    agentPresets: { default: 'nq-standard' },
    replayFixture: join(replayDir, 'override-only.jsonl'),
    replayOverride,
  })
  test.onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  test.onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)

  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
  await composer.fill('/diagram-design')
  await page.getByRole('listbox', { name: 'Trigger suggestions' })
    .getByRole('option', { name: /diagram-design/ }).waitFor()

  const settled = scaffold.whenTurnSettled()
  await composer.fill('/diagram-design Draw an architecture diagram with the default style.')
  await composer.press('Enter')
  await page.getByText(reply, { exact: true }).waitFor()
  const session = scaffold.ctx.sessions.get(await settled)
  const instructions = session?.snapshotEvents().flatMap(event => event.type === 'user/message'
    && event.data.source.kind === 'skill-invocation' && event.data.source.name === 'diagram-design'
    ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []).join('\n')
  expect(instructions).toContain('<skill_content name="diagram-design">')
  expect(instructions).toContain('Do not look for or run a `diagram-design` terminal executable.')
})

it.skipIf(MODE === 'record')('opens the workspace without automatic onboarding and keeps model settings accessible', async (test) => {
  const scaffold = await launchWebScaffold({
    profile: { bundles: ['@deepseek-ai/dsh-nq-web'], packages: [], hmr: false },
    deepSeekMissingCredential: true,
    welcomeNoticePending: true,
  })
  test.onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  test.onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: ZH_BROWSER_LOCALE })
  await page.addInitScript(() => { Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' }) })
  test.onTestFailed(() => saveFailureShot(page, 'web-e2e-nq-web-startup'))

  const response = await page.goto(scaffold.authenticatedUrl)
  expect(response?.status()).toBe(200)
  await page.getByRole('button', { name: '设置', exact: true }).waitFor()
  expect(await page.getByRole('dialog').count()).toBe(0)
  await compareOrRefreshGolden(join(SNAPSHOT_DIR, 'workspace.expected.md'),
    await captureStableAria(page, 'body', scaffold.workspaceCwd), MODE)

  await openSettings(page, 'zh')
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  await settings.getByRole('button', { name: '模型', exact: true }).click()
  await settings.getByLabel('API 密钥', { exact: true }).waitFor()
  await assertFixtureInventory(SNAPSHOT_DIR, ['workspace.expected.md'])
})

it.skipIf(MODE === 'record')('renders sidebar primary actions with readable fills in both themes', async (test) => {
  const scaffold = await launchWebScaffold({ profile: { bundles: ['@deepseek-ai/dsh-nq-web'], packages: [], hmr: false } })
  test.onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  test.onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: ZH_BROWSER_LOCALE, colorScheme: 'dark' })
  test.onTestFailed(() => saveFailureShot(page, 'web-e2e-nq-web-primary-actions'))

  await page.goto(scaffold.authenticatedUrl)
  const taskPanel = page.getByRole('button', { name: '自动化任务', exact: true })
  const memoryPanel = page.getByRole('button', { name: '记忆中心', exact: true })
  await taskPanel.click()
  const createTask = page.getByRole('button', { name: '新建', exact: true })
  const taskMethods = page.getByRole('button', { name: '选择创建方式', exact: true })
  const colors = (button: typeof createTask) => button.evaluate((element) => {
    const { backgroundColor, color } = getComputedStyle(element)
    return { backgroundColor, color }
  })
  const dark = { backgroundColor: 'rgb(67, 69, 74)', color: 'rgb(249, 250, 251)' }
  expect(await colors(createTask)).toEqual(dark)
  expect(await colors(taskMethods)).toEqual(dark)
  await taskMethods.hover()
  expect(await colors(taskMethods)).toEqual({ ...dark, backgroundColor: 'rgb(97, 102, 107)' })

  await memoryPanel.click()
  const createMemory = page.getByRole('button', { name: '新建记忆', exact: true })
  expect(await colors(createMemory)).toEqual(dark)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(() => colors(createMemory)).toEqual({ backgroundColor: 'rgb(15, 17, 21)', color: 'rgb(255, 255, 255)' })
})
