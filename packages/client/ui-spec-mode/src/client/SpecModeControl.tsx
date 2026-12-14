import { useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  IconChevronDownOutlineRegular,
  IconDeliverDocRegular,
  IconUsersOutlineRegular,
  Menu,
  RiskConfirmation,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
// Type-only: pulls the ui-conversation SlotMap merge (the input.left seat).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-agent-team/client'
import type {} from '@deepseek-ai/dsh-plan-mode/client'
import type {} from '@deepseek-ai/dsh-agent'
import type { SpecSwitchInjected } from './index.ts'
import css from './SpecModeControl.module.css'

/** Full composer work-mode selector props. */
export type SpecModeSwitchProps =
  PropsRuntime<'conversation.input.left'> & InjectFace<SpecSwitchInjected> & PropsLocale<'spec'>

type WorkflowMode = 'standard' | 'grill' | 'spec'

const STANDARD_GLYPH = (
  <svg viewBox="0 0 16 16" width="14" height="14" focusable="false" aria-hidden="true">
    <path
      fill="currentColor"
      d="M8.5 1.8a.6.6 0 0 0-1 0L6.1 5.1 2.8 6.5a.6.6 0 0 0 0 1l3.3 1.4 1.4 3.3a.6.6 0 0 0 1 0l1.4-3.3 3.3-1.4a.6.6 0 0 0 0-1L9.9 5.1 8.5 1.8Z"
    />
  </svg>
)

const GRILL_GLYPH = (
  <svg viewBox="0 0 16 16" width="14" height="14" focusable="false" aria-hidden="true">
    <path
      fill="currentColor"
      d="M8 1.1c.4 2.4-1 3.2-2.1 4.6-.8 1-1.2 1.9-1.2 3a3.3 3.3 0 0 0 6.6 0c0-1.5-.8-2.6-1.7-3.5.1 1.1-.4 1.7-.9 2.1.1-2.4-.8-4.6-.7-6.2ZM8 13a1.8 1.8 0 0 1-1.8-1.8c0-.8.3-1.3.9-2.1.1 1 .6 1.5 1.2 1.9.4-.3.7-.6.9-1.1.4.4.6.9.6 1.3A1.8 1.8 0 0 1 8 13Z"
    />
  </svg>
)

const SPEC_GLYPH = <IconDeliverDocRegular size={14} />
const TEAM_GLYPH = <IconUsersOutlineRegular size={14} />
const REA_GLYPH = (
  <svg viewBox="0 0 16 16" width="14" height="14" focusable="false" aria-hidden="true">
    <path
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M5.5 4.2 2.2 8l3.3 3.8M10.5 4.2 13.8 8l-3.3 3.8M9 2.8 7 13.2"
    />
  </svg>
)
const PONYTAIL_GLYPH = (
  <svg viewBox="0 0 16 16" width="14" height="14" focusable="false" aria-hidden="true">
    <path
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M12.8 3.2C8.4 3.4 4.5 6.4 3.4 11.4c-.2.7-.2 1.1-.2 1.4 3.7-.4 7.7-2.2 9.2-6.2.3-.9.5-2.1.4-3.4ZM3.2 12.8 8.8 7.2"
    />
  </svg>
)
const REA_CHANGED_EVENT = 'nq-rea-state-changed'

/**
 * Unified composer work-mode selector (Plan A):
 * - 3 mutually exclusive workflow modes: Standard / Clarify-first (Grill-me) / Spec
 * - 1 composable toggle: Multi-agent team collaboration (+ shortcut to open the collaboration room)
 * Renders nothing when the host composition mounts no `spec` projection.
 */
export function SpecModeSwitch({
  sessionId,
  useProjection,
  useSession,
  useSessions,
  dispatch,
  selectTeamMode,
  openRoom,
  t,
}: SpecModeSwitchProps) {
  const spec = useProjection('spec')
  const plan = useProjection('plan')
  const team = useProjection('agentTeam')
  const modelSelection = useProjection('modelSelection')
  const addressedChild = useSession?.(snapshot => snapshot.subagent !== null) ?? false
  const listedChild = useSessions?.(state => state.byId[sessionId]?.origin === 'subagent') ?? false
  const isSubagent = addressedChild || listedChild

  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [confirmTeamDisable, setConfirmTeamDisable] = useState(false)
  const [confirmReaEnable, setConfirmReaEnable] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const [reaState, setReaState] = useState<{ available: boolean; enabled: boolean }>({ available: false, enabled: false })
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  useEffect(() => {
    if (isSubagent || typeof fetch !== 'function') return
    let cancelled = false
    const loadStatus = async (): Promise<void> => {
      try {
        const res = await fetch('/nq-rea/status', { credentials: 'same-origin' })
        if (!res.ok) return
        const data = await res.json() as { ok?: boolean; enabled?: boolean }
        if (!cancelled && aliveRef.current && data.ok === true && typeof data.enabled === 'boolean') {
          setReaState({ available: true, enabled: data.enabled })
        }
      } catch {
        // REA endpoint absent in non-NQ deployments.
      }
    }
    void loadStatus()
    const onChanged = (event: Event): void => {
      const detail = (event as CustomEvent<{ enabled?: boolean }>).detail
      if (typeof detail?.enabled === 'boolean') {
        setReaState({ available: true, enabled: detail.enabled })
      }
    }
    window.addEventListener(REA_CHANGED_EVENT, onChanged)
    return () => {
      cancelled = true
      window.removeEventListener(REA_CHANGED_EVENT, onChanged)
    }
  }, [isSubagent])

  if (spec === undefined) return null

  const activeWorkflow: WorkflowMode = spec.active ? 'spec' : spec.grillActive ? 'grill' : 'standard'
  const ponytailActive = spec.ponytailActive === true
  const teamAvailable = !isSubagent && team !== undefined && selectTeamMode !== undefined
  const teamActive = teamAvailable && team.enabled

  const runSequence = async (lines: readonly string[]): Promise<void> => {
    setPending(true)
    setFailure(null)
    try {
      for (const line of lines) {
        const error = await dispatch(line)
        if (!aliveRef.current) return
        if (error !== null) {
          setFailure(error)
          return
        }
      }
    } catch (reason: unknown) {
      if (!aliveRef.current) return
      setFailure(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (aliveRef.current) setPending(false)
    }
  }

  const runTeamToggle = async (enabled: boolean): Promise<void> => {
    if (selectTeamMode === undefined) return
    setPending(true)
    setFailure(null)
    try {
      const error = await selectTeamMode(enabled)
      if (!aliveRef.current) return
      if (error !== null) setFailure(error)
    } catch (reason: unknown) {
      if (!aliveRef.current) return
      setFailure(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (aliveRef.current) setPending(false)
    }
  }

  const selectWorkflow = (target: WorkflowMode): void => {
    const lines: string[] = []
    if (plan?.active) lines.push('/plan off')
    if (target === 'standard') {
      if (spec.active) lines.push('/spec off')
      if (spec.grillActive) lines.push('/grill off')
    } else if (target === 'grill') {
      if (spec.active) lines.push('/spec off')
      if (!spec.grillActive) lines.push('/grill on')
    } else {
      if (spec.grillActive) lines.push('/grill off')
      if (!spec.active) lines.push('/spec on')
    }
    if (lines.length === 0) return
    void runSequence(lines)
  }

  const runReaToggle = async (enabled: boolean): Promise<void> => {
    setPending(true)
    setFailure(null)
    try {
      const res = await fetch('/nq-rea/toggle', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean; enabled?: boolean; error?: string }
      if (!aliveRef.current) return
      if (!res.ok || data.ok !== true) {
        setFailure(data.error ?? `HTTP ${res.status}`)
        return
      }
      const next = Boolean(data.enabled)
      setReaState({ available: true, enabled: next })
      window.dispatchEvent(new CustomEvent(REA_CHANGED_EVENT, { detail: { enabled: next } }))
    } catch (reason: unknown) {
      if (!aliveRef.current) return
      setFailure(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (aliveRef.current) setPending(false)
    }
  }

  const handleSelect = (id: string): void => {
    setOpen(false)
    if (id === 'standard' || id === 'grill' || id === 'spec') {
      selectWorkflow(id)
      return
    }
    if (id === 'ponytail-toggle') {
      void runSequence([ponytailActive ? '/ponytail off' : '/ponytail on'])
      return
    }
    if (id === 'team-toggle' && teamAvailable) {
      if (team.enabled && modelSelection?.lastUsed != null) {
        setAcknowledged(false)
        setConfirmTeamDisable(true)
        return
      }
      void runTeamToggle(!team.enabled)
      return
    }
    if (id === 'team-room' && openRoom !== undefined) {
      openRoom()
      return
    }
    if (id === 'rea-toggle' && reaState.available) {
      if (!reaState.enabled) {
        setAcknowledged(false)
        setConfirmReaEnable(true)
        return
      }
      void runReaToggle(false)
    }
  }

  const workflowOption = (id: WorkflowMode, labelKey: 'mode.standard.label' | 'mode.grill.label' | 'mode.spec.label', descKey: 'mode.standard.desc' | 'mode.grill.desc' | 'mode.spec.desc', icon: typeof STANDARD_GLYPH): MenuEntry => ({
    id,
    icon,
    label: (
      <span className={css.optionContent}>
        <span className={css.optionTitle}>{t(labelKey)}</span>
        <span className={css.optionDesc}>{t(descKey)}</span>
      </span>
    ),
  })

  const items: MenuEntry[] = [
    { type: 'label', id: 'workflow-heading', text: t('mode.section.workflow') },
    workflowOption('standard', 'mode.standard.label', 'mode.standard.desc', STANDARD_GLYPH),
    workflowOption('grill', 'mode.grill.label', 'mode.grill.desc', GRILL_GLYPH),
    workflowOption('spec', 'mode.spec.label', 'mode.spec.desc', SPEC_GLYPH),
    { type: 'separator', id: 'team-separator' },
    { type: 'label', id: 'team-heading', text: t('mode.section.team') },
    {
      id: 'ponytail-toggle',
      icon: PONYTAIL_GLYPH,
      label: (
        <span className={css.optionContent}>
          <span className={css.optionTitleRow}>
            <span className={css.optionTitle}>{t('mode.ponytail.label')}</span>
            <span className={css.statusPill} data-on={ponytailActive ? 'true' : 'false'}>
              {t(ponytailActive ? 'mode.team.on' : 'mode.team.off')}
            </span>
          </span>
          <span className={css.optionDesc}>{t('mode.ponytail.desc')}</span>
        </span>
      ),
    },
  ]

  if (teamAvailable) {
    items.push({
      id: 'team-toggle',
      icon: TEAM_GLYPH,
      disabled: modelSelection === undefined,
      label: (
        <span className={css.optionTitleRow}>
          <span className={css.optionTitle}>{t('mode.team.label')}</span>
          <span className={css.statusPill} data-on={team.enabled ? 'true' : 'false'}>
            {t(team.enabled ? 'mode.team.on' : 'mode.team.off')}
          </span>
        </span>
      ),
    })
    if (team.enabled && openRoom !== undefined) {
      items.push({
        id: 'team-room',
        label: t('mode.team.openRoom'),
      })
    }
  }

  if (reaState.available) {
    items.push({
      id: 'rea-toggle',
      icon: REA_GLYPH,
      label: (
        <span className={css.optionContent}>
          <span className={css.optionTitleRow}>
            <span className={css.optionTitle}>{t('mode.rea.label')}</span>
            <span className={css.statusPill} data-on={reaState.enabled ? 'true' : 'false'}>
              {t(reaState.enabled ? 'mode.team.on' : 'mode.team.off')}
            </span>
          </span>
          <span className={css.optionDesc}>{t('mode.rea.desc')}</span>
        </span>
      ),
    })
  }

  const currentLabel = activeWorkflow === 'spec'
    ? t('mode.spec.label')
    : activeWorkflow === 'grill'
      ? t('mode.grill.label')
      : t('mode.standard.label')
  const currentGlyph = activeWorkflow === 'spec'
    ? SPEC_GLYPH
    : activeWorkflow === 'grill'
      ? GRILL_GLYPH
      : STANDARD_GLYPH
  const reaActive = reaState.available && reaState.enabled
  const isHighlighted = activeWorkflow !== 'standard' || ponytailActive || teamActive || reaActive
  const badges = [
    ponytailActive ? t('mode.ponytail.badge') : null,
    teamActive ? t('mode.team.badge') : null,
    reaActive ? t('mode.rea.badge') : null,
  ].filter(Boolean)
  const ariaName = badges.length > 0 ? `${currentLabel} · ${badges.join(' · ')}` : currentLabel

  return (
    <span className={css.wrap}>
      <Menu
        open={open}
        items={items}
        selectedId={activeWorkflow}
        onSelect={handleSelect}
        onClose={() => { setOpen(false) }}
        side="top"
        portal
        anchor={
          <button
            type="button"
            className={css.trigger}
            data-active={isHighlighted ? 'true' : 'false'}
            aria-label={t('mode.aria', { name: ariaName })}
            aria-busy={pending || undefined}
            disabled={pending}
            onClick={() => { setOpen(value => !value) }}
          >
            <span className={css.glyph} aria-hidden>{currentGlyph}</span>
            <span className={css.triggerLabel}>{currentLabel}</span>
            {ponytailActive ? <span className={css.ponytailBadge}>{t('mode.ponytail.badge')}</span> : null}
            {teamActive ? <span className={css.teamBadge}>{t('mode.team.badge')}</span> : null}
            {reaActive ? <span className={css.reaBadge}>{t('mode.rea.badge')}</span> : null}
            <span className={open ? `${css.chevron} ${css.chevronOpen}` : css.chevron} aria-hidden>
              <IconChevronDownOutlineRegular />
            </span>
          </button>
        }
      />
      {failure !== null && <span className={css.error} role="status" title={failure}>{t('mode.failed')}</span>}
      {confirmTeamDisable && (
        <RiskConfirmation
          open
          title={t('mode.team.disableConfirmTitle')}
          description={t('mode.team.disableConfirmDesc')}
          acknowledgeLabel={t('mode.team.disableConfirmAck')}
          cancelLabel={t('mode.team.disableConfirmCancel')}
          closeLabel={t('mode.close')}
          confirmLabel={t('mode.team.disableConfirmAction')}
          acknowledged={acknowledged}
          disabled={pending}
          onAcknowledgedChange={setAcknowledged}
          onCancel={() => { setConfirmTeamDisable(false); setAcknowledged(false) }}
          onConfirm={() => {
            setConfirmTeamDisable(false)
            setAcknowledged(false)
            void runTeamToggle(false)
          }}
        />
      )}
      {confirmReaEnable && (
        <RiskConfirmation
          open
          title={t('mode.rea.enableConfirmTitle')}
          description={t('mode.rea.enableConfirmDesc')}
          acknowledgeLabel={t('mode.rea.enableConfirmAck')}
          cancelLabel={t('mode.team.disableConfirmCancel')}
          closeLabel={t('mode.close')}
          confirmLabel={t('mode.rea.enableConfirmAction')}
          acknowledged={acknowledged}
          disabled={pending}
          onAcknowledgedChange={setAcknowledged}
          onCancel={() => { setConfirmReaEnable(false); setAcknowledged(false) }}
          onConfirm={() => {
            setConfirmReaEnable(false)
            setAcknowledged(false)
            void runReaToggle(true)
          }}
        />
      )}
    </span>
  )
}
