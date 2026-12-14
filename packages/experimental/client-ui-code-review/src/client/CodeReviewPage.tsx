/** The code review panel: freeze one target, show the evidence-checked report, and export it. */
import { useEffect, useMemo, useState, useRef } from 'react'
import clsx from 'clsx'
import { Button, CodeBlock, Input, SegmentedControl, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TagTone } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {
  CodeReviewFailureCode, CodeReviewReportFormat, CodeReviewRunPhase, CodeReviewRunState,
  CodeReviewStartFailure, CodeReviewStartRequest, ReviewCategory, ReviewCheck, ReviewFinding,
  ReviewGap, ReviewSeverity, ReviewVerdict, ReviewVerification,
} from '@deepseek-ai/dsh-nq-code-review/types'
import type { CodeReviewExportOutcome, CodeReviewInjected } from './code-review-source.ts'
import css from './CodeReviewPage.module.css'

/** Root-scoped code review props derived from the framework and injected actions. */
export type CodeReviewPageProps = PropsRuntime<'main'>
  & InjectFace<CodeReviewInjected>
  & PropsLocale<'code.review'>

type RangeMode = 'working' | 'commit' | 'range'
type SeverityFilter = 'all' | ReviewSeverity
type CategoryFilter = 'all' | ReviewCategory

const SEVERITIES: readonly ReviewSeverity[] = ['blocker', 'high', 'medium', 'low']
const CATEGORIES: readonly ReviewCategory[] = [
  'correctness', 'security', 'performance', 'maintainability', 'test', 'style', 'documentation', 'other',
]
const PHASES: readonly CodeReviewRunPhase[] = ['resolving-target', 'reviewing', 'verifying', 'reporting']
const NO_FINDINGS: readonly ReviewFinding[] = []

/** Map a start rejection to its notice key. */
function startFailureKey(code: CodeReviewStartFailure | 'transport'):
'start.unknownWorkspace' | 'start.invalidRange' | 'start.invalidTarget' | 'start.providerUnavailable'
| 'start.busy' | 'start.error' {
  if (code === 'unknown-workspace') return 'start.unknownWorkspace'
  if (code === 'invalid-range') return 'start.invalidRange'
  if (code === 'invalid-target') return 'start.invalidTarget'
  if (code === 'provider-unavailable') return 'start.providerUnavailable'
  if (code === 'busy') return 'start.busy'
  return 'start.error'
}

/** Map a run failure to its notice key. */
function failureKey(code: CodeReviewFailureCode):
'failure.invalidTarget' | 'failure.gitFailure' | 'failure.cliNotFound' | 'failure.exit'
| 'failure.badOutput' | 'failure.timeout' | 'failure.headChanged' | 'failure.reportWriteFailed' {
  if (code === 'invalid-target') return 'failure.invalidTarget'
  if (code === 'git-failure') return 'failure.gitFailure'
  if (code === 'cli-not-found') return 'failure.cliNotFound'
  if (code === 'bad-output') return 'failure.badOutput'
  if (code === 'timeout') return 'failure.timeout'
  if (code === 'head-changed') return 'failure.headChanged'
  if (code === 'report-write-failed') return 'failure.reportWriteFailed'
  return 'failure.exit'
}

/** Map a lifecycle phase to its step label. */
function phaseKey(phase: CodeReviewRunPhase):
'phase.resolvingTarget' | 'phase.reviewing' | 'phase.verifying' | 'phase.reporting' {
  if (phase === 'resolving-target') return 'phase.resolvingTarget'
  if (phase === 'reviewing') return 'phase.reviewing'
  if (phase === 'verifying') return 'phase.verifying'
  return 'phase.reporting'
}

/** Map one verdict to its localized label. */
function verdictKey(verdict: ReviewVerdict):
'verdict.block' | 'verdict.needsChanges' | 'verdict.noConfirmedIssue' | 'verdict.insufficientEvidence' {
  if (verdict === 'block') return 'verdict.block'
  if (verdict === 'needs-changes') return 'verdict.needsChanges'
  if (verdict === 'no-confirmed-issue') return 'verdict.noConfirmedIssue'
  return 'verdict.insufficientEvidence'
}

/** Map a run state to its localized label. */
function runStateKey(state: CodeReviewRunState): 'run.running' | 'run.succeeded' | 'run.failed' | 'run.cancelled' {
  if (state === 'running') return 'run.running'
  if (state === 'succeeded') return 'run.succeeded'
  if (state === 'failed') return 'run.failed'
  return 'run.cancelled'
}

/** Map a check outcome to its localized label. */
function checkStatusKey(status: ReviewCheck['status']):
'check.status.passed' | 'check.status.failed' | 'check.status.skipped' | 'check.status.error' {
  if (status === 'passed') return 'check.status.passed'
  if (status === 'failed') return 'check.status.failed'
  if (status === 'skipped') return 'check.status.skipped'
  return 'check.status.error'
}

/** Map an export rejection to its notice key. */
function exportFailureKey(code: Extract<CodeReviewExportOutcome, { ok: false }>['code']):
'export.error.notFound' | 'export.error.notReady' | 'export.error.ioError' | 'export.error.transport' {
  if (code === 'not-found') return 'export.error.notFound'
  if (code === 'not-ready') return 'export.error.notReady'
  if (code === 'io-error') return 'export.error.ioError'
  return 'export.error.transport'
}

/** Tag tone for one finding's importance. */
function severityTone(severity: ReviewSeverity): TagTone {
  if (severity === 'blocker') return 'danger'
  if (severity === 'high') return 'danger'
  if (severity === 'medium') return 'warning'
  return 'info'
}

/** Tag tone for one finding's evidence strength. */
function verificationTone(verification: ReviewVerification): TagTone {
  if (verification === 'confirmed') return 'success'
  if (verification === 'plausible') return 'warning'
  return 'neutral'
}

/** Banner tone for the report verdict. */
function verdictTone(verdict: ReviewVerdict): TagTone {
  if (verdict === 'block') return 'danger'
  if (verdict === 'needs-changes') return 'warning'
  if (verdict === 'no-confirmed-issue') return 'success'
  return 'neutral'
}

/** Tag tone for one check outcome. */
function checkTone(status: ReviewCheck['status']): TagTone {
  if (status === 'passed') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'error') return 'warning'
  return 'neutral'
}

/** Tag tone for one run's lifecycle state. */
function stateTone(state: CodeReviewRunState): TagTone {
  if (state === 'running') return 'info'
  if (state === 'succeeded') return 'success'
  if (state === 'failed') return 'danger'
  return 'neutral'
}

/** Format one instant for the reader's own locale and time zone. */
function formatInstant(instant: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(instant)
}

/** Abbreviate a commit object name for the target bar. */
function shortSha(commit: string): string {
  return commit.length > 7 ? commit.slice(0, 7) : commit
}

/** Format a check duration through the localized unit labels. */
function formatDuration(durationMs: number, t: CodeReviewPageProps['t']): string {
  if (durationMs < 1000) return t('checks.durationMs', { value: String(Math.round(durationMs)) })
  return t('checks.durationSeconds', { value: (durationMs / 1000).toFixed(1) })
}

/**
 * Hand one exported report to the browser as a file download.
 * @returns false when this browser cannot mint a Blob URL.
 */
function downloadReport(fileName: string, content: string, type: string): boolean {
  if (typeof URL.createObjectURL !== 'function') return false
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
  return true
}

/**
 * Render the review form, the viewed run's phase progress or report, and the
 * recent-run list that reloads past reports.
 * @param props - framework review snapshot, localized copy, and action callbacks.
 * @returns the code review panel.
 */
export function CodeReviewPage(props: CodeReviewPageProps) {
  const { useReview, onStart, onCancel, onSelectRun, onRetry, onExport, t } = props
  const review = useReview(snapshot => snapshot)
  const [workspacePath, setWorkspacePath] = useState('')
  const [rangeMode, setRangeMode] = useState<RangeMode>('working')
  const [commit, setCommit] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [background, setBackground] = useState('')
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all')
  const [exporting, setExporting] = useState<CodeReviewReportFormat | null>(null)
  const [exportFailure, setExportFailure] = useState<
    Extract<CodeReviewExportOutcome, { ok: false }>['code'] | null
  >(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  // An export failure belongs to the report that produced it, not to the next run opened.
  useEffect(() => { setExportFailure(null) }, [review.viewedRunId])

  const { workspaces, runs, viewed } = review
  // The first registered workspace is the default selection; a selection the
  // registry removed returns to the first remaining workspace.
  useEffect(() => {
    const first = workspaces[0]
    if (first === undefined) {
      if (workspacePath !== '') setWorkspacePath('')
      return
    }
    if (!workspaces.some(workspace => workspace.path === workspacePath)) setWorkspacePath(first.path)
  }, [workspaces, workspacePath])

  const rangeValid = rangeMode === 'working'
    || (rangeMode === 'commit' && commit.trim() !== '')
    || (rangeMode === 'range' && from.trim() !== '')
  const running = viewed !== null && viewed.state === 'running'
  const canRun = workspacePath !== '' && rangeValid && !review.starting && !running

  const run = async (): Promise<void> => {
    if (!canRun) return
    const request: CodeReviewStartRequest = {
      workspacePath,
      ...(rangeMode === 'commit' ? { target: { kind: 'commit' as const, commit: commit.trim() } } : {}),
      ...(rangeMode === 'range'
        ? { target: { kind: 'range' as const, from: from.trim(), ...(to.trim() === '' ? {} : { to: to.trim() }) } }
        : {}),
      ...(background.trim() === '' ? {} : { background: background.trim() }),
    }
    setExportFailure(null)
    await onStart(request)
  }

  const report = viewed?.state === 'succeeded' ? viewed.report : undefined
  const findings = report?.findings ?? NO_FINDINGS
  const checks = report?.checks ?? []
  const gaps = report?.gaps ?? []
  const filtered = useMemo(() => findings.filter(finding => (
    (severityFilter === 'all' || finding.severity === severityFilter)
    && (categoryFilter === 'all' || finding.category === categoryFilter)
  )), [findings, severityFilter, categoryFilter])

  const phaseIndex = viewed?.phase === undefined ? -1 : PHASES.indexOf(viewed.phase)
  const viewedRunId = review.viewedRunId

  const requestExport = async (format: CodeReviewReportFormat): Promise<void> => {
    if (viewedRunId === null || exporting !== null) return
    setExporting(format)
    setExportFailure(null)
    const outcome = await onExport(viewedRunId, format)
    if (!mounted.current) return
    setExporting(null)
    if (!outcome.ok) {
      setExportFailure(outcome.code)
      return
    }
    if (!downloadReport(outcome.fileName, outcome.content, format === 'json' ? 'application/json' : 'text/markdown')) {
      setExportFailure('io-error')
    }
  }

  const gapKey = (gap: ReviewGap, index: number): string => `${gap.code}:${gap.path ?? ''}:${String(index)}`

  return (
    <div className={css.page}>
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          <div className={css.pageHeading}>
            <h1 className={css.heading}>{t('title')}</h1>
            <p className={css.subtitle}>{t('subtitle')}</p>
          </div>
          {review.status === 'error' && (
            <div className={css.notice} role="alert">
              <span>{t('status.error')}</span>
              <Button size="sm" variant="outline" onClick={() => { void onRetry() }}>{t('status.retry')}</Button>
            </div>
          )}
          {review.status === 'loading' && !review.settled && <p className={css.noticeText}>{t('status.loading')}</p>}
          {review.settled && workspaces.length === 0 && (
            <p className={css.empty}>{t('workspace.empty')}</p>
          )}
          {review.settled && workspaces.length > 0 && (
            <section className={css.form} aria-label={t('title')}>
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('workspace.label')}</span>
                <select className={css.select} value={workspacePath}
                  onChange={(event) => { setWorkspacePath(event.target.value) }}>
                  {workspaces.map(workspace => (
                    <option key={workspace.id} value={workspace.path} title={workspace.path}>{workspace.title}</option>
                  ))}
                </select>
              </label>
              <div className={css.field}>
                <span className={css.fieldLabel}>{t('range.label')}</span>
                <SegmentedControl<RangeMode>
                  id="code-review-range"
                  value={rangeMode}
                  label={t('range.label')}
                  options={[
                    { value: 'working', label: t('range.working') },
                    { value: 'commit', label: t('range.commit') },
                    { value: 'range', label: t('range.range') },
                  ]}
                  onChange={setRangeMode}
                />
              </div>
              {rangeMode === 'commit' && (
                <label className={css.field}>
                  <span className={css.fieldLabel}>{t('range.commit')}</span>
                  <Input value={commit} placeholder={t('range.commitPlaceholder')}
                    onChange={(event) => { setCommit(event.target.value) }} />
                </label>
              )}
              {rangeMode === 'range' && (
                <div className={css.fieldRow}>
                  <label className={css.field}>
                    <span className={css.fieldLabel}>{t('range.range')}</span>
                    <Input value={from} placeholder={t('range.fromPlaceholder')}
                      onChange={(event) => { setFrom(event.target.value) }} />
                  </label>
                  <label className={css.field}>
                    <span className={css.fieldLabel}>{t('range.toPlaceholder')}</span>
                    <Input value={to} placeholder={t('range.toPlaceholder')}
                      onChange={(event) => { setTo(event.target.value) }} />
                  </label>
                </div>
              )}
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('background.label')}</span>
                <textarea className={css.textarea} value={background} placeholder={t('background.placeholder')}
                  maxLength={4000} rows={3} onChange={(event) => { setBackground(event.target.value) }} />
              </label>
              {review.startFailure !== null && (
                <p className={css.error} role="alert">{t(startFailureKey(review.startFailure))}</p>
              )}
              <div className={css.actions}>
                <Button variant="primary" disabled={!canRun} onClick={() => { void run() }}>
                  {review.starting ? t('run.pending') : t('run.action')}
                </Button>
              </div>
            </section>
          )}
          {review.viewedLoading && <p className={css.noticeText}>{t('status.loading')}</p>}
          {review.viewFailure === 'transport' && (
            <div className={css.notice} role="alert">
              <span>{t('run.viewError')}</span>
              {viewedRunId !== null && (
                <Button size="sm" variant="outline" onClick={() => { void onSelectRun(viewedRunId) }}>{t('status.retry')}</Button>
              )}
            </div>
          )}
          {review.viewFailure === 'not-found' && (
            <div className={css.notice} role="alert"><span>{t('run.notFound')}</span></div>
          )}
          {viewed !== null && viewed.state === 'running' && (
            <div className={css.progress} role="status">
              <div className={css.progressHead}>
                <span>{t('run.running')}</span>
                <Button size="sm" variant="outline" disabled={review.cancelling} onClick={() => { void onCancel() }}>
                  {review.cancelling ? t('run.cancelling') : t('run.cancel')}
                </Button>
              </div>
              <ol className={css.phases} aria-label={t('phase.label')}>
                {PHASES.map((phase, index) => (
                  <li
                    key={phase}
                    className={clsx(
                      css.phaseStep,
                      phaseIndex >= 0 && index === phaseIndex && css.phaseCurrent,
                      phaseIndex >= 0 && index < phaseIndex && css.phaseDone,
                    )}
                    aria-current={index === phaseIndex ? 'step' : undefined}
                  >
                    <span className={css.phaseDot} aria-hidden="true" />
                    <span>{t(phaseKey(phase))}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {viewed !== null && viewed.state === 'failed' && (
            <div className={css.notice} role="alert">
              <span>{viewed.failure === undefined ? t('run.failed') : t(failureKey(viewed.failure.code))}</span>
              {viewed.failure !== undefined && <pre className={css.failureMessage}>{viewed.failure.message}</pre>}
            </div>
          )}
          {viewed !== null && viewed.state === 'cancelled' && (
            <div className={css.notice}><span>{t('run.cancelled')}</span></div>
          )}
          {viewed !== null && viewed.state === 'succeeded' && report === undefined && (
            <p className={css.empty}>{t('report.missing')}</p>
          )}
          {viewed !== null && viewed.state === 'succeeded' && report !== undefined && (
            <section className={css.results} aria-label={t('report.summary')}>
              <div className={css.verdict} data-tone={verdictTone(report.verdict)}>
                <div className={css.verdictBody}>
                  <span className={css.verdictLabel}>{t('verdict.label')}</span>
                  <strong className={css.verdictText}>{t(verdictKey(report.verdict))}</strong>
                  <p className={css.verdictSummary}>{report.summary}</p>
                </div>
                <div className={css.exportActions}>
                  <Button size="sm" variant="outline" disabled={exporting !== null}
                    onClick={() => { void requestExport('markdown') }}>
                    {exporting === 'markdown' ? t('export.pending') : t('export.markdown')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={exporting !== null}
                    onClick={() => { void requestExport('json') }}>
                    {exporting === 'json' ? t('export.pending') : t('export.json')}
                  </Button>
                </div>
              </div>
              {viewed.stale === true && (
                <div className={css.stale} role="alert">{t('target.stale')}</div>
              )}
              {exportFailure !== null && (
                <div className={css.notice} role="alert">
                  <span>{t('export.failed')} {t(exportFailureKey(exportFailure))}</span>
                </div>
              )}
              <dl className={css.targetBar}>
                <div>
                  <dt>{t('target.commits')}</dt>
                  <dd className={css.mono}>
                    {t('target.range', {
                      base: shortSha(report.target.baseCommit),
                      head: shortSha(report.target.headCommit),
                    })}
                  </dd>
                </div>
                <div>
                  <dt>{t('target.files')}</dt>
                  <dd>{t('target.fileCount', { count: String(report.target.changedFiles.length) })}</dd>
                </div>
                <div>
                  <dt>{t('target.source')}</dt>
                  <dd>{report.target.source === 'local' ? t('target.source.local') : t('target.source.codeHost')}</dd>
                </div>
              </dl>
              <div className={css.filters}>
                <label className={css.filterField}>
                  <span className={css.fieldLabel}>{t('filter.severity')}</span>
                  <select className={css.select} value={severityFilter}
                    onChange={(event) => { setSeverityFilter(event.target.value as SeverityFilter) }}>
                    <option value="all">{t('filter.all')}</option>
                    {SEVERITIES.map(severity => (
                      <option key={severity} value={severity}>{t(`severity.${severity}`)}</option>
                    ))}
                  </select>
                </label>
                <label className={css.filterField}>
                  <span className={css.fieldLabel}>{t('filter.category')}</span>
                  <select className={css.select} value={categoryFilter}
                    onChange={(event) => { setCategoryFilter(event.target.value as CategoryFilter) }}>
                    <option value="all">{t('filter.all')}</option>
                    {CATEGORIES.map(category => (
                      <option key={category} value={category}>{t(`category.${category}`)}</option>
                    ))}
                  </select>
                </label>
                <span className={css.count} aria-live="polite">
                  {t('findings.count', { count: String(filtered.length) })}
                </span>
              </div>
              <section className={css.block} aria-label={t('findings.label')}>
                <h2 className={css.blockHeading}>{t('findings.label')}</h2>
                {findings.length === 0 && (
                  <p className={css.empty}>
                    {report.verdict === 'insufficient-evidence' ? t('findings.insufficient') : t('findings.empty')}
                  </p>
                )}
                {findings.length > 0 && filtered.length === 0 && (
                  <p className={css.empty}>{t('findings.noMatches')}</p>
                )}
                {filtered.map(finding => (
                  <article key={finding.id} className={css.finding}>
                    <div className={css.findingMeta}>
                      <Tag tone={severityTone(finding.severity)}>{t(`severity.${finding.severity}`)}</Tag>
                      <Tag>{t(`category.${finding.category}`)}</Tag>
                      <Tag tone={verificationTone(finding.verification)}>
                        {t(`verification.${finding.verification}`)}
                      </Tag>
                      <span className={css.confidence}>
                        {t('finding.confidence', { value: String(Math.round(finding.confidence * 100)) })}
                      </span>
                    </div>
                    <h3 className={css.findingTitle}>{finding.title}</h3>
                    <p className={css.location}>
                      {t('finding.location', {
                        path: finding.path,
                        start: String(finding.startLine),
                        end: String(finding.endLine),
                      })}
                    </p>
                    <dl className={css.findingFacts}>
                      <div><dt>{t('finding.problem')}</dt><dd>{finding.problem}</dd></div>
                      <div><dt>{t('finding.impact')}</dt><dd>{finding.impact}</dd></div>
                      <div><dt>{t('finding.trigger')}</dt><dd>{finding.trigger}</dd></div>
                    </dl>
                    <div className={css.codeField}>
                      <span className={css.codeLabel}>{t('finding.evidence')}</span>
                      <CodeBlock code={finding.evidence} copyLabel={t('code.copy')} copiedLabel={t('code.copied')} />
                    </div>
                    {finding.suggestion !== undefined && (
                      <div className={css.codeField}>
                        <span className={css.codeLabel}>{t('finding.suggestion')}</span>
                        <CodeBlock code={finding.suggestion} copyLabel={t('code.copy')} copiedLabel={t('code.copied')} />
                      </div>
                    )}
                  </article>
                ))}
              </section>
              <section className={css.block} aria-label={t('checks.label')}>
                <h2 className={css.blockHeading}>
                  {t('checks.label')}
                  <span className={css.blockCount}>{t('checks.count', { count: String(checks.length) })}</span>
                </h2>
                {checks.length === 0
                  ? <p className={css.empty}>{t('checks.empty')}</p>
                  : (
                    <div className={css.tableScroll}>
                      <table className={css.table}>
                        <thead>
                          <tr>
                            <th scope="col">{t('checks.name')}</th>
                            <th scope="col">{t('checks.status')}</th>
                            <th scope="col">{t('checks.exitCode')}</th>
                            <th scope="col">{t('checks.duration')}</th>
                            <th scope="col">{t('checks.output')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {checks.map((check, index) => (
                            <tr key={`${check.name}:${String(index)}`}>
                              <td className={css.checkName}>{check.name}</td>
                              <td><Tag tone={checkTone(check.status)}>{t(checkStatusKey(check.status))}</Tag></td>
                              <td className={css.mono}>
                                {check.exitCode === null ? t('checks.exitNone') : String(check.exitCode)}
                              </td>
                              <td className={css.mono}>{formatDuration(check.durationMs, t)}</td>
                              <td>
                                {check.outputSummary.trim() === ''
                                  ? <span className={css.muted}>{t('checks.noOutput')}</span>
                                  : (
                                    <details className={css.checkOutput}>
                                      <summary>{t('checks.output')}</summary>
                                      <pre>{check.outputSummary}</pre>
                                    </details>
                                  )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
              </section>
              {gaps.length > 0 && (
                <section className={css.block} aria-label={t('gaps.label')}>
                  <h2 className={css.blockHeading}>
                    {t('gaps.label')}
                    <span className={css.blockCount}>{t('gaps.count', { count: String(gaps.length) })}</span>
                  </h2>
                  <ul className={css.gaps}>
                    {gaps.map((gap, index) => (
                      <li key={gapKey(gap, index)} className={css.gap}>
                        <Tag tone="quiet">{gap.code}</Tag>
                        <span>{gap.message}</span>
                        {gap.path !== undefined && <span className={css.location}>{gap.path}</span>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </section>
          )}
          {review.settled && (
            <section className={css.block} aria-label={t('runs.label')}>
              <h2 className={css.blockHeading}>{t('runs.label')}</h2>
              {runs.length === 0 && <p className={css.empty}>{t('runs.empty')}</p>}
              <div className={css.runRows} role="list">
                {runs.map(runRow => (
                  <div key={runRow.runId} role="listitem">
                    <button
                      type="button"
                      className={clsx(css.runRow, runRow.runId === viewedRunId && css.runRowSelected)}
                      aria-current={runRow.runId === viewedRunId ? 'true' : undefined}
                      title={runRow.workspacePath}
                      onClick={() => { void onSelectRun(runRow.runId) }}
                    >
                      <span className={css.runTitle}>{runRow.workspaceTitle}</span>
                      <Tag tone={stateTone(runRow.state)}>{t(runStateKey(runRow.state))}</Tag>
                      {runRow.verdict !== undefined && (
                        <Tag tone={verdictTone(runRow.verdict)}>{t(verdictKey(runRow.verdict))}</Tag>
                      )}
                      <span className={css.runDate}>{formatInstant(runRow.startedAt)}</span>
                      {runRow.findingCount !== undefined && (
                        <span className={css.runCount}>
                          {t('runs.findings', { count: String(runRow.findingCount) })}
                        </span>
                      )}
                      {runRow.stale === true && <Tag tone="warning">{t('runs.stale')}</Tag>}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
