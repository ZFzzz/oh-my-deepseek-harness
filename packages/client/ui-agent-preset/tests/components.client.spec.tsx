// @vitest-environment jsdom
/**
 * The two conversation-adjacent surfaces: the new-session chip naming the
 * next session's preset, and the session header's read-only label. The split
 * is the host's rule — a session's history is produced under its preset's
 * tools, so the choice is only ever offered before one starts.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionRetainInfo } from '@deepseek-ai/dsh-api-session-controller/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { AgentPresetInputControl } from '../src/client/AgentPresetInputControl.tsx'
import type { AgentPresetInputControlProps } from '../src/client/AgentPresetInputControl.tsx'
import { AgentPresetLabel } from '../src/client/AgentPresetLabel.tsx'
import type { AgentPresetLabelProps } from '../src/client/AgentPresetLabel.tsx'
import { AgentPresetSeat } from '../src/client/AgentPresetSeat.tsx'
import type { AgentPresetSeatProps } from '../src/client/AgentPresetSeat.tsx'
import type { AgentPresetSettingsState } from '../src/client/settings-store.ts'
import type { AgentPresetSeatState } from '../src/client/seat-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const ROSTER_READY: AgentPresetSettingsState = {
  status: 'ready',
  error: null,
  options: [{ id: 'standard' }, { id: 'mine' }],
}

const SEAT_READY: AgentPresetSeatState = {
  current: 'standard',
  options: [
    { id: 'standard' },
    { id: 'mine' },
  ],
  busy: false,
  error: null,
  introduce: false,
}

const useSessionRetainInfo = <Selected,>(selector: (value: undefined) => Selected): Selected => selector(undefined)

/** The runtime's own `{name}` substitution, so a test reads the shown text. */
function translate(key: keyof typeof en, params?: Record<string, unknown>): string {
  const template = en[key]
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
}

function renderSeat(
  state: Partial<AgentPresetSeatState> = {},
  select: () => Promise<string | undefined> = () => Promise.resolve(undefined),
  session?: { id: string; retainInfo: SessionRetainInfo | undefined },
  enabled = true,
) {
  const store = createSnapshotStore<AgentPresetSeatState>({ ...SEAT_READY, ...state })
  const developerTools = createSnapshotStore(enabled)
  const actions = {
    load: vi.fn(() => Promise.resolve()), select: vi.fn(select), introduced: vi.fn(),
    dismissRefusal: vi.fn((error: AgentPresetSeatState['error']) => {
      if (store.getSnapshot().error === error && error !== null && typeof error === 'object') {
        store.set({ ...store.getSnapshot(), error: error.reason })
      }
    }),
  }
  const props = {
    ...actions,
    sessionId: session === undefined ? undefined : SessionId(session.id),
    useDeveloperTools: bindSnapshotSelector(developerTools),
    useAgentPresetSeat: bindSnapshotSelector(store),
    useSessionRetainInfo: session === undefined
      ? useSessionRetainInfo
      : <Selected,>(selector: (value: SessionRetainInfo | undefined) => Selected) => selector(session.retainInfo),
    t: translate,
  } as AgentPresetSeatProps
  render(<AgentPresetSeat {...props} />)
  return { ...actions, developerTools, store }
}

function renderLabel(
  summary: { blank: boolean; projectionValues?: { agentPreset?: string | null } } | undefined,
  roster: Partial<AgentPresetSettingsState> = {},
  enabled = true,
) {
  // The chip and the label read the same roster, metadata included.
  const store = createSnapshotStore<AgentPresetSettingsState>({
    ...ROSTER_READY, options: SEAT_READY.options, ...roster,
  })
  const developerTools = createSnapshotStore(enabled)
  const sessions = createSnapshotStore({ byId: summary === undefined ? {} : { s1: summary } })
  const load = vi.fn(() => Promise.resolve())
  const view = render(<AgentPresetLabel {...({
    load,
    sessionId: 's1',
    useSessions: bindSnapshotSelector(sessions),
    useAgentPresets: bindSnapshotSelector(store),
    useDeveloperTools: bindSnapshotSelector(developerTools),
    t: (key: keyof typeof en) => en[key],
  } as unknown as AgentPresetLabelProps)} />)
  return { load, view, developerTools }
}

describe('the new-session chip', () => {
  it.each([false, true])('offers Standard, Creator and custom presets with Developer tools %s', (enabled) => {
    const actions = renderSeat({ options: [
      { id: 'standard' }, { id: 'ptc' }, { id: 'minimal' }, { id: 'deep-ptc', name: 'Deep PTC' }, { id: 'cordis' }, { id: 'mine' },
    ] }, undefined, undefined, enabled)

    fireEvent.click(screen.getByRole('button'))
    expect(screen.getAllByRole('menuitem')).toHaveLength(enabled ? 6 : 3)
    expect(screen.getByRole('menuitem', { name: /^Standard mode/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /^mine/ })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /^PTC mode/ }) !== null).toBe(enabled)
    expect(screen.queryByRole('menuitem', { name: /^Minimal mode/ }) !== null).toBe(enabled)
    expect(screen.queryByRole('menuitem', { name: /^Deep PTC/ }) !== null).toBe(enabled)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Creator mode/ }))
    expect(actions.select).toHaveBeenCalledWith('cordis')
  })

  it('keeps a named custom preset that overrides a development preset id', () => {
    renderSeat({ options: [{ id: 'ptc', name: 'My workflow' }] }, undefined, undefined, false)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('menuitem', { name: /^My workflow/ })).toBeTruthy()
  })

  it('keeps the current mode visible without opening a picker when all options are hidden', () => {
    const actions = renderSeat({ current: 'minimal', options: [{ id: 'ptc' }, { id: 'minimal' }] }, undefined, undefined, false)
    const trigger = screen.getByRole<HTMLButtonElement>('button', { name: en.presetMinimalName })
    expect(trigger.disabled).toBe(true)
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(actions.select).not.toHaveBeenCalled()
  })

  it('closes a picker when its last visible option disappears and keeps it closed when options return', () => {
    const options = [{ id: 'minimal' }, { id: 'mine' }]
    const actions = renderSeat({ current: 'minimal', options }, undefined, undefined, false)
    const trigger = screen.getByRole<HTMLButtonElement>('button', { name: en.presetMinimalName })
    fireEvent.click(trigger)
    expect(screen.getByRole('menuitem', { name: /^mine/ })).toBeTruthy()
    act(() => { actions.store.set({ ...actions.store.getSnapshot(), options: [{ id: 'ptc' }, { id: 'minimal' }] }) })
    expect(trigger.disabled).toBe(true)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => { actions.store.set({ ...actions.store.getSnapshot(), options }) })
    expect(trigger.disabled).toBe(false)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(actions.select).not.toHaveBeenCalled()
  })

  it('renders only for a Session retained by the main view', () => {
    renderSeat({}, undefined, {
      id: 's1', retainInfo: { referenceCount: 1, retainedBy: { mainView: 1 } },
    })
    expect(screen.getByRole('button')).toBeTruthy()
    cleanup()

    renderSeat({}, undefined, { id: 's1', retainInfo: undefined })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('reads the roster once and shows the staged preset by name', async () => {
    const actions = renderSeat()

    await waitFor(() => { expect(actions.load).toHaveBeenCalledTimes(1) })
    expect(screen.getByRole('button').textContent).toContain(en.presetStandardName)
    expect(screen.getByRole('button').getAttribute('title')).toBe(en.seatHint)
  })

  it('offers each preset with what it is for', () => {
    renderSeat()

    fireEvent.click(screen.getByRole('button'))

    // The id alone never said what a preset does; the description is the
    // whole reason a preset can publish metadata at all.
    expect(screen.getByText(en.presetStandardDescription)).toBeTruthy()
    // A preset that published none still reads as a row, with its id standing
    // in for the name.
    expect(screen.getByText(en.noDescription)).toBeTruthy()
    expect(screen.getByText('mine')).toBeTruthy()
  })

  it('closes the picker immediately when developer tools turn off without changing the staged preset', () => {
    const actions = renderSeat()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText(en.presetStandardDescription)).toBeTruthy()
    act(() => { actions.developerTools.set(false) })
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(en.presetStandardDescription)).toBeNull()
    expect(actions.select).not.toHaveBeenCalled()
    act(() => { actions.developerTools.set(true) })
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button').textContent).toContain(en.presetStandardName)
  })

  it('falls back to the id when the staged preset published no name', () => {
    renderSeat({ current: 'mine' })

    expect(screen.getByRole('button').textContent).toContain('mine')
  })

  it('shows the staged id until a stale roster contains it', () => {
    renderSeat({ current: 'arriving' })

    expect(screen.getByRole('button').textContent).toContain('arriving')
  })

  it('stages the picked preset and closes the menu', () => {
    const actions = renderSeat()
    fireEvent.click(screen.getByRole('button'))

    fireEvent.click(screen.getByText('mine'))

    expect(actions.select).toHaveBeenCalledWith('mine')
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })

  it('disables the trigger while a switch is in flight', () => {
    renderSeat({ busy: true })

    expect(screen.getByRole('button')).toHaveProperty('disabled', true)
  })

  it('shows a refused switch on the trigger', () => {
    renderSeat({ error: 'session has already started' })

    expect(screen.getByRole('button').getAttribute('title')).toBe('session has already started')
  })

  it('renders nothing before the roster arrives or when there is none', () => {
    const empty = renderSeat({ options: [] })
    expect(empty).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()

    renderSeat({ current: '' })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('always hides the hero chip whenever nq-standard is deployed (even when coding view is on)', () => {
    const nqRoster = [
      { id: 'nq-standard', name: 'nousquest 标准' },
      { id: 'nq-chrome', name: 'nousquest Chrome' },
      { id: 'unrestricted', name: '无限制模式' },
      { id: 'redteam', name: '红队模式' },
    ]
    const actions = renderSeat({ current: 'nq-standard', options: nqRoster }, undefined, undefined, false)
    expect(screen.queryByRole('button')).toBeNull()

    act(() => { actions.developerTools.set(true) })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('never lists nq-chrome in the hero chip menu even outside nq-standard deployments', () => {
    renderSeat({
      current: 'mine',
      options: [
        { id: 'nq-chrome', name: 'nousquest Chrome' },
        { id: 'mine', name: 'My preset' },
        { id: 'other', name: 'Other preset' },
      ],
    }, undefined, undefined, true)
    fireEvent.click(screen.getByRole('button'))
    const items = screen.getAllByRole('menuitem').map(item => item.textContent)
    expect(items.some(text => text?.includes('Chrome'))).toBe(false)
    expect(items).toHaveLength(2)
  })

  it('closes on an outside dismissal', () => {
    renderSeat()
    fireEvent.click(screen.getByRole('button'))

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })
})

describe('a refused switch', () => {
  it('announces delayed and repeated refusals even without a composed preset or Coding Tools', () => {
    // The banner's own timer has to be a fake one from the start, or the
    // lifetime assertion below would wait out its real nine seconds.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const reason = 'failed to import loader entry live-on-mac (@deepseek-ai/dsh-also-gone)'
      const actions = renderSeat({ current: '' }, undefined, undefined, false)
      const refusal = { preset: { id: 'cordis' }, reason }
      act(() => { actions.store.set({ ...actions.store.getSnapshot(), error: refusal }) })

      // The host refuses a mount discovery reported healthy, so this banner is
      // the only place the cause appears — the chip has already reverted and
      // the settings row shows the preset as fine.
      const banner = screen.getByRole('alert')
      expect(banner.textContent).toContain(reason)
      expect(banner.textContent).toContain(en.presetCordisName)
      expect(screen.queryByRole('button')).toBeNull()

      act(() => { vi.advanceTimersByTime(7000) })
      act(() => { actions.store.set({ ...actions.store.getSnapshot(), error: { ...refusal } }) })
      act(() => { vi.advanceTimersByTime(2001) })
      expect(screen.getByRole('alert').textContent).toContain(reason)

      // Transient by design: it holds long enough to read a cause that names
      // packages, then leaves rather than sitting over the screen.
      act(() => { vi.advanceTimersByTime(9001) })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(actions.dismissRefusal).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says nothing when the switch lands', async () => {
    const actions = renderSeat()

    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByRole('menuitem', { name: /mine/ }))

    await waitFor(() => { expect(actions.select).toHaveBeenCalledWith('mine') })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the chip introduce cue', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  /** Character spans carry inline animation delays; nothing else does. */
  function delayedChars(): HTMLElement[] {
    return Array.from(screen.getByRole('button').querySelectorAll<HTMLElement>('[style]'))
  }

  it('reveals a long Latin name inside the shared window, then acknowledges', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
    vi.useFakeTimers()
    const actions = renderSeat({
      current: 'creator',
      options: [{ id: 'creator', name: 'CreatorMode' }],
      introduce: true,
    })

    // Eleven characters split the 200ms window into 20ms steps, where the
    // fixed 40ms tick would have doubled the run for a Latin name.
    const chars = delayedChars()
    expect(chars.map(span => span.textContent).join('')).toBe('CreatorMode')
    expect(chars[0]!.style.animationDelay).toBe('150ms')
    expect(chars[1]!.style.animationDelay).toBe('170ms')
    expect(chars[10]!.style.animationDelay).toBe('350ms')

    // 150 delay + 200 window + 400 fade: acknowledged only once the last
    // character has settled, and the label is plain text again after.
    act(() => { vi.advanceTimersByTime(749) })
    expect(actions.introduced).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(actions.introduced).toHaveBeenCalledTimes(1)
    expect(delayedChars()).toHaveLength(0)
  })

  it('keeps the per-tick cap for a short CJK name', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
    vi.useFakeTimers()
    renderSeat({
      current: 'creator',
      options: [{ id: 'creator', name: '创造模式' }],
      introduce: true,
    })

    // Four characters fit under the window, so the 40ms tick applies as-is.
    const chars = delayedChars()
    expect(chars).toHaveLength(4)
    expect(chars[1]!.style.animationDelay).toBe('190ms')
    expect(chars[3]!.style.animationDelay).toBe('270ms')
  })

  it('starts a one-character name with no stagger at all', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
    vi.useFakeTimers()
    const actions = renderSeat({
      current: 'creator',
      options: [{ id: 'creator', name: 'C' }],
      introduce: true,
    })

    expect(delayedChars()[0]!.style.animationDelay).toBe('150ms')
    act(() => { vi.advanceTimersByTime(550) })
    expect(actions.introduced).toHaveBeenCalledTimes(1)
  })

  it('skips the run under reduced motion and acknowledges at once', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    const actions = renderSeat({ introduce: true })

    expect(actions.introduced).toHaveBeenCalledTimes(1)
    expect(delayedChars()).toHaveLength(0)
  })

  it('acknowledges an empty staged name without arming a run', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
    const actions = renderSeat({
      current: 'creator',
      options: [{ id: 'creator', name: '' }],
      introduce: true,
    })

    expect(actions.introduced).toHaveBeenCalledTimes(1)
    expect(delayedChars()).toHaveLength(0)
  })
})

describe('the session-header label', () => {
  it('names the preset the session runs, and never offers a switch', async () => {
    const { load } = renderLabel({
      blank: false,
      projectionValues: { agentPreset: 'standard' },
    })

    await waitFor(() => { expect(load).toHaveBeenCalledTimes(1) })
    // A control here would promise a switch the host refuses outright.
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByTitle(en.presetStandardDescription).textContent).toBe(en.presetStandardName)
  })

  it('falls back to the id, and to the generic hint, when metadata is absent', () => {
    renderLabel({ blank: true, projectionValues: { agentPreset: 'mine' } })

    expect(screen.getByTitle(en.headerHint).textContent).toBe('mine')
  })

  it('shows the id until the roster resolves it', () => {
    renderLabel({
      blank: false,
      projectionValues: { agentPreset: 'standard' },
    }, { options: [] })

    // The session's own summary is the authority on which preset it runs; the
    // roster only supplies the display name, and its arrival is a later frame.
    expect(screen.getByTitle(en.headerHint).textContent).toBe('standard')
  })

  it('always hides nq-standard and nq-chrome header badges while keeping special presets visible', async () => {
    const hidden = renderLabel(
      { blank: false, projectionValues: { agentPreset: 'nq-standard' } },
      { options: [{ id: 'nq-standard', name: 'nousquest 标准' }] },
      true,
    )
    expect(hidden.view.container.firstChild).toBeNull()
    await act(async () => { await Promise.resolve() })
    expect(hidden.load).not.toHaveBeenCalled()
    cleanup()

    const hiddenChrome = renderLabel(
      { blank: false, projectionValues: { agentPreset: 'nq-chrome' } },
      { options: [{ id: 'nq-chrome', name: 'nousquest Chrome' }] },
      true,
    )
    expect(hiddenChrome.view.container.firstChild).toBeNull()
    cleanup()

    renderLabel(
      { blank: false, projectionValues: { agentPreset: 'unrestricted' } },
      { options: [{ id: 'unrestricted', name: '无限制模式' }] },
      true,
    )
    expect(screen.getByTitle(en.headerHint).textContent).toBe('无限制模式')
  })

  it('renders nothing, and reads no roster, when the session records no preset', async () => {
    const absent = renderLabel({ blank: true })
    expect(absent.view.container.firstChild).toBeNull()
    cleanup()

    // A session the list has not caught up to is the same answer: a deployment
    // that composes no presets must not pay for a roster read per header.
    const unknown = renderLabel(undefined)
    expect(unknown.view.container.firstChild).toBeNull()
    await act(async () => { await Promise.resolve() })
    expect(absent.load).not.toHaveBeenCalled()
    expect(unknown.load).not.toHaveBeenCalled()
  })
})

describe('the composer special-mode control', () => {
  function renderInputMode(
    seatOverrides: Partial<AgentPresetSeatState> = {},
    session: { blank: boolean; projectionValues?: Record<string, unknown> } = { blank: true, projectionValues: { agentPreset: 'nq-standard' } },
  ) {
    const sessionId = SessionId('demo-session')
    const store = createSnapshotStore<AgentPresetSeatState>({
      current: 'nq-standard',
      options: [
        { id: 'nq-standard', name: 'nousquest 标准', description: '默认标准模式' },
        { id: 'nq-chrome', name: 'nousquest Chrome' },
        { id: 'unrestricted', name: '无限制模式', description: '解除限制' },
        { id: 'redteam', name: '红队模式', description: '授权安全演练' },
      ],
      busy: false,
      error: null,
      introduce: false,
      ...seatOverrides,
    })
    const sessions = createSnapshotStore({
      byId: { [sessionId]: { id: sessionId, ...session } },
    })
    const load = vi.fn(async () => {})
    const select = vi.fn(async () => undefined)
    const props = {
      sessionId,
      useSessions: bindSnapshotSelector(sessions),
      useAgentPresetSeat: bindSnapshotSelector(store),
      load,
      select,
      t: (key: keyof typeof en) => en[key],
    } as unknown as AgentPresetInputControlProps
    const view = render(<AgentPresetInputControl {...props} />)
    return { view, load, select, store, sessions }
  }

  it('renders nothing when neither unrestricted nor redteam is present in the roster', () => {
    const { view } = renderInputMode({
      options: [
        { id: 'nq-standard', name: 'nousquest 标准' },
        { id: 'nq-chrome', name: 'nousquest Chrome' },
      ],
    })
    expect(view.container.firstChild).toBeNull()
  })

  it('switches between Standard and Unlimited on a blank session while hiding Chrome and Red-team', async () => {
    const { select } = renderInputMode()
    const trigger = screen.getByRole('button')
    expect(trigger.textContent).toContain(en.inputModeStandard)
    expect((trigger as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(trigger)
    const items = screen.getAllByRole('menuitem')
    expect(items).toHaveLength(2)
    expect(items.some(item => item.textContent?.includes('Chrome'))).toBe(false)
    expect(items.some(item => item.textContent?.includes(en.redteamTitle))).toBe(false)

    fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(en.unlimitedTitle) }))
    await waitFor(() => { expect(select).toHaveBeenCalledWith('unrestricted') })
  })

  it('locks the selector once the session has started while showing the active special mode', () => {
    renderInputMode(
      { current: 'redteam' },
      { blank: false, projectionValues: { agentPreset: 'redteam' } },
    )
    const trigger = screen.getByRole('button') as HTMLButtonElement
    expect(trigger.disabled).toBe(true)
    expect(trigger.textContent).toContain(en.redteamTitle)
  })
})
