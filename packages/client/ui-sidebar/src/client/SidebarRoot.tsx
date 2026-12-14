/**
 * NQ project/session column. Global navigation and Settings live in the
 * persistent shell rail; this column owns New Chat and the workspace browser.
 * The frame collapses this column to zero width while the rail remains visible.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  IconNewChatOutlineMedium, focusWithoutRing, isBehindModal, ShortcutKeys, Tooltip, useModalLayer,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { SidebarRootComponentProps, SidebarSectionHookContext } from './contract/slots.ts'
import { createScrollHandoff } from './scroll-handoff.ts'
import { NousQuestMark } from './NousQuestBrand.tsx'
import css from './SidebarRoot.module.css'

/**
 * How long the column's scrollbars stay drawn after the pointer leaves it. The
 * bar is a pointer affordance here, and hiding it on leave avoids a blink while
 * the pointer only crosses the column edge.
 */
const SCROLLBAR_LINGER_MS = 2000

/**
 * Render the NQ project/session list shell.
 * @param props - composed slot props (runtime share + injected callbacks).
 * @returns the project-column element tree.
 */
export function SidebarRoot(props: SidebarRootComponentProps) {
  const {
    collapsed,
    width,
    drawer,
    rail,
    startSession,
    toggleSidebar,
    trackEntryClick,
    useShortcuts,
    useRemoteAccess,
    t,
    renderSlot,
  } = props
  const newShortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
  const canStartSession = useRemoteAccess('session/create')
  const [scrollHandoff] = useState(createScrollHandoff)
  const sectionHookContext = useMemo<SidebarSectionHookContext>(
    () => ({ useSectionScroller: scrollHandoff.useSectionScroller }), [scrollHandoff],
  )
  const column = useRef<HTMLDivElement>(null)
  useModalLayer(column, drawer && !collapsed, toggleSidebar)
  useLayoutEffect(() => {
    if (!collapsed) return
    const opener = drawer
      ? column.current?.ownerDocument.querySelector<HTMLElement>('[data-sidebar-opener]')
      : column.current?.ownerDocument.querySelector<HTMLElement>('[data-sidebar-toggle]')
    if (opener != null && !isBehindModal(opener)) focusWithoutRing(opener, { preventScroll: true })
  }, [drawer, collapsed])
  const [pointerInside, setPointerInside] = useState(false)
  const lingerTimer = useRef<number | undefined>(undefined)
  const armLinger = (): void => {
    if (lingerTimer.current !== undefined) return
    lingerTimer.current = window.setTimeout(() => {
      lingerTimer.current = undefined
      setPointerInside(false)
    }, SCROLLBAR_LINGER_MS)
  }
  const cancelLinger = (): void => {
    window.clearTimeout(lingerTimer.current)
    lingerTimer.current = undefined
  }
  useEffect(() => {
    if (!pointerInside) return
    const onMove = (event: PointerEvent): void => {
      const rect = column.current?.getBoundingClientRect()
      /* v8 ignore next -- the listener only exists while the column is mounted. */
      if (rect === undefined) return
      const inside = event.clientX >= rect.left && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom
      if (inside) cancelLinger()
      else armLinger()
    }
    document.addEventListener('pointermove', onMove)
    return () => {
      document.removeEventListener('pointermove', onMove)
      cancelLinger()
    }
  }, [pointerInside])

  const body = (
    <>
      <div className={css.brandHeader} data-window-drag>
        <span className={css.brandLogo}><NousQuestMark size={20} /></span>
        <span className={css.brandName}>
          {renderSlot('sidebar.brand.name', {}, { fallback: 'Nous·Quest' })}
        </span>
      </div>

      {canStartSession && (
        <Tooltip label={t('session.new.label')} shortcutKeys={newShortcut?.keys} delayMs={500} side="bottom" portal={drawer}>
          <button
            type="button"
            className={css.newSession}
            aria-label={t('session.new.label')}
            aria-keyshortcuts={newShortcut?.aria}
            onClick={() => {
              trackEntryClick({ menu_name: 'new_session', position: 'sidebar' })
              startSession()
            }}
          >
            <span className={css.newSessionLabelMask}><span className={css.newSessionContent}>
              <IconNewChatOutlineMedium size={14} />
              <span className={css.newSessionLabel}>{t('session.new')}</span>
            </span></span>
            {newShortcut !== undefined && newShortcut.keys.length > 0 && <span className={css.newSessionShortcut} aria-hidden="true">
              <ShortcutKeys keys={newShortcut.keys} />
            </span>}
          </button>
        </Tooltip>
      )}

      <div className={css.scrollRegion}>
        <div
          ref={scrollHandoff.bindViewportRef}
          className={css.scrollArea}
          data-sidebar-scrollport=""
        >
          <div className={css.regionArea}>
            {renderSlot('sidebar.workspaces', {
              // A zero-width folded track keeps the compact layout; the wide
              // entry animation belongs to an actual expand.
              wide: !collapsed,
              expandSidebar: () => { if (collapsed) toggleSidebar() },
            }, { hookContext: sectionHookContext })}
          </div>
        </div>
        <span className={css.scrollFade} aria-hidden="true" />
      </div>
    </>
  )

  return (
    <div
      ref={column}
      role={drawer ? 'dialog' : undefined}
      data-shortcut-modal={drawer ? 'sidebar' : undefined}
      aria-modal={drawer && !collapsed ? true : undefined}
      aria-label={drawer ? t('navigation.label') : undefined}
      tabIndex={drawer ? -1 : undefined}
      className={clsx(css.root, drawer && css.drawer, !pointerInside && css.quietBars)}
      style={{ width }}
      onPointerEnter={() => {
        cancelLinger()
        setPointerInside(true)
      }}
      onPointerLeave={() => { armLinger() }}
    >
      {drawer ? (
        <>
          <div className={css.drawerRail}>{rail}</div>
          <div className={css.drawerBody}>{body}</div>
        </>
      ) : body}
    </div>
  )
}
