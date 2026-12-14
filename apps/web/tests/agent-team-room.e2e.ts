// Keyless assembled Team room coverage through real Host projections and Session subscriptions.
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createAssistantMessage, createToolResultMessage, createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden,
  launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, pinBrowserClock, pinHostClock, saveFailureShot } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('./expected/agent-team-room', import.meta.url))
const SHOT_DIR = fileURLToPath(new URL('../../../.artifacts/screenshots/agent-team-room', import.meta.url))
const MODE = webSnapshotMode()
const CHILD_ID = SessionId('team-room-reviewer')
const ROLE = 'Reviewer · Verify concurrency, restore behavior, and the complete user-visible result. '.repeat(3).trim()
const REVIEW_PROVIDER = 'team-room-approval-test'
const REVIEW_TOOL = 'team_review_dispatch'
const REVIEW_TITLE = 'Verify the release checklist'
const REVIEW_TASK = 'Check whether the release checklist has an owner.'

/** Models emit one review tool call and then settle locally without a network request. */
class ReviewAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []

  override async listModels(provider: string) {
    return [{ provider, id: 'fixture', name: 'Review fixture' }]
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (this.requests.length === 1) {
      const id = ToolCallId('room-review-dispatch')
      const args = JSON.stringify({ title: REVIEW_TITLE, plan: 'Inspect the checklist and identify its owner.', role: '审查', task: REVIEW_TASK })
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: REVIEW_TOOL, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: REVIEW_TOOL, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Open the sidebar room through the catalog footer of the fixed Subagents entry. */
async function openTeamRoomFromCatalog(page: Page): Promise<void> {
  await page.locator('[data-subagent-action] button[aria-haspopup="dialog"]').first().click()
  await page.getByRole('button', { name: 'Open team room', exact: true }).click()
}

/**
 * Open the sidebar room from the model menu, which stays the only room entry
 * while a blank Session hides the header actions band.
 */
async function openTeamRoomFromModelMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Team room', exact: true }).click()
}

async function waitForRoomVisible(page: Page): Promise<void> {
  await page.mouse.move(0, page.viewportSize()!.height - 1)
  await page.locator('[data-subagent-panel]').waitFor({ state: 'detached' })
  await expect.poll(() => page.locator('[data-team-room]').evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return rect.left >= 0 && rect.right <= window.innerWidth && element.scrollWidth <= element.clientWidth + 1
      && [[rect.left + 4, rect.top + 4], [rect.right - 4, rect.top + 4]]
        .every(([x, y]) => element.contains(document.elementFromPoint(x!, y!)))
  })).toBe(true)
}

describe('web e2e: team collaboration room', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let clock: ReturnType<typeof pinHostClock>
  let child: Awaited<ReturnType<WebScaffold['ctx']['agents']['create']>> | undefined

  beforeAll(async () => {
    clock = pinHostClock()
    scaffold = await launchWebScaffold()
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await pinBrowserClock(page)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const lead = scaffold.ctx.agents.list()[0]
    if (lead === undefined) throw new Error('Team room workspace has no lead Agent')
    lead.session.append('turn/start', { turn: 1 })
    lead.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Coordinate the review.' }] }), { surfaceOp: 'append' })
    lead.session.append('step/start', { turn: 1, step: 1 })
    lead.session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({ source: { provider: 'fixture', model: 'fixture' }, content: [{ type: 'text', text: 'Team ready.' }] }) }, { surfaceOp: 'append' })
    lead.session.append('step/end', { turn: 1, step: 1 })
    lead.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await scaffold.ctx.sessions.flush(lead.session)
    await page.getByText('Team ready.', { exact: true }).waitFor()
    await mkdir(SHOT_DIR, { recursive: true })
    await mkdir(SNAPSHOT_DIR, { recursive: true })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await child?.dispose()
    await scaffold?.close()
    clock?.mockRestore()
  })

  it('keeps the unified catalog entry available with no teammates or tasks', async () => {
    onTestFailed(() => saveFailureShot(page, 'team-room-empty'))
    expect(await page.getByRole('button', { name: 'Team room', exact: true }).count()).toBe(0)
    const lead = scaffold.ctx.agents.list()[0]!
    await scaffold.ctx.agentTeams.setEnabled(lead, true)
    await openTeamRoomFromCatalog(page)
    const room = page.locator('[data-team-room]')
    await room.getByText('1 members · 0 running', { exact: true }).waitFor()
    await room.getByText('No shared tasks yet. Create them through the conversation.', { exact: true }).waitFor()
    await compareOrRefreshGolden(join(SNAPSHOT_DIR, 'empty.expected.md'), await captureStableAria(page, '[data-team-room]', scaffold.workspaceCwd), MODE)
  })

  it('subscribes to real member exchanges, task ownership and tool settlement', async () => {
    onTestFailed(() => saveFailureShot(page, 'team-room-activity'))
    const lead = scaffold.ctx.agents.list().find(agent => agent.session.header.origin !== 'subagent')!
    child = await scaffold.ctx.agents.create({
      sessionId: CHILD_ID, agentOptions: lead.options,
      meta: { origin: 'subagent', parentSession: lead.id, delegationDepth: 1, cwd: scaffold.workspaceCwd },
      setup: (_ctx, agent) => {
        agent.session.append('subagent/descriptor', { version: 3, mode: 'continuable', provider: 'spawn', label: ROLE })
        agent.session.append('model/selection', { provider: 'fixture-gemini', model: 'gemini-reviewer' })
      },
    })
    lead.session.append('subagent/catalog', { version: 3, childId: CHILD_ID, childCreatedAt: Date.now(), mode: 'continuable', name: 'reviewer', label: ROLE })
    const task = await scaffold.ctx.agentTeams.createTask(lead, { subject: 'Review concurrency and replay', description: 'Check durable messages, tool outcomes, and checkpoint restoration.' })
    await scaffold.ctx.agentTeams.updateTask(lead, { taskId: task.id, expectedRevision: task.revision, action: 'reassign', owner: CHILD_ID })
    child.agent.session.append('turn/start', { turn: 1 })
    child.agent.session.append('user/message', createUserMessage({ source: { kind: 'agent-message', form: 'relay', senderSessionId: lead.id }, content: [{ type: 'text', text: 'Please verify cancellation and recovery.' }] }), { surfaceOp: 'append' })
    child.agent.session.append('step/start', { turn: 1, step: 1 })
    child.agent.session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({ source: { provider: 'fixture-gemini', model: 'gemini-reviewer' }, content: [{ type: 'reasoning', text: 'PRIVATE_REASONING_MUST_STAY_HIDDEN' }, { type: 'text', text: 'Checking the cancellation path now.' }] }) }, { surfaceOp: 'append' })
    const callId = ToolCallId('team-room-check')
    child.agent.session.append('tool/call', { turn: 1, step: 1, callId, name: 'bash', arguments: '{"command":"check"}' })
    await scaffold.ctx.sessions.flush(child.agent.session)
    await scaffold.ctx.sessions.flush(lead.session)
    const room = page.locator('[data-team-room]')
    await room.getByText(ROLE, { exact: true }).waitFor()
    await room.getByText('fixture-gemini / gemini-reviewer', { exact: true }).waitFor()
    await room.getByText('Lead → reviewer', { exact: true }).waitFor()
    await room.getByText('reviewer · Tool running', { exact: true }).waitFor()
    expect(await room.textContent()).not.toContain('PRIVATE_REASONING_MUST_STAY_HIDDEN')
    child.agent.session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'check passed' }], isError: false }) }, { surfaceOp: 'append' })
    child.agent.session.append('step/end', { turn: 1, step: 1 })
    child.agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    lead.session.append('user/message', createUserMessage({ source: { kind: 'agent-message', form: 'relay', senderSessionId: CHILD_ID }, content: [{ type: 'text', text: 'Cancellation and recovery checks passed.' }] }), { surfaceOp: 'append' })
    lead.session.append('user/message', createUserMessage({ source: { kind: 'subagent-settled', form: 'notice', senderSessionId: CHILD_ID, summary: 'reviewer finished' }, content: [{ type: 'text', text: 'Runtime reports that reviewer finished.' }] }), { surfaceOp: 'append' })
    await scaffold.ctx.sessions.flush(child.agent.session)
    await scaffold.ctx.sessions.flush(lead.session)
    await room.getByText('reviewer · Tool completed', { exact: true }).waitFor()
    await room.getByText('reviewer → Lead', { exact: true }).waitFor()
    await room.getByText('System notice · reviewer', { exact: true }).waitFor()
    await waitForRoomVisible(page)
    await compareOrRefreshGolden(join(SNAPSHOT_DIR, 'activity.expected.md'), await captureStableAria(page, '[data-team-room]', scaffold.workspaceCwd), MODE)
    await page.screenshot({ path: join(SHOT_DIR, 'desktop.png') })
  })

  it('keeps long roles and the timeline inside a 390px viewport in both themes', async () => {
    onTestFailed(() => saveFailureShot(page, 'team-room-mobile'))
    await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    const room = page.locator('[data-team-room]')
    for (const dark of [false, true]) {
      await page.evaluate((value) => { document.body.toggleAttribute('data-ds-dark-theme', value) }, dark)
      await room.waitFor({ state: 'visible' })
      await waitForRoomVisible(page)
      const variant = dark ? 'mobile-dark' : 'mobile-light'
      await compareOrRefreshGolden(join(SNAPSHOT_DIR, `${variant}.expected.md`), await captureStableAria(page, '[data-team-room]', scaffold.workspaceCwd), MODE)
      await page.screenshot({ path: join(SHOT_DIR, `${variant}.png`) })
    }
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  })

  it('applies a team saved from the main sidebar before the first model request', async () => {
    onTestFailed(() => saveFailureShot(page, 'team-room-apply'))
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('button', { name: 'Open sidebar', exact: true }).click()
    await page.getByRole('navigation', { name: 'Global panels' })
      .getByRole('button', { name: 'Agent teams', exact: true }).click()
    await page.getByRole('button', { name: 'Add development + review example', exact: true }).click()
    await page.getByLabel('Team name', { exact: true }).fill('Release review')
    const save = page.getByRole('button', { name: 'Save', exact: true })
    await save.click()
    await expect.poll(() => save.isDisabled()).toBe(true)
    await expect.poll(() => scaffold.ctx.agentTeams.listSavedTeams().map(team => team.name)).toContain('Release review')

    await page.getByRole('button', { name: 'New session', exact: true }).last().click()
    await page.getByRole('button', { name: /^Select model/u }).click()
    const teamSwitch = page.getByRole('switch', { name: 'Enable agent teamwork', exact: true })
    await teamSwitch.click()
    await expect.poll(() => teamSwitch.getAttribute('aria-checked')).toBe('true')
    await openTeamRoomFromModelMenu(page)
    const room = page.locator('[data-team-room]')
    await room.getByRole('combobox', { name: 'Choose a team' })
      .selectOption({ label: 'Release review' })
    await room.getByRole('button', { name: 'Apply team', exact: true }).click()
    await room.getByText('Team: Release review', { exact: true }).waitFor()
    expect(await room.getByText('Awaiting dispatch', { exact: true }).count()).toBe(2)
    await waitForRoomVisible(page)
    await compareOrRefreshGolden(join(SNAPSHOT_DIR, 'applied.expected.md'), await captureStableAria(page, '[data-team-room]', scaffold.workspaceCwd), MODE)
    await page.screenshot({ path: join(SHOT_DIR, 'applied.png') })
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
    await room.getByRole('button', { name: 'Edit teams', exact: true }).click()
    await page.getByRole('heading', { name: 'Agent teams', exact: true }).waitFor()
  })

  it('uses the approval card before starting a saved role and projects the dispatch into the room', async () => {
    onTestFailed(() => saveFailureShot(page, 'team-room-dispatch'))
    const adapter = new ReviewAdapter()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([REVIEW_PROVIDER], adapter), 'team room approval fixture')
    await page.getByRole('treeitem', { name: /^New session$/i }).click()
    await page.getByRole('button', { name: /^Select model/u }).click()
    await page.getByRole('menuitem', { name: /^Model/u }).click()
    await page.getByRole('menuitemradio', { name: 'Review fixture', exact: true }).click()
    const input = page.locator('[data-composer-input]').first()
    await input.fill('Submit the checklist review for approval before dispatching.')
    await input.press('Enter')

    const card = page.locator('[data-plan-review-key]')
    await card.getByRole('heading', { name: REVIEW_TITLE, exact: true }).waitFor({ timeout: 10_000 })
    const preview = page.locator('[data-plan-preview]')
    await preview.getByText(REVIEW_TASK, { exact: false }).waitFor({ timeout: 10_000 })
    expect(adapter.requests).toHaveLength(1)
    await openTeamRoomFromCatalog(page)
    const dispatch = page.getByRole('region', { name: 'Review and dispatch' })
    await dispatch.getByText('审查 · Awaiting your approval', { exact: true }).waitFor()
    await compareOrRefreshGolden(join(SNAPSHOT_DIR, 'review.expected.md'), await captureStableAria(page, '[data-plan-review-key]', scaffold.workspaceCwd), MODE)
    await page.screenshot({ path: join(SHOT_DIR, 'review.png') })
    await card.getByRole('button', { name: 'Approve', exact: true }).click()
    await dispatch.getByText(/审查 · Dispatched · /u).waitFor({ timeout: 10_000 })
    await expect.poll(() => adapter.requests.filter(request => request.messages.some(message => message.role === 'user'
      && message.content.some(block => block.type === 'text' && block.text.includes(REVIEW_TASK)))).length).toBe(1)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  })

  it.skipIf(MODE === 'record')('keeps the owner-local fixture inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['empty.expected.md', 'activity.expected.md', 'mobile-light.expected.md', 'mobile-dark.expected.md', 'applied.expected.md', 'review.expected.md'])
  })
})
