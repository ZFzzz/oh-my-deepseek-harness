// @vitest-environment jsdom
/**
 * The save-as-memory surface and its two chat entries: the assistant action
 * opens the dialog prefilled with the message text, and the write is
 * confirmed only after the Host acknowledges it — success closes the draft
 * and toasts, a rejection keeps the draft with the typed failure.
 */
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { MemorySaveRequest, MemorySaveResult, MemoryView } from '@deepseek-ai/dsh-nq-memory/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { createSaveMemorySurface, saveDraftValid, type SaveMemoryDependencies } from '../src/client/save-memory.ts'
import { SaveMemoryActions } from '../src/client/SaveMemoryActions.tsx'
import { SaveMemoryDialog } from '../src/client/SaveMemoryDialog.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)

const savedRecord: MemoryView = {
  id: 'm-saved', layer: 'long', scope: 'owner', ownerId: 'local', sessionId: 'memory-center',
  sourceChannel: 'web', title: '回答要点', content: '回答正文', tags: [], importance: 3,
  createdAt: 1, updatedAt: 1, accessedAt: 1, expiresAt: null, status: 'active',
}

const project = { projectKey: 'a'.repeat(64), path: '/tmp/project-a', title: 'project-a' }

function deps(over: Partial<SaveMemoryDependencies> = {}): SaveMemoryDependencies {
  return {
    save: () => Promise.resolve({ ok: true, value: { ok: true, record: savedRecord } }),
    projects: () => Promise.resolve({ ok: true, value: { projects: [project] } }),
    ...over,
  }
}

function renderActions(surface: ReturnType<typeof createSaveMemorySurface>, allowed = true) {
  const props = {
    messageId: MessageId('msg-1'),
    text: '回答正文',
    open: surface.open,
    useAccess: () => allowed,
    t,
  } as ComponentProps<typeof SaveMemoryActions>
  return render(<SaveMemoryActions {...props} />)
}

function renderDialog(surface: ReturnType<typeof createSaveMemorySurface>) {
  const props = {
    useDialog: bindSnapshotSelector(surface.hooks.dialog),
    edit: surface.edit,
    submit: surface.submit,
    dismiss: surface.dismiss,
    dismissToast: surface.dismissToast,
    t,
  } as ComponentProps<typeof SaveMemoryDialog>
  return render(<SaveMemoryDialog {...props} />)
}

describe('save-as-memory surface', () => {
  it('opens prefilled with the message text and loads the assignable projects', async () => {
    const projects = vi.fn(() => Promise.resolve({ ok: true as const, value: { projects: [project] } }))
    const surface = createSaveMemorySurface(deps({ projects }))
    surface.open('  回答正文  ')
    const draft = surface.hooks.dialog.getSnapshot()
    expect(draft.open).toBe(true)
    expect(draft.content).toBe('回答正文')
    expect(draft.recallScope).toBe('manual')
    await waitFor(() => { expect(surface.hooks.dialog.getSnapshot().projects).toEqual([project]) })
  })

  it('confirms only after the acknowledged write and keeps the draft on a typed rejection', async () => {
    const save = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'sensitive-content' } })
      .mockResolvedValueOnce({ ok: true, value: { ok: true, record: savedRecord } })
    const surface = createSaveMemorySurface(deps({ save }))
    surface.open('回答正文')
    surface.edit({ title: '回答要点' })
    await surface.submit()
    const rejected = surface.hooks.dialog.getSnapshot()
    expect(rejected.open).toBe(true)
    expect(rejected.failure).toBe('sensitive-content')
    expect(rejected.toast).toBe(0)
    expect(save).toHaveBeenCalledWith({ layer: 'long', title: '回答要点', content: '回答正文', recallScope: 'manual' })

    await surface.submit()
    const acknowledged = surface.hooks.dialog.getSnapshot()
    expect(acknowledged.open).toBe(false)
    expect(acknowledged.failure).toBeNull()
    expect(acknowledged.toast).toBe(1)
    surface.dismissToast()
    expect(surface.hooks.dialog.getSnapshot().toast).toBe(0)
  })

  it('contains transport failures and refuses an invalid draft without a Remote call', async () => {
    const save = vi.fn(() => Promise.reject(new Error('Disconnected')))
    const surface = createSaveMemorySurface(deps({ save }))
    surface.open('回答正文')
    // Missing title: the draft is invalid and never reaches the Host.
    await surface.submit()
    expect(save).not.toHaveBeenCalled()
    surface.edit({ title: '回答要点' })
    await surface.submit()
    expect(surface.hooks.dialog.getSnapshot().failure).toBe('transport')
    expect(surface.hooks.dialog.getSnapshot().open).toBe(true)
    // A project convention without a chosen project is invalid too.
    surface.edit({ recallScope: 'project' })
    expect(saveDraftValid(surface.hooks.dialog.getSnapshot())).toBe(false)
    surface.edit({ projectKey: project.projectKey })
    expect(saveDraftValid(surface.hooks.dialog.getSnapshot())).toBe(true)
  })
})

describe('save-as-memory chat entries', () => {
  it('shows the action only with save access and opens the dialog with the message text', () => {
    const surface = createSaveMemorySurface(deps())
    const hidden = renderActions(surface, false)
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    expect(hidden.container).toBeTruthy()

    renderActions(surface)
    renderDialog(surface)
    fireEvent.click(screen.getByRole('button', { name: '存为记忆' }))
    expect(screen.getByRole('dialog', { name: '存为记忆' })).toBeTruthy()
    expect(screen.getByPlaceholderText<HTMLTextAreaElement>('要长期保留的事实、偏好或经验').value).toBe('回答正文')
  })

  it('saves from the dialog and confirms with the success toast only after the write', async () => {
    const save = vi.fn((_request: MemorySaveRequest): Promise<RemoteResult<MemorySaveResult>> =>
      Promise.resolve({ ok: true, value: { ok: true, record: savedRecord } }))
    const surface = createSaveMemorySurface(deps({ save }))
    renderDialog(surface)
    act(() => { surface.open('回答正文') })
    // The save stays unavailable until the draft has a title.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('一句话概括这条记忆'), { target: { value: '回答要点' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(screen.getByText('已保存到记忆中心')).toBeTruthy() })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(save).toHaveBeenCalledWith({ layer: 'long', title: '回答要点', content: '回答正文', recallScope: 'manual' })
  })

  it('keeps the dialog open with the typed failure and assigns a project convention', async () => {
    const save = vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: false as const, code: 'sensitive-content' as const } }))
    const surface = createSaveMemorySurface(deps({ save }))
    renderDialog(surface)
    act(() => { surface.open('sk-12345') })
    fireEvent.change(screen.getByPlaceholderText('一句话概括这条记忆'), { target: { value: '密钥备注' } })
    fireEvent.click(screen.getByRole('tab', { name: '项目约定' }))
    fireEvent.change(await screen.findByRole('combobox', { name: '所属项目' }), { target: { value: project.projectKey } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['save.sensitive']) })
    expect(screen.getByRole('dialog', { name: '存为记忆' })).toBeTruthy()
    expect(save).toHaveBeenCalledWith({
      layer: 'long', title: '密钥备注', content: 'sk-12345', recallScope: 'project', projectKey: project.projectKey,
    })
  })
})
