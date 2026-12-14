// @vitest-environment jsdom
/**
 * Unified composer Mode selector (Plan A) + localized `/spec` & `/grill` command rows.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SpecProjection } from '@deepseek-ai/dsh-spec-mode/client'
import type { CommandNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SpecCommandRow } from '../src/client/SpecCommandRow.tsx'
import { SpecModeSwitch, type SpecModeSwitchProps } from '../src/client/SpecModeControl.tsx'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t: SpecModeSwitchProps['t'] = makeTranslate(zh, commonZh)
const tEn: SpecModeSwitchProps['t'] = makeTranslate(en, commonZh)

interface ProjectionsState {
  spec: SpecProjection | undefined
  agentTeam?: { enabled: boolean } | undefined
  plan?: { active: boolean; pending: boolean } | undefined
  modelSelection?: { lastUsed: { provider: string; model: string } | null } | undefined
}

function setup(
  projections: ProjectionsState,
  options: {
    dispatch?: (line: string) => Promise<string | null>
    selectTeamMode?: (enabled: boolean) => Promise<string | null>
    openRoom?: () => void
  } = {},
) {
  const dispatch = options.dispatch ?? vi.fn((_line: string) => Promise.resolve<string | null>(null))
  const store = createSnapshotStore<ProjectionsState>(projections)
  const useProjection = (key: string, selector?: (v: unknown) => unknown) =>
    bindSnapshotSelector(store)(s => {
      const value = s[key as keyof ProjectionsState]
      return (selector ?? (v => v))(value)
    })
  const props = {
    sessionId: 's-1',
    useProjection,
    dispatch,
    selectTeamMode: options.selectTeamMode,
    openRoom: options.openRoom,
    t,
  } as unknown as SpecModeSwitchProps
  const view = render(<SpecModeSwitch {...props} />)
  return { store, dispatch, view }
}

const specState = (
  active: boolean,
  grillActive = false,
  ponytail?: { active: boolean; level?: 'lite' | 'full' | 'ultra' },
): SpecProjection => ({
  active,
  grillActive,
  consensus: null,
  consensusConfirmed: false,
  proposalId: null,
  ...(ponytail?.active ? { ponytailActive: true, ponytailLevel: ponytail.level ?? 'full' } : {}),
})

describe('Unified SpecModeSwitch (Plan A)', () => {
  it('renders nothing while the host composes no spec projection', () => {
    const absent = setup({ spec: undefined })
    expect(absent.view.container.innerHTML).toBe('')
  })

  it('shows Standard by default and switches cleanly between mutually exclusive modes', async () => {
    const dispatch = vi.fn((_line: string) => Promise.resolve<string | null>(null))
    const { store } = setup({ spec: specState(false, false) }, { dispatch })
    const trigger = screen.getByRole('button', { name: '工作模式：常规' })
    expect(trigger.textContent).toContain('常规')

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /规格研发/ }))
    await waitFor(() => { expect(dispatch).toHaveBeenLastCalledWith('/spec on') })

    store.set({ spec: specState(true, false) })
    const specTrigger = await screen.findByRole('button', { name: '工作模式：规格研发' })
    fireEvent.click(specTrigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /先问清再做/ }))
    await waitFor(() => {
      expect(dispatch).toHaveBeenNthCalledWith(2, '/spec off')
      expect(dispatch).toHaveBeenNthCalledWith(3, '/grill on')
    })
  })

  it('supports composable multi-agent team toggle and opens collaboration room', async () => {
    const selectTeamMode = vi.fn((_enabled: boolean) => Promise.resolve<string | null>(null))
    const openRoom = vi.fn()
    const { store } = setup(
      {
        spec: specState(false, false),
        agentTeam: { enabled: false },
        modelSelection: { lastUsed: null },
      },
      { selectTeamMode, openRoom },
    )
    fireEvent.click(screen.getByRole('button', { name: '工作模式：常规' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /多 Agent 团队协作/ }))
    await waitFor(() => { expect(selectTeamMode).toHaveBeenCalledWith(true) })

    store.set({
      spec: specState(true, false),
      agentTeam: { enabled: true },
      modelSelection: { lastUsed: null },
    })
    const activeTrigger = await screen.findByRole('button', { name: '工作模式：规格研发 · 团队' })
    fireEvent.click(activeTrigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '打开协作室' }))
    expect(openRoom).toHaveBeenCalledOnce()
  })

  it('supports composable Ponytail toggle alongside Spec without clearing it', async () => {
    const dispatch = vi.fn((_line: string) => Promise.resolve<string | null>(null))
    const { store } = setup({ spec: specState(true, false) }, { dispatch })
    fireEvent.click(screen.getByRole('button', { name: '工作模式：规格研发' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /极简代码 \(Ponytail\)/ }))
    await waitFor(() => { expect(dispatch).toHaveBeenCalledWith('/ponytail on') })
    expect(dispatch).toHaveBeenCalledTimes(1)

    store.set({ spec: specState(true, false, { active: true, level: 'full' }) })
    const activeTrigger = await screen.findByRole('button', { name: '工作模式：规格研发 · 极简' })
    fireEvent.click(activeTrigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /极简代码 \(Ponytail\)/ }))
    await waitFor(() => { expect(dispatch).toHaveBeenLastCalledWith('/ponytail off') })
  })

  it('surfaces dispatch failure cleanly without crashing', async () => {
    const dispatch = vi.fn().mockResolvedValueOnce('unknown command: /spec on')
    setup({ spec: specState(false, false) }, { dispatch })
    fireEvent.click(screen.getByRole('button', { name: '工作模式：常规' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /规格研发/ }))
    expect((await screen.findByText('切换模式失败')).getAttribute('title')).toBe('unknown command: /spec on')
  })
})

describe('SpecCommandRow localization', () => {
  const makeNode = (name: 'spec' | 'grill' | 'ponytail', text: string, kind: 'success' | 'error' = 'success'): CommandNode => ({
    kind: 'command',
    seq: 1 as CommandNode['seq'],
    time: 0,
    commandId: 'c1' as CommandNode['commandId'],
    name,
    args: 'on',
    outcome: { kind, text },
  })

  it('localizes /spec and /grill Host responses in Chinese and English', () => {
    render(<SpecCommandRow node={makeNode('spec', 'Spec mode on. Available Spec Kit skills: speckit-specify, speckit-plan.')} t={t} />)
    expect(screen.getByText('已开启规格研发模式，可用技能：speckit-specify, speckit-plan')).toBeTruthy()
    cleanup()

    render(<SpecCommandRow node={makeNode('grill', 'Grill-me enabled for this Session. I will clarify your current task one decision at a time, then present a structured consensus for your confirmation.')} t={t} />)
    expect(screen.getByText('已开启先问清再做模式：将逐题澄清关键决策，确认共识后再执行')).toBeTruthy()
    cleanup()

    render(<SpecCommandRow node={makeNode('grill', 'Grill-me off for this Session.')} t={tEn} />)
    expect(screen.getByText('Clarify-first (Grill-me) off for this session.')).toBeTruthy()
    cleanup()

    render(<SpecCommandRow node={makeNode('ponytail', 'Ponytail mode enabled (level: ultra). Smallest complete change only; no unnecessary abstractions or bloat.')} t={t} />)
    expect(screen.getByText('已开启极简代码模式（档位：ultra）：仅做最小完整改动，不引入多余抽象与冗余代码')).toBeTruthy()
    cleanup()

    render(<SpecCommandRow node={makeNode('ponytail', 'Ponytail mode off for this Session.')} t={tEn} />)
    expect(screen.getByText('Ponytail mode off for this session.')).toBeTruthy()
  })
})
