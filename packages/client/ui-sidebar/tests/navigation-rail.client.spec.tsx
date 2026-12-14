// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { allowAllAccess, contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { NavigationRail, type NavigationRailProps } from '../src/client/NavigationRail.tsx'
import { en } from '../src/client/locales.ts'

const neverHook = (() => { throw new Error('not used by the navigation rail') }) as never
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const t: NavigationRailProps['t'] = makeTranslate({ ...commonEn, ...en })

afterEach(cleanup)

describe('NQ navigation rail', () => {
  it.each([false, true])('shows an operable sidebar toggle without brand artwork when collapsed=%s', (collapsed) => {
    const renderSlot = vi.fn<NavigationRailProps['renderSlot']>(() => null)
    const toggleSidebar = vi.fn()
    const view = render(
      <NavigationRail
        collapsed={collapsed}
        useContextMenu={contextMenuHook()}
        useSessions={neverHook}
        useSessionStatus={neverHook}
        useSessionRetainInfo={neverHook}
        usePanelInfo={selector => selector({ activePanelId: null })}
        usePanels={selector => selector([])}
        useEntryPins={selector => selector([])}
        useShortcuts={selector => selector([])}
        useResource={useResource}
        useWorkspaces={neverHook}
        {...allowAllAccess}
        setPinned={vi.fn()}
        startSession={vi.fn()}
        toggleSidebar={toggleSidebar}
        selectPanel={vi.fn()}
        trackEntryClick={vi.fn()}
        t={t}
        renderSlot={renderSlot}
        renderFactorySlot={() => null}
      />,
    )
    const toggle = screen.getByRole('button', { name: collapsed ? t('toggle.open') : t('toggle.collapse') })
    expect(toggle.querySelectorAll('svg')).toHaveLength(1)
    expect(view.container.querySelector('svg[viewBox="0 0 512 512"]')).toBeNull()
    expect(renderSlot.mock.calls.some(([name]) => name === 'sidebar.brand.mark')).toBe(false)
    fireEvent.click(toggle)
    expect(toggleSidebar).toHaveBeenCalledOnce()
  })
})
