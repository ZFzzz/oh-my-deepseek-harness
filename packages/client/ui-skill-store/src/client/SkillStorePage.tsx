/**
 * The Store tab of the Skills & Plugins page: auto-loaded ClawHub results with keyword search and category filters, vetting
 * reports, confirmed installs, and installed-skill management.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Button, IconCheckCircleFillRegular, IconDownloadOutlineRegular, IconInfoOutlineRegular,
  IconRefreshOutlineRegular, IconSearchOutlineRegular, IconShieldOutlineRegular,
  IconTrashOutlineRegular, IconWarningTriangleOutlineRegular, Input, Modal, Pill, SegmentedControl, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { InstalledSkill, SkillStoreDetail, SkillStoreSummary, VettingReport } from '@deepseek-ai/dsh-nq-skill-store/types'
import { CATEGORY_IDS, categorizeSkill, type CategoryId } from './categories.ts'
import type { SkillStoreKey } from './locales.ts'
import type { SkillStoreInjected } from './skill-store-source.ts'
import css from './SkillStorePage.module.css'

/** Store tab props: the locale seat plus the injected catalog and actions. */
export type SkillStorePageProps = InjectFace<SkillStoreInjected>
  & PropsLocale<'skill.store'>


type Tab = 'store' | 'installed'

interface SearchState {
  readonly status: 'idle' | 'searching' | 'ready' | 'failed'
  readonly items: readonly SkillStoreSummary[]
  readonly source: string
  readonly fetchedAt: number
}

interface DetailState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed'
  readonly slug: string
  readonly skill?: SkillStoreDetail
}

interface VetState {
  readonly status: 'idle' | 'running' | 'ready' | 'failed'
  readonly slug: string
  readonly version: string | null
  readonly report?: VettingReport
  readonly reportToken?: string
  /** Locale key of the prepare failure reason when the report was not produced. */
  readonly errorKey?: SkillStoreKey
}

interface InstallState {
  readonly status: 'idle' | 'running' | 'done' | 'failed'
  readonly slug: string
  readonly errorKey?: SkillStoreKey
}

const IDLE_SEARCH: SearchState = { status: 'idle', items: [], source: '', fetchedAt: 0 }
const IDLE_DETAIL: DetailState = { status: 'idle', slug: '' }
const IDLE_VET: VetState = { status: 'idle', slug: '', version: null }
const IDLE_INSTALL: InstallState = { status: 'idle', slug: '' }

/** Render a byte count with binary-ish units kept short for card rows. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Format one instant for the reader's own locale and time zone. */
function formatInstant(instant: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(instant)
}

/** Map a prepare failure code to its dictionary key. */
function prepareErrorKey(code: string): SkillStoreKey {
  switch (code) {
    case 'disabled': return 'prepare.disabled'
    case 'not-found': return 'prepare.notFound'
    case 'too-large': return 'prepare.tooLarge'
    case 'invalid-archive': return 'prepare.archive'
    case 'bad-response': return 'prepare.badResponse'
    default: return 'prepare.network'
  }
}

/** Map an install failure code to its dictionary key. */
function installErrorKey(code: string): SkillStoreKey {
  switch (code) {
    case 'disabled': return 'install.disabled'
    case 'token-mismatch': return 'install.tokenMismatch'
    case 'vetting-danger': return 'install.danger'
    case 'invalid-archive': return 'install.archive'
    default: return 'install.io'
  }
}

/** The verdict tag shared by report headers and installed rows. */
function VerdictTag({ verdict, t }: { verdict: VettingReport['verdict'] | 'clean' | 'caution'; t: SkillStorePageProps['t'] }) {
  const tone = verdict === 'danger' ? 'danger' : verdict === 'caution' ? 'warning' : 'info'
  return <Tag tone={tone}>{t(`vet.verdict.${verdict}`)}</Tag>
}

/**
 * Render the ClawHub store: an auto-loaded result list with keyword search
 * and category filters, one skill's detail with its static vetting report
 * and confirmed install, and the installed catalog with confirmed uninstalls.
 * @param props - catalog hook, Remote action callbacks, and copy.
 * @returns the two-pane store tab.
 */
export function SkillStorePage(props: SkillStorePageProps) {
  const { useCatalog, onSearch, onDetail, onPrepare, onInstall, onUninstall, onRetry, t } = props
  const catalog = useCatalog(snapshot => snapshot)
  const [tab, setTab] = useState<Tab>('store')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CategoryId | 'all'>('all')
  const [search, setSearch] = useState<SearchState>(IDLE_SEARCH)
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null)
  const [detail, setDetail] = useState<DetailState>(IDLE_DETAIL)
  const [vet, setVet] = useState<VetState>(IDLE_VET)
  const [install, setInstall] = useState<InstallState>(IDLE_INSTALL)
  const [confirmInstall, setConfirmInstall] = useState(false)
  const [uninstallTarget, setUninstallTarget] = useState<InstalledSkill | null>(null)
  const [uninstallFailed, setUninstallFailed] = useState(false)
  // Stale search and detail replies must never overwrite a newer selection.
  const searchEpoch = useRef(0)
  const detailEpoch = useRef(0)
  // Selection changes invalidate in-flight vetting and install replies alike.
  const actionEpoch = useRef(0)

  const runSearch = async (text: string): Promise<void> => {
    const epoch = ++searchEpoch.current
    setSearch({ ...IDLE_SEARCH, status: 'searching' })
    const term = text.trim()
    const outcome = await onSearch(term)
    if (epoch !== searchEpoch.current) return
    if ('failed' in outcome) setSearch({ ...IDLE_SEARCH, status: 'failed' })
    else setSearch({ status: 'ready', items: outcome.items, source: outcome.source, fetchedAt: outcome.fetchedAt })
  }

  // The store tab opens onto popular skills on mount.
  // The ref keeps StrictMode's replayed mount effect from querying twice.
  const autoLoaded = useRef(false)
  useEffect(() => {
    if (autoLoaded.current) return
    autoLoaded.current = true
    void runSearch('')
  }, [])

  const openDetail = async (slug: string): Promise<void> => {
    const epoch = ++detailEpoch.current
    ++actionEpoch.current
    setSelectedSlug(slug)
    setDetail({ status: 'loading', slug })
    setVet(IDLE_VET)
    setInstall(IDLE_INSTALL)
    setConfirmInstall(false)
    const outcome = await onDetail(slug)
    if (epoch !== detailEpoch.current) return
    if ('failed' in outcome) setDetail({ status: 'failed', slug })
    else setDetail({ status: 'ready', slug, skill: outcome.skill })
  }

  const backToResults = (): void => {
    ++detailEpoch.current
    ++actionEpoch.current
    setSelectedSlug(null)
    setDetail(IDLE_DETAIL)
    setVet(IDLE_VET)
    setInstall(IDLE_INSTALL)
    setConfirmInstall(false)
  }

  const runVet = async (): Promise<void> => {
    if (detail.status !== 'ready' || detail.skill === undefined) return
    const skill = detail.skill
    setVet({ status: 'running', slug: skill.slug, version: skill.latestVersion })
    const epoch = actionEpoch.current
    const outcome = await onPrepare(skill.slug, skill.latestVersion)
    if (epoch !== actionEpoch.current) return
    if ('failed' in outcome) setVet({ status: 'failed', slug: skill.slug, version: null, errorKey: prepareErrorKey(outcome.failed) })
    else setVet({ status: 'ready', slug: outcome.slug, version: outcome.version, report: outcome.report, reportToken: outcome.reportToken })
  }

  const runInstall = async (): Promise<void> => {
    if (vet.reportToken === undefined) return
    const slug = vet.slug
    const epoch = ++actionEpoch.current
    setConfirmInstall(false)
    setInstall({ status: 'running', slug })
    const outcome = await onInstall(slug, vet.reportToken)
    if (epoch !== actionEpoch.current) return
    if ('failed' in outcome) setInstall({ status: 'failed', slug, errorKey: installErrorKey(outcome.failed) })
    else setInstall({ status: 'done', slug })
  }

  const runUninstall = async (): Promise<void> => {
    if (uninstallTarget === null) return
    const slug = uninstallTarget.slug
    setUninstallTarget(null)
    const outcome = await onUninstall(slug)
    setUninstallFailed(outcome === 'failed')
  }

  const categorized = useMemo(() => search.items.map(item => ({ item, category: categorizeSkill(item) })), [search.items])
  const categoryCounts = useMemo(() => {
    const counts = new Map<CategoryId, number>()
    for (const entry of categorized) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1)
    return counts
  }, [categorized])
  const rows = useMemo(() => categorized.filter(entry => category === 'all' || entry.category === category), [categorized, category])

  // A settled result set keeps the reader's category while it still has hits;
  // an in-flight search keeps the selection until its reply settles.
  useEffect(() => {
    if (search.status !== 'ready') return
    if (category !== 'all' && !categoryCounts.has(category)) setCategory('all')
  }, [search.status, categoryCounts, category])

  const installedRows = catalog.skills

  return (
    <div className={css.page}>
      <div className={css.listPane}>
        <div className={css.pageScroll}>
          <div className={css.pageContent}>
            <div className={css.pageHeading}>
              <div>
                <h1 className={css.heading}>{t('title')}</h1>
                <p className={css.subtitle}>{t('subtitle')}</p>
              </div>
            </div>
            <SegmentedControl
              id="skill-store-tab"
              value={tab}
              label={t('title')}
              options={[{ value: 'store', label: t('tab.store') }, { value: 'installed', label: t('tab.installed') }]}
              onChange={next => setTab(next)}
            />
            {tab === 'store' ? (
              <>
                <form
                  className={css.searchRow}
                  onSubmit={(event) => {
                    event.preventDefault()
                    void runSearch(query)
                  }}
                >
                  <Input
                    icon={<IconSearchOutlineRegular size={14} />}
                    className={css.searchInput ?? ''}
                    value={query}
                    placeholder={t('search.placeholder')}
                    aria-label={t('search.placeholder')}
                    onChange={event => setQuery(event.target.value)}
                  />
                  <Button variant='primary' size='sm' type="submit" disabled={search.status === 'searching'}>
                    {search.status === 'searching' ? t('search.pending') : t('search.action')}
                  </Button>
                </form>
                {search.status === 'idle' && <p className={css.notice}>{t('search.hint')}</p>}
                {search.status === 'searching' && <p className={css.notice}>{t('search.pending')}</p>}
                {search.status === 'failed' && <p className={clsx(css.notice, css.noticeError)}>{t('search.error')}</p>}
                {search.status === 'ready' && search.items.length === 0 && <p className={css.notice}>{t('search.noResults')}</p>}
                {search.status === 'ready' && search.items.length > 0 && (
                  <>
                    <div className={css.categoryRow} role="group" aria-label={t('category.filterLabel')}>
                      <Pill active={category === 'all'} aria-pressed={category === 'all'} onClick={() => { setCategory('all') }}>
                        {t('category.all')}
                        <span className={css.categoryCount}>{search.items.length}</span>
                      </Pill>
                      {CATEGORY_IDS.filter(id => categoryCounts.has(id)).map(id => (
                        <Pill key={id} active={category === id} aria-pressed={category === id} onClick={() => { setCategory(id) }}>
                          {t(`category.${id}`)}
                          <span className={css.categoryCount}>{categoryCounts.get(id)}</span>
                        </Pill>
                      ))}
                    </div>
                    <ul className={css.cardList} aria-label={t('tab.store')}>
                      {rows.map(({ item, category: itemCategory }) => (
                        <li key={item.slug}>
                          <button
                            type="button"
                            className={clsx(css.card, selectedSlug === item.slug && css.cardSelected)}
                            onClick={() => { void openDetail(item.slug) }}
                          >
                            <span className={css.cardTitle}>{item.displayName}</span>
                            <span className={css.cardSummary}>{item.summary}</span>
                            <span className={css.cardMeta}>
                              <Tag tone="info">{t(`category.${itemCategory}`)}</Tag>
                              <span>{item.slug}</span>
                              <span>{`${t('card.by')} ${item.ownerHandle}`}</span>
                              {item.latestVersion !== null && <span>{`${t('card.version')} ${item.latestVersion}`}</span>}
                              <span>{`${t('card.downloads')} ${item.downloads}`}</span>
                              <span>{`${t('card.installs')} ${item.installs}`}</span>
                              <span>{`${t('card.stars')} ${item.stars}`}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            ) : (
              <>
                {catalog.status === 'loading' && <p className={css.notice}>{t('installed.loading')}</p>}
                {catalog.status === 'error' && (
                  <div className={css.noticeRow}>
                    <p className={clsx(css.notice, css.noticeError)}>{t('installed.error')}</p>
                    <Button size='sm' icon={<IconRefreshOutlineRegular size={14} />} onClick={() => { void onRetry() }}>
                      {t('installed.retry')}
                    </Button>
                  </div>
                )}
                {catalog.status === 'ready' && installedRows.length === 0 && <p className={css.notice}>{t('installed.empty')}</p>}
                {catalog.status === 'ready' && installedRows.length > 0 && uninstallFailed && (
                  <p className={clsx(css.notice, css.noticeError)}>{t('uninstall.error')}</p>
                )}
                {catalog.status === 'ready' && installedRows.length > 0 && (
                  <>
                    <p className={css.countLine}>{t('installed.count', { count: installedRows.length })}</p>
                    {catalog.root !== '' && <p className={css.rootLine}>{`${t('installed.root')}: ${catalog.root}`}</p>}
                    <ul className={css.cardList} aria-label={t('tab.installed')}>
                      {installedRows.map(skill => (
                        <li key={skill.slug} className={css.installedRow}>
                          <div className={css.installedInfo}>
                            <span className={css.cardTitle}>{skill.slug}</span>
                            <span className={css.cardMeta}>
                              {skill.version !== null && <span>{`${t('card.version')} ${skill.version}`}</span>}
                              <span>{t('installed.files', { count: skill.files })}</span>
                              <span>{formatBytes(skill.totalBytes)}</span>
                              <span>{`${t('installed.at')} ${formatInstant(skill.installedAt)}`}</span>
                            </span>
                          </div>
                          <VerdictTag verdict={skill.verdict} t={t} />
                          <Button
                            size='sm'
                            icon={<IconTrashOutlineRegular size={14} />}
                            disabled={catalog.uninstalling.includes(skill.slug)}
                            onClick={() => { setUninstallFailed(false); setUninstallTarget(skill) }}
                          >
                            {catalog.uninstalling.includes(skill.slug) ? t('uninstall.pending') : t('installed.uninstall')}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <aside className={css.detailPane} aria-label={t('card.view')}>
        {tab !== 'store' || selectedSlug === null ? (
          <p className={css.detailEmpty}>{t('detail.empty')}</p>
        ) : (
          <div className={css.detailScroll}>
            <div className={css.detailContent}>
              <Button size='sm' onClick={backToResults}>{t('detail.back')}</Button>
              {detail.status === 'loading' && <p className={css.notice}>{t('detail.loading')}</p>}
              {detail.status === 'failed' && (
                <div className={css.noticeRow}>
                  <p className={clsx(css.notice, css.noticeError)}>{t('detail.error')}</p>
                  <Button size='sm' onClick={() => { void openDetail(detail.slug) }}>{t('installed.retry')}</Button>
                </div>
              )}
              {detail.status === 'ready' && detail.skill !== undefined && (
                <>
                  <h2 className={css.detailTitle}>{detail.skill.displayName}</h2>
                  <p className={css.cardSummary}>{detail.skill.summary}</p>
                  <span className={css.cardMeta}>
                    <span>{detail.skill.slug}</span>
                    <span>{`${t('card.by')} ${detail.skill.ownerHandle}`}</span>
                    {detail.skill.latestVersion !== null && <span>{`${t('card.version')} ${detail.skill.latestVersion}`}</span>}
                    <span>{`${t('detail.license')}: ${detail.skill.license ?? t('detail.licenseUnknown')}`}</span>
                  </span>
                  {detail.skill.topics.length > 0 && (
                    <span className={css.topicRow}>{detail.skill.topics.map(topic => <Tag key={topic}>{topic}</Tag>)}</span>
                  )}
                  {detail.skill.changelog !== null && (
                    <>
                      <h3 className={css.detailSection}>{t('detail.changelog')}</h3>
                      <pre className={css.preBlock}>{detail.skill.changelog}</pre>
                    </>
                  )}
                  <h3 className={css.detailSection}>{t('detail.description')}</h3>
                  <pre className={css.preBlock}>{detail.skill.description}</pre>
                  {vet.status === 'idle' && (
                    <Button variant='primary' icon={<IconShieldOutlineRegular size={14} />} onClick={() => { void runVet() }}>
                      {t('detail.vetInstall')}
                    </Button>
                  )}
                  {vet.status === 'running' && <p className={css.notice}>{t('vet.pending')}</p>}
                  {vet.status === 'failed' && (
                    <p className={clsx(css.notice, css.noticeError)}>{`${t('vet.error')}${t(vet.errorKey ?? 'prepare.network')}`}</p>
                  )}
                  {vet.status === 'ready' && vet.report !== undefined && (
                    <section className={css.report} aria-label={t('vet.title')}>
                      <h3 className={css.reportHeader}>
                        <IconShieldOutlineRegular size={15} />
                        <span>{t('vet.title')}</span>
                        <VerdictTag verdict={vet.report.verdict} t={t} />
                      </h3>
                      <p className={css.metaLine}>
                        {t('vet.summary', {
                          files: String(vet.report.files.length),
                          total: formatBytes(vet.report.totalBytes),
                          archive: formatBytes(vet.report.archiveBytes),
                        })}
                        {vet.report.skillName !== null ? ` · ${t('vet.skillName')}: ${vet.report.skillName}` : ''}
                      </p>
                      {vet.report.findings.length === 0 ? (
                        <p className={css.notice}>{t('vet.noFindings')}</p>
                      ) : (
                        <>
                          <h4 className={css.reportSubhead}>{t('vet.findings')}</h4>
                          <ul className={css.findingList}>
                            {vet.report.findings.map((finding, index) => (
                              <li key={`${finding.code}-${String(index)}`} className={css.finding}>
                                {finding.severity === 'danger'
                                  ? <IconWarningTriangleOutlineRegular size={14} className={css.findingDanger} />
                                  : finding.severity === 'caution'
                                    ? <IconWarningTriangleOutlineRegular size={14} className={css.findingCaution} />
                                    : <IconInfoOutlineRegular size={14} className={css.findingInfo} />}
                                <span>
                                  <span className={css.findingText}>{finding.detail}</span>
                                  {finding.path !== undefined && <span className={css.findingPath}>{finding.path}</span>}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                      <h4 className={css.reportSubhead}>{t('vet.files')}</h4>
                      <ul className={css.fileList}>
                        {vet.report.files.map(file => (
                          <li key={file.path} className={css.file}>
                            <span className={css.filePath}>{file.path}</span>
                            <span className={css.fileBytes}>{formatBytes(file.bytes)}</span>
                          </li>
                        ))}
                      </ul>
                      {vet.report.verdict === 'danger' ? (
                        <p className={clsx(css.notice, css.noticeError)}>{t('vet.dangerBlocked')}</p>
                      ) : (
                        <Button
                          variant='primary'
                          icon={<IconDownloadOutlineRegular size={14} />}
                          disabled={install.status === 'running'}
                          onClick={() => setConfirmInstall(true)}
                        >
                          {t('detail.vetInstall')}
                        </Button>
                      )}
                    </section>
                  )}
                  {install.status === 'running' && <p className={css.notice}>{t('install.pending')}</p>}
                  {install.status === 'failed' && (
                    <p className={clsx(css.notice, css.noticeError)}>{`${t('install.error')}${t(install.errorKey ?? 'install.io')}`}</p>
                  )}
                  {install.status === 'done' && (
                    <p className={clsx(css.notice, css.noticeSuccess)}>
                      <IconCheckCircleFillRegular size={14} />
                      <span>{t('install.success', { slug: install.slug })}</span>
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </aside>

      <Modal
        open={confirmInstall && vet.report !== undefined && detail.skill !== undefined}
        onClose={() => setConfirmInstall(false)}
        title={t('vet.confirmTitle')}
        closeLabel={t('vet.cancel')}
        description={t('vet.confirmBody')}
        footer={(
          <>
            <Button onClick={() => setConfirmInstall(false)}>{t('vet.cancel')}</Button>
            <Button variant='primary' onClick={() => { void runInstall() }}>{t('vet.confirm')}</Button>
          </>
        )}
      >
        <p className={css.confirmSkill}>
          {detail.skill !== undefined ? detail.skill.displayName : ''}
          {vet.version !== null ? ` · ${t('card.version')} ${vet.version}` : ''}
        </p>
        {vet.report !== undefined && <VerdictTag verdict={vet.report.verdict} t={t} />}
      </Modal>

      <Modal
        open={uninstallTarget !== null}
        onClose={() => setUninstallTarget(null)}
        title={t('uninstall.confirmTitle')}
        closeLabel={t('uninstall.cancel')}
        description={t('uninstall.confirmBody')}
        tone="warning"
        footer={(
          <>
            <Button onClick={() => setUninstallTarget(null)}>{t('uninstall.cancel')}</Button>
            <Button variant='primary' onClick={() => { void runUninstall() }}>{t('uninstall.confirm')}</Button>
          </>
        )}
      >
        <p className={css.confirmSkill}>{uninstallTarget?.slug ?? ''}</p>
      </Modal>
    </div>
  )
}
