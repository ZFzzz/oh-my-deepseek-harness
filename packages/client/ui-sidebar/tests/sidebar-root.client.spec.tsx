// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { allowAllAccess, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ReactNode } from 'react'
import type { SidebarRootComponentProps, SidebarSectionHookContext, SidebarSectionOwnerProps } from '../src/client/contract/slots.ts'
import { SidebarRoot } from '../src/client/SidebarRoot.tsx'
import { en } from '../src/client/locales.ts'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'

const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })
const t: SidebarRootComponentProps['t'] = makeTranslate({ ...commonEn, ...en })
const neverHook = (() => { throw new Error('project column must not read this global hook') }) as never
type AttentionSnapshot = Parameters<Parameters<SidebarRootComponentProps['useSessionStatus']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: SidebarRootComponentProps['useSessionStatus'] = selector => selector(noAttention)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mountShell({ collapsed = false, width = 300, drawer = false, shortcuts = [], canStartSession = true, content }: {
  collapsed?: boolean
  width?: number
  drawer?: boolean
  shortcuts?: readonly ShortcutCatalogEntry[]
  canStartSession?: boolean
  content?: ReactNode
} = {}) {
  const startSession = vi.fn()
  const toggleSidebar = vi.fn()
  const trackEntryClick = vi.fn<SidebarRootComponentProps['trackEntryClick']>()
  let regionOwner: SidebarSectionOwnerProps | undefined
  let regionContext: SidebarSectionHookContext | undefined
  let current = { collapsed, width, drawer }
  const root = () => (
    <SidebarRoot
      drawer={current.drawer}
      collapsed={current.collapsed}
      width={current.width}
      rail={null}
      useContextMenu={contextMenuHook()}
      useSessions={neverHook}
      useSessionStatus={useSessionStatus}
      useSessionRetainInfo={neverHook}
      usePanelInfo={usePanelInfo}
      selectPanel={() => {}}
      usePanels={selector => selector([])}
      useEntryPins={selector => selector([])}
      setPinned={vi.fn()}
      useShortcuts={selector => selector(shortcuts)}
      useResource={useResource}
      useWorkspaces={neverHook}
      {...allowAllAccess}
      useRemoteAccess={() => canStartSession}
      startSession={startSession}
      toggleSidebar={toggleSidebar}
      trackEntryClick={trackEntryClick}
      t={t}
      renderFactorySlot={() => null}
      renderSlot={(
        key: 'sidebar.workspaces' | 'sidebar.brand.name',
        owner: unknown,
        opts?: { fallback?: ReactNode; hookContext?: unknown },
      ) => {
        if (key !== 'sidebar.workspaces') return opts?.fallback ?? null
        regionOwner = owner as SidebarSectionOwnerProps
        regionContext = opts?.hookContext as SidebarSectionHookContext | undefined
        return <div data-testid="region">{content}</div>
      }}
    />
  )
  const view = render(root())
  return {
    view,
    startSession,
    toggleSidebar,
    trackEntryClick,
    rerender(next: Partial<{ collapsed: boolean; width: number; drawer: boolean }>) {
      current = { ...current, ...next }
      view.rerender(root())
    },
    regionOwner: () => regionOwner,
    regionContext: () => regionContext,
  }
}

describe('NQ project column', () => {
  it('renders the Nous·Quest name beside its logo above the project list', () => {
    const h = mountShell()
    expect(screen.getByText('Nous·Quest')).toBeTruthy()
    const mark = h.view.container.querySelector('svg[viewBox="0 0 512 512"]')
    expect(mark?.getAttribute('width')).toBe('20')
    expect(mark?.getAttribute('height')).toBe('20')
    expect(mark?.getAttribute('aria-hidden')).toBe('true')
    expect(mark?.parentElement?.nextElementSibling?.textContent).toBe('Nous·Quest')
  })

  it('renders New Chat and the workspace region', () => {
    const h = mountShell({ content: <p>Workspace browser</p> })
    expect(screen.getByRole('button', { name: 'New session' })).toBeTruthy()
    expect(screen.getByText('Workspace browser')).toBeTruthy()
    const owner = h.regionOwner()
    expect(owner?.wide).toBe(true)
    expect(typeof owner?.expandSidebar).toBe('function')
    expect(h.regionContext()?.useSectionScroller).toBeTypeOf('function')
  })

  it('advertises the effective New Chat shortcut', () => {
    mountShell({ shortcuts: [{ id: 'session.new' as ShortcutCommandId, label: 'New session', aliases: [], keys: ['Mod', 'K'], aria: 'Mod+K', binding: null, modified: true, conflicts: [], issue: null }] })
    expect(screen.getByRole('button', { name: 'New session' }).getAttribute('aria-keyshortcuts')).toBe('Mod+K')
  })

  it('routes New Chat through its action and analytics', () => {
    const h = mountShell()
    fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    expect(h.trackEntryClick).toHaveBeenCalledWith({ menu_name: 'new_session', position: 'sidebar' })
    expect(h.startSession).toHaveBeenCalledTimes(1)
  })

  it('omits New Chat when session creation is unavailable', () => {
    mountShell({ canStartSession: false })
    expect(screen.queryByRole('button', { name: 'New session' })).toBeNull()
  })

  it('clamps workspace expansion to a collapsed column', () => {
    const h = mountShell({ collapsed: true })
    h.regionOwner()?.expandSidebar()
    expect(h.toggleSidebar).toHaveBeenCalledTimes(1)
    h.rerender({ collapsed: false })
    h.regionOwner()?.expandSidebar()
    expect(h.toggleSidebar).toHaveBeenCalledTimes(1)
  })

  it('keeps the project drawer modal and closes it on outside dismissal', () => {
    const h = mountShell({ drawer: true, content: <input aria-label="Search" /> })
    expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeTruthy()
    h.rerender({ collapsed: true })
    expect(screen.getByRole('dialog', { name: 'Navigation' }).getAttribute('aria-modal')).toBeNull()
  })

  it.each([false, true])('restores hidden project focus to the opener (drawer=%s)', (drawer) => {
    render(drawer ? <button data-sidebar-opener>Open sidebar</button> : <button data-sidebar-toggle>Open sidebar</button>)
    const opener = screen.getByRole('button', { name: 'Open sidebar' })
    opener.focus()
    const h = mountShell({ drawer })
    const inside = screen.getByRole('button', { name: 'New session' })
    inside.focus()
    expect(document.activeElement).toBe(inside)
    h.rerender({ collapsed: true, width: 0 })
    expect(document.activeElement).toBe(opener)
  })
})
