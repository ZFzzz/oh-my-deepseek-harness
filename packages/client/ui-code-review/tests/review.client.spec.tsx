// @vitest-environment jsdom
import { createElement, type ComponentType } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { StaticRemoteAccess, TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { afterEach, expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

const ok = <T,>(value: T) => ({ ok: true as const, value })
const branches = { current: 'refs/heads/feature', automaticBase: 'refs/heads/main', branches: ['refs/heads/main', 'refs/heads/feature'] }
const diff = { base: 'a'.repeat(40), head: 'b'.repeat(40), stat: 'example.ts | 2 ++' }
const directory = '/home/local/.dsh/code-review/review'
const path = directory + '/report.html'

afterEach(cleanup)

async function bench(hasModel: boolean) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  new StaticRemoteAccess(ctx, () => true)
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  locale.setLocale('en')
  ctx.provide('uiWorkspace', { openSession: vi.fn() } as never)
  ctx.provide('workspaces', { list: {
    getSnapshot: () => ({ items: [{ workspaceId: 'one', path: '/one' }, { workspaceId: 'two', path: '/two' }] }),
    subscribe: () => () => undefined,
  } } as never)
  const codeReview = {
    listBranches: vi.fn(async (_workspace: string) => ok(branches)),
    diffStat: vi.fn(async (_workspace: string, _range: object, _signal: AbortSignal) => ok(diff)),
    report: vi.fn(async () => ok({ directory, html: null as string | null })),
  }
  const session = {
    modelCatalog: vi.fn(async () => ok({
      groups: hasModel ? [{ id: 'local', name: 'Local', models: [{ id: 'model', name: 'Model' }] }] : [],
    })),
    canOpenWorkspacePath: vi.fn(async () => ok(true)),
    openWorkspacePath: vi.fn(async () => ok({ opened: true })),
    create: vi.fn(async () => ok({ sessionId: 'review-session', codeReview: { directory, stamp: 'demo' } })),
    selectModel: vi.fn(async () => ok({})),
    prompt: vi.fn(async () => ok({ accepted: true })),
  }
  const directoryPicker = {
    pick: vi.fn(async () => ok<string | null>('/arbitrary/local-repo')),
  }
  const workspace = {
    create: vi.fn(async ({ path }: { path: string }) => ok({ workspace: { workspaceId: 'picked', path } })),
  }
  const remote = new TestRemote(ctx, {
    codeReview,
    directoryPicker,
    session,
    workspace,
  })
  ctx.slots.register({
    name: 'root',
    children: {
      main: { kind: 'keyed', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
  const plugin = ctx.plugin({ inject, apply })
  await plugin.await()
  const rail = ctx.slots.entries('sidebar.panellist')[0]!
  const panel = ctx.slots.entries('main').find(entry => entry.options.key === rail.options.id)!
  render(createElement(panel.component as ComponentType<object>, panel.inject!()))
  return { codeReview, directoryPicker, plugin, remote, session, workspace }
}

async function selectWorkspace(workspace: string) {
  fireEvent.change(screen.getByRole('combobox', { name: /Project directory/ }), { target: { value: workspace } })
  await waitFor(() => expect((screen.getByRole('button', { name: 'Preview changes' }) as HTMLButtonElement).disabled).toBe(false))
}

it('opens the registered panel, previews, selects a model, queues a review, and opens its report', async () => {
  const { codeReview, plugin, remote, session } = await bench(true)
  await selectWorkspace('one')
  expect(codeReview.listBranches).toHaveBeenCalledWith('one')
  fireEvent.change(screen.getByRole('combobox', { name: /Base branch/ }), { target: { value: 'refs/heads/main' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
  await screen.findByText(diff.stat)
  expect(codeReview.diffStat).toHaveBeenCalledWith('one', { base: 'refs/heads/main' }, expect.any(AbortSignal))
  fireEvent.change(screen.getByRole('combobox', { name: /Review model/ }), { target: { value: '["local","model"]' } })
  codeReview.report.mockResolvedValue(ok({ directory, html: path }))
  fireEvent.click(screen.getByRole('button', { name: 'Start review' }))
  await screen.findByText('Review queued')
  expect(session.create).toHaveBeenCalledWith({ workspaceId: 'one', codeReview: true })
  expect(session.selectModel).toHaveBeenCalledWith({ sessionId: 'review-session', provider: 'local', model: 'model', saveDefault: false })
  expect(session.selectModel).toHaveBeenCalledBefore(session.prompt)
  expect(session.prompt).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 'review-session',
    content: [{ type: 'text', text: expect.stringContaining(diff.base + '..' + diff.head) }],
  }))
  act(() => { remote.emit('api-session/status', ['review-session', true]) })
  await screen.findByText('Review in progress')
  act(() => { remote.emit('api-session/status', ['review-session', false]) })
  await screen.findByText('Report ready')
  fireEvent.click(screen.getByRole('button', { name: 'Open report' }))
  await waitFor(() => expect(session.openWorkspacePath).toHaveBeenCalledWith({ path }))
  await plugin.dispose()
})

it('cancels the previous directory preview and blocks starting with an empty model catalog', async () => {
  const { codeReview, plugin, session } = await bench(false)
  let finishPrevious!: (result: ReturnType<typeof ok<typeof diff>>) => void
  codeReview.diffStat.mockImplementationOnce(() => new Promise(resolve => { finishPrevious = resolve }))
  await selectWorkspace('one')
  fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
  await selectWorkspace('two')
  expect(codeReview.diffStat.mock.calls[0]![2].aborted).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
  await screen.findByText(diff.stat)
  await act(async () => { finishPrevious(ok({ ...diff, stat: 'stale diff' })) })
  expect(screen.queryByText('stale diff')).toBeNull()
  expect(screen.getByText(diff.stat)).toBeDefined()
  expect((screen.getByRole('button', { name: 'Start review' }) as HTMLButtonElement).disabled).toBe(true)
  expect(session.create).not.toHaveBeenCalled()
  await plugin.dispose()
})

it('filters branch options by search query, preserves the selected branch, and clears cleanly', async () => {
  const { codeReview, plugin } = await bench(true)
  codeReview.listBranches.mockResolvedValueOnce(ok({
    current: 'refs/heads/feat/login',
    automaticBase: 'refs/heads/main',
    branches: ['refs/heads/main', 'refs/heads/feat/login', 'refs/remotes/origin/release-2.1'],
  }))
  await selectWorkspace('one')
  const search = screen.getByRole('searchbox', { name: 'Filter branches' })
  const baseSelect = () => screen.getByRole('combobox', { name: /Base branch/ }) as HTMLSelectElement

  fireEvent.change(search, { target: { value: 'origin release' } })
  expect([...baseSelect().options].map(option => option.value)).toEqual(['', 'refs/remotes/origin/release-2.1'])
  expect(screen.getByText('1/3')).toBeDefined()

  // Selecting a branch then searching something else keeps the selected option intact.
  fireEvent.change(baseSelect(), { target: { value: 'refs/remotes/origin/release-2.1' } })
  fireEvent.change(search, { target: { value: 'nonexistent' } })
  expect(screen.getByText('No branches match this filter')).toBeDefined()
  expect([...baseSelect().options].map(option => option.value)).toEqual(['', 'refs/remotes/origin/release-2.1'])

  fireEvent.click(screen.getByRole('button', { name: 'Clear branch filter' }))
  expect([...baseSelect().options].map(option => option.value)).toEqual([
    '',
    'refs/heads/main',
    'refs/heads/feat/login',
    'refs/remotes/origin/release-2.1',
  ])
  await plugin.dispose()
})

it('appends optional review focus notes to the prompt only when provided', async () => {
  const { plugin, session } = await bench(true)
  await selectWorkspace('one')
  fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
  await screen.findByText(diff.stat)
  fireEvent.change(screen.getByRole('combobox', { name: /Review model/ }), { target: { value: '["local","model"]' } })
  const focusInput = screen.getByRole('textbox', { name: /Review focus/ })
  fireEvent.change(focusInput, { target: { value: '  Check payment idempotency and RBAC  ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start review' }))
  await screen.findByText('Review queued')
  expect(session.prompt).toHaveBeenCalledWith(expect.objectContaining({
    content: [{ type: 'text', text: expect.stringContaining('Additional review focus requested by the user: Check payment idempotency and RBAC') }],
  }))
  await plugin.dispose()
})

it('freely picks any local directory without requiring it to be pre-registered as a workspace', async () => {
  const { codeReview, directoryPicker, plugin, workspace } = await bench(true)
  fireEvent.click(screen.getByRole('button', { name: 'Choose a directory' }))
  await waitFor(() => expect(directoryPicker.pick).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(workspace.create).toHaveBeenCalledWith({ path: '/arbitrary/local-repo' }))
  await waitFor(() => expect(codeReview.listBranches).toHaveBeenCalledWith('picked'))
  expect((screen.getByRole('combobox', { name: /Project directory/ }) as HTMLSelectElement).value).toBe('picked')
  expect(screen.getByRole('option', { name: '/arbitrary/local-repo' })).toBeDefined()
  await plugin.dispose()
})
