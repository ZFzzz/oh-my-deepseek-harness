/**
 * Persistent NQ navigation rail: the fixed global controls formerly embedded in
 * the sidebar's collapsed state. Project/session browsing remains in SidebarRoot.
 */
import clsx from 'clsx'
import {
  IconNewChatOutlineRegular, IconPanelLeftOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
import type {
  SidebarRootInjected,
} from './contract/slots.ts'
import { FIXED_PANEL_ID } from './panel-pins.ts'
import css from './NavigationRail.module.css'

/** Full props for the root-owned shell rail. */
export type NavigationRailProps =
  & PropsRuntime<'shell.rail'>
  & PropsRenderSlots<'sidebar.brand.mark' | 'sidebar.footer.action' | 'sidebar.settings' | 'sidebar.toggle.badge'>
  & PropsRenderFactories
  & PropsLocale<'sidebar'>
  & InjectFace<SidebarRootInjected>

/** Analytics category of an official panel; other panels stay unreported. */
function officialEntry(id: string): 'plugin' | 'cron' | undefined {
  if (id === 'plugins') return 'plugin'
  return id === 'schedules' ? 'cron' : undefined
}

/** Render the persistent 56px navigation rail. */
export function NavigationRail({
  collapsed,
  startSession,
  toggleSidebar,
  selectPanel,
  trackEntryClick,
  usePanels,
  useEntryPins,
  useShortcuts,
  usePanelInfo,
  useRemoteAccess,
  t,
  renderSlot,
  renderFactorySlot,
}: NavigationRailProps) {
  const panels = usePanels(snapshot => snapshot)
  const unpinned = useEntryPins(ids => ids)
  const activePanelId = usePanelInfo(info => info.activePanelId)
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
  const newShortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
  const canStartSession = useRemoteAccess('session/create')
  const toggleLabel = collapsed ? t('toggle.open') : t('toggle.collapse')

  return (
    <div className={css.rail}>
      <Tooltip label={toggleLabel} shortcutKeys={shortcut?.keys} delayMs={500} side="right">
        <button
          data-sidebar-toggle
          type="button"
          className={css.railButton}
          aria-label={toggleLabel}
          aria-keyshortcuts={shortcut?.aria}
          onClick={() => { toggleSidebar() }}
        >
          <IconPanelLeftOutlineRegular size={21} />
          {renderSlot('sidebar.toggle.badge', {})}
        </button>
      </Tooltip>

      {canStartSession && (
        <Tooltip label={t('session.new.label')} shortcutKeys={newShortcut?.keys} delayMs={500} side="right">
          <button
            type="button"
            className={css.railButton}
            aria-label={t('session.new.label')}
            aria-keyshortcuts={newShortcut?.aria}
            onClick={() => {
              trackEntryClick({ menu_name: 'new_session', position: 'sidebar' })
              startSession()
            }}
          >
            <IconNewChatOutlineRegular size={21} />
          </button>
        </Tooltip>
      )}

      <div className={css.railPanels}>
        {panels.length > 0 ? (
          <nav aria-label={t('panels.label')}>
            {panels.filter(({ id }) => id === FIXED_PANEL_ID || !unpinned.includes(id)).map(({ id, label }) => {
              const active = id === activePanelId
              return (
                <Tooltip key={id} label={label} delayMs={500} side="right">
                  <button
                    type="button"
                    className={clsx(css.railButton, active && css.active)}
                    aria-label={label}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      const entry = officialEntry(id)
                      if (entry !== undefined) trackEntryClick({ menu_name: entry, position: 'sidebar' })
                      selectPanel(id)
                    }}
                  >
                    {renderFactorySlot('sidebar.panel.icon', { id, size: 21, active })}
                  </button>
                </Tooltip>
              )
            })}
          </nav>
        ) : null}

      </div>
      <div className={css.railFoot}>
        {renderSlot('sidebar.footer.action', { wide: false })}
        {renderSlot('sidebar.settings', { wide: false })}
      </div>
    </div>
  )
}
