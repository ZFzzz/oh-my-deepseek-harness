/** Saved team templates reference the shared role definitions. */
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  subagentModelKey,
  type SubagentModelSelectionCardState,
} from './subagent-model-selection-card-controller.ts'
import type { SubagentCardFace } from './subagent-card-controller.ts'
import css from './SubagentRolesFields.module.css'

type TeamFieldsProps = PropsLocale<'settings.subagent'>
  & Pick<SubagentCardFace, 'addExample' | 'addLunaWorkflow' | 'addTeam' | 'editTeam' | 'toggleTeamRole' | 'removeTeam'>
  & { state: SubagentModelSelectionCardState; setRoleModel?: SubagentCardFace['setRoleModel'] | undefined }

/** Render editable team names, membership, and inline per-role model pickers. */
export function TeamFields({ t, state, addExample, addLunaWorkflow, addTeam, editTeam, toggleTeamRole, removeTeam, setRoleModel }: TeamFieldsProps) {
  const disabled = !state.writable || state.saving
  return (
    <div className={css.roles}>
      <div className={css.row}>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => { addExample(1) }}>{t('teamExampleOne')}</Button>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => { addExample(2) }}>{t('teamExampleTwo')}</Button>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => {
          void addLunaWorkflow({ teamName: t('teamExampleThreeName'), roleName: t('teamExampleThreeRole'), responsibilityPrompt: t('teamExampleThreePrompt') })
        }}>{t('teamExampleThree')}</Button>
      </div>
      <p className={css.hint}>{t('teamExampleThreeHelp')}</p>
      {state.teams.map((team, index) => (
        <fieldset key={team.id} className={css.role} disabled={disabled}>
          <div className={css.row}>
            <label className={css.field}>
              <span>{t('teamName')}</span>
              <Input value={team.name} onChange={(event) => { editTeam(index, event.target.value) }} />
            </label>
            <Button variant="ghost" size="sm" onClick={() => { removeTeam(index) }}>{t('teamRemove')}</Button>
          </div>
          <span>{t('teamMembers')}</span>
          {state.roles.map((role, roleIndex) => {
            const roleKey = role.provider === undefined || role.model === undefined
              ? ''
              : subagentModelKey({ provider: role.provider, model: role.model })
            return (
              <div key={role.name} className={css.row} style={{ alignItems: 'center' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: '120px' }}>
                  <input type="checkbox" checked={team.roleNames.includes(role.name)}
                    onChange={() => { toggleTeamRole(index, role.name) }} /> {role.name}
                </label>
                {team.roleNames.includes(role.name) && setRoleModel !== undefined ? (
                  <select
                    className={css.select}
                    style={{ flex: 1 }}
                    aria-label={`${role.name} ${t('subagentRoleModel')}`}
                    value={roleKey}
                    disabled={disabled}
                    onChange={(event) => { setRoleModel(roleIndex, event.target.value) }}
                  >
                    <option value="">{t('subagentRoleInherit')}</option>
                    {state.candidates.map(candidate => (
                      <option key={candidate.key} value={candidate.key} disabled={!candidate.available}>
                        {`${candidate.providerName} · ${candidate.modelName}${candidate.available ? '' : ` (${t('subagentModelSelectionUnavailable')})`}`}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
            )
          })}
        </fieldset>
      ))}
      {state.teamsInvalid ? <p className={css.invalid} role="alert">{t('teamInvalid')}</p> : null}
      <div><Button variant="outline" size="sm" disabled={disabled} onClick={addTeam}>{t('teamAdd')}</Button></div>
    </div>
  )
}
