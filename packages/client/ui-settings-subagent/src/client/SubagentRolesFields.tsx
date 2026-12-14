/** Reusable team roles edited with the model-selection settings draft. */

import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  subagentModelKey,
  type SubagentModelSelectionCardFace,
  type SubagentModelSelectionCardState,
} from './subagent-model-selection-card-controller.ts'
import css from './SubagentRolesFields.module.css'

/** Role state and controller-owned edit actions for the settings renderer. */
export type SubagentRolesFieldsProps = PropsLocale<'settings.subagent'>
  & Pick<SubagentModelSelectionCardFace, 'addRole' | 'editRole' | 'setRoleModel' | 'setRoleReasoningEffort' | 'removeRole' | 'retryCatalog'>
  & { state: SubagentModelSelectionCardState }

/**
 * Render role instructions and optional per-role model defaults.
 * @param props - Locale, current draft, and staged edit actions.
 * @returns Role fields within the existing settings form.
 */
export function SubagentRolesFields(props: SubagentRolesFieldsProps) {
  const { t, state } = props
  const disabled = !state.writable || state.saving
  return (
    <div className={css.roles}>
      <p className={css.hint}>{t('subagentRolesHelp')}</p>
      {state.roles.length === 0 ? <p className={css.hint}>{t('subagentRolesEmpty')}</p> : null}
      {state.roles.map((role, index) => {
        const selectedModel = state.candidates.find(candidate => candidate.provider === role.provider && candidate.model === role.model)
        const hasEffort = selectedModel?.reasoning?.efforts.some(effort => effort.id === role.reasoningEffort) ?? false
        const configuredEffortUnsupported = role.reasoningEffort !== undefined && !hasEffort
        // A stored route the catalog no longer advertises cannot be chosen again, and
        // its supported efforts are unknown, so both controls explain that instead of
        // guessing a different reason.
        const modelUnavailable = selectedModel?.available === false
        const effortKnown = (selectedModel?.reasoning?.efforts.length ?? 0) > 0
        return (
          <fieldset key={index} className={css.role} disabled={disabled}>
            <div className={css.row}>
              <label className={css.field}>
                <span>{t('subagentRoleName')}</span>
                <Input value={role.name} onChange={(event) => { props.editRole(index, 'name', event.target.value) }} />
              </label>
              <Button variant="ghost" size="sm" onClick={() => { props.removeRole(index) }}>
                {t('subagentRoleRemove')}
              </Button>
            </div>
            <label className={css.field}>
              <span>{t('subagentRoleResponsibilities')}</span>
              <textarea className={css.textarea} aria-label={t('subagentRoleResponsibilities')} rows={3} value={role.responsibilityPrompt}
                onChange={(event) => { props.editRole(index, 'responsibilityPrompt', event.target.value) }} />
            </label>
            <label className={css.field}>
              <span>{t('subagentRoleExclusiveScope')}</span>
              <Input
                aria-label={t('subagentRoleExclusiveScope')}
                placeholder={t('subagentRoleExclusiveScopePlaceholder')}
                value={role.exclusiveScope ?? ''}
                onChange={(event) => { props.editRole(index, 'exclusiveScope', event.target.value) }}
              />
              <small className={css.hint}>{t('subagentRoleExclusiveScopeHelp')}</small>
            </label>
            <label className={css.field}>
              <span>{t('subagentRoleModel')}</span>
              <select className={css.select} aria-label={t('subagentRoleModel')}
                value={role.provider === undefined || role.model === undefined ? '' : subagentModelKey({ provider: role.provider, model: role.model })}
                onChange={(event) => { props.setRoleModel(index, event.target.value) }}>
                <option value="">{t('subagentRoleInherit')}</option>
                {state.candidates.map(candidate => (
                  <option key={candidate.key} value={candidate.key} disabled={!candidate.available}>
                    {`${candidate.providerName} · ${candidate.modelName}${candidate.available ? '' : ` (${t('subagentModelSelectionUnavailable')})`}`}
                  </option>
                ))}
              </select>
              <small className={css.hint}>
                {role.provider === undefined || role.model === undefined
                  ? t('subagentRoleModelInheritEffective')
                  : modelUnavailable
                    ? t('subagentRoleModelUnavailable')
                    : t('subagentRoleEffectiveModel', {
                      model: `${selectedModel?.providerName ?? role.provider} · ${selectedModel?.modelName ?? role.model}`,
                    })}
              </small>
            </label>
            <label className={css.field}>
              <span>{t('subagentRoleReasoningEffort')}</span>
              <select className={css.select} aria-label={t('subagentRoleReasoningEffort')}
                value={role.reasoningEffort ?? ''}
                disabled={disabled || role.provider === undefined || role.model === undefined || modelUnavailable
                || (!effortKnown && role.reasoningEffort === undefined)}
                onChange={(event) => { props.setRoleReasoningEffort(index, event.target.value) }}>
                <option value="">{t('subagentRoleModelDefault')}</option>
                {configuredEffortUnsupported
                  ? <option value={role.reasoningEffort} disabled>{`${role.reasoningEffort} (${t('subagentModelSelectionUnavailable')})`}</option>
                  : null}
                {selectedModel?.reasoning?.efforts.map(effort => <option key={effort.id} value={effort.id}>{effort.name}</option>)}
              </select>
              <small className={css.hint}>
                {role.provider === undefined || role.model === undefined
                  ? role.reasoningEffort === undefined ? t('subagentRoleChooseModelForEffort') : t('subagentRoleEffortRequiresRoute', { effort: role.reasoningEffort })
                  : modelUnavailable
                    ? t('subagentRoleEffortModelUnavailable')
                    : configuredEffortUnsupported
                      ? t('subagentRoleSavedEffortUnsupported', { effort: role.reasoningEffort })
                      : !effortKnown
                        ? t('subagentRoleEffortUnsupported')
                        : t('subagentRoleEffectiveEffort', {
                          effort: role.reasoningEffort
                          ?? selectedModel?.reasoning?.defaultEffort
                          ?? t('subagentRoleEffortUnknown'),
                        })}
              </small>
            </label>
          </fieldset>
        )})}
      {state.roles.length > 0 && !state.enabled && state.catalogStatus === 'error'
        ? (
          <div className={css.catalogError} role="alert">
            <span>{t('subagentModelSelectionLoadFailed')}</span>
            <Button variant="ghost" size="sm" disabled={disabled} onClick={props.retryCatalog}>
              {t('subagentModelSelectionRetry')}
            </Button>
          </div>
        )
        : null}
      {state.roles.length > 0 && !state.enabled && state.catalogStatus === 'loading'
        ? <p className={css.hint} role="status">{t('subagentModelSelectionLoading')}</p>
        : null}
      {state.roles.length > 0 && !state.enabled && state.catalogPartial
        ? <p className={css.hint}>{t('subagentModelSelectionPartial')}</p>
        : null}
      {state.rolesInvalid ? <p className={css.invalid} role="alert">{t('subagentRolesInvalid')}</p> : null}
      <div><Button variant="outline" size="sm" disabled={disabled} onClick={props.addRole}>{t('subagentRoleAdd')}</Button></div>
    </div>
  )
}
