/** The global memory center: review, search, create, correct, forget, and transfer durable memory. */
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Button, IconDownloadOutlineRegular, IconFolderOpenOutlineRegular, IconPlusOutlineRegular,
  IconSearchOutlineRegular, IconTrashOutlineRegular,
  Input, Modal, SegmentedControl, Switch, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { MemoryAutomationModel, MemoryCandidate, MemoryConsolidateResult, MemoryLayer, MemoryProjectInfo, MemoryRecallScope, MemoryRecallVerifyResult, MemorySaveRequest, MemoryScope, MemoryStatus, MemoryView } from '@deepseek-ai/dsh-nq-memory/types'
import type { MemoryCenterInjected, MemorySaveOutcome } from './memory-source.ts'
import { downloadMemoryExport, readExportDocument } from './transfer.ts'
import css from './MemoryCenterPage.module.css'

/** Root-scoped memory center props derived from the framework and injected actions. */
export type MemoryCenterPageProps = PropsRuntime<'main'>
  & InjectFace<MemoryCenterInjected>
  & PropsLocale<'memory.center'>

type LayerFilter = 'all' | MemoryLayer | 'trash'

interface MemoryDraft {
  readonly title: string
  readonly content: string
  readonly layer: MemoryLayer
  readonly tags: string
  readonly importance: 1 | 2 | 3 | 4 | 5
  readonly recallScope: MemoryRecallScope
  readonly projectKey: string
  readonly scope: MemoryScope
  readonly status: MemoryStatus
  readonly ttlDays: string
}

const EMPTY_DRAFT: MemoryDraft = {
  title: '', content: '', layer: 'long', tags: '', importance: 3, recallScope: 'manual', projectKey: '', scope: 'owner', status: 'active', ttlDays: '14',
}

function draftOf(record: MemoryView): MemoryDraft {
  return {
    title: record.title,
    content: record.content,
    layer: record.layer,
    tags: record.tags.join(', '),
    importance: record.importance,
    recallScope: record.pinned === true ? 'cross-project' : record.projectKey !== undefined ? 'project' : 'manual',
    projectKey: record.projectKey ?? '',
    scope: record.scope,
    status: record.status,
    ttlDays: record.expiresAt === null ? '14' : String(Math.max(1, Math.round((record.expiresAt - record.updatedAt) / 86_400_000))),
  }
}

function saveFailureKey(outcome: Extract<MemorySaveOutcome, { failed: string }>['failed']): 'save.sensitive' | 'save.ownerMismatch' | 'save.error' {
  if (outcome === 'sensitive-content') return 'save.sensitive'
  if (outcome === 'owner-mismatch') return 'save.ownerMismatch'
  return 'save.error'
}

/** Format one instant for the reader's own locale and time zone. */
function formatInstant(instant: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(instant)
}

/**
 * Render the deployment's durable memory with Host search, layer filters,
 * an editor for one selected record, and confirmed deletion.
 * @param props - framework catalog snapshot, localized copy, and action callbacks.
 * @returns the searchable memory list beside the selected record's editor.
 */
export function MemoryCenterPage(props: MemoryCenterPageProps) {
  const { useCatalog, onSave, onDecideCandidate, onOpenSourceSession, onSetAutomationPaused, onSetAutomationModel, onSetLifecyclePolicy, onConsolidateNow, onDelete, onRestore, onEmptyTrash, onRetry, onQuery, onExport, onImport, onSetProjectPaused, onVerifyRecall, t } = props
  const catalog = useCatalog(snapshot => snapshot)
  const { records, status, deleting } = catalog
  const candidates = catalog.candidates ?? []
  const [search, setSearch] = useState('')
  const [layerFilter, setLayerFilter] = useState<LayerFilter>('all')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [changingPolicy, setChangingPolicy] = useState(false)
  const [policyFailure, setPolicyFailure] = useState(false)
  const [draft, setDraft] = useState<MemoryDraft>(EMPTY_DRAFT)
  const [saving, setSaving] = useState(false)
  const [saveFailure, setSaveFailure] = useState<'save.sensitive' | 'save.ownerMismatch' | 'save.error' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteFailure, setDeleteFailure] = useState(false)
  const [checkedIds, setCheckedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkFailure, setBulkFailure] = useState(false)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false)
  const [emptyingTrash, setEmptyingTrash] = useState(false)
  const [trashFailure, setTrashFailure] = useState(false)
  const [trashNotice, setTrashNotice] = useState<number | null>(null)
  const [reviewingCandidate, setReviewingCandidate] = useState<string | null>(null)
  const [candidateFailure, setCandidateFailure] = useState(false)
  const [changingAutomationPolicy, setChangingAutomationPolicy] = useState(false)
  const [automationFailure, setAutomationFailure] = useState(false)
  const [consolidating, setConsolidating] = useState(false)
  const [consolidateNotice, setConsolidateNotice] = useState<MemoryConsolidateResult | null>(null)
  const [summaryProjectKey, setSummaryProjectKey] = useState<string>('')
  const [exporting, setExporting] = useState(false)
  const [exportFailure, setExportFailure] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importNotice, setImportNotice] = useState<
    | { readonly kind: 'result'; readonly imported: number; readonly duplicates: number; readonly rejected: number }
    | { readonly kind: 'invalid' | 'error' }
    | null
  >(null)
  const [verifyQuery, setVerifyQuery] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [verifyOutcome, setVerifyOutcome] = useState<MemoryRecallVerifyResult | { readonly failed: 'transport' } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const selected = creating ? undefined : records.find(record => record.id === selectedId)
  // A selection that a refresh removed (a deletion elsewhere) returns the pane
  // to its resting state instead of editing a record that no longer exists.
  useEffect(() => {
    if (!creating && selectedId !== null && !records.some(record => record.id === selectedId)) {
      setSelectedId(null)
    }
  }, [creating, selectedId, records])
  // Opening a record or the create form starts a fresh draft; edits afterwards
  // belong to the reader until the next explicit selection.
  useEffect(() => {
    setVerifyOutcome(null)
    setVerifying(false)
    if (creating) {
      setDraft(EMPTY_DRAFT)
      setSaveFailure(null)
      setVerifyQuery('')
      return
    }
    const record = records.find(item => item.id === selectedId)
    if (record !== undefined) {
      setDraft(draftOf(record))
      setSaveFailure(null)
      setDeleteFailure(false)
      setVerifyQuery(record.title)
    }
  }, [selectedId, creating])

  const PAGE_SIZE = 50
  const readPage = (query: string, layer: LayerFilter, archived: boolean, offset = 0): void => {
    if (layer === 'trash') {
      void onQuery({ query: query.trim(), onlyTrashed: true, offset, limit: PAGE_SIZE })
      return
    }
    void onQuery({ query: query.trim(), ...(layer === 'all' ? {} : { layers: [layer] }), includeArchived: archived, offset, limit: PAGE_SIZE })
  }
  const rows = records
  const inTrashView = layerFilter === 'trash'

  const checkedRowIds = rows.filter(record => checkedIds.has(record.id)).map(record => record.id)
  const allRowsChecked = rows.length > 0 && checkedRowIds.length === rows.length

  useEffect(() => {
    setCheckedIds((prev) => {
      if (prev.size === 0) return prev
      const valid = new Set(rows.map(r => r.id))
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (valid.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [rows])

  const toggleRowCheck = (id: string): void => {
    setCheckedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleCheckAllRows = (): void => {
    if (allRowsChecked) {
      setCheckedIds(new Set())
    } else {
      setCheckedIds(new Set(rows.map(r => r.id)))
    }
  }

  const runBulkDelete = async (): Promise<void> => {
    if (bulkBusy || checkedRowIds.length === 0) return
    setBulkBusy(true)
    setBulkFailure(false)
    let hadFailure = false
    const removedIds: string[] = []
    try {
      for (const id of checkedRowIds) {
        const outcome = await onDelete(id)
        if (outcome === 'deleted') removedIds.push(id)
        else hadFailure = true
      }
      setCheckedIds((prev) => {
        const next = new Set(prev)
        for (const id of removedIds) next.delete(id)
        return next
      })
      if (selectedId !== null && removedIds.includes(selectedId)) {
        setSelectedId(null)
      }
      if (hadFailure) setBulkFailure(true)
    } finally {
      setBulkBusy(false)
      setConfirmBulkDelete(false)
    }
  }

  const runBulkRestore = async (): Promise<void> => {
    if (onRestore === undefined || bulkBusy || checkedRowIds.length === 0) return
    setBulkBusy(true)
    setBulkFailure(false)
    let hadFailure = false
    const restoredIds: string[] = []
    try {
      for (const id of checkedRowIds) {
        const ok = await onRestore(id)
        if (ok) restoredIds.push(id)
        else hadFailure = true
      }
      setCheckedIds((prev) => {
        const next = new Set(prev)
        for (const id of restoredIds) next.delete(id)
        return next
      })
      if (selectedId !== null && restoredIds.includes(selectedId)) {
        setSelectedId(null)
      }
      if (hadFailure) setBulkFailure(true)
    } finally {
      setBulkBusy(false)
    }
  }

  const patch = (changes: Partial<MemoryDraft>): void => {
    setDraft(current => ({ ...current, ...changes }))
    setSaveFailure(null)
  }
  const valid = draft.title.trim() !== '' && draft.content.trim() !== ''
    && (draft.recallScope !== 'project' || draft.projectKey !== '')
    && (draft.layer === 'long' || (/^\d+$/.test(draft.ttlDays.trim()) && Number(draft.ttlDays) >= 1 && Number(draft.ttlDays) <= 3650))

  const save = async (): Promise<void> => {
    if (!valid || saving) return
    setSaving(true)
    setSaveFailure(null)
    const request: MemorySaveRequest = {
      layer: draft.layer,
      title: draft.title,
      content: draft.content,
      tags: draft.tags.split(',').map(tag => tag.trim()).filter(tag => tag !== ''),
      importance: draft.importance,
      scope: draft.scope,
      recallScope: draft.recallScope,
      ...(draft.recallScope === 'project' ? { projectKey: draft.projectKey } : {}),
      status: draft.status,
      ...(selected === undefined ? {} : { id: selected.id }),
      ...(draft.layer === 'short' ? { ttlDays: Number(draft.ttlDays) } : {}),
    }
    const outcome = await onSave(request)
    setSaving(false)
    if ('saved' in outcome) {
      setCreating(false)
      setSelectedId(outcome.saved.id)
      setDraft(draftOf(outcome.saved))
      return
    }
    setSaveFailure(saveFailureKey(outcome.failed))
  }

  const remove = async (): Promise<void> => {
    if (selected === undefined) return
    const outcome = await onDelete(selected.id)
    setConfirmDelete(false)
    if (outcome === 'deleted') {
      setSelectedId(null)
      setDeleteFailure(false)
      return
    }
    if (outcome === 'failed') setDeleteFailure(true)
  }

  const decideCandidate = async (candidate: MemoryCandidate, decision: 'confirm' | 'reject'): Promise<void> => {
    if (reviewingCandidate !== null) return
    setReviewingCandidate(candidate.id)
    setCandidateFailure(false)
    const decided = await onDecideCandidate({ id: candidate.id, decision })
    setReviewingCandidate(null)
    setCandidateFailure(!decided)
  }

  const changeAutomationPause = async (paused: boolean): Promise<void> => {
    setChangingAutomationPolicy(true)
    setAutomationFailure(false)
    const updated = await onSetAutomationPaused(paused)
    setChangingAutomationPolicy(false)
    if (!updated) setAutomationFailure(true)
  }

  const changeAutomationModel = async (encoded: string): Promise<void> => {
    if (onSetAutomationModel === undefined) return
    setChangingAutomationPolicy(true)
    setAutomationFailure(false)
    let next: MemoryAutomationModel | null = null
    if (encoded !== '') {
      const sep = encoded.indexOf('\u0000')
      if (sep > 0) next = { provider: encoded.slice(0, sep), model: encoded.slice(sep + 1) }
    }
    const updated = await onSetAutomationModel(next)
    setChangingAutomationPolicy(false)
    if (!updated) setAutomationFailure(true)
  }

  const changeDecayDays = async (rawValue: string): Promise<void> => {
    if (onSetLifecyclePolicy === undefined) return
    const parsed = Number.parseInt(rawValue, 10)
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 365) return
    setChangingAutomationPolicy(true)
    setAutomationFailure(false)
    const updated = await onSetLifecyclePolicy({ decayDays: parsed })
    setChangingAutomationPolicy(false)
    if (!updated) setAutomationFailure(true)
  }

  const changeAutoDeleteTrash = async (autoDeleteTrash: boolean): Promise<void> => {
    if (onSetLifecyclePolicy === undefined) return
    setChangingAutomationPolicy(true)
    setAutomationFailure(false)
    setTrashFailure(false)
    const updated = await onSetLifecyclePolicy({ autoDeleteTrash })
    setChangingAutomationPolicy(false)
    if (!updated) {
      setAutomationFailure(true)
      setTrashFailure(true)
    }
  }

  const restoreRecord = async (id: string): Promise<void> => {
    if (onRestore === undefined || restoringId !== null) return
    setRestoringId(id)
    setTrashFailure(false)
    const ok = await onRestore(id)
    setRestoringId(null)
    if (ok) {
      if (selectedId === id) setSelectedId(null)
    } else {
      setTrashFailure(true)
    }
  }

  const runEmptyTrash = async (): Promise<void> => {
    if (onEmptyTrash === undefined || emptyingTrash) return
    setEmptyingTrash(true)
    setTrashFailure(false)
    const deleted = await onEmptyTrash()
    setEmptyingTrash(false)
    setConfirmEmptyTrash(false)
    if (deleted === undefined) {
      setTrashFailure(true)
    } else {
      setSelectedId(null)
      setTrashNotice(deleted)
    }
  }

  const runConsolidate = async (projectKey?: string): Promise<void> => {
    if (onConsolidateNow === undefined || consolidating) return
    setConsolidating(true)
    setAutomationFailure(false)
    setConsolidateNotice(null)
    const result = await onConsolidateNow(projectKey)
    setConsolidating(false)
    if (result === undefined) setAutomationFailure(true)
    else setConsolidateNotice(result)
  }

  const exportAll = async (): Promise<void> => {
    if (exporting) return
    setExporting(true)
    setExportFailure(false)
    const outcome = await onExport()
    setExporting(false)
    if ('exported' in outcome) downloadMemoryExport(outcome.exported)
    else setExportFailure(true)
  }

  const importFile = async (file: File): Promise<void> => {
    if (importing) return
    setImporting(true)
    setImportNotice(null)
    let text: string
    try {
      text = await file.text()
    } catch (_error: unknown) {
      setImporting(false)
      setImportNotice({ kind: 'error' })
      return
    }
    const parsed = readExportDocument(text)
    if (!parsed.ok) {
      setImporting(false)
      setImportNotice({ kind: 'invalid' })
      return
    }
    const outcome = await onImport(parsed.records)
    setImporting(false)
    if ('failed' in outcome) setImportNotice({ kind: 'error' })
    else setImportNotice({ kind: 'result', imported: outcome.imported, duplicates: outcome.duplicates, rejected: outcome.rejected })
  }

  const pausedProjects = catalog.pausedProjectKeys ?? []
  const projects = catalog.projects ?? []
  const projectSummaries = catalog.projectSummaries ?? {}
  const automationModels = catalog.automationModels ?? []
  const activeSummaryProjectKey = summaryProjectKey !== '' && projects.some(p => p.projectKey === summaryProjectKey)
    ? summaryProjectKey
    : projects[0]?.projectKey ?? ''
  const activeProjectSummary = activeSummaryProjectKey !== '' ? projectSummaries[activeSummaryProjectKey] : undefined
  const currentAutoModel = catalog.automation?.automationModel
  const currentAutoModelValue = currentAutoModel !== undefined ? `${currentAutoModel.provider}\u0000${currentAutoModel.model}` : ''
  const hasCurrentModelOption = currentAutoModel === undefined
    || automationModels.some(opt => opt.provider === currentAutoModel.provider && opt.model === currentAutoModel.model)
  const isAutoMode = catalog.automation?.autoConsolidate === true
  const currentDecayDays = catalog.automation?.decayDays ?? 60
  const autoDeleteTrash = catalog.automation?.autoDeleteTrash === true
  const trashCount = catalog.automation?.trashCount ?? (inTrashView ? rows.length : 0)
  const decayPresets = [30, 60, 90, 180, 0]
  const hasDecayPreset = decayPresets.includes(currentDecayDays)
  const trashReasonLabel = (reason: MemoryView['trashReason']): string => {
    if (reason === 'archived') return t('trash.reasonArchived')
    if (reason === 'manual') return t('trash.reasonManual')
    return t('trash.reasonExpired')
  }
  // A workspace that moved keeps its superseded directory digests as aliases,
  // so a record stored before the move still resolves to that project.
  const projectOf = (projectKey: string | undefined): MemoryProjectInfo | undefined =>
    projectKey === undefined
      ? undefined
      : projects.find(project => project.projectKey === projectKey
        || project.previousProjectKeys?.includes(projectKey) === true)
  const selectedProject = selected?.projectKey
  const changePolicy = async (projectKey: string, paused: boolean): Promise<void> => {
    setChangingPolicy(true)
    setPolicyFailure(false)
    const updated = await onSetProjectPaused({ projectKey, paused })
    setChangingPolicy(false)
    setPolicyFailure(!updated)
  }

  const verify = async (): Promise<void> => {
    if (selected === undefined || verifying) return
    setVerifying(true)
    setVerifyOutcome(null)
    const outcome = await onVerifyRecall({
      ...(selected.projectKey === undefined ? {} : { projectKey: selected.projectKey }),
      query: verifyQuery,
    })
    setVerifying(false)
    setVerifyOutcome(outcome)
  }

  const busy = saving || (selected !== undefined && deleting.includes(selected.id))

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
              <div className={css.headingActions}>
                <Button variant="outline" disabled={exporting} onClick={() => { void exportAll() }}>
                  <IconDownloadOutlineRegular size={16} />
                  {exporting ? t('export.pending') : t('export.action')}
                </Button>
                <Button variant="outline" disabled={importing} onClick={() => fileInput.current?.click()}>
                  <IconFolderOpenOutlineRegular size={16} />
                  {importing ? t('import.pending') : t('import.action')}
                </Button>
                <Button variant="primary" onClick={() => { setCreating(true); setSelectedId(null) }}>
                  <IconPlusOutlineRegular size={16} />
                  {t('new.action')}
                </Button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="application/json,.json"
                  className={css.fileInput}
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    // Clear the picker so re-selecting the same file imports again.
                    event.target.value = ''
                    if (file !== undefined) void importFile(file)
                  }}
                />
              </div>
            </div>
            <section className={css.candidateSection} aria-labelledby="memory-candidates-heading">
              <div className={css.candidateHeading}>
                <h2 id="memory-candidates-heading" className={css.detailHeading}>
                  {isAutoMode ? t('automation.title') : t('candidate.title')}
                </h2>
                <p className={css.noticeText}>
                  {isAutoMode ? t('automation.helpAuto') : t('candidate.help')}
                </p>
              </div>
              {catalog.automation !== undefined && (
                <div className={css.automationControls}>
                  {!isAutoMode && <strong>{t('automation.title')}</strong>}
                  {isAutoMode && (
                    <Tag tone="solid">{t('automation.autoModeBadge')}</Tag>
                  )}
                  {!catalog.automation.available
                    ? <p className={css.noticeText}>{t('automation.unavailable')}</p>
                    : <>
                      <Switch checked={!catalog.automation.paused} disabled={changingAutomationPolicy || !catalog.automation.enabled}
                        onChange={enabled => { void changeAutomationPause(!enabled) }}
                        label={catalog.automation.paused ? t('automation.resume') : t('automation.pause')} />
                      {onSetLifecyclePolicy !== undefined && (
                        <>
                          <label className={css.automationModelPicker}>
                            <span className={css.fieldLabel}>{t('automation.decayLabel')}</span>
                            <select
                              className={css.compactSelect}
                              aria-label={t('automation.decayLabel')}
                              value={String(currentDecayDays)}
                              disabled={changingAutomationPolicy}
                              onChange={(event) => { void changeDecayDays(event.target.value) }}
                            >
                              {!hasDecayPreset && (
                                <option value={String(currentDecayDays)}>
                                  {t('automation.decayOptionDays', { days: String(currentDecayDays) })}
                                </option>
                              )}
                              <option value="30">{t('automation.decayOptionDays', { days: '30' })}</option>
                              <option value="60">{t('automation.decayOptionDefault', { days: '60' })}</option>
                              <option value="90">{t('automation.decayOptionDays', { days: '90' })}</option>
                              <option value="180">{t('automation.decayOptionDays', { days: '180' })}</option>
                              <option value="0">{t('automation.decayOptionOff')}</option>
                            </select>
                          </label>
                          <span className={css.switchToggle}>
                            <Switch
                              checked={autoDeleteTrash}
                              disabled={changingAutomationPolicy}
                              onChange={enabled => { void changeAutoDeleteTrash(enabled) }}
                              label={t('trash.autoDeleteLabel')}
                            />
                            <span className={css.switchToggleLabel}>{t('trash.autoDeleteLabel')}</span>
                            <span className={css.switchToggleHint}>
                              {t(autoDeleteTrash ? 'trash.autoDeleteOn' : 'trash.autoDeleteOff')}
                            </span>
                          </span>
                        </>
                      )}
                      {onSetAutomationModel !== undefined && (
                        <label className={css.automationModelPicker}>
                          <span className={css.fieldLabel}>{t('automation.modelLabel')}</span>
                          <select
                            className={css.compactSelect}
                            aria-label={t('automation.modelLabel')}
                            value={currentAutoModelValue}
                            disabled={changingAutomationPolicy}
                            onChange={(event) => { void changeAutomationModel(event.target.value) }}
                          >
                            <option value="">{t('automation.modelFollowSession')}</option>
                            {!hasCurrentModelOption && currentAutoModel !== undefined && (
                              <option value={currentAutoModelValue}>{currentAutoModel.provider} · {currentAutoModel.model}</option>
                            )}
                            {automationModels.map(opt => {
                              const val = `${opt.provider}\u0000${opt.model}`
                              return <option key={val} value={val}>{opt.label}</option>
                            })}
                          </select>
                        </label>
                      )}
                      {onConsolidateNow !== undefined && (
                        <Button size="sm" variant="outline" disabled={consolidating}
                          onClick={() => { void runConsolidate(activeSummaryProjectKey || undefined) }}>
                          {consolidating ? t('automation.consolidating') : t('automation.consolidateAction')}
                        </Button>
                      )}
                      {!catalog.automation.enabled && <p className={css.noticeText}>{t('automation.disabled')}</p>}
                    </>}
                </div>
              )}
              {consolidateNotice !== null && (
                <p className={css.noticeText} aria-live="polite">
                  {(consolidateNotice.trashed ?? 0) > 0
                    ? t('automation.consolidateResultWithTrash', {
                      applied: String(consolidateNotice.applied),
                      promoted: String(consolidateNotice.promoted ?? 0),
                      demoted: String(consolidateNotice.demoted ?? 0),
                      trashed: String(consolidateNotice.trashed ?? 0),
                      purged: String(consolidateNotice.purged ?? 0),
                    })
                    : t('automation.consolidateResult', {
                      applied: String(consolidateNotice.applied),
                      promoted: String(consolidateNotice.promoted ?? 0),
                      demoted: String(consolidateNotice.demoted ?? 0),
                      purged: String(consolidateNotice.purged ?? 0),
                    })}
                </p>
              )}
              {projects.length > 0 && (
                <div className={css.summaryCard}>
                  <div className={css.summaryHeader}>
                    <strong>{t('summary.title')}</strong>
                    {projects.length > 1 && (
                      <select
                        className={css.compactSelect}
                        aria-label={t('field.project')}
                        value={activeSummaryProjectKey}
                        onChange={(event) => { setSummaryProjectKey(event.target.value) }}
                      >
                        {projects.map(project => (
                          <option key={project.projectKey} value={project.projectKey}>{project.title}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  {activeProjectSummary === undefined
                    ? <p className={css.noticeText}>{t('summary.empty')}</p>
                    : <>
                      <pre className={css.summaryBody}>{activeProjectSummary.summaryText}</pre>
                      <span className={css.count}>
                        {t('summary.meta', {
                          count: String(activeProjectSummary.sourceRecordCount),
                          model: activeProjectSummary.model,
                          time: formatInstant(activeProjectSummary.generatedAt),
                        })}
                      </span>
                    </>}
                </div>
              )}
              {automationFailure && <div className={css.notice} role="alert">{t('automation.error')}</div>}
              {candidateFailure && <div className={css.notice} role="alert">{t('candidate.error')}</div>}
              {candidates.length === 0
                ? (!isAutoMode && <p className={css.noticeText}>{t('candidate.empty')}</p>)
                : <div className={css.candidateList} role="list" aria-label={t('candidate.title')}>
                  {candidates.map(candidate => (
                    <article className={css.candidateCard} key={candidate.id} role="listitem">
                      <h3 className={css.rowTitle}>{candidate.title}</h3>
                      <p className={css.candidateContent}>{candidate.content}</p>
                      {candidate.tags.length > 0 && <p className={css.rowTags}>{candidate.tags.join(' · ')}</p>}
                      <dl className={css.candidateEvidence}>
                        <div><dt>{t('candidate.source')}</dt><dd>{candidate.channel} · <code title={candidate.sessionId}>{candidate.sessionId}</code> · seq {candidate.sourceSeq}
                          <Button size="sm" variant="outline" onClick={() => onOpenSourceSession(candidate.sessionId)}>{t('candidate.openSource')}</Button>
                        </dd></div>
                        <div><dt>{t('candidate.model')}</dt><dd>{candidate.extractor}</dd></div>
                        <div><dt>{t('candidate.confidence')}</dt><dd>{Math.round(candidate.confidence * 100)}%</dd></div>
                        {candidate.projectKey !== undefined && <div><dt>{t('meta.project')}</dt><dd><code title={candidate.projectKey}>{candidate.projectKey.slice(0, 12)}</code></dd></div>}
                      </dl>
                      <div className={css.candidateActions}>
                        <Button size="sm" variant="primary" disabled={reviewingCandidate !== null}
                          onClick={() => { void decideCandidate(candidate, 'confirm') }}>
                          {reviewingCandidate === candidate.id ? t('candidate.pending') : t('candidate.confirm')}
                        </Button>
                        <Button size="sm" variant="outline" disabled={reviewingCandidate !== null}
                          onClick={() => { void decideCandidate(candidate, 'reject') }}>{t('candidate.reject')}</Button>
                      </div>
                    </article>
                  ))}
                </div>}
            </section>
            <div className={css.controls}>
              <Input
                className={css.search as string}
                icon={<IconSearchOutlineRegular size={16} />}
                type="search"
                value={search}
                placeholder={t('search.placeholder')}
                aria-label={t('search.placeholder')}
                onChange={(event) => {
                  const value = event.target.value
                  setSearch(value)
                  readPage(value, layerFilter, includeArchived)
                }}
              />
              <SegmentedControl<LayerFilter>
                id="memory-layer-filter"
                value={layerFilter}
                label={t('field.layer')}
                options={[
                  { value: 'all', label: t('filter.all') },
                  { value: 'short', label: t('filter.short') },
                  { value: 'long', label: t('filter.long') },
                  { value: 'trash', label: trashCount > 0 ? t('filter.trashCount', { count: String(trashCount) }) : t('filter.trash') },
                ]}
                onChange={(value) => {
                  setLayerFilter(value)
                  setTrashNotice(null)
                  setTrashFailure(false)
                  readPage(search, value, includeArchived)
                }}
              />
              {!inTrashView && (
                <span className={css.switchToggle} title={t('filter.archivedHint')}>
                  <Switch checked={includeArchived} onChange={(value) => {
                    setIncludeArchived(value)
                    readPage(search, layerFilter, value)
                  }} label={t('filter.archived')} />
                  <span className={css.switchToggleLabel}>{t('filter.archived')}</span>
                  <span className={css.switchToggleHint}>{t('filter.archivedHint')}</span>
                </span>
              )}
            </div>
            {inTrashView && (
              <div className={css.trashBar}>
                <div className={css.trashBarInfo}>
                  <span className={css.trashBarTitle}>{t('trash.title')}</span>
                  <p className={css.trashBarDesc}>{t('trash.desc')}</p>
                </div>
                <div className={css.trashBarActions}>
                  {onSetLifecyclePolicy !== undefined && (
                    <span className={css.switchToggle}>
                      <Switch
                        checked={autoDeleteTrash}
                        disabled={changingAutomationPolicy}
                        onChange={enabled => { void changeAutoDeleteTrash(enabled) }}
                        label={t('trash.autoDeleteLabel')}
                      />
                      <span className={css.switchToggleLabel}>{t('trash.autoDeleteLabel')}</span>
                      <span className={css.switchToggleHint}>
                        {t(autoDeleteTrash ? 'trash.autoDeleteOn' : 'trash.autoDeleteOff')}
                      </span>
                    </span>
                  )}
                  {onEmptyTrash !== undefined && (
                    <Button
                      size="sm"
                      variant="outline"
                      className={css.deleteButton}
                      disabled={emptyingTrash || rows.length === 0}
                      onClick={() => { setConfirmEmptyTrash(true) }}
                    >
                      <IconTrashOutlineRegular size={14} />
                      {emptyingTrash ? t('trash.emptying') : t('trash.emptyAction')}
                    </Button>
                  )}
                </div>
              </div>
            )}
            {trashFailure && <div className={css.notice} role="alert">{t('trash.error')}</div>}
            {trashNotice !== null && (
              <p className={css.noticeText} aria-live="polite">
                {t('trash.emptyDone', { count: String(trashNotice) })}
              </p>
            )}
            {status === 'error' && (
              <div className={css.notice} role="alert">
                <span>{t('list.error')}</span>
                <Button size="sm" variant="outline" onClick={() => { void onRetry() }}>{t('list.retry')}</Button>
              </div>
            )}
            {exportFailure && (
              <div className={css.notice} role="alert"><span>{t('export.error')}</span></div>
            )}
            {importNotice?.kind === 'invalid' && (
              <div className={css.notice} role="alert"><span>{t('import.invalidFile')}</span></div>
            )}
            {importNotice?.kind === 'error' && (
              <div className={css.notice} role="alert"><span>{t('import.error')}</span></div>
            )}
            {importNotice?.kind === 'result' && (
              <p className={css.noticeText} aria-live="polite">
                {t('import.result', {
                  imported: String(importNotice.imported),
                  duplicates: String(importNotice.duplicates),
                  rejected: String(importNotice.rejected),
                })}
              </p>
            )}
            {policyFailure && <div className={css.notice} role="alert">{t('project.error')}</div>}
            {pausedProjects.length > 0 && (
              <details className={css.field}>
                <summary>{t('project.pausedList')}</summary>
                {pausedProjects.map(projectKey => (
                  <div key={projectKey} className={css.controls}>
                    <code title={projectKey}>{projectKey.slice(0, 12)}</code>
                    <Button size="sm" variant="outline" disabled={changingPolicy || status !== 'ready'}
                      onClick={() => { void changePolicy(projectKey, false) }}>{t('project.resume')}</Button>
                  </div>
                ))}
              </details>
            )}
            {status === 'loading' && !catalog.settled && <p className={css.noticeText}>{t('list.loading')}</p>}
            {catalog.settled && (
              <p className={css.count} aria-live="polite">{t('list.count', { count: String(rows.length) })}</p>
            )}
            {bulkFailure && <div className={css.notice} role="alert">{t('delete.error')}</div>}
            {rows.length > 0 && (
              <div className={css.bulkBar}>
                <label className={css.checkAllLabel}>
                  <input
                    type="checkbox"
                    className={css.checkbox}
                    aria-label="全选当前记忆"
                    checked={allRowsChecked}
                    onChange={toggleCheckAllRows}
                  />
                  <span>
                    {checkedRowIds.length > 0
                      ? `已选 ${checkedRowIds.length} / ${rows.length} 条`
                      : `全选（${rows.length}）`}
                  </span>
                </label>
                <div className={css.bulkActions}>
                  {inTrashView && onRestore !== undefined && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={checkedRowIds.length === 0 || bulkBusy}
                      onClick={() => { void runBulkRestore() }}
                    >
                      批量恢复{checkedRowIds.length > 0 ? ` (${checkedRowIds.length})` : ''}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.deleteButton}
                    disabled={checkedRowIds.length === 0 || bulkBusy}
                    onClick={() => { setConfirmBulkDelete(true) }}
                  >
                    <IconTrashOutlineRegular size={14} />
                    {inTrashView ? '批量永久删除' : '批量删除'}
                    {checkedRowIds.length > 0 ? ` (${checkedRowIds.length})` : ''}
                  </Button>
                </div>
              </div>
            )}
            {(catalog.offset > 0 || catalog.nextOffset !== undefined) && (
              <div className={css.controls}>
                <Button size="sm" variant="outline" disabled={catalog.offset === 0 || status === 'loading'}
                  onClick={() => { readPage(search, layerFilter, includeArchived, Math.max(0, catalog.offset - PAGE_SIZE)) }}>{t('list.previous')}</Button>
                <Button size="sm" variant="outline" disabled={catalog.nextOffset === undefined || status === 'loading'}
                  onClick={() => { readPage(search, layerFilter, includeArchived, catalog.nextOffset) }}>{t('list.next')}</Button>
              </div>
            )}
            <div className={css.rows} role="list" aria-label={t('list.label')}>
              {catalog.settled && rows.length === 0 && (
                <p className={css.empty}>
                  {inTrashView
                    ? (search.trim() !== '' ? t('list.noMatches') : t('trash.empty'))
                    : (search.trim() !== '' || layerFilter !== 'all' ? t('list.noMatches') : t('list.empty'))}
                </p>
              )}
              {rows.map(record => (
                <div key={record.id} role="listitem" className={clsx(css.rowItemWrap, record.status === 'trashed' && css.trashRowCard)}>
                  <div className={css.rowCheckLine}>
                    <input
                      type="checkbox"
                      className={css.checkbox}
                      aria-label={`选择记忆 ${record.title}`}
                      checked={checkedIds.has(record.id)}
                      onChange={() => { toggleRowCheck(record.id) }}
                    />
                    <button
                      type="button"
                      className={clsx(css.row, (record.id === selectedId && !creating) && css.rowSelected)}
                      aria-current={record.id === selectedId && !creating ? 'true' : undefined}
                      onClick={() => { setCreating(false); setSelectedId(record.id) }}
                    >
                      <span className={css.rowTitle}>{record.title}</span>
                      <span className={css.rowMeta}>
                        <Tag tone={record.layer === 'long' ? 'solid' : 'outline'}>
                          {t(record.layer === 'long' ? 'layer.long' : 'layer.short')}
                        </Tag>
                        <Tag>{t(record.pinned === true ? 'row.crossProject' : record.projectKey !== undefined ? 'row.project' : 'row.manual')}</Tag>
                        {record.status === 'archived' && <Tag>{t('status.archived')}</Tag>}
                        {record.status === 'trashed' && (
                          <>
                            <Tag>{t('status.trashed')}</Tag>
                            <Tag tone="outline">{trashReasonLabel(record.trashReason)}</Tag>
                          </>
                        )}
                        <span className={css.rowDate}>{formatInstant(record.trashedAt ?? record.updatedAt)}</span>
                      </span>
                      {record.tags.length > 0 && (
                        <span className={css.rowTags}>{record.tags.join(' · ')}</span>
                      )}
                    </button>
                  </div>
                  {record.status === 'trashed' && (
                    <div className={css.trashRowQuickActions}>
                      {onRestore !== undefined && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={restoringId === record.id || deleting.includes(record.id)}
                          onClick={() => { void restoreRecord(record.id) }}
                        >
                          {restoringId === record.id ? t('trash.restoring') : t('trash.restoreAction')}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className={css.deleteButton}
                        disabled={deleting.includes(record.id) || restoringId === record.id}
                        onClick={() => { setCreating(false); setSelectedId(record.id); setConfirmDelete(true) }}
                      >
                        <IconTrashOutlineRegular size={14} />
                        {t('trash.deleteForeverAction')}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className={css.detailPane}>
        {selected === undefined && !creating && <p className={css.detailEmpty}>{t('detail.empty')}</p>}
        {(selected !== undefined || creating) && (
          <div className={css.detailScroll}>
            <div className={css.detailContent}>
              <h2 className={css.detailHeading}>{t(creating ? 'detail.create' : 'detail.edit')}</h2>
              {selected?.status === 'trashed' && (
                <div className={css.trashDetailBanner}>
                  <p className={css.trashDetailBannerText}>{t('trash.detailBanner')}</p>
                  {onRestore !== undefined && (
                    <div className={css.trashBarActions}>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={restoringId === selected.id || busy}
                        onClick={() => { void restoreRecord(selected.id) }}
                      >
                        {restoringId === selected.id ? t('trash.restoring') : t('trash.restoreDetailAction')}
                      </Button>
                    </div>
                  )}
                </div>
              )}
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('field.title')}</span>
                <Input value={draft.title} placeholder={t('field.titlePlaceholder')} maxLength={200}
                  onChange={(event) => { patch({ title: event.target.value }) }} />
              </label>
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('field.content')}</span>
                <textarea className={css.textarea} value={draft.content} placeholder={t('field.contentPlaceholder')}
                  maxLength={4000} rows={8} onChange={(event) => { patch({ content: event.target.value }) }} />
              </label>
              <div className={css.field}>
                <span className={css.fieldLabel}>{t('field.layer')}</span>
                <SegmentedControl<MemoryLayer>
                  id="memory-layer"
                  value={draft.layer}
                  label={t('field.layer')}
                  options={[
                    { value: 'short', label: t('layer.short') },
                    { value: 'long', label: t('layer.long') },
                  ]}
                  onChange={(layer) => { patch({ layer, ...(layer === 'short' && draft.recallScope === 'cross-project' ? { recallScope: 'manual' as const } : {}) }) }}
                />
              </div>
              <div className={css.field}>
                <span className={css.fieldLabel}>{t('field.recallScope')}</span>
                <SegmentedControl<MemoryRecallScope>
                  id="memory-recall-scope"
                  value={draft.recallScope}
                  label={t('field.recallScope')}
                  options={[
                    { value: 'cross-project', label: t('recall.crossProject'), disabled: draft.layer !== 'long' },
                    { value: 'project', label: t('recall.project') },
                    { value: 'manual', label: t('recall.manual') },
                  ]}
                  onChange={(recallScope) => { patch({ recallScope }) }}
                />
                <span className={css.noticeText}>
                  {t(draft.recallScope === 'cross-project' ? 'recall.crossProjectHelp' : draft.recallScope === 'project' ? 'recall.projectHelp' : 'recall.manualHelp')}
                </span>
              </div>
              {draft.recallScope === 'project' && (
                <label className={css.field}>
                  <span className={css.fieldLabel}>{t('field.project')}</span>
                  {projects.length === 0
                    ? <span className={css.noticeText}>{t('project.noneAvailable')}</span>
                    : (
                      <select className={css.select} value={draft.projectKey}
                        onChange={(event) => { patch({ projectKey: event.target.value }) }}>
                        <option value="">{t('project.pick')}</option>
                        {projects.map(project => (
                          <option key={project.projectKey} value={project.projectKey}>{project.title} · {project.path}</option>
                        ))}
                      </select>
                    )}
                </label>
              )}
              {draft.layer === 'short' && (
                <label className={css.field}>
                  <span className={css.fieldLabel}>{t('field.ttlDays')}</span>
                  <Input type="number" min={1} max={3650} value={draft.ttlDays}
                    onChange={(event) => { patch({ ttlDays: event.target.value }) }} />
                </label>
              )}
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('field.tags')}</span>
                <Input value={draft.tags} placeholder={t('field.tagsPlaceholder')}
                  onChange={(event) => { patch({ tags: event.target.value }) }} />
              </label>
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('field.importance')}</span>
                <select className={css.select} value={draft.importance}
                  onChange={(event) => { patch({ importance: Number(event.target.value) as MemoryDraft['importance'] }) }}>
                  {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
              <div className={css.field}>
                <span className={css.fieldLabel}>{t('field.scope')}</span>
                <SegmentedControl<MemoryScope>
                  id="memory-scope"
                  value={draft.scope}
                  label={t('field.scope')}
                  options={[
                    { value: 'owner', label: t('scope.owner') },
                    { value: 'global', label: t('scope.global') },
                  ]}
                  onChange={(scope) => { patch({ scope }) }}
                />
              </div>
              <div className={css.field}>
                <span className={css.fieldLabel}>{t('field.status')}</span>
                <SegmentedControl<MemoryStatus>
                  id="memory-status"
                  value={draft.status}
                  label={t('field.status')}
                  options={[
                    { value: 'active', label: t('status.active') },
                    { value: 'archived', label: t('status.archived') },
                    ...(selected?.status === 'trashed' ? [{ value: 'trashed' as const, label: t('status.trashed') }] : []),
                  ]}
                  onChange={(statusValue) => { patch({ status: statusValue }) }}
                />
              </div>
              {selected !== undefined && (
                <dl className={css.meta}>
                  <div><dt>{t('meta.owner')}</dt><dd>{selected.ownerId}</dd></div>
                  <div><dt>{t('meta.created')}</dt><dd>{formatInstant(selected.createdAt)}</dd></div>
                  <div><dt>{t('meta.updated')}</dt><dd>{formatInstant(selected.updatedAt)}</dd></div>
                  <div>
                    <dt>{t('meta.expires')}</dt>
                    <dd>{selected.expiresAt === null ? t('meta.expiresNever') : formatInstant(selected.expiresAt)}</dd>
                  </div>
                  <div><dt>{t('meta.source')}</dt><dd>{selected.sourceChannel}</dd></div>
                  <div><dt>{t('meta.session')}</dt><dd title={selected.sessionId}>{selected.sessionId}</dd></div>
                  <div>
                    <dt>{t('meta.project')}</dt>
                    <dd title={projectOf(selected.projectKey)?.path ?? selected.projectKey}>
                      {selected.pinned === true
                        ? t('meta.crossProject')
                        : selected.projectKey === undefined
                          ? t('meta.noProject')
                          : projectOf(selected.projectKey)?.title ?? selected.projectKey.slice(0, 12)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('meta.recalled')}</dt>
                    <dd>{selected.accessedAt > selected.createdAt ? formatInstant(selected.accessedAt) : t('meta.notRecalled')}</dd>
                  </div>
                  {selected.extractor !== undefined && (
                    <div><dt>{t('meta.extractor')}</dt><dd>{selected.extractor}</dd></div>
                  )}
                  {selected.confidence !== undefined && (
                    <div><dt>{t('meta.confidence')}</dt><dd>{Math.round(selected.confidence * 100)}%</dd></div>
                  )}
                  {selected.useCount !== undefined && selected.useCount > 0 && (
                    <div><dt>{t('meta.useCount')}</dt><dd>{selected.useCount}</dd></div>
                  )}
                  {selected.supersedes !== undefined && selected.supersedes.length > 0 && (
                    <div>
                      <dt>{t('meta.supersedes')}</dt>
                      <dd className={css.lineageLinks}>
                        {selected.supersedes.map(prevId => (
                          <button
                            key={prevId}
                            type="button"
                            className={css.lineageLink}
                            onClick={() => {
                              if (records.some(r => r.id === prevId)) {
                                setCreating(false)
                                setSelectedId(prevId)
                              }
                            }}
                          >
                            <code>{prevId}</code>
                          </button>
                        ))}
                      </dd>
                    </div>
                  )}
                  {selected.supersededBy !== undefined && (
                    <div>
                      <dt>{t('meta.supersededBy')}</dt>
                      <dd>
                        <button
                          type="button"
                          className={css.lineageLink}
                          onClick={() => {
                            if (records.some(r => r.id === selected.supersededBy)) {
                              setCreating(false)
                              setSelectedId(selected.supersededBy!)
                            }
                          }}
                        >
                          <code>{selected.supersededBy}</code>
                        </button>
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              {selectedProject !== undefined && (
                <div className={css.field}>
                  <span className={css.switchToggle}>
                    <Switch
                      checked={pausedProjects.includes(selectedProject)}
                      label={t('project.pause')}
                      disabled={changingPolicy || status !== 'ready'}
                      onChange={(paused) => { void changePolicy(selectedProject, paused) }}
                    />
                    <span className={css.fieldLabel}>{t('project.pause')}</span>
                  </span>
                  <span className={css.noticeText}>{t('project.help')}</span>
                </div>
              )}
              {selected !== undefined && (
                <div className={css.field}>
                  <span className={css.fieldLabel}>{t('verify.query')}</span>
                  <Input value={verifyQuery} placeholder={t('verify.queryPlaceholder')}
                    onChange={(event) => { setVerifyQuery(event.target.value); setVerifyOutcome(null) }} />
                  <Button size="sm" variant="outline" disabled={verifying || status !== 'ready'}
                    onClick={() => { void verify() }}>
                    {verifying ? t('verify.pending') : t('verify.action')}
                  </Button>
                  {verifyOutcome !== null && ('failed' in verifyOutcome || !verifyOutcome.ok
                    ? <p className={css.error} role="alert">{t('verify.error')}</p>
                    : verifyOutcome.paused
                      ? <p className={css.noticeText} role="status">{t('verify.paused')}</p>
                      : (
                        <div role="status" data-verify-result>
                          <p className={css.noticeText}>
                            {t(verifyOutcome.records.some(record => record.id === selected.id) ? 'verify.included' : 'verify.excluded')}
                          </p>
                          {verifyOutcome.records.length > 0 && (
                            <>
                              <p className={css.noticeText}>{t('verify.count', { count: String(verifyOutcome.records.length) })}</p>
                              <ul className={css.rows}>
                                {verifyOutcome.records.map(record => (
                                  <li key={record.id} className={css.noticeText}>{record.title}</li>
                                ))}
                              </ul>
                            </>
                          )}
                        </div>
                      ))}
                </div>
              )}
              {saveFailure !== null && <p className={css.error} role="alert">{t(saveFailure)}</p>}
              {deleteFailure && <p className={css.error} role="alert">{t('delete.error')}</p>}
              <div className={css.actions}>
                {selected !== undefined && (
                  <Button variant="outline" className={css.deleteButton} disabled={busy}
                    onClick={() => { setConfirmDelete(true) }}>
                    <IconTrashOutlineRegular size={16} />
                    {deleting.includes(selected.id)
                      ? t('delete.pending')
                      : t(selected.status === 'trashed' ? 'trash.deleteForeverAction' : 'delete.action')}
                  </Button>
                )}
                <Button variant="primary" disabled={busy || !valid} onClick={() => { void save() }}>
                  {saving ? t('save.pending') : t('save.action')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
      <Modal
        open={confirmDelete}
        onClose={() => { setConfirmDelete(false) }}
        title={t('delete.confirmTitle')}
        description={t('delete.confirmBody')}
        closeLabel={t('delete.cancel')}
        tone="warning"
        footer={(
          <>
            <Button data-modal-autofocus onClick={() => { setConfirmDelete(false) }}>{t('delete.cancel')}</Button>
            <Button variant="outline" className={css.deleteButton} disabled={busy} onClick={() => { void remove() }}>
              {t(selected?.status === 'trashed' ? 'trash.deleteForeverAction' : 'delete.confirm')}
            </Button>
          </>
        )}
      />
      <Modal
        open={confirmEmptyTrash}
        onClose={() => { setConfirmEmptyTrash(false) }}
        title={t('trash.emptyConfirmTitle')}
        description={t('trash.emptyConfirmBody', { count: String(rows.length) })}
        closeLabel={t('delete.cancel')}
        tone="warning"
        footer={(
          <>
            <Button data-modal-autofocus onClick={() => { setConfirmEmptyTrash(false) }}>{t('delete.cancel')}</Button>
            <Button variant="outline" className={css.deleteButton} disabled={emptyingTrash} onClick={() => { void runEmptyTrash() }}>
              {emptyingTrash ? t('trash.emptying') : t('trash.emptyAction')}
            </Button>
          </>
        )}
      />
      <Modal
        open={confirmBulkDelete}
        onClose={() => { if (!bulkBusy) setConfirmBulkDelete(false) }}
        title={inTrashView ? `永久删除选中的 ${checkedRowIds.length} 条记忆？` : `删除选中的 ${checkedRowIds.length} 条记忆？`}
        description={inTrashView
          ? '永久删除后这些记忆将无法恢复，请确认是否继续。'
          : '删除后这些记忆将不再参与后续对话召回。'}
        closeLabel={t('delete.cancel')}
        tone="warning"
        footer={(
          <>
            <Button data-modal-autofocus disabled={bulkBusy} onClick={() => { setConfirmBulkDelete(false) }}>{t('delete.cancel')}</Button>
            <Button variant="outline" className={css.deleteButton} disabled={bulkBusy} onClick={() => { void runBulkDelete() }}>
              {bulkBusy ? t('delete.pending') : (inTrashView ? `永久删除 (${checkedRowIds.length})` : `确认删除 (${checkedRowIds.length})`)}
            </Button>
          </>
        )}
      />
    </div>
  )
}
