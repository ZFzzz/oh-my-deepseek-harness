/** One settings card for Subagent delegation limits, model authorization, and roles. */

import { useEffect, useId } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { Button, SettingsForm } from '@deepseek-ai/dsh-client-ui-primitives'
import { formLabels } from './locales.ts'
import { ModelRoutingFields } from './ModelRoutingFields.tsx'
import { SubagentLimitsFields } from './SubagentLimitsFields.tsx'
import { SubagentModelSelectionFields } from './SubagentModelSelectionFields.tsx'
import { SubagentRolesFields } from './SubagentRolesFields.tsx'
import { TeamFields } from './TeamFields.tsx'
import { subagentCardShell, type SubagentCardFace } from './subagent-card-controller.ts'
import css from './SubagentCard.module.css'

/** Framework-derived props for the shared Subagent settings card. */
export type SubagentCardProps = PropsRuntime<'plugins.item'>
  & PropsLocale<'settings.subagent'> & InjectFace<SubagentCardFace & { openTeams: () => void }>

/**
 * Render the available Subagent settings with one configuration page and save footer.
 * @param props - Locale, both form snapshots, and their shared actions.
 * @returns The summary or the available settings form.
 */
export function SubagentCard(props: SubagentCardProps) {
  if (props.view === 'summary') return props.t('subagentDescription')
  return <><Button variant="outline" size="sm" onClick={props.openTeams}>{props.t('teamPageTitle')}</Button><SubagentForm {...props} /></>
}

/** Render the shared settings form in either entry point. */
export function SubagentForm(props: PropsLocale<'settings.subagent'> & InjectFace<SubagentCardFace>) {
  const { t } = props
  const limits = props.useSubagentLimitsCard(snapshot => snapshot)
  const models = props.useSubagentModelSelectionCard(snapshot => snapshot)
  const headingId = useId()
  const state = subagentCardShell(limits, models)
  useEffect(() => {
    if (models.available) props.ensureCatalog?.()
  }, [models.available, props.ensureCatalog])
  return (
    <SettingsForm labels={formLabels(t)}
      state={state} onSave={props.save} onDiscard={props.discard}>
      {models.available && props.setRoutingModel !== undefined
        ? (
          <section className={css.section} aria-labelledby={`${headingId}-routing`}>
            <h3 className={css.heading} id={`${headingId}-routing`}>{t('routingTitle')}</h3>
            <ModelRoutingFields
              t={t}
              state={{ ...models, saving: state.saving }}
              toggleThinkExecuteMode={props.toggleThinkExecuteMode}
              setRoutingModel={props.setRoutingModel}
              retryCatalog={props.retryCatalog}
            />
          </section>
        )
        : null}
      {models.available
        ? (
          <section className={css.section} aria-labelledby={`${headingId}-roles`}>
            <h3 className={css.heading} id={`${headingId}-roles`}>{t('subagentRolesTitle')}</h3>
            <SubagentRolesFields t={t} state={{ ...models, saving: state.saving }}
              addRole={props.addRole} editRole={props.editRole} setRoleModel={props.setRoleModel}
              setRoleReasoningEffort={props.setRoleReasoningEffort}
              removeRole={props.removeRole} retryCatalog={props.retryCatalog} />
          </section>
        )
        : null}
      {models.available
        ? (
          <section className={css.section} aria-labelledby={`${headingId}-teams`}>
            <h3 className={css.heading} id={`${headingId}-teams`}>{t('teamTemplates')}</h3>
            <TeamFields t={t} state={{ ...models, saving: state.saving }}
              addExample={props.addExample} addLunaWorkflow={props.addLunaWorkflow}
              addTeam={props.addTeam} editTeam={props.editTeam} toggleTeamRole={props.toggleTeamRole}
              removeTeam={props.removeTeam} setRoleModel={props.setRoleModel} />
          </section>
        )
        : null}
      {models.available
        ? (
          <section className={css.section} aria-labelledby={`${headingId}-models`}>
            <h3 className={css.heading} id={`${headingId}-models`}>{t('subagentModelSelectionTitle')}</h3>
            <SubagentModelSelectionFields t={t} state={{ ...models, saving: state.saving }}
              toggleEnabled={props.toggleEnabled} toggleModel={props.toggleModel} retryCatalog={props.retryCatalog} />
          </section>
        )
        : null}
      {limits.available
        ? (
          <section className={css.section} aria-labelledby={`${headingId}-limits`}>
            <h3 className={css.heading} id={`${headingId}-limits`}>{t('subagentLimitsTitle')}</h3>
            <SubagentLimitsFields t={t} state={{ ...limits, saving: state.saving }}
              edit={props.editLimit} resetField={props.resetLimit} />
          </section>
        )
        : null}
    </SettingsForm>
  )
}
