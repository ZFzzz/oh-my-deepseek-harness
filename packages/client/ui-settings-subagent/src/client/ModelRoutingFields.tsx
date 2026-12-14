/** Role-based model routing: lead thinking/planning, default subagent execution, and dedicated vision model. */

import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  subagentModelKey,
  type ModelRouteTarget,
  type SubagentModelSelectionCardFace,
  type SubagentModelSelectionCardState,
} from './subagent-model-selection-card-controller.ts'
import css from './SubagentRolesFields.module.css'

export type ModelRoutingSlot = 'thinkingModel' | 'executionModel' | 'visionModel'

export type ModelRoutingFieldsProps = PropsLocale<'settings.subagent'>
  & Pick<SubagentModelSelectionCardFace, 'retryCatalog'>
  & {
    state: SubagentModelSelectionCardState
    toggleThinkExecuteMode?: (() => void) | undefined
    setRoutingModel?: ((slot: ModelRoutingSlot, key: string) => void) | undefined
  }

function routeKeyOf(target: ModelRouteTarget | undefined): string {
  return target === undefined ? '' : subagentModelKey({ provider: target.provider, model: target.model })
}

export function ModelRoutingFields(props: ModelRoutingFieldsProps) {
  const { t, state, toggleThinkExecuteMode, setRoutingModel } = props
  const disabled = !state.writable || state.saving
  const routing = state.routing ?? {}

  const slots: readonly {
    slot: ModelRoutingSlot
    label: 'routingThinkingModel' | 'routingExecutionModel' | 'routingVisionModel'
    help: 'routingThinkingModelHelp' | 'routingExecutionModelHelp' | 'routingVisionModelHelp'
    inherit: 'routingFollowSession' | 'routingFollowParent' | 'routingVisionOff'
    target: ModelRouteTarget | undefined
  }[] = [
    {
      slot: 'thinkingModel',
      label: 'routingThinkingModel',
      help: 'routingThinkingModelHelp',
      inherit: 'routingFollowSession',
      target: routing.thinkingModel,
    },
    {
      slot: 'executionModel',
      label: 'routingExecutionModel',
      help: 'routingExecutionModelHelp',
      inherit: 'routingFollowParent',
      target: routing.executionModel,
    },
    {
      slot: 'visionModel',
      label: 'routingVisionModel',
      help: 'routingVisionModelHelp',
      inherit: 'routingVisionOff',
      target: routing.visionModel,
    },
  ]

  return (
    <div className={css.roles}>
      <p className={css.hint}>{t('routingIntro')}</p>

      <div className={css.row} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className={css.field}>
          <span>{t('routingThinkExecuteToggle')}</span>
          <small className={css.hint}>{t('routingThinkExecuteHelp')}</small>
        </div>
        <Switch
          checked={routing.thinkPlanDelegateExecute === true}
          label={t('routingThinkExecuteToggle')}
          disabled={disabled}
          onChange={() => { toggleThinkExecuteMode?.() }}
        />
      </div>

      {slots.map(({ slot, label, help, inherit, target }) => {
        const selectedKey = routeKeyOf(target)
        const selected = target === undefined
          ? undefined
          : state.candidates.find(candidate => candidate.provider === target.provider && candidate.model === target.model)
        const unavailable = selected?.available === false
        const options = state.candidates.filter(candidate => candidate.available || candidate.key === selectedKey)
        return (
          <label key={slot} className={css.field}>
            <span>{t(label)}</span>
            <select
              className={css.select}
              aria-label={t(label)}
              disabled={disabled}
              value={selectedKey}
              onChange={(event) => { setRoutingModel?.(slot, event.target.value) }}
            >
              <option value="">{t(inherit)}</option>
              {options.map(candidate => (
                <option key={candidate.key} value={candidate.key} disabled={!candidate.available}>
                  {`${candidate.providerName} · ${candidate.modelName}${candidate.available ? '' : ` (${t('subagentModelSelectionUnavailable')})`}`}
                </option>
              ))}
            </select>
            <small className={css.hint}>
              {unavailable ? t('subagentRoleModelUnavailable') : t(help)}
            </small>
          </label>
        )
      })}

      {!state.enabled && state.roles.length === 0 && state.catalogStatus === 'loading'
        ? <p className={css.hint} role="status">{t('subagentModelSelectionLoading')}</p>
        : null}
      {!state.enabled && state.roles.length === 0 && state.catalogStatus === 'error'
        ? (
          <div className={css.catalogError} role="alert">
            <span>{t('subagentModelSelectionLoadFailed')}</span>
            <Button variant="ghost" size="sm" disabled={disabled} onClick={props.retryCatalog}>
              {t('subagentModelSelectionRetry')}
            </Button>
          </div>
        )
        : null}
      {!state.enabled && state.roles.length === 0 && state.catalogStatus === 'ready' && state.candidates.length === 0
        ? (
          <div className={css.row} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <p className={css.hint}>{t('subagentModelSelectionEmpty')}</p>
            <Button variant="ghost" size="sm" disabled={disabled} onClick={props.retryCatalog}>
              {t('subagentModelSelectionRetry')}
            </Button>
          </div>
        )
        : null}
    </div>
  )
}
