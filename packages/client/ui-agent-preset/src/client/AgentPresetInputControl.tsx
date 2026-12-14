/**
 * Compact composer mode trigger in `conversation.input.left` for switching
 * between the default NQ Standard preset and special operational presets
 * (Unlimited / Red-team) when deployed.
 *
 * Renders nothing unless at least one special preset (`unrestricted` or
 * `redteam`) is present in the host roster, keeping standard deployments
 * completely clutter-free.
 */

import { useEffect, useMemo, useState } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  IconAgentPresetOutlineRegular, IconChevronDownOutlineRegular, Menu, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { AgentPresetSeatState } from './seat-store.ts'
import type { AgentPresetOption } from './settings-store.ts'
import { presetDisplayText } from './locales.ts'
import css from './AgentPresetInputControl.module.css'

/** Preset ids exposed inside the composer special-mode selector (redteam temporarily hidden). */
const SPECIAL_MODE_IDS = new Set(['unrestricted'])

/** Registration-side business face for the composer mode control. */
export interface AgentPresetInputControlInjected {
  hooks: {
    /** Seat snapshot bound by the renderer as useAgentPresetSeat. */
    agentPresetSeat: SnapshotStore<AgentPresetSeatState>
  }
  /** Read the roster on mount. */
  load: () => Promise<void>
  /** Switch the current blank session's preset; resolves to refusal text or undefined. */
  select: (id: string) => Promise<string | undefined>
}

/** Full component props. */
export type AgentPresetInputControlProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'settings.agentPreset'>
  & InjectFace<AgentPresetInputControlInjected>

function shortModeLabel(
  option: AgentPresetOption | undefined,
  id: string,
  t: AgentPresetInputControlProps['t'],
): string {
  if (id === 'unrestricted') return t('unlimitedTitle')
  if (id === 'redteam') return t('redteamTitle')
  if (id === 'nq-standard') return t('inputModeStandard')
  return option === undefined ? id : presetDisplayText(option, t).name
}

/**
 * Render the composer's compact special-mode dropdown (Standard / Unlimited / Red-team).
 * @param props - composed slot props.
 * @returns The trigger + upward menu, or null when no special modes are deployed.
 */
export function AgentPresetInputControl({
  sessionId, useSessions, useAgentPresetSeat, load, select, t,
}: AgentPresetInputControlProps) {
  const state = useAgentPresetSeat(snapshot => snapshot)
  const session = useSessions(snapshot => snapshot.byId[sessionId])
  const [open, setOpen] = useState(false)

  useEffect(() => {
    void load()
  }, [load])

  const specialOptions = useMemo(
    () => state.options.filter(option => SPECIAL_MODE_IDS.has(option.id)),
    [state.options],
  )
  const defaultOption = useMemo(
    () => state.options.find(option => option.id === 'nq-standard')
      ?? state.options.find(option => !SPECIAL_MODE_IDS.has(option.id) && option.id !== 'nq-chrome' && option.id !== 'redteam'),
    [state.options],
  )
  const menuOptions = useMemo(() => {
    if (specialOptions.length === 0) return []
    return defaultOption === undefined ? specialOptions : [defaultOption, ...specialOptions]
  }, [defaultOption, specialOptions])

  const sessionPreset = typeof session?.projectionValues?.agentPreset === 'string'
    ? session.projectionValues.agentPreset
    : undefined
  const activeId = sessionPreset ?? (state.current || defaultOption?.id || 'nq-standard')
  const locked = session !== undefined && !session.blank

  useEffect(() => {
    if (locked) setOpen(false)
  }, [locked])

  if (menuOptions.length === 0) return null

  const activeOption = menuOptions.find(option => option.id === activeId)
    ?? state.options.find(option => option.id === activeId)
  const triggerLabel = shortModeLabel(activeOption, activeId, t)
  const toneClass = activeId === 'redteam'
    ? css.triggerRedteam
    : activeId === 'unrestricted'
      ? css.triggerUnlimited
      : undefined
  const tip = locked ? t('inputModeLocked') : t('inputModeHint')

  return (
    <Menu
      open={open && !locked}
      onClose={() => { setOpen(false) }}
      side="top"
      align="start"
      portal
      items={menuOptions.map((option) => {
        const display = presetDisplayText(option, t)
        const name = option.id === 'unrestricted'
          ? t('unlimitedTitle')
          : option.id === 'redteam'
            ? t('redteamTitle')
            : display.name
        return {
          id: option.id,
          label: (
            <span className={css.item}>
              <span className={css.itemName}>{name}</span>
              <span className={css.itemDesc}>{display.description ?? t('noDescription')}</span>
            </span>
          ),
        }
      })}
      selectedId={activeId}
      onSelect={(id) => {
        setOpen(false)
        if (id !== activeId) void select(id)
      }}
      anchor={(
        <Tooltip label={tip} side="top" delayMs={400} portal>
          <button
            type="button"
            className={[css.trigger, toneClass].filter(Boolean).join(' ')}
            aria-haspopup="menu"
            aria-expanded={open && !locked}
            aria-label={`${triggerLabel} · ${tip}`}
            disabled={locked || state.busy}
            onClick={() => { setOpen(value => !value) }}
          >
            <span className={css.triggerIcon} aria-hidden>
              <IconAgentPresetOutlineRegular size={14} />
            </span>
            <span className={css.triggerLabel}>{triggerLabel}</span>
            {!locked && (
              <span className={[css.chevron, open ? css.chevronOpen : undefined].filter(Boolean).join(' ')} aria-hidden>
                <IconChevronDownOutlineRegular size={12} />
              </span>
            )}
          </button>
        </Tooltip>
      )}
    />
  )
}
