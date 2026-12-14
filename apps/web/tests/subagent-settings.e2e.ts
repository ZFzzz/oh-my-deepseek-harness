/** Agent team settings persist through the assembled global panel. */
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Locator, type Page } from 'playwright'
import { expect, it } from 'vitest'
import {
  acknowledgeReloadConnectionLoss, assertFixtureInventory, captureStableAria, compareOrRefreshGolden,
  launchWebScaffold, watchConsole, webSnapshotMode,
} from './scaffold.ts'
import { REPO_ROOT, saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const EXPECTED_DIR = fileURLToPath(new URL('./expected/subagent-settings', import.meta.url))
const ROLE_NAME = '审查员 Reviewer：检查委派任务中的具体问题与验证证据'
const RESPONSIBILITIES = '检查取消、错误恢复和配置持久化，报告可以复现的问题、涉及文件与验证证据。'
  .repeat(12)
const MODEL_LABEL = 'DeepSeek · DeepSeek-V4-Flash-Vision-Exp'

/** Open the Agent teams page through the global navigation. */
async function openSubagentSettings(page: Page): Promise<Locator> {
  const entry = page.getByRole('navigation', { name: '全局面板', exact: true })
    .getByRole('button', { name: 'Agent 团队', exact: true })
  if (!await entry.isVisible()) await page.getByRole('button', { name: '打开侧边栏', exact: true }).click()
  await entry.click()
  const panel = page.locator('[data-agent-teams-settings]')
  await panel.getByRole('heading', { name: '团队角色', exact: true }).waitFor()
  return panel
}

/** Check horizontal containment after the actual controls scroll into view. */
async function expectNarrowFields(page: Page, panel: Locator): Promise<void> {
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  for (const label of ['角色名称', '职责提示词', '模型']) {
    const field = panel.getByLabel(label, { exact: true })
    await field.scrollIntoViewIfNeeded()
    const bounds = await field.boundingBox()
    if (bounds === null) throw new Error(`Subagent role field is hidden: ${label}`)
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
  }
}

it('persists team settings and edits and removes a template at phone width', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
  })
  try {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE,
      })
      const tripwire = watchConsole(page)
      const settingsDocument = () => readFile(join(scaffold.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml'), 'utf8')
      try {
        await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
        await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
        let panel = await openSubagentSettings(page)
        const capacity = panel.getByLabel('子智能体并行数量上限', { exact: true })
        const save = panel.getByRole('button', { name: '保存', exact: true })
        expect(await capacity.inputValue()).toBe('8')
        expect(await panel.getByText('暂未配置角色', { exact: true }).count()).toBe(1)
        expect(await save.isDisabled()).toBe(true)

        await capacity.fill('12')
        await panel.getByRole('button', { name: '添加角色', exact: true }).click()
        expect(await save.isDisabled()).toBe(true)
        await panel.getByLabel('角色名称', { exact: true }).fill(ROLE_NAME)
        await panel.getByLabel('职责提示词', { exact: true }).fill(RESPONSIBILITIES)
        const model = panel.getByLabel('模型', { exact: true })
        await expect.poll(() => model.locator('option').count()).toBeGreaterThan(1)
        expect(await model.locator('option').allTextContents()).toContain(MODEL_LABEL)
        await model.selectOption({ label: MODEL_LABEL })
        await panel.getByRole('button', { name: '添加团队', exact: true }).click()
        await panel.getByLabel('团队名称', { exact: true }).fill('交付团队')
        await panel.getByRole('checkbox', { name: ROLE_NAME, exact: true }).check()
        expect(await panel.getByRole('switch', { name: '允许 Agent 为子智能体选择模型', exact: true }).getAttribute('aria-checked')).toBe('false')
        await save.click()
        await expect.poll(() => save.isDisabled()).toBe(true)
        await expect.poll(settingsDocument).toContain('maxActiveSubagents: 12')
        expect(await settingsDocument()).toContain(ROLE_NAME)
        expect(await settingsDocument()).toContain('model: deepseek-v4-flash-vision-exp')
        expect(await settingsDocument()).toContain('交付团队')

        const warningsBeforeReload = tripwire.warnings.length
        await page.reload({ waitUntil: 'load' })
        panel = await openSubagentSettings(page)
        acknowledgeReloadConnectionLoss(tripwire, warningsBeforeReload)
        expect(await panel.getByLabel('子智能体并行数量上限', { exact: true }).inputValue()).toBe('12')
        expect(await panel.getByLabel('角色名称', { exact: true }).inputValue()).toBe(ROLE_NAME)
        expect(await panel.getByLabel('职责提示词', { exact: true }).inputValue()).toBe(RESPONSIBILITIES)
        expect(await panel.getByLabel('模型', { exact: true }).inputValue()).toBe('deepseek-official\0deepseek-v4-flash-vision-exp')
        expect(await panel.getByLabel('团队名称', { exact: true }).inputValue()).toBe('交付团队')
        expect(await panel.getByRole('checkbox', { name: ROLE_NAME, exact: true }).isChecked()).toBe(true)
        await compareOrRefreshGolden(join(EXPECTED_DIR, 'saved.expected.md'),
          await captureStableAria(page, '[data-agent-teams-settings]', scaffold.workspaceCwd), webSnapshotMode())

        await mkdir(join(REPO_ROOT, '.nq'), { recursive: true })
        const artifacts = await mkdtemp(join(REPO_ROOT, '.nq', 'subagent-settings-'))
        await page.screenshot({ path: join(artifacts, 'desktop.png') })
        await page.setViewportSize({ width: 390, height: 844 })
        await expect.poll(() => page.locator('[data-sidebar-column]')
          .evaluate(element => element.getBoundingClientRect().right)).toBeLessThanOrEqual(0)
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme })
          await expect.poll(() => page.locator('body').evaluate(element => element.hasAttribute('data-ds-dark-theme'))).toBe(colorScheme === 'dark')
          await expectNarrowFields(page, panel)
          await panel.getByLabel('角色名称', { exact: true }).scrollIntoViewIfNeeded()
          await page.screenshot({ path: join(artifacts, `phone-${colorScheme}.png`) })
          await panel.getByLabel('团队名称', { exact: true }).scrollIntoViewIfNeeded()
          await page.screenshot({ path: join(artifacts, `phone-team-${colorScheme}.png`) })
          await panel.getByRole('button', { name: '移除角色', exact: true }).focus()
          expect(await panel.getByRole('button', { name: '移除角色', exact: true })
            .evaluate(element => document.activeElement === element)).toBe(true)
        }

        await panel.getByLabel('团队名称', { exact: true }).fill('发布团队')
        await panel.getByRole('button', { name: '保存', exact: true }).click()
        await expect.poll(settingsDocument).toContain('发布团队')
        await panel.getByRole('button', { name: '删除团队', exact: true }).click()
        await panel.getByRole('button', { name: '移除角色', exact: true }).click()
        expect(await panel.getByLabel('角色名称', { exact: true }).count()).toBe(0)
        await panel.getByRole('button', { name: '保存', exact: true }).click()
        await expect.poll(() => panel.getByRole('button', { name: '保存', exact: true }).isDisabled()).toBe(true)
        await expect.poll(settingsDocument).not.toContain(ROLE_NAME)
        const warningsBeforeRemovalReload = tripwire.warnings.length
        await page.reload({ waitUntil: 'load' })
        panel = await openSubagentSettings(page)
        acknowledgeReloadConnectionLoss(tripwire, warningsBeforeRemovalReload)
        expect(await panel.getByText('暂未配置角色', { exact: true }).count()).toBe(1)
        expect(await panel.getByLabel('子智能体并行数量上限', { exact: true }).inputValue()).toBe('12')
        await compareOrRefreshGolden(join(EXPECTED_DIR, 'removed.expected.md'),
          await captureStableAria(page, '[data-agent-teams-settings]', scaffold.workspaceCwd), webSnapshotMode())
        await assertFixtureInventory(EXPECTED_DIR, ['saved.expected.md', 'removed.expected.md'])
        expect(tripwire.pageErrors).toEqual([])
        expect(tripwire.warnings).toEqual([])
      } catch (error) {
        await saveFailureShot(page, 'web-e2e-subagent-settings')
        throw error
      }
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})
