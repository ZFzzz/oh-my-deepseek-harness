/** Saved-team selection for the current root Session before its first run. */
import { useEffect, useId, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { NS } from './locales.ts'
import css from './TeamRoom.module.css'

/** Team names available for a new Session, or an error from the Host. */
export type SavedTeamList = readonly { readonly id: string; readonly name: string }[]

/** Actions available to a room with access to saved teams. */
export interface RoomTeamActions {
  /** @returns the teams currently saved by the user, or a failure message. */
  readonly list: () => Promise<SavedTeamList | string>
  /** @param id - the selected team. @returns null on success, otherwise a failure message. */
  readonly apply: (id: string) => Promise<string | null>
}

type TeamListState = { teams: SavedTeamList } | { error: string } | null

/** Load the catalog while visible and apply the user's explicit selection. */
export function RoomTeamSelection({
  actions, appliedId, t,
}: PropsLocale<typeof NS> & { actions: RoomTeamActions; appliedId: string | undefined }) {
  const inputId = useId()
  const [catalog, setCatalog] = useState<TeamListState>(null)
  const [retry, setRetry] = useState(0)
  const [teamId, setTeamId] = useState(appliedId ?? '')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let active = true
    setCatalog(null)
    void actions.list().then(result => {
      if (active) setCatalog(typeof result === 'string' ? { error: result } : { teams: result })
    }, (error: unknown) => {
      if (active) setCatalog({ error: error instanceof Error ? error.message : String(error) })
    })
    return () => { active = false }
  }, [actions, retry])

  const apply = async (): Promise<void> => {
    setBusy(true)
    setFailure(null)
    try {
      const result = await actions.apply(teamId)
      if (result === null) setSaved(true)
      else setFailure(result)
    } catch (error: unknown) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  if (catalog === null) return <p className={css.notice} role="status">{t('room.teamsLoading')}</p>
  if ('error' in catalog) return <div className={css.error} role="alert">
    <span>{t('room.teamsFailed', { message: catalog.error })}</span>
    <button type="button" onClick={() => { setRetry(value => value + 1) }}>{t('room.retry')}</button>
  </div>
  if (catalog.teams.length === 0) return <p className={css.notice}>{t('room.teamsEmpty')}</p>
  const selected = catalog.teams.some(team => team.id === teamId) ? teamId : ''
  const canApply = selected !== '' && selected !== appliedId && !busy && !saved
  return <>
    <form className={css.teamSelect} onSubmit={event => { event.preventDefault(); if (canApply) void apply() }}>
      <label htmlFor={inputId}>{t('room.chooseTeam')}</label>
      <div className={css.teamActions}>
        <select id={inputId} value={selected} disabled={busy || saved} onChange={event => { setTeamId(event.target.value); setFailure(null) }}>
          <option value="">{t('room.teamPlaceholder')}</option>
          {catalog.teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}
        </select>
        <Button size="sm" variant="outline" type="submit" disabled={!canApply}>
          {t(busy ? 'room.teamApplying' : 'room.teamApply')}
        </Button>
      </div>
    </form>
    {failure === null ? null : <p className={css.error} role="alert">{t('room.teamApplyFailed', { message: failure })}</p>}
  </>
}
