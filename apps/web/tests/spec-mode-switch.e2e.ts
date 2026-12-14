/**
 * Spec mode through the shipped Web composition: the composer switch reports
 * the Session's logged mode, an explicit enable logs the mode, a reload
 * restores it from that log, and a sibling Session in the same project stays
 * off. Only the model is absent — the scaffold boots the same bundles the
 * product ships, over a project whose `.dsh/skills` tree carries one Spec Kit
 * skill and one ordinary skill.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const UI_WAIT = { timeout: 15_000 }
const PROJECT = 'spec-kit-project'

/** Write the git marker and the two skill trees the switch and an ordinary skill live in. */
async function seedProject(root: string): Promise<void> {
  await mkdir(join(root, '.git'), { recursive: true })
  for (const [name, description] of [
    ['speckit-specify', 'Create the feature spec from a request.'],
    ['plain-skill', 'An ordinary project skill.'],
  ] as const) {
    const dir = join(root, '.dsh/skills', name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n${name} body.\n`)
  }
}

/** The session that logged an active Spec mode, if any. */
function enabledSession(scaffold: WebScaffold): Session | undefined {
  return scaffold.ctx.sessions.list().find(session => session.snapshotEvents()
    .some(event => event.type === 'spec/mode' && event.data.active))
}

describe('web e2e: Spec mode switch', () => {
  let scaffold: WebScaffold | undefined
  let browser: Browser | undefined
  let page: Page | undefined

  afterEach(async () => {
    await page?.close().catch(() => undefined)
    await browser?.close().catch(() => undefined)
    page = undefined
    browser = undefined
    await scaffold?.close()
    scaffold = undefined
  })

  it('switches the Session, reports the project skill, and restores the mode after a reload', async () => {
    scaffold = await launchWebScaffold({ firstUse: true })
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    const tripwire = watchConsole(page)
    try {
      await page.goto(scaffold.authenticatedUrl)
      // A real Spec Kit project: its `speckit-*` tree is on the workspace disk. The
      // first-use page has no Workspace yet, so the connect step is also what
      // unlocks the composer.
      await seedProject(join(scaffold.workspaceCwd, PROJECT))
      await connectFreshWorkspace(page, scaffold.workspaceCwd, PROJECT)

      const offSwitch = page.getByRole('button', { name: 'Spec mode off, press to turn on', exact: true })
      await offSwitch.waitFor(UI_WAIT)
      expect(await offSwitch.getAttribute('aria-pressed')).toBe('false')

      // Enabling runs the real /spec command against this Host; the logged mode
      // comes back through the session projection.
      await offSwitch.click()
      const onSwitch = page.getByRole('button', { name: 'Spec mode on, press to turn off', exact: true })
      await onSwitch.waitFor(UI_WAIT)
      expect(await onSwitch.getAttribute('aria-pressed')).toBe('true')

      const enabled = enabledSession(scaffold)
      expect(enabled).toBeDefined()
      const events = enabled!.snapshotEvents()
      // The command result names the project's own skill, so detection read the
      // same catalog the switch now admits.
      expect(events.some(event => event.type === 'command/done'
        && (event.data.text ?? '').includes('speckit-specify'))).toBe(true)
      const live = scaffold.ctx.sessions.get(enabled!.id)!
      expect(scaffold.ctx.sessionProjections.snapshot(live).values.spec).toEqual({ active: true })

      // A second Session in the same project is still off: the mode is per Session.
      const cwd = enabled!.header.cwd
      if (cwd === undefined) throw new Error('Spec session must retain its project directory')
      const sibling = scaffold.ctx.sessions.create(SessionId('spec-mode-sibling'), {
        meta: { cwd, isSeeded: false },
      })
      expect(scaffold.ctx.sessionProjections.snapshot(sibling).values.spec).toEqual({ active: false })

      // Reload: the mode comes back from the Session log, not from client state.
      await page.reload()
      await page.getByRole('button', { name: 'Spec mode on, press to turn off', exact: true }).waitFor(UI_WAIT)
      expect(scaffold.ctx.sessions.get(enabled!.id)?.snapshotEvents()
        .filter(event => event.type === 'spec/mode'))
        .toEqual([expect.objectContaining({ data: { active: true } })])

      expect(tripwire.pageErrors).toEqual([])
    } catch (error) {
      await saveFailureShot(page, 'web-e2e-spec-mode-switch').catch(() => undefined)
      throw error
    }
  })
})
