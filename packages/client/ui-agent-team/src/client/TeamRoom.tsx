/** Futuristic War-Room Group Chat presentation of team members, dispatches, reports, and live exchanges. */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TeamActivityItem, TeamActivityReference, TeamDispatch } from '@deepseek-ai/dsh-agent-team/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-subagent/client'
import type { NS } from './locales.ts'
import { RoomTeamSelection, type RoomTeamActions } from './RoomTeamSelection.tsx'
import css from './TeamRoom.module.css'

/** Registration-owned Session observation and navigation. */
export interface TeamRoomInjected {
  /** Retain real member Sessions until the returned release function runs. */
  readonly watchMembers: (ids: readonly SessionId[], onError: (message: string) => void) => () => void
  readonly openMember: (id: SessionId) => void
  /** Read older committed activity without starting a member. */
  readonly loadHistory?: (id: SessionId, beforeSeq: number) => Promise<{
    items: readonly TeamActivityItem[]
    beforeSeq: number | undefined
  }>
  /** Persist selected excerpts as hidden from this Team room. */
  readonly deleteActivity?: (items: readonly TeamActivityReference[]) => Promise<string | null>
  /** Read the saved team catalog and apply one selection to the given root Session. */
  readonly teamActions?: RoomTeamActions
  /** Open the registered global Agent Teams page. */
  readonly openTeamSettings?: () => void
  /** Enable agent teamwork for the current root Session directly from the room. */
  readonly enableTeamMode?: () => Promise<string | null>
}

/** Framework-derived sidebar room props. */
export type TeamRoomProps = PropsRuntime<'sidebar.right.pane.tab'>
  & PropsLocale<typeof NS> & InjectFace<TeamRoomInjected>

interface RoomMember {
  readonly id: SessionId
  readonly name: string
  readonly label: string
  readonly external: boolean
}

type ChannelFilter = 'all' | 'comms' | SessionId

const AGENT_ACCENTS = ['cyan', 'violet', 'emerald', 'amber', 'sky', 'rose'] as const
type AgentAccent = (typeof AGENT_ACCENTS)[number]

function accentFor(id: string, isLead: boolean): AgentAccent {
  if (isLead) return 'cyan'
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0
  return AGENT_ACCENTS[1 + (Math.abs(hash) % (AGENT_ACCENTS.length - 1))] ?? 'violet'
}

function initialsOf(name: string, isLead: boolean): string {
  if (isLead) return 'HQ'
  const cleaned = name.trim()
  if (!cleaned) return 'AI'
  const parts = cleaned.split(/[\s_-]+/u).filter(Boolean)
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase()
  return Array.from(cleaned).slice(0, 2).join('').toUpperCase()
}

function membersOf(rootId: SessionId, state: SessionListState): readonly RoomMember[] {
  const members: RoomMember[] = [{ id: rootId, name: '', label: '', external: false }]
  const seen = new Set<SessionId>([rootId])
  for (let index = 0; index < members.length; index++) {
    const parent = members[index]
    if (parent === undefined || parent.external) continue
    for (const entry of state.projectionsBySession[parent.id]?.values.subagentCatalog ?? []) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      const name = entry.mode === 'continuable' || entry.mode === 'external' ? entry.name ?? entry.id : entry.id
      members.push({ id: entry.id, name, label: entry.label ?? '', external: entry.mode === 'external' })
    }
  }
  return members
}

function itemState(item: TeamActivityItem): 'ongoing' | 'done' | 'error' | 'warning' | 'idle' {
  if (item.kind !== 'tool') return item.kind === 'notice' ? 'done' : 'idle'
  switch (item.status) {
    case 'running': return 'ongoing'
    case 'done': return 'done'
    case 'error': return 'error'
    case 'interrupted': return 'warning'
  }
}

function dispatchDotState(status: TeamDispatch['status']): 'ongoing' | 'done' | 'error' | 'warning' | 'idle' {
  if (status === 'started') return 'done'
  if (status === 'starting') return 'ongoing'
  if (status === 'failed' || status === 'declined') return 'error'
  if (status === 'reviewing' || status === 'uncertain') return 'warning'
  return 'idle'
}

type WarRoomEntry =
  | { readonly entryKind: 'activity'; readonly at: number; readonly member: RoomMember; readonly item: TeamActivityItem }
  | { readonly entryKind: 'dispatch'; readonly at: number; readonly dispatch: TeamDispatch }

/** Futuristic War-Room Group Chat showing Lead ↔ Subagent dispatches, reports, and live execution. */
export function TeamRoom({
  sessionId, useProjection, useSessions, useSessionStatus, useTabInfo, watchMembers, openMember, loadHistory, deleteActivity, teamActions, openTeamSettings, enableTeamMode, t,
}: TeamRoomProps) {
  const team = useProjection('agentTeam')
  const rootModel = useProjection('modelSelection')
  const state = useSessions(value => value)
  const statuses = useSessionStatus(value => value)
  const { tab } = useTabInfo()
  const members = useMemo(() => membersOf(sessionId, state), [sessionId, state])
  const memberKey = members.filter(member => !member.external).map(member => member.id).join('\n')
  const memberIds = useMemo(() => memberKey.split('\n') as SessionId[], [memberKey])
  const [failure, setFailure] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [history, setHistory] = useState<Partial<Record<SessionId, {
    items: readonly TeamActivityItem[]
    beforeSeq: number | undefined
  }>>>({})
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [selectingActivity, setSelectingActivity] = useState(false)
  const [selectedActivity, setSelectedActivity] = useState<Set<string>>(() => new Set())
  const [deletingActivity, setDeletingActivity] = useState(false)
  const [enablingTeam, setEnablingTeam] = useState(false)
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all')
  const [tasksExpanded, setTasksExpanded] = useState(true)
  const streamEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!team?.enabled || !tab.visible) return
    setFailure(null)
    return watchMembers(memberIds, setFailure)
  }, [team?.enabled, tab.visible, memberIds, watchMembers, retry])

  const names = new Map(members.map(member => [member.id, member.id === sessionId ? t('room.lead') : member.name]))
  const deletedActivity = new Set((team?.deletedActivity ?? []).map(item => `${item.sessionId}:${item.seq}`))
  const timeline = members.flatMap(member => {
    const items = new Map((history[member.id]?.items ?? []).map(item => [item.seq, item]))
    for (const item of state.projectionsBySession[member.id]?.values.teamActivity?.items ?? []) items.set(item.seq, item)
    return [...items.values()].filter(item => !deletedActivity.has(`${member.id}:${item.seq}`)).map(item => ({ member, item }))
  }).sort((a, b) => a.item.at - b.item.at || String(a.member.id).localeCompare(b.member.id) || a.item.seq - b.item.seq)

  const dispatches = team?.dispatches ?? []

  // Merge chronological dispatches (Lead -> Subagent 派活) with activity messages/reports into one War-Room stream.
  const warRoomFeed = useMemo<readonly WarRoomEntry[]>(() => {
    const merged: WarRoomEntry[] = timeline.map(({ member, item }) => ({
      entryKind: 'activity',
      at: item.at,
      member,
      item,
    }))
    // Interleave timestamped dispatches inside the chat feed when selecting is off.
    for (const [idx, dispatch] of dispatches.entries()) {
      if (dispatch.at !== undefined) {
        merged.push({ entryKind: 'dispatch', at: dispatch.at, dispatch })
      } else if (merged.length > 0) {
        // Legacy dispatches without timestamp sit cleanly before the first activity item.
        merged.push({ entryKind: 'dispatch', at: (merged[0]?.at ?? 0) - dispatches.length + idx, dispatch })
      }
    }
    return merged.sort((a, b) => a.at - b.at)
  }, [timeline, dispatches])

  const filteredFeed = useMemo(() => {
    if (channelFilter === 'all') return warRoomFeed
    if (channelFilter === 'comms') {
      return warRoomFeed.filter(entry => entry.entryKind === 'dispatch' || entry.item.kind !== 'tool')
    }
    return warRoomFeed.filter(entry => {
      if (entry.entryKind === 'dispatch') {
        const targetMember = members.find(m => m.id === channelFilter)
        return targetMember !== undefined && (targetMember.name === entry.dispatch.agentName || targetMember.label.startsWith(`${entry.dispatch.role} · `))
      }
      return entry.member.id === channelFilter
        || ((entry.item.kind === 'message' || entry.item.kind === 'notice') && entry.item.senderId === channelFilter)
    })
  }, [warRoomFeed, channelFilter, members])

  const older = members.flatMap(member => {
    const activity = state.projectionsBySession[member.id]?.values.teamActivity
    const loaded = history[member.id]
    const beforeSeq = loaded === undefined
      ? (activity?.dropped ?? 0) > 0 ? activity?.items[0]?.seq : undefined
      : loaded.beforeSeq
    return beforeSeq === undefined || member.external ? [] : [{ id: member.id, beforeSeq }]
  })

  async function loadOlder() {
    if (loadHistory === undefined || loadingHistory) return
    setLoadingHistory(true)
    setFailure(null)
    try {
      const pages = await Promise.all(older.map(async ({ id, beforeSeq }) => ({ id, page: await loadHistory(id, beforeSeq) })))
      setHistory(current => {
        const next = { ...current }
        for (const { id, page } of pages) next[id] = { ...page, items: [...page.items, ...current[id]?.items ?? []] }
        return next
      })
    } catch (error: unknown) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setLoadingHistory(false)
    }
  }

  async function removeSelectedActivity() {
    if (deleteActivity === undefined || selectedActivity.size === 0 || deletingActivity) return
    setDeletingActivity(true)
    setFailure(null)
    try {
      const references = timeline
        .filter(({ member, item }) => selectedActivity.has(`${member.id}:${item.seq}`))
        .map(({ member, item }) => ({ sessionId: member.id, seq: item.seq }))
      const error = await deleteActivity(references)
      if (error !== null) {
        setFailure(error)
        return
      }
      setSelectedActivity(new Set())
      setSelectingActivity(false)
    } catch (error: unknown) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setDeletingActivity(false)
    }
  }

  const projectionFailure = members.map(member => state.projectionsBySession[member.id])
    .find(snapshot => snapshot?.state === 'error')?.error?.message
  const visibleFailure = failure ?? projectionFailure ?? null
  const active = members.filter(member => (statuses.get(member.id)?.running ?? state.byId[member.id]?.running) === true).length
  if (!team?.enabled) {
    return (
      <div className={css.notice}>
        <p style={{ margin: '0 0 12px' }}>{t('room.disabled')}</p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
          {enableTeamMode === undefined ? null : (
            <Button
              size="sm"
              variant="primary"
              disabled={enablingTeam}
              onClick={() => {
                setEnablingTeam(true)
                setFailure(null)
                void enableTeamMode().then((error) => {
                  if (error !== null) setFailure(error)
                }, (error: unknown) => {
                  setFailure(error instanceof Error ? error.message : String(error))
                }).finally(() => { setEnablingTeam(false) })
              }}
            >
              {t('mode.label')}
            </Button>
          )}
          {openTeamSettings === undefined ? null : (
            <Button size="sm" variant="outline" onClick={openTeamSettings}>{t('room.teamSettings')}</Button>
          )}
        </div>
        {failure === null ? null : <p className={css.error} role="alert" style={{ marginTop: '10px' }}>{failure}</p>}
      </div>
    )
  }

  const applied = team.appliedTeam
  const roles = [...applied?.roles ?? []].sort((a, b) => b.name.length - a.name.length)
  const roleByMember = new Map(members.slice(1).map(member => [
    member.id, roles.find(role => member.label.startsWith(`${role.name} · `)),
  ]))
  const startedRoles = new Set(roleByMember.values())
  const tasksById = new Map(team.tasks.map(task => [task.id, task]))
  const handoffs = new Map(team.latestHandoffs?.map(transfer => [transfer.taskId, transfer]))
  const canSelectTeam = rootModel?.lastUsed == null && (statuses.get(sessionId)?.running ?? state.byId[sessionId]?.running) !== true

  return (
    <section className={css.room} aria-label={t('room.title')} data-team-room data-war-room="futuristic">
      <div className={css.topGlow} aria-hidden="true" />
      <header className={css.header}>
        <div className={css.headerTitleBlock}>
          <div className={css.hudEyebrow}>
            <span className={css.hudPulse} data-active={active > 0 ? 'true' : 'false'} />
            <span>COMMAND WAR ROOM // LINK ACTIVE</span>
          </div>
          <h2>{t('room.title')}</h2>
          <p>{t('room.summary', { members: members.length, active })}</p>
        </div>
        <div className={css.hudBadges}>
          <span className={css.live} data-active={active > 0 ? 'true' : 'false'}>
            <StateDot state={active > 0 ? 'ongoing' : 'idle'} />
            {t(active > 0 ? 'room.working' : 'room.idle')}
          </span>
        </div>
      </header>

      {applied === undefined && teamActions === undefined && openTeamSettings === undefined ? null : (
        <div className={css.teamConfig}>
          <div className={css.teamActions}>
            {applied === undefined ? null : (
              <p className={css.teamName}>
                <span className={css.teamBadge}>SQUAD</span>
                {t('room.appliedTeam', { name: applied.name })}
              </p>
            )}
            {openTeamSettings === undefined ? null : (
              <Button size="sm" variant="ghost" onClick={openTeamSettings}>{t('room.teamSettings')}</Button>
            )}
          </div>
          {teamActions !== undefined && tab.visible && canSelectTeam
            ? <RoomTeamSelection key={applied?.id ?? sessionId} actions={teamActions} appliedId={applied?.id} t={t} />
            : null}
        </div>
      )}

      {visibleFailure !== null && (
        <div className={css.error} role="alert">
          <span>{t('room.loadFailed', { message: visibleFailure })}</span>
          <button type="button" onClick={() => { setRetry(value => value + 1) }}>{t('room.retry')}</button>
        </div>
      )}

      <section className={css.section} aria-label={t('room.members')}>
        <div className={css.sectionBar}>
          <h3>{t('room.members')}<span>{members.length + (applied?.roles.filter(role => !startedRoles.has(role)).length ?? 0)}</span></h3>
        </div>
        <ul className={css.members}>
          {members.map((member) => {
            const isLead = member.id === sessionId
            const accent = accentFor(String(member.id), isLead)
            const summary = state.byId[member.id]
            const projections = state.projectionsBySession[member.id]?.values
            const selected = projections?.modelSelection ?? summary?.projectionValues?.modelSelection
            const model = selected?.lastUsed ?? selected?.next
            const role = roleByMember.get(member.id)
            const running = (statuses.get(member.id)?.running ?? summary?.running) === true
            const assigned = team.tasks.filter(task => task.ownerId === member.id && task.status !== 'deleted')
            const currentTool = projections?.teamActivity?.items.findLast(item => item.kind === 'tool' && item.status === 'running')
            const displayName = names.get(member.id) ?? member.name
            return (
              <li key={member.id} className={css.member} data-accent={accent} data-running={running ? 'true' : 'false'}>
                <button type="button" className={css.memberButton} disabled={member.external} onClick={() => { openMember(member.id) }}>
                  <span className={css.avatar} data-accent={accent} data-running={running ? 'true' : 'false'}>
                    {initialsOf(displayName, isLead)}
                  </span>
                  <span className={css.memberMain}>
                    <span className={css.memberName}>
                      <span className={css.memberNameText}>{displayName}</span>
                      <span className={css.statusPill} data-running={running ? 'true' : 'false'}>
                        <StateDot state={running ? 'ongoing' : 'idle'} />
                        <span className={css.status}>{t(member.external ? 'room.external' : running ? 'room.working' : 'room.idle')}</span>
                      </span>
                    </span>
                    <span className={css.detail}>{isLead ? t('room.leadRole') : member.label || t('room.roleUnknown')}</span>
                    {role?.exclusiveScope?.trim() ? (
                      <span className={css.exclusiveBadge}>EXCLUSIVE · {role.exclusiveScope.trim()}</span>
                    ) : null}
                    {role?.provider === undefined || role.model === undefined ? null : (
                      <span className={css.model}>{t('room.defaultModel', { model: `${role.provider} / ${role.model}` })}</span>
                    )}
                    {applied === undefined
                      ? <span className={css.model}>{model == null ? t('room.modelPending') : `${model.provider} / ${model.model}`}</span>
                      : <span className={css.model}>{selected?.lastUsed == null ? t('room.modelPending')
                        : t('room.usedModel', { model: `${selected.lastUsed.provider} / ${selected.lastUsed.model}` })}</span>}
                    {running && currentTool !== undefined && (
                      <span className={css.toolPulse}>{t('room.executing', { tool: currentTool.text })}</span>
                    )}
                    {assigned.length > 0 && <span className={css.detail}>{assigned.map(task => task.subject).join(' · ')}</span>}
                  </span>
                </button>
              </li>
            )
          })}
          {applied?.roles.filter(role => !startedRoles.has(role)).map(role => {
            const accent = accentFor(role.name, false)
            return (
              <li key={role.name} className={css.member} data-accent={accent} data-waiting="true">
                <div className={css.memberWaiting}>
                  <span className={css.avatar} data-accent={accent}>{initialsOf(role.name, false)}</span>
                  <div className={css.memberMain}>
                    <span className={css.memberName}>
                      <span className={css.memberNameText}>{role.name}</span>
                      <span className={css.status}>{t('room.waitingRole')}</span>
                    </span>
                    <span className={css.detail}>{role.responsibilityPrompt}</span>
                    {role.exclusiveScope?.trim() ? (
                      <span className={css.exclusiveBadge}>EXCLUSIVE · {role.exclusiveScope.trim()}</span>
                    ) : null}
                    <span className={css.model}>
                      {role.provider === undefined || role.model === undefined ? t('room.inheritModel')
                        : t('room.defaultModel', { model: `${role.provider} / ${role.model}` })}
                    </span>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <section className={css.section} aria-label={t('room.activity')}>
        <div className={css.activityTitle}>
          <h3>{t('room.activity')}<span>{filteredFeed.length}</span></h3>
          {deleteActivity === undefined ? null : (
            <div className={css.activityActions}>
              {selectingActivity ? (
                <>
                  <Button size="sm" variant="ghost" disabled={selectedActivity.size === 0 || deletingActivity} onClick={() => { void removeSelectedActivity() }}>
                    {t('room.deleteSelected', { count: selectedActivity.size })}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={deletingActivity} onClick={() => { setSelectingActivity(false); setSelectedActivity(new Set()) }}>
                    {t('disable.cancel')}
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => { setSelectingActivity(true) }}>{t('room.selectActivity')}</Button>
              )}
            </div>
          )}
        </div>

        <div className={css.channelBar} role="tablist" aria-label="War Room channels">
          <button
            type="button"
            className={css.channelChip}
            data-active={channelFilter === 'all' ? 'true' : 'false'}
            onClick={() => { setChannelFilter('all') }}
          >
            ALL STREAM
          </button>
          <button
            type="button"
            className={css.channelChip}
            data-active={channelFilter === 'comms' ? 'true' : 'false'}
            onClick={() => { setChannelFilter('comms') }}
          >
            COMMS &amp; DISPATCH
          </button>
          {members.slice(1).map(member => (
            <button
              key={member.id}
              type="button"
              className={css.channelChip}
              data-active={channelFilter === member.id ? 'true' : 'false'}
              onClick={() => { setChannelFilter(current => current === member.id ? 'all' : member.id) }}
            >
              @{member.name}
            </button>
          ))}
        </div>

        <p className={css.notice}>{t('room.activityHint')}</p>
        {loadHistory !== undefined && older.length > 0 && (
          <Button size="sm" variant="ghost" disabled={loadingHistory} onClick={() => { void loadOlder() }}>
            {t('room.loadOlder')}
          </Button>
        )}

        {filteredFeed.length === 0 ? (
          <p className={css.notice}>{t('room.noActivity')}</p>
        ) : (
          <ol className={css.timeline}>
            {filteredFeed.map((entry) => {
              if (entry.entryKind === 'dispatch') {
                const { dispatch } = entry
                const dot = dispatchDotState(dispatch.status)
                return (
                  <li key={`dispatch:${dispatch.callId}`} className={css.dispatchBubble} data-dispatch-status={dispatch.status}>
                    <div className={css.dispatchHeader}>
                      <span className={css.dispatchRoute}>
                        <span className={css.routeTag}>DISPATCH</span>
                        <span>{t('room.lead')} ➔ @{dispatch.role}{dispatch.agentName ? ` (${dispatch.agentName})` : ''}</span>
                      </span>
                      <span className={css.dispatchStatus}>
                        <StateDot state={dot} />
                        {t(`room.dispatch.${dispatch.status}`)}
                      </span>
                    </div>
                    <p className={css.dispatchTitle}>{dispatch.title}</p>
                    {dispatch.error ? <p className={css.dispatchError}>{dispatch.error}</p> : null}
                  </li>
                )
              }

              const { member, item } = entry
              const receiver = names.get(member.id) ?? member.name
              const authorId = item.kind === 'message' || item.kind === 'notice' ? item.senderId : member.id
              const author = item.kind === 'message' || item.kind === 'notice' ? names.get(item.senderId) ?? item.senderId : receiver
              const isLeadAuthor = authorId === sessionId
              const accent = accentFor(String(authorId), isLeadAuthor)
              const key = `${member.id}:${item.seq}`
              const timeStr = new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

              if (item.kind === 'tool') {
                return (
                  <li key={key} className={css.toolRow} data-activity-kind="tool" data-tool-status={item.status}>
                    {selectingActivity && (
                      <input
                        type="checkbox"
                        aria-label={t('room.selectActivityItem', { sender: author, receiver, text: item.text })}
                        checked={selectedActivity.has(key)}
                        onChange={event => {
                          const checked = event.currentTarget.checked
                          setSelectedActivity(current => {
                            const next = new Set(current)
                            if (checked) next.add(key)
                            else next.delete(key)
                            return next
                          })
                        }}
                      />
                    )}
                    <StateDot state={itemState(item)} />
                    <span className={css.toolChipLabel}>{t(`room.tool.${item.status}`, { member: receiver })}</span>
                    <code className={css.toolChipName}>{item.text}</code>
                    <time className={css.monoTime} dateTime={new Date(item.at).toISOString()}>{timeStr}</time>
                  </li>
                )
              }

              const headerText = item.kind === 'message'
                ? t('room.exchange', { sender: author, receiver })
                : item.kind === 'notice'
                  ? t('room.notice', { member: author })
                  : t('room.update', { member: receiver })

              const kindBadge = item.kind === 'notice'
                ? 'REPORT'
                : item.kind === 'message'
                  ? (isLeadAuthor ? 'ORDER' : 'COMMS')
                  : (isLeadAuthor ? 'COMMAND' : 'SIGNAL')

              return (
                <li
                  key={key}
                  className={css.chatBubble}
                  data-activity-kind={item.kind}
                  data-accent={accent}
                  data-lead={isLeadAuthor ? 'true' : 'false'}
                >
                  {selectingActivity && (
                    <input
                      type="checkbox"
                      aria-label={t('room.selectActivityItem', { sender: author, receiver, text: item.text })}
                      checked={selectedActivity.has(key)}
                      onChange={event => {
                        const checked = event.currentTarget.checked
                        setSelectedActivity(current => {
                          const next = new Set(current)
                          if (checked) next.add(key)
                          else next.delete(key)
                          return next
                        })
                      }}
                    />
                  )}
                  <span className={css.chatAvatar} data-accent={accent}>{initialsOf(author, isLeadAuthor)}</span>
                  <div className={css.activityMain}>
                    <p className={css.activityHeader}>
                      <span className={css.speakerMeta}>
                        <span className={css.kindTag} data-kind={item.kind} data-lead={isLeadAuthor ? 'true' : 'false'}>{kindBadge}</span>
                        <span className={css.speakerTitle}>{headerText}</span>
                      </span>
                      <time className={css.monoTime} dateTime={new Date(item.at).toISOString()}>{timeStr}</time>
                    </p>
                    <p className={css.activityText}>{item.text}</p>
                  </div>
                </li>
              )
            })}
            <div ref={streamEndRef} />
          </ol>
        )}
      </section>

      <section className={css.section} aria-label={t('tasks')}>
        <div className={css.sectionBar}>
          <h3>{t('tasks')}<span>{team.tasks.length}</span></h3>
          <button type="button" className={css.collapseToggle} onClick={() => { setTasksExpanded(v => !v) }}>
            {tasksExpanded ? '−' : '+'}
          </button>
        </div>
        {team.failure !== undefined && <p className={css.error} role="alert">{t('failure', { message: team.failure })}</p>}
        {tasksExpanded && (team.tasks.length === 0 ? <p className={css.notice}>{t('empty')}</p> : (
          <ul className={css.tasks}>
            {team.tasks.map((task) => {
              const blockers = task.blockedBy.filter(id => tasksById.get(id)?.status !== 'completed')
              const transfer = handoffs.get(task.id)
              return (
                <li key={task.id} className={css.taskCard}>
                  <StateDot state={task.status === 'completed' ? 'done' : task.status === 'in_progress' ? 'ongoing' : task.ready ? 'idle' : 'warning'} />
                  <div>
                    <p className={css.taskTitle}>{task.subject}</p>
                    <p className={css.detail}>
                      {t(task.status === 'completed' ? 'status.completed' : task.status === 'in_progress' ? 'status.in_progress' : 'status.pending')}
                      {' · '}
                      {task.ownerName ?? (task.ownerId === undefined ? t('unowned') : names.get(task.ownerId) ?? task.ownerId)}
                    </p>
                    {task.status === 'pending' && blockers.length > 0 ? (
                      <p className={css.detail}>
                        {t('room.waitingFor', { tasks: blockers.map(id => tasksById.get(id)?.subject ?? id).join(' · ') })}
                      </p>
                    ) : null}
                    {transfer === undefined ? null : (
                      <p className={css.detail}>{t('room.lastHandoff', {
                        from: transfer.fromOwnerName ?? names.get(transfer.fromOwnerId) ?? transfer.fromOwnerId,
                        to: transfer.toOwnerName ?? names.get(transfer.toOwnerId) ?? transfer.toOwnerId,
                      })}</p>
                    )}
                    {task.description !== '' && <p className={css.detail}>{task.description}</p>}
                  </div>
                </li>
              )
            })}
          </ul>
        ))}
      </section>

      {applied === undefined && dispatches.length === 0 ? null : (
        <section className={css.section} aria-label={t('room.dispatches')}>
          <h3>{t('room.dispatches')}<span>{dispatches.length}</span></h3>
          {dispatches.length === 0 ? <p className={css.notice}>{t('room.dispatchHint')}</p> : (
            <ul className={css.tasks}>
              {dispatches.map(dispatch => (
                <li key={dispatch.callId} className={css.taskCard}>
                  <StateDot state={dispatchDotState(dispatch.status)} />
                  <div>
                    <p className={css.taskTitle}>{dispatch.title}</p>
                    <p className={css.detail}>
                      {dispatch.role} · {t(`room.dispatch.${dispatch.status}`)}
                      {dispatch.agentName === undefined ? null : ` · ${dispatch.agentName}`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  )
}
