/** Request-log controls and responsive layout over recorded conversation events. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { ProviderRequestId } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, parseSeedFixture,
  renderSeedFixture, seedSession, selectedSessionFixture, watchConsole, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const OVERLAY = fileURLToPath(new URL('./request-log.overlay.yml', import.meta.url))
const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/turn-tail-actions/session.v3.jsonl', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/request-log/dialog.expected.md', import.meta.url))

it('keeps Close visible and restores focus from the session and failure entry points', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: OVERLAY })
  onTestFinished(() => scaffold.close())
  const { headerLine, events } = parseSeedFixture(await readFile(await selectedSessionFixture(FIXTURE), 'utf8'))
  const ended = events.at(-1)
  if (ended?.type !== 'turn/end') throw new Error('request log fixture requires a completed turn')
  const failedTurn: SessionEvent<'turn/end'> = {
    ...ended,
    data: { ...ended.data, reason: { kind: 'error', error: {
      code: 'IMAGE_URL_REJECTED', status: 400, requestId: ProviderRequestId('diagnostic-request-400'),
      message: 'The provider rejected the image.',
    } } },
  }
  const responseIndex = events.findLastIndex(event => event.type === 'assistant/message' && event.data.turn === ended.data.turn)
  const response = events[responseIndex]
  if (response?.type !== 'assistant/message') throw new Error('request log fixture requires an assistant response')
  const rejected: SessionEvent<'assistant/attempt'> = {
    type: 'assistant/attempt', seq: response.seq, time: response.time, data: {
      turn: response.data.turn, step: response.data.step, stream: [
        { type: 'chunk', time: response.time, chunk: { type: 'finish', reason: { kind: 'error', failure: {
          code: 'INVALID_TOOL_STREAM', message: 'Private provider body',
          toolArgumentDiagnostics: { transport: 'streaming', finishReason: 'tool_calls', outputLimit: 4096, fragments: 2, characters: 54 },
        } } } },
      ],
    },
  }
  const seededEvents = [...events.slice(0, responseIndex), rejected, ...events.slice(responseIndex, -1), failedTurn]
  await seedSession(scaffold, renderSeedFixture(headerLine, seededEvents), 'request-log-test')

  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser, 824)
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()

  const compact = page.getByRole('button', { name: 'Compact context', exact: true })
  await compact.waitFor()
  expect(await compact.textContent()).toBe('')
  expect(await compact.locator('[data-icon*="compact-outline"]').count()).toBe(1)

  const requestLog = page.getByRole('button', { name: 'Request log', exact: true })
  await requestLog.click()
  const dialog = page.getByRole('dialog', { name: 'Request log', exact: true })
  const close = dialog.getByRole('button', { name: 'Close', exact: true })
  const search = dialog.getByRole('textbox', { name: /^Search dates/ })
  await search.fill('diagnostic-request-400')
  await dialog.getByRole('checkbox', { name: 'Failures only' }).check()
  const row = dialog.getByRole('listitem').filter({ has: page.getByText('HTTP 400', { exact: true }) })
  await row.getByText('Diagnostics', { exact: true }).click()
  await row.getByText('Upstream request ID diagnostic-request-400', { exact: true }).waitFor()
  await search.fill('tool_calls')
  const rejectedRow = dialog.getByRole('listitem').filter({ has: page.getByText('INVALID_TOOL_STREAM', { exact: true }) })
  await rejectedRow.getByText('Diagnostics', { exact: true }).click()
  await rejectedRow.getByText('Transport: streaming', { exact: true }).waitFor()
  await rejectedRow.getByText('Upstream finish reason: tool_calls', { exact: true }).waitFor()
  await rejectedRow.getByText('Requested output limit: 4096 tokens', { exact: true }).waitFor()
  await rejectedRow.getByText('Tool arguments: 2 segments, 54 characters', { exact: true }).waitFor()
  expect(await dialog.getByText('Private provider body', { exact: true }).count()).toBe(0)
  await compareOrRefreshGolden(EXPECTED, await captureStableAria(page, '[role="dialog"][aria-label="Request log"]',
    scaffold.workspaceCwd, { replacements: [[await rejectedRow.locator('time').innerText(), '{{event time}}']] }), webSnapshotMode())

  await page.setViewportSize({ width: 390, height: 680 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', '') })
  await search.fill('')
  await dialog.getByRole('checkbox', { name: 'Failures only' }).uncheck()
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await close.click()
  await dialog.waitFor({ state: 'hidden' })
  expect(await requestLog.evaluate(element => document.activeElement === element)).toBe(true)

  const turnLog = page.getByRole('button', { name: 'View turn log', exact: true })
  await turnLog.click()
  await dialog.getByRole('button', { name: 'View all turns', exact: true }).waitFor()
  const closeTop = await close.evaluate(element => element.getBoundingClientRect().top)
  const scrolled = await dialog.getByRole('list').last().evaluate((element) => {
    const scroller = element.parentElement
    if (scroller === null) return 0
    scroller.scrollTop = scroller.scrollHeight
    return scroller.scrollTop
  })
  expect(scrolled).toBeGreaterThan(0)
  expect(await close.evaluate(element => element.getBoundingClientRect().top)).toBeCloseTo(closeTop, 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  expect(await turnLog.evaluate(element => document.activeElement === element)).toBe(true)
  expect(tripwire.pageErrors).toEqual([])
})
