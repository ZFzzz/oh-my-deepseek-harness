// @vitest-environment jsdom
import type { ReactNode } from 'react'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { allowAllAccess, contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SidebarRootComponentProps } from '../src/client/contract/slots.ts'
import { SidebarRoot } from '../src/client/SidebarRoot.tsx'
import { en } from '../src/client/locales.ts'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'

const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })
const t: SidebarRootComponentProps['t'] = makeTranslate({ ...commonEn, ...en })
const neverHook = (() => { throw new Error('not used') }) as never
type AttentionSnapshot = Parameters<Parameters<SidebarRootComponentProps['useSessionStatus']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()

describe('NQ project column snapshots', () => {
  it('renders the project list shell', () => {
    const view = render(
      <SidebarRoot
        collapsed={false} width={344} drawer={false}
        rail={null}
        useContextMenu={contextMenuHook()}
        useSessions={neverHook}
        useSessionStatus={selector => selector(noAttention)}
        useSessionRetainInfo={neverHook}
        usePanelInfo={usePanelInfo}
        selectPanel={() => {}}
        usePanels={selector => selector([])}
        useEntryPins={selector => selector([])}
        setPinned={vi.fn()}
        useShortcuts={selector => selector([])}
        useResource={useResource}
        useWorkspaces={neverHook}
        {...allowAllAccess}
        startSession={vi.fn()} toggleSidebar={vi.fn()} trackEntryClick={vi.fn()} t={t}
        renderFactorySlot={() => null}
        renderSlot={(key: string, _owner: unknown, opts?: { fallback?: ReactNode }) => key === 'sidebar.workspaces' ? <div data-testid="workspace-region" /> : (opts?.fallback ?? null)}
      />,
    )
    expect(view.container.firstChild).toMatchSnapshot('nq project column')
    cleanup()
  })
})
