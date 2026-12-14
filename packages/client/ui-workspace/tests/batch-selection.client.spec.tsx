// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { WorkspaceActionRequest, WorkspaceBrowserProps } from '../src/client/contract/slots.ts'
import { createWorkspaceShortcutControls } from '../src/client/shortcuts.ts'
import { createWorkspaceViewStore } from '../src/client/stores.ts'
import { WorkspaceBrowser } from '../src/client/rows/WorkspaceBrowser.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t: WorkspaceBrowserProps['t'] = makeTranslate(zh, commonZh)
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })
const sid = (id: string) => id as SessionId
const wid = (id: string) => id as WorkspaceId
const summary = (id: string, title: string, updatedAt: number): SessionSummary => ({
  id: sid(id), title, displayTitle: title, running: false, blank: false, updatedAt, retainedBy: {},
})

function mountBatchBrowser() {
  const controls = createWorkspaceShortcutControls()
  const request = createSnapshotStore<WorkspaceActionRequest | null>(null)
  const store = createWorkspaceViewStore().create()
  store.actions.setGroupExpanded(wid('w1'), true)
  const sessions: SessionListState = {
    ids: [sid('s1'), sid('s2')],
    byId: {
      [sid('s1')]: summary('s1', 'First chat', 2000),
      [sid('s2')]: summary('s2', 'Second chat', 1000),
    },
    phase: 'ready',
    projectionsBySession: {},
  }
  const workspaces: WorkspaceSnapshot = {
    items: [{
      workspaceId: wid('w1'), path: '/projects/demo', title: 'demo',
      sessionIds: [sid('s1'), sid('s2')], previousPaths: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    } satisfies WorkspaceView],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  }
  const previewBatchDeletion = vi.fn(async (ids: readonly SessionId[]) => ({
    previews: ids.map(sessionId => ({
      sessionId,
      selectedSessionIds: [sessionId],
      descendantCount: 0,
      activeActivities: [],
      workspaceReferences: [],
      archived: false,
      pinned: false,
      sharedReferences: [],
      blockers: [],
    })),
  })) as unknown as NonNullable<WorkspaceBrowserProps['previewBatchDeletion']>
  const commitBatchDeletion = vi.fn(async (ids: readonly SessionId[]) => ({
    deletedSessionIds: [...ids],
    remainingSessionIds: [],
  })) as unknown as NonNullable<WorkspaceBrowserProps['commitBatchDeletion']>
  const props: WorkspaceBrowserProps = {
    wide: true,
    expandSidebar: () => {},
    useSectionScroller: () => ({ bindScrollerRef: () => {} }),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    useWorkspaceShortcuts: bindSnapshotSelector(controls.state),
    useWorkspaceActionRequest: bindSnapshotSelector(request),
    requestSearch: controls.search,
    requestAddWorkspace: controls.add,
    closeAddWorkspace: controls.closeAdd,
    setDirectoryBusy: controls.directoryBusy,
    requestSessionRename: controls.rename,
    settleWorkspaceAction: () => { request.set(null) },
    useSessions: selector => selector(sessions),
    useWorkspaces: selector => selector(workspaces),
    useSessionStatus: selector => selector(new Map() as SessionStatusSnapshot),
    useSessionRetainInfo: () => undefined,
    useDirectoryFlow: bindSnapshotSelector({ getSnapshot: () => true, subscribe: () => () => {} }),
    useHostInfo: selector => selector({ home: undefined, isLoopback: true }),
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    useContextMenuTarget: selector => selector(null),
    renderFactorySlot: () => null,
    renderSlot: () => null,
    useResource,
    usePanelInfo,
    useShortcuts: select => select([]),
    open: vi.fn(),
    startSession: vi.fn(),
    createWorkspace: vi.fn(async () => workspaces.items[0]!),
    renameWorkspace: vi.fn(async () => {}),
    deleteWorkspace: vi.fn(async () => {}),
    rebindWorkspace: vi.fn(async () => undefined),
    insertWorkspaceBefore: vi.fn(async () => {}),
    searchSessions: vi.fn(async () => ({ items: [], hasMore: false })),
    searchResultLimit: 20,
    unarchiveSession: vi.fn(async () => {}),
    notifyArchivedNotOpenable: vi.fn(),
    previewBatchDeletion,
    commitBatchDeletion,
    t,
  }
  render(<WorkspaceBrowser {...props} />)
  return { previewBatchDeletion, commitBatchDeletion }
}

describe('WorkspaceBrowser batch selection UI', () => {
  it('toggles compact header button, shows contextual bar only while active, and previews batch deletion', async () => {
    const { previewBatchDeletion, commitBatchDeletion } = mountBatchBrowser()

    const toggle = screen.getByRole('button', { name: '多选' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('toolbar', { name: '多选' })).toBeNull()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('toolbar', { name: '多选' })).toBeTruthy()
    const deleteBtn = screen.getByRole('button', { name: '删除所选 (0)' }) as HTMLButtonElement
    expect(deleteBtn.disabled).toBe(true)

    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(checkboxes).toHaveLength(2)
    fireEvent.click(checkboxes[0]!)
    expect(checkboxes[0]!.checked).toBe(true)

    const activeDelete = screen.getByRole('button', { name: '删除所选 (1)' }) as HTMLButtonElement
    expect(activeDelete.disabled).toBe(false)
    fireEvent.click(activeDelete)

    await waitFor(() => expect(previewBatchDeletion).toHaveBeenCalledWith(['s1']))
    fireEvent.click(await screen.findByRole('button', { name: t('sessionDelete.action') }))
    await waitFor(() => expect(commitBatchDeletion).toHaveBeenCalledWith(['s1']))
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: '多选' })).toBeNull())
  })
})
