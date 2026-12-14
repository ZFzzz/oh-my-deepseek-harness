// @vitest-environment jsdom
/** The Subagent page as the Plugins page renders it: both sections on one page with one save. */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SubagentCard, type SubagentCardProps } from '../src/client/SubagentCard.tsx'
import type { SubagentLimitsCardState } from '../src/client/subagent-limits-card-controller.ts'
import type { SettingsFieldState, SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SubagentModelSelectionCardState } from '../src/client/subagent-model-selection-card-controller.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof en, params?: Record<string, unknown>) => en[key]
  .replace(/\{(\w+)\}/gu, (match, name: string) => (params !== undefined && name in params ? String(params[name]) : match))

const settled: SettingsFormShell = {
  available: true,
  writable: true,
  dirty: false,
  invalid: false,
  saving: false,
  failed: false,
}

function field(text: string, rest: Partial<SettingsFieldState> = {}): SettingsFieldState {
  return { text, overridden: false, invalid: false, ...rest }
}

/** The Plugins page asks a configuration entry for its one-liner or its form; every page renders as `page` unless a test says otherwise. */
type ConfigView = 'summary' | 'page'

function renderSubagent(
  limitState: Partial<SubagentLimitsCardState> = {},
  modelState: Partial<SubagentModelSelectionCardState> = {},
  view: ConfigView = 'page',
) {
  const limits = createSnapshotStore<SubagentLimitsCardState>({
    ...settled,
    maxDepth: field('3'),
    maxActiveSubagents: field('8'),
    ...limitState,
  })
  const models = createSnapshotStore<SubagentModelSelectionCardState>({
    ...settled,
    enabled: false,
    candidates: [],
    catalogStatus: 'idle',
    catalogPartial: false,
    conflicted: false,
    roles: [],
    rolesInvalid: false,
    teams: [],
    teamsInvalid: false,
    ...modelState,
  })
  const actions = {
    openTeams: vi.fn(),
    addExample: vi.fn(),
    addLunaWorkflow: vi.fn(),
    addTeam: vi.fn(),
    editTeam: vi.fn(),
    toggleTeamRole: vi.fn(),
    removeTeam: vi.fn(),
    editLimit: vi.fn(),
    resetLimit: vi.fn(),
    toggleEnabled: vi.fn(),
    toggleModel: vi.fn(),
    retryCatalog: vi.fn(),
    addRole: vi.fn(),
    editRole: vi.fn(),
    setRoleModel: vi.fn(),
    setRoleReasoningEffort: vi.fn(),
    removeRole: vi.fn(),
    save: vi.fn(),
    discard: vi.fn(),
  }
  const props = {
    ...actions,
    view,
    t,
    useSubagentLimitsCard: bindSnapshotSelector(limits),
    useSubagentModelSelectionCard: bindSnapshotSelector(models),
  } as SubagentCardProps
  render(<SubagentCard {...props} />)
  return { actions, limits, models }
}

function renderSubagentModelSelection(state: Partial<SubagentModelSelectionCardState> = {}, view: ConfigView = 'page') {
  return renderSubagent({ available: false }, state, view).actions
}

describe('Subagent model selection fields', () => {
  it('edits team membership and adds an example', () => {
    const { actions } = renderSubagent({}, {
      roles: [{ name: 'Developer', responsibilityPrompt: 'Implement.' }, { name: 'Reviewer', responsibilityPrompt: 'Review.' }],
      teams: [{ id: 'team-1', name: 'Delivery', roleNames: ['Developer'] }],
    })
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Release' } })
    expect(actions.editTeam).toHaveBeenCalledWith(0, 'Release')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reviewer' }))
    expect(actions.toggleTeamRole).toHaveBeenCalledWith(0, 'Reviewer')
    fireEvent.click(screen.getByRole('button', { name: 'Add development + review example' }))
    expect(actions.addExample).toHaveBeenCalledWith(1)
    fireEvent.click(screen.getByRole('button', { name: 'Agent teams' }))
    expect(actions.openTeams).toHaveBeenCalledOnce()
  })

  it('offers role responsibilities and a per-role model while model selection is off', () => {
    const { actions } = renderSubagent({}, {
      roles: [{ name: 'Reviewer', responsibilityPrompt: 'Review the diff.' }],
      candidates: [{ key: 'alpha\0fast', provider: 'alpha', model: 'fast', providerName: 'Alpha', modelName: 'Fast', available: true, selected: false }],
    })
    expect(screen.getByRole('heading', { name: 'Team roles' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: 'Tester' } })
    expect(actions.editRole).toHaveBeenCalledWith(0, 'name', 'Tester')
    fireEvent.change(screen.getByRole('textbox', { name: 'Responsibilities' }), { target: { value: 'Exercise the flow.' } })
    expect(actions.editRole).toHaveBeenCalledWith(0, 'responsibilityPrompt', 'Exercise the flow.')
    fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), { target: { value: 'alpha\0fast' } })
    expect(actions.setRoleModel).toHaveBeenCalledWith(0, 'alpha\0fast')
    fireEvent.click(screen.getByRole('button', { name: 'Remove role' }))
    expect(actions.removeRole).toHaveBeenCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: 'Add role' }))
    expect(actions.addRole).toHaveBeenCalledOnce()
  })

  it('shows each role model that actually takes effect, including the inherited default', () => {
    renderSubagent({}, {
      roles: [
        { name: 'Inherits', responsibilityPrompt: 'Follow the parent route.' },
        { name: 'Pinned', responsibilityPrompt: 'Use its own route.', provider: 'alpha', model: 'fast' },
      ],
      candidates: [{
        key: 'alpha\0fast', provider: 'alpha', model: 'fast', providerName: 'Alpha', modelName: 'Fast',
        available: true, selected: false, reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' },
      }],
    })

    expect(screen.getByText(en.subagentRoleModelInheritEffective)).toBeTruthy()
    expect(screen.getByText('Effective model: Alpha · Fast')).toBeTruthy()
    expect(screen.getByText('Effective effort: low')).toBeTruthy()
  })

  it('shows the effective effort and edits it through the role selector', () => {
    const { actions } = renderSubagent({}, {
      roles: [{ name: 'Pinned', responsibilityPrompt: 'Use its own route.', provider: 'alpha', model: 'fast', reasoningEffort: 'low' }],
      candidates: [{
        key: 'alpha\0fast', provider: 'alpha', model: 'fast', providerName: 'Alpha', modelName: 'Fast',
        available: true, selected: false, reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' },
      }],
    })

    const effort = screen.getByRole('combobox', { name: 'Reasoning effort' }) as HTMLSelectElement
    expect(effort.value).toBe('low')
    expect(screen.getByText('Effective effort: low')).toBeTruthy()
    fireEvent.change(effort, { target: { value: '' } })
    expect(actions.setRoleReasoningEffort).toHaveBeenCalledWith(0, '')
  })

  it('explains a role effort that waits for a model, an unsupported model, and an unreported default', () => {
    renderSubagent({}, {
      roles: [
        { name: 'Pending', responsibilityPrompt: 'Wait for a route.', reasoningEffort: 'low' },
        { name: 'Plain', responsibilityPrompt: 'No reasoning offered.', provider: 'plain', model: 'base' },
        { name: 'Silent', responsibilityPrompt: 'No default reported.', provider: 'alpha', model: 'fast' },
      ],
      candidates: [
        { key: 'plain\0base', provider: 'plain', model: 'base', providerName: 'Plain', modelName: 'Base', available: true, selected: false },
        {
          key: 'alpha\0fast', provider: 'alpha', model: 'fast', providerName: 'Alpha', modelName: 'Fast',
          available: true, selected: false, reasoning: { efforts: [{ id: 'low', name: 'Low' }] },
        },
      ],
    })

    expect(screen.getByText(en.subagentRoleEffortRequiresRoute.replace('{effort}', 'low'))).toBeTruthy()
    expect(screen.getByText(en.subagentRoleEffortUnsupported)).toBeTruthy()
    expect(screen.getByText(`Effective effort: ${en.subagentRoleEffortUnknown}`)).toBeTruthy()
    expect(screen.getAllByRole('combobox', { name: 'Reasoning effort' })[1]).toHaveProperty('disabled', true)
  })

  it('greys out a role route the catalog no longer advertises and explains why', () => {
    renderSubagent({}, {
      roles: [{ name: 'Reviewer', responsibilityPrompt: 'Review.', provider: 'legacy', model: 'old', reasoningEffort: 'low' }],
      candidates: [
        {
          key: 'alpha\0fast', provider: 'alpha', model: 'fast', providerName: 'Alpha', modelName: 'Fast',
          available: true, selected: false,
        },
        {
          key: 'legacy\0old', provider: 'legacy', model: 'old', providerName: 'legacy', modelName: 'old',
          available: false, selected: false,
        },
      ],
    })

    const model = screen.getByRole('combobox', { name: 'Model' }) as HTMLSelectElement
    expect(model.value).toBe('legacy\0old')
    const savedOption = screen.getByRole('option', { name: /legacy · old/ }) as HTMLOptionElement
    expect(savedOption.disabled).toBe(true)
    expect(screen.getByText(en.subagentRoleModelUnavailable)).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Reasoning effort' })).toHaveProperty('disabled', true)
    expect(screen.getByText(en.subagentRoleEffortModelUnavailable)).toBeTruthy()
  })

  it('keeps a saved effort its model dropped visible, greyed, and explained', () => {
    renderSubagent({}, {
      roles: [{ name: 'Reviewer', responsibilityPrompt: 'Review.', provider: 'alpha', model: 'fast', reasoningEffort: 'low' }],
      candidates: [{
        key: 'alpha\0fast', provider: 'alpha', model: 'fast', providerName: 'Alpha', modelName: 'Fast',
        available: true, selected: false, reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' },
      }],
    })

    const effort = screen.getByRole('combobox', { name: 'Reasoning effort' }) as HTMLSelectElement
    expect(effort.value).toBe('low')
    expect((screen.getByRole('option', { name: /low \(/ }) as HTMLOptionElement).disabled).toBe(true)
    expect(screen.getByText(en.subagentRoleSavedEffortUnsupported.replace('{effort}', 'low'))).toBeTruthy()
  })

  it('applies the main-model plan template with the page copy', () => {
    const actions = renderSubagentModelSelection({ roles: [], teams: [] })

    fireEvent.click(screen.getByRole('button', { name: en.teamExampleThree }))
    expect(actions.addLunaWorkflow).toHaveBeenCalledWith({
      teamName: en.teamExampleThreeName,
      roleName: en.teamExampleThreeRole,
      responsibilityPrompt: en.teamExampleThreePrompt,
    })
  })

  it('keeps roles and templates read-only when the deployment forbids writes', () => {
    renderSubagent({ writable: false }, {
      writable: false,
      roles: [{ name: 'Reviewer', responsibilityPrompt: 'Review.' }],
      teams: [{ id: 'team-1', name: 'Delivery', roleNames: ['Reviewer'] }],
    })

    expect((screen.getByLabelText('Role name').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true)
    expect((screen.getByLabelText('Team name').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true)
    for (const name of [en.subagentRoleAdd, en.teamAdd, en.teamExampleOne, en.teamExampleThree]) {
      expect(screen.getByRole('button', { name })).toHaveProperty('disabled', true)
    }
    // A button owned by a disabled fieldset reports `disabled === false` on the element; the fieldset blocks it.
    expect((screen.getByRole('button', { name: en.teamRemove }).closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: en.subagentRoleRemove }) as HTMLButtonElement).closest('fieldset')).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: en.save })).toHaveProperty('disabled', true)
  })

  it('renders the default-off preference in its staged plugin card', () => {
    const actions = renderSubagentModelSelection()

    const control = screen.getByRole('switch', { name: en.subagentModelSelectionToggle })
    expect(control.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(control)

    expect(actions.toggleEnabled).toHaveBeenCalledOnce()
  })

  it('groups available adapter candidates by provider', () => {
    const actions = renderSubagentModelSelection({
      enabled: true,
      candidates: [
        {
          key: 'alpha\0fast',
          provider: 'alpha',
          model: 'fast',
          providerName: 'Alpha API',
          modelName: 'Fast',
          available: true,
          selected: true,
        },
        {
          key: 'alpha\0deep',
          provider: 'alpha',
          model: 'deep',
          providerName: 'Alpha API',
          modelName: 'Deep',
          available: true,
          selected: false,
        },
      ],
      catalogStatus: 'ready',
    })

    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('Alpha API', { exact: true })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Fast/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Deep/ }))
    expect(actions.toggleModel).toHaveBeenCalledWith('alpha\0fast')
    expect(actions.toggleModel).toHaveBeenCalledWith('alpha\0deep')
  })

  it('renders directory progress, failures, unavailable routes, and validation', () => {
    renderSubagentModelSelection({ enabled: true, catalogStatus: 'loading', invalid: true })
    expect(screen.getByText(en.subagentModelSelectionLoading)).toBeTruthy()
    expect(screen.getByText(en.subagentModelSelectionRequired)).toBeTruthy()

    cleanup()
    const errorActions = renderSubagentModelSelection({ enabled: true, catalogStatus: 'error' })
    fireEvent.click(screen.getByRole('button', { name: en.subagentModelSelectionRetry }))
    expect(errorActions.retryCatalog).toHaveBeenCalledOnce()

    cleanup()
    renderSubagentModelSelection({
      enabled: true,
      catalogStatus: 'ready',
      catalogPartial: true,
      candidates: [{
        key: 'legacy\0old',
        provider: 'legacy',
        model: 'old',
        providerName: 'legacy',
        modelName: 'old',
        available: false,
        selected: true,
      }],
    })
    expect(screen.getByText(en.subagentModelSelectionPartial)).toBeTruthy()
    expect(screen.getByText(en.subagentModelSelectionUnavailable)).toBeTruthy()
    expect(screen.getByText(en.subagentModelSelectionUnavailableGroup)).toBeTruthy()

    cleanup()
    renderSubagentModelSelection({ enabled: true, catalogStatus: 'ready' })
    expect(screen.getByText(en.subagentModelSelectionEmpty)).toBeTruthy()
  })

  it('distinguishes a stale draft from a rejected save', () => {
    renderSubagentModelSelection({ dirty: true, conflicted: true })

    expect(screen.getByText(en.subagentModelSelectionConflict)).toBeTruthy()
    expect(screen.queryByText(en.saveFailed)).toBeNull()
  })

  it('renders its one-liner in the summary view, says so when unavailable, and disables writes when read-only', () => {
    renderSubagentModelSelection({}, 'summary')
    expect(document.body.textContent).toBe(en.subagentDescription)

    cleanup()
    renderSubagentModelSelection({ available: false })
    expect(screen.getByRole('status').textContent).toBe(en.unavailable)

    cleanup()
    const actions = renderSubagentModelSelection({ writable: false })
    const control = screen.getByRole('switch') as HTMLButtonElement
    expect(control.disabled).toBe(true)
    fireEvent.click(control)
    expect(actions.toggleEnabled).not.toHaveBeenCalled()
  })
})

describe('SubagentCard', () => {
  it('discards both drafts when leaving the page', () => {
    const { actions } = renderSubagent({ dirty: true }, { dirty: true })
    cleanup()
    expect(actions.discard).toHaveBeenCalledOnce()
  })

  it('renders limits without model selection when only limits are served', () => {
    renderSubagent({}, { available: false })
    expect(screen.getByLabelText(en.subagentMaxDepth)).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('shows both sections on one page with one save footer', () => {
    renderSubagent({ dirty: true })

    expect(screen.getByRole('heading', { name: en.subagentLimitsTitle })).toBeTruthy()
    expect(screen.getByRole('heading', { name: en.subagentModelSelectionTitle })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: en.save })).toHaveLength(1)
  })

  it('reveals field rules on demand without changing staged values', () => {
    renderSubagent({ dirty: true, maxDepth: field('2') })
    const depthHelp = screen.getByRole('button', { name: en.subagentDepthHelpLabel })
    const capacityHelp = screen.getByRole('button', { name: en.subagentCapacityHelpLabel })
    expect(depthHelp.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(en.subagentDepthHelp)).toBeNull()
    expect(screen.queryByText(en.subagentCapacityHelp)).toBeNull()

    fireEvent.click(depthHelp)
    expect(depthHelp.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('region', { name: en.subagentDepthHelpLabel })).toBeTruthy()
    expect(screen.getByText(en.subagentDepthHelp)).toBeTruthy()
    expect(screen.getByRole('table', { name: en.subagentDepthHelpLabel })).toBeTruthy()
    expect(screen.getByRole('row', { name: `0 ${en.subagentDepthZero}` })).toBeTruthy()
    expect(screen.getByRole('row', { name: `1 ${en.subagentDepthOne}` })).toBeTruthy()
    expect(screen.getByText(en.subagentDepthOverride)).toBeTruthy()
    fireEvent.click(capacityHelp)
    expect(screen.getByText(en.subagentCapacityHelp)).toBeTruthy()
    fireEvent.click(depthHelp)
    expect(screen.queryByText(en.subagentDepthHelp)).toBeNull()
    expect(screen.getByLabelText(en.subagentMaxDepth)).toHaveProperty('value', '2')
    expect(screen.getByRole('button', { name: en.save })).toHaveProperty('disabled', false)
  })

  it('keeps validation visible when the rules are collapsed and links it to the input', () => {
    renderSubagent({ dirty: true, invalid: true, maxDepth: field('1.5', { invalid: true }) })
    const depth = screen.getByLabelText(en.subagentMaxDepth)
    const messageId = depth.getAttribute('aria-describedby')!
    expect(document.getElementById(messageId)?.textContent).toBe(en.subagentDepthInvalid)
    expect(screen.queryByRole('region', { name: en.subagentDepthHelpLabel })).toBeNull()
  })

  it('edits and resets limits through the shared card', () => {
    const { actions, limits } = renderSubagent({
      dirty: true,
      maxDepth: field('3', { overridden: true }),
      maxActiveSubagents: field('8', { overridden: true }),
    })
    fireEvent.change(screen.getByLabelText(en.subagentMaxDepth), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText(en.subagentMaxActive), { target: { value: '12' } })
    expect(actions.editLimit.mock.calls).toEqual([['maxDepth', '2'], ['maxActiveSubagents', '12']])
    for (const button of screen.getAllByRole('button', { name: en.reset })) fireEvent.click(button)
    expect(actions.resetLimit.mock.calls).toEqual([['maxDepth'], ['maxActiveSubagents']])
    act(() => { limits.set({ ...limits.getSnapshot(), writable: false }) })
    expect(screen.getByLabelText(en.subagentMaxActive)).toHaveProperty('disabled', true)
  })

  it('blocks saving both sections when a model selection is invalid or conflicted', () => {
    const { models } = renderSubagent({ dirty: true }, { dirty: true, invalid: true })
    expect(screen.getByRole('button', { name: en.save })).toHaveProperty('disabled', true)
    act(() => { models.set({ ...models.getSnapshot(), invalid: false, conflicted: true }) })
    expect(screen.getByRole('button', { name: en.save })).toHaveProperty('disabled', true)
  })

  it('locks both sections while either is saving and stays open after both settle', () => {
    const { limits, models } = renderSubagent({ dirty: true }, { dirty: true })
    act(() => {
      limits.set({ ...limits.getSnapshot(), saving: true })
      models.set({ ...models.getSnapshot(), saving: true })
    })
    expect(screen.getByLabelText(en.subagentMaxDepth)).toHaveProperty('disabled', true)
    expect(screen.getByRole('switch')).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: en.saving })).toHaveProperty('disabled', true)
    act(() => { limits.set({ ...limits.getSnapshot(), saving: false, dirty: false }) })
    expect(screen.getByRole('switch')).toHaveProperty('disabled', true)
    act(() => { models.set({ ...models.getSnapshot(), saving: false, dirty: false }) })
    expect(screen.getByRole('switch')).toHaveProperty('disabled', false)
    expect(screen.getByRole('button', { name: en.save })).toHaveProperty('disabled', true)
  })

  it('keeps a rejected section open after the other section saves', () => {
    const { limits, models } = renderSubagent({ dirty: true }, { dirty: true })
    act(() => {
      limits.set({ ...limits.getSnapshot(), saving: true })
      models.set({ ...models.getSnapshot(), saving: true })
    })
    act(() => {
      limits.set({ ...limits.getSnapshot(), saving: false, dirty: false })
      models.set({ ...models.getSnapshot(), saving: false, failed: true })
    })
    expect(screen.getByRole('switch')).toBeTruthy()
    expect(screen.getByText(en.saveFailed)).toBeTruthy()
    expect(screen.getByRole('button', { name: en.save })).toHaveProperty('disabled', false)
  })

  it('renders model-only deployments without limit controls', () => {
    renderSubagent({ available: false })
    expect(screen.getByRole('switch')).toBeTruthy()
    expect(screen.queryByLabelText(en.subagentMaxDepth)).toBeNull()
  })
})
