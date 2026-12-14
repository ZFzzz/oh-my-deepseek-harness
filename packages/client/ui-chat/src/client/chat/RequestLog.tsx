/** Session-scoped request history with a direct entry point from terminal errors. */
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  Button, IconCloseOutlineRegular, IconDownloadOutlineRegular, IconFlatListOutlineRegular,
  IconSearchOutlineRegular, Modal, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { requestLog, requestLogCacheSamples, requestLogExport, requestLogLatency, requestLogMatchesSearch } from './request-log.ts'
import { formatCacheHitPercent } from './token-format.ts'
import css from './RequestLog.module.css'

type LogProps = PropsLocale<'chat'> & {
  readonly binding: SessionBinding
  readonly turn?: number | undefined
  readonly trajectory?: boolean | undefined
  readonly restore?: ((seq: number) => Promise<boolean>) | undefined
}
const PAGE_SIZE = 30

type LogRow = ReturnType<typeof requestLog>[number]

function failureHint(row: LogRow, t: LogProps['t']): string | undefined {
  if (!row.failed) return undefined
  switch (row.code) {
    case 'TOOL_OUTCOME_UNKNOWN': return t('requestLog.toolOutcomeUnknown')
    case 'TOOL_NOT_STARTED':
    case 'ABORTED_BEFORE_DISPATCH': return t('requestLog.toolNotStarted')
    case 'TURN_INTERRUPTED': return t('requestLog.turnInterrupted')
    default: break
  }
  if (row.kind === 'tool') return t('requestLog.toolDetail')
  if (row.kind === 'compaction') return t('requestLog.compactionDetail')
  switch (row.code) {
    case 'IMAGE_URL_REJECTED': return t('message.failure.imageUrl')
    case 'INVALID_TOOL_STREAM': return t('requestLog.invalidToolStream')
    case 'INVALID_TOOL_RECOVERY': return t('requestLog.invalidToolRecovery')
    case 'UNKNOWN_MODEL': return t('requestLog.modelMissing')
    case 'AUTH': return t('message.failure.auth')
    case 'ACCOUNT_SIGNED_OUT': return t('message.failure.accountSignedOut')
    case 'ACCOUNT_SIGN_IN_REQUIRED': return t('message.failure.accountSignInRequired')
    case 'QUOTA':
    case 'ACCOUNT_QUOTA': return t('message.failure.quota')
    default: break
  }
  if (row.status === 400) return t('requestLog.badRequest')
  if (row.status === 429) return t('requestLog.rateLimited')
  if (row.status !== undefined && row.status >= 500) return t('requestLog.upstream')
  return row.kind === 'turn-error' ? t('requestLog.turnDetail') : undefined
}

function LogContents({ binding, turn, trajectory, restore, t }: LogProps) {
  const { eventSource, session } = binding
  const window = useSyncExternalStore(
    useCallback(listener => eventSource.subscribe(listener), [eventSource]),
    () => eventSource.getSnapshot(),
  )
  const state = useSyncExternalStore(
    useCallback(listener => session.subscribe(listener), [session]),
    () => session.getSnapshot(),
  )
  const [turnFilter, setTurnFilter] = useState(turn)
  const [query, setQuery] = useState('')
  const [failed, setFailed] = useState(false)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [checkpoint, setCheckpoint] = useState<number>()
  const [restoring, setRestoring] = useState(false)
  const [restoreFailed, setRestoreFailed] = useState(false)
  const rows = useMemo(() => requestLog(window.entries, trajectory), [trajectory, window.entries])
  const search = query.trim().toLowerCase()
  const from = fromDate === '' ? -Infinity : new Date(`${fromDate}T00:00:00`).getTime()
  const end = new Date(`${toDate}T00:00:00`)
  const until = toDate === '' ? Infinity : end.setDate(end.getDate() + 1)
  const filtered = rows.filter(row => (turnFilter === undefined || row.turn === turnFilter)
    && row.time >= from && row.time < until
    && (!failed || row.failed === true) && requestLogMatchesSearch(row, search))
  if (turnFilter !== undefined || trajectory) filtered.reverse()
  const latency = requestLogLatency(filtered)
  const cacheSamples = requestLogCacheSamples(filtered)
  const restoreCheckpoint = async (seq: number): Promise<void> => {
    if (restoring || restore === undefined) return
    setRestoring(true)
    setRestoreFailed(false)
    const restored = await restore(seq)
    setRestoring(false)
    setRestoreFailed(!restored)
    if (restored) setCheckpoint(undefined)
  }
  const exportRows = (): void => {
    const blob = new Blob([JSON.stringify(requestLogExport(binding.sessionId, filtered, window.hasMore), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'nousquest-request-log.json'
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }
  return <>
    <div className={css.toolbar}>
      <div className={css.filters}>
        <div className={css.search}>
          <IconSearchOutlineRegular />
          <input data-modal-autofocus aria-label={t('requestLog.search')} placeholder={t('requestLog.searchPlaceholder')} value={query}
            onChange={(event) => { setQuery(event.currentTarget.value); setLimit(PAGE_SIZE) }} />
        </div>
        <label className={css.failureFilter}><input type="checkbox" checked={failed}
          onChange={(event) => { setFailed(event.currentTarget.checked); setLimit(PAGE_SIZE) }} /> {t('requestLog.failures')}</label>
        <Tooltip label={t('requestLog.export')} side="bottom" portal>
          <span><Button size="sm" variant="outline" className={css.iconButton} aria-label={t('requestLog.export')}
            disabled={filtered.length === 0} onClick={exportRows}><IconDownloadOutlineRegular /></Button></span>
        </Tooltip>
      </div>
      {(trajectory || turnFilter !== undefined) && <div className={css.filters}>
        {trajectory && <>
          <label className={css.dateFilter}>{t('requestLog.fromDate')} <input type="date" value={fromDate} max={toDate || undefined}
            onChange={(event) => { setFromDate(event.currentTarget.value); setLimit(PAGE_SIZE) }} /></label>
          <label className={css.dateFilter}>{t('requestLog.toDate')} <input type="date" value={toDate} min={fromDate || undefined}
            onChange={(event) => { setToDate(event.currentTarget.value); setLimit(PAGE_SIZE) }} /></label>
        </>}
        {turnFilter !== undefined && <div className={css.turnScope}>
          <span>{t('chat.turnNavigation.turn', { turn: turnFilter })}</span>
          <Button size="sm" onClick={() => { setTurnFilter(undefined); setLimit(PAGE_SIZE) }}>{t('requestLog.allTurns')}</Button>
        </div>}
      </div>}
    </div>
    <div className={css.logBody}>
      {(latency !== undefined || cacheSamples.length > 0) && <div className={css.metrics}>
        {latency !== undefined && <p>{t('requestLog.latency', latency)}</p>}
        {cacheSamples.length > 0 && <details>
          <summary tabIndex={0}>{t('requestLog.cacheMetrics')}</summary>
          <ul>{cacheSamples.map(sample => <li key={JSON.stringify([sample.provider, sample.model])}>
            <strong>{sample.provider} / {sample.model}</strong>
            <span>{t('requestLog.cacheSummary', {
              percent: formatCacheHitPercent(sample.cached, sample.input, 1) ?? '', cached: sample.cached, input: sample.input,
            })}</span>
            <span>{t('requestLog.cacheCoverage', { measured: sample.measured, total: sample.total })}</span>
          </li>)}</ul>
        </details>}
      </div>}
      {filtered.length === 0 && <div className={css.empty} role="status">
        <IconFlatListOutlineRegular size={24} />
        <p>{t('requestLog.empty')}</p>
      </div>}
      <ol className={css.rows}>
        {filtered.slice(0, limit).map((row) => {
          const hint = failureHint(row, t)
          const date = new Date(row.time)
          const model = [row.provider, row.model].filter(Boolean).join(' / ')
          const toolArguments = row.toolArgumentDiagnostics
          const diagnostics = [
            t('requestLog.event', { seq: row.seq }),
            row.requestId === undefined ? undefined : t('requestLog.requestId', { id: row.requestId }),
            row.operationId === undefined ? undefined : t('requestLog.operationId', { id: row.operationId }),
            row.contextWindow === undefined ? undefined : t('requestLog.window', { tokens: row.contextWindow }),
            toolArguments === undefined ? undefined : t(toolArguments.transport === 'streaming'
              ? 'requestLog.streaming' : 'requestLog.nonStreaming'),
            toolArguments?.finishReason === undefined ? undefined : t('requestLog.finishReason', { reason: toolArguments.finishReason }),
            toolArguments?.outputLimit === undefined ? undefined : t('requestLog.outputLimit', { tokens: toolArguments.outputLimit }),
            toolArguments === undefined ? undefined : t('requestLog.argumentSize', {
              fragments: toolArguments.fragments, characters: toolArguments.characters,
            }),
            row.preStepMs === undefined ? undefined : t('requestLog.preStep', { ms: row.preStepMs }),
            row.stepToFirstTokenMs === undefined ? undefined : t('requestLog.stepToFirstToken', { ms: row.stepToFirstTokenMs }),
            row.retry === undefined ? undefined : t('requestLog.retryDelay', { retry: row.retry, ms: row.delayMs ?? 0 }),
            row.shadowedTokens === undefined ? undefined : t('requestLog.shadowedTokens', { tokens: row.shadowedTokens }),
          ]
          return <li key={row.seq} className={css.row} data-failed={row.failed === true}>
            <div className={css.rowHeading}>
              <h3>{t(`requestLog.${row.kind}`)}</h3>
              {row.failed !== undefined && row.kind !== 'turn-error' && (
                <span className={css.status}>{t(row.failed ? 'requestLog.failed' : 'requestLog.ok')}</span>
              )}
              <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>
            </div>
            {(row.operation !== undefined || model !== '') && <div className={css.route}>
              {row.operation !== undefined && <strong>{row.operation}</strong>}
              {model !== '' && <span>{model}</span>}
            </div>}
            <div className={css.rowMeta}>
              <span>{row.turn === null ? t('requestLog.manual') : t('chat.turnNavigation.turn', { turn: row.turn })}</span>
              {row.step !== undefined && <span>{t('requestLog.step', { step: row.step })}</span>}
              {row.durationMs !== undefined && <span>{t('requestLog.duration', { ms: row.durationMs })}</span>}
              {row.status !== undefined && <code>{t('requestLog.httpStatus', { status: row.status })}</code>}
              {row.code !== undefined && <code>{row.code}</code>}
            </div>
            {hint !== undefined && <p className={css.hint}>{hint}</p>}
            <details className={css.diagnostics}>
              <summary tabIndex={0}>{t('requestLog.details')}</summary>
              <ul>
                {diagnostics.flatMap((item, index) => item === undefined ? [] : [<li key={index}>{item}</li>])}
                {row.attachments !== undefined && <li>{t('requestLog.attachmentSize', {
                  images: row.attachments.images, files: row.attachments.files, bytes: row.attachments.bytes,
                })}{row.attachments.imageTypes.length > 0 && ` · ${row.attachments.imageTypes.join(', ')}`}</li>}
                {row.promptTokens !== undefined && row.promptTokens > 0 && <li>{row.cacheReadTokens === undefined
                  ? t('requestLog.cacheUnavailable', { input: row.promptTokens })
                  : t('requestLog.cacheSummary', { percent: formatCacheHitPercent(row.cacheReadTokens, row.promptTokens, 1) ?? '',
                    cached: row.cacheReadTokens, input: row.promptTokens })}</li>}
              </ul>
              {row.memories !== undefined && <details>
                <summary tabIndex={0}>{t('requestLog.memories', { count: row.memories.length })}</summary>
                <ul>{row.memories.map(memory => (
                  <li key={memory.id}>{memory.title} · <code>{memory.id} · {memory.sourceChannel}</code></li>
                ))}</ul>
              </details>}
            </details>
            {row.kind === 'checkpoint' && restore !== undefined && (checkpoint === row.seq
              ? <div className={css.restore}>
                <p>{t('requestLog.restoreDescription')}</p>
                {restoreFailed && <p className={css.failureText} role="alert">{t('requestLog.restoreFailed')}</p>}
                <div className={css.actions}>
                  <Button size="sm" disabled={restoring} onClick={() => { setCheckpoint(undefined) }}>{t('requestLog.restoreCancel')}</Button>
                  <Button size="sm" variant="primary" disabled={restoring} onClick={() => { void restoreCheckpoint(row.seq) }}>{t('requestLog.restoreConfirm')}</Button>
                </div>
              </div>
              : <Button size="sm" variant="outline" disabled={restoring} onClick={() => { setCheckpoint(row.seq); setRestoreFailed(false) }}>{t('requestLog.restore')}</Button>)}
          </li>
        })}
      </ol>
      {(filtered.length > limit || window.hasMore) && <div className={css.actions}>
        {filtered.length > limit && <Button size="sm" variant="outline" onClick={() => { setLimit(limit + PAGE_SIZE) }}>{t('requestLog.more')}</Button>}
        {window.hasMore && <Button size="sm" variant="outline" disabled={state.loadingOlder} onClick={() => { void session.loadOlder() }}>
          {t(state.loadingOlder ? 'chat.loadingHistory' : 'chat.loadOlder')}
        </Button>}
      </div>}
    </div>
    <div className={css.footer}>{t('requestLog.session', { id: binding.sessionId })}</div>
  </>
}

/**
 * Show current-session diagnostics in a keyboard-accessible modal.
 * @param props - retained Session binding and optional starting turn filter.
 * @returns the log trigger and dialog.
 */
export function RequestLogButton({ binding, turn, trajectory, restore, t }: LogProps) {
  const [opened, setOpened] = useState(false)
  const title = t('requestLog.title')
  const trigger = t(turn === undefined ? 'requestLog.title' : 'requestLog.open')
  return <>
    {turn !== undefined || trajectory
      ? <Button size="sm" aria-haspopup="dialog" icon={<IconFlatListOutlineRegular />}
        onClick={(event) => { event.currentTarget.focus(); setOpened(true) }}>{trigger}</Button>
      : <Tooltip label={trigger} side="bottom" portal>
        <Button size="sm" className={css.iconButton} aria-label={trigger} aria-haspopup="dialog"
          onClick={(event) => { event.currentTarget.focus(); setOpened(true) }}>
          <IconFlatListOutlineRegular />
        </Button>
      </Tooltip>}
    <Modal open={opened} title={title} headless className={css.dialog as string} onClose={() => { setOpened(false) }}>
      <header className={css.header}>
        <h2><IconFlatListOutlineRegular size={18} />{title}</h2>
        <Button size="sm" variant="outline" icon={<IconCloseOutlineRegular />} onClick={() => { setOpened(false) }}>
          {t('requestLog.close')}
        </Button>
      </header>
      {opened && <LogContents binding={binding} turn={turn} trajectory={trajectory} restore={restore} t={t} />}
    </Modal>
  </>
}
