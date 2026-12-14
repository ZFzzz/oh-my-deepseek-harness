/** Local branch review panel and rail entry. */
import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ModelCatalog, ModelSelection, SessionCreateValue, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type {
  ReviewBranches,
  ReviewDiffFile,
  ReviewDiffStat,
  ReviewFileDiff,
  ReviewListItem,
  ReviewReport,
  WorkspaceId,
  WorkspaceView,
} from '@deepseek-ai/dsh-api-workspace-controller/types'
import { en, zh } from './locales.ts'
import css from './ReviewPanel.module.css'

const panel = 'local-code-review' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'review.local': keyof typeof zh
  }
}

function valueOf<T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

interface ReviewRun {
  readonly sessionId: SessionCreateValue['sessionId']
  readonly stamp: string
  readonly report: ReviewReport
  readonly workspaceName?: string | undefined
  readonly workspacePath?: string | undefined
  readonly baseRef?: string | undefined
  readonly headRef?: string | undefined
  readonly baseSha: string
  readonly headSha: string
  readonly model?: string | undefined
  readonly fileCount?: number | undefined
  readonly insertions?: number | undefined
  readonly deletions?: number | undefined
  readonly focus?: string | undefined
  readonly createdAt: number
  phase: 'waiting' | 'running' | 'ended'
}

interface ReviewTracker {
  runs: ReviewRun[]
  runningSessions: Set<string>
  listeners: Set<() => void>
}

interface ParsedDiffLine {
  readonly kind: 'add' | 'del' | 'context' | 'hunk' | 'meta'
  readonly oldNum: string
  readonly newNum: string
  readonly sign: string
  readonly text: string
}

function parseUnifiedPatch(patch: string): ParsedDiffLine[] {
  const lines = patch.replace(/\r\n/gu, '\n').split('\n')
  const out: ParsedDiffLine[] = []
  let oldLine = 0
  let newLine = 0
  for (const line of lines) {
    if (line.startsWith('@@')) {
      const m = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/u.exec(line)
      if (m) {
        oldLine = Number(m[1])
        newLine = Number(m[2])
      }
      out.push({ kind: 'hunk', oldNum: '', newNum: '', sign: '', text: line })
    } else if (
      line.startsWith('diff --git ')
      || line.startsWith('index ')
      || line.startsWith('--- ')
      || line.startsWith('+++ ')
      || line.startsWith('new file mode ')
      || line.startsWith('deleted file mode ')
      || line.startsWith('rename ')
      || line.startsWith('similarity ')
    ) {
      out.push({ kind: 'meta', oldNum: '', newNum: '', sign: '', text: line })
    } else if (line.startsWith('+')) {
      out.push({ kind: 'add', oldNum: '', newNum: String(newLine++), sign: '+', text: line.slice(1) })
    } else if (line.startsWith('-')) {
      out.push({ kind: 'del', oldNum: String(oldLine++), newNum: '', sign: '-', text: line.slice(1) })
    } else if (line.startsWith(' ')) {
      out.push({ kind: 'context', oldNum: String(oldLine++), newNum: String(newLine++), sign: ' ', text: line.slice(1) })
    } else if (line.length > 0) {
      out.push({ kind: 'meta', oldNum: '', newNum: '', sign: '', text: line })
    }
  }
  return out
}

function UnifiedPatchView({
  diff,
  fullscreen,
  t,
}: {
  readonly diff: ReviewFileDiff
  readonly fullscreen?: boolean | undefined
  readonly t: (key: keyof typeof zh) => string
}) {
  if (diff.binary) return <div className={css.diffNotice}>{t('diffBinary')}</div>
  if (!diff.patch.trim()) return <div className={css.diffNotice}>{t('diffEmptyPatch')}</div>
  const lines = parseUnifiedPatch(diff.patch)
  return (
    <div className={fullscreen ? css.diffCodeScrollFull : css.diffCodeScroll}>
      {diff.truncated && <div className={css.diffNotice}>{t('diffTruncated')}</div>}
      {lines.map((line, index) => (
        <div
          key={index}
          className={cn(
            css.diffLine,
            line.kind === 'add' && css.diffLineAdd,
            line.kind === 'del' && css.diffLineDel,
            line.kind === 'hunk' && css.diffLineHunk,
            line.kind === 'meta' && css.diffLineMeta,
          )}
        >
          <span className={css.diffLineNum}>{line.oldNum}</span>
          <span className={css.diffLineNum}>{line.newNum}</span>
          <span className={css.diffLineSign}>{line.sign}</span>
          <span className={css.diffLineText}>{line.text}</span>
        </div>
      ))}
    </div>
  )
}

interface DiffSummary {
  readonly files?: number
  readonly insertions?: number
  readonly deletions?: number
}

function parseDiffSummary(stat: string): DiffSummary | undefined {
  const filesMatch = /(\d+)\s+files?\s+changed/.exec(stat)
  const insMatch = /(\d+)\s+insertions?\(\+\)/.exec(stat)
  const delMatch = /(\d+)\s+deletions?\(-\)/.exec(stat)
  if (filesMatch === null && insMatch === null && delMatch === null) return undefined
  return {
    ...(filesMatch !== null ? { files: Number(filesMatch[1]) } : {}),
    ...(insMatch !== null ? { insertions: Number(insMatch[1]) } : {}),
    ...(delMatch !== null ? { deletions: Number(delMatch[1]) } : {}),
  }
}

function shortRef(ref: string): string {
  return ref.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\//, '')
}

function shortSha(sha: string): string {
  return sha.length > 7 ? sha.slice(0, 7) : sha
}

function matchBranches(all: readonly string[], query: string): string[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return [...all]
  return all.filter(branch => {
    const lower = branch.toLowerCase()
    return tokens.every(token => lower.includes(token))
  })
}

function optionsWithSelected(matched: readonly string[], all: readonly string[], selected: string): string[] {
  if (!selected || matched.includes(selected) || !all.includes(selected)) return [...matched]
  return [selected, ...matched]
}

function cn(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(' ')
}

type IconProps = { readonly className?: string | undefined }

function IconShieldCode({ size = 18, active = false, className }: { size?: number | undefined; active?: boolean | undefined; className?: string | undefined }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 20" fill="none" className={className}>
      <path
        d="M10 2.5L16.1 4.9V9.65C16.1 13.45 13.52 16.65 10 17.55C6.48 16.65 3.9 13.45 3.9 9.65V4.9L10 2.5Z"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.14 : 0}
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <path
        d="M8.1 8.15L6.5 9.75L8.1 11.35M11.9 8.15L13.5 9.75L11.9 11.35M10.6 7.5L9.4 12"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconFolder({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" className={className}>
      <path
        d="M2.25 4.25C2.25 3.42 2.92 2.75 3.75 2.75H6.15C6.52 2.75 6.88 2.9 7.14 3.16L7.98 4H12.25C13.08 4 13.75 4.67 13.75 5.5V11.75C13.75 12.58 13.08 13.25 12.25 13.25H3.75C2.92 13.25 2.25 12.58 2.25 11.75V4.25Z"
        stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round"
      />
    </svg>
  )
}

function IconBranch({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" className={className}>
      <circle cx="4.5" cy="3.75" r="1.75" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="4.5" cy="12.25" r="1.75" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="11.5" cy="5.5" r="1.75" stroke="currentColor" strokeWidth="1.35" />
      <path d="M4.5 5.5V10.5M11.5 7.25C11.5 9.25 10.2 10.5 7.75 10.5H4.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  )
}

function IconCpu({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" className={className}>
      <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.5" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M6.5 2V4.25M9.5 2V4.25M6.5 11.75V14M9.5 11.75V14M2 6.5H4.25M2 9.5H4.25M11.75 6.5H14M11.75 9.5H14"
        stroke="currentColor" strokeWidth="1.35" strokeLinecap="round"
      />
    </svg>
  )
}

function IconDiff({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" className={className}>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 5.25V8.75M6.25 7H9.75M6.25 10.75H9.75" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  )
}

function IconSparkPlay({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" className={className}>
      <path d="M4.5 3.4L12.6 8L4.5 12.6V3.4Z" fill="currentColor" />
    </svg>
  )
}

function IconChevronDown({ className }: IconProps) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={className}>
      <path d="M4.25 6.25L8 10L11.75 6.25" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconArrowRight({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" className={className}>
      <path d="M3.25 8H12.75M9.5 4.75L12.75 8L9.5 11.25" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconExternal({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" className={className}>
      <path d="M9.5 2.75H13.25V6.5M13 3L7.5 8.5M12.25 9.25V12.25C12.25 12.8 11.8 13.25 11.25 13.25H3.75C3.2 13.25 2.75 12.8 2.75 12.25V4.75C2.75 4.2 3.2 3.75 3.75 3.75H6.75" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconAlert({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" className={className}>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 5.25V8.5M8 10.75H8.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function IconCheck({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" className={className}>
      <path d="M3.5 8.25L6.5 11.25L12.5 4.75" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconSearch({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" className={className}>
      <circle cx="7.25" cy="7.25" r="4.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M10.75 10.75L13.5 13.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  )
}

function IconClose({ className }: IconProps) {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" className={className}>
      <path d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function ReviewPage({ ctx, tracker }: { ctx: Context; tracker: ReviewTracker }) {
  const t = ctx.locale.bind('review.local')
  const remote = ctx.get('remote')
  // A Host built from an older client bundle can serve `remote` without the
  // review namespaces; rendering the body then throws during mount and the
  // slot renderer swaps the whole main column for an empty node.
  const ready = remote !== undefined
    && ctx.get('workspaces') !== undefined
    && remote.session !== undefined
    && remote.workspace !== undefined
    && remote.codeReview !== undefined
  /* v8 ignore start -- A complete Host satisfies every declared injection; this arm only covers a client bundle shipped against an older Host shape, which no in-repo composition can build. */
  if (!ready) {
    return (
      <section className={css.page} aria-label={t('panel')}>
        <div className={css.scroll}>
          <div className={css.content}>
            <div className={css.unavailableCard}>
              <h1 className={css.heading}>{t('panel')}</h1>
              <p className={css.errorBanner} role="alert">
                <IconAlert className={css.errorIcon} />
                <span>{t('unavailable')}</span>
              </p>
            </div>
          </div>
        </div>
      </section>
    )
  }
  /* v8 ignore stop */
  return <ReviewBody ctx={ctx} tracker={tracker} />
}

function ReviewBody({ ctx, tracker }: { ctx: Context; tracker: ReviewTracker }) {
  const t = ctx.locale.bind('review.local')
  const [viewTab, setViewTab] = useState<'new' | 'list'>('new')
  const [listFilter, setListFilter] = useState<'all' | 'active' | 'completed'>('all')
  const [workspaces, setWorkspaces] = useState(ctx.workspaces.list.getSnapshot().items)
  const [workspace, setWorkspace] = useState<WorkspaceView>()
  const [branches, setBranches] = useState<ReviewBranches>()
  const [loadingBranches, setLoadingBranches] = useState(false)
  const [mode, setMode] = useState('current')
  const [base, setBase] = useState('')
  const [head, setHead] = useState('')
  const [automaticOverride, setAutomaticOverride] = useState('')
  const [branchQuery, setBranchQuery] = useState('')
  const [focus, setFocus] = useState('')
  const [catalog, setCatalog] = useState<ModelCatalog>()
  const [selection, setSelection] = useState('')
  const [runs, setRuns] = useState<readonly ReviewRun[]>(() => tracker.runs.map(item => ({ ...item })))
  const [reportsByStamp, setReportsByStamp] = useState<Record<string, ReviewReport>>({})
  const [persistedReviews, setPersistedReviews] = useState<readonly ReviewListItem[]>([])
  const [runningSessionIds, setRunningSessionIds] = useState<ReadonlySet<string>>(() => new Set(tracker.runningSessions))
  const [stoppingByStamp, setStoppingByStamp] = useState<Record<string, boolean>>({})
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [canOpen, setCanOpen] = useState(false)

  // File-level diff viewer state
  const [diffFilter, setDiffFilter] = useState('')
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({})
  const [fileDiffs, setFileDiffs] = useState<Record<string, ReviewFileDiff>>({})
  const [fileDiffLoading, setFileDiffLoading] = useState<Record<string, boolean>>({})
  const [fileDiffErrors, setFileDiffErrors] = useState<Record<string, string>>({})
  const [fullscreenFile, setFullscreenFile] = useState<ReviewFileDiff | null>(null)
  const [previewModalOpen, setPreviewModalOpen] = useState(false)
  const [modalSelectedPath, setModalSelectedPath] = useState<string | null>(null)

  const refreshHistory = async (signal?: AbortSignal) => {
    const listReviewsFn = ctx.remote.codeReview.listReviews as ((signal?: AbortSignal) => Promise<{ ok: true; value: readonly ReviewListItem[] } | { ok: false; error: { message: string } }>) | undefined
    const listSessionsFn = ctx.remote.session.list as ((req: Record<string, never>, signal?: AbortSignal) => Promise<{ ok: true; value: { items: readonly { sessionId: string; running?: boolean }[] } } | { ok: false; error: { message: string } }>) | undefined
    if (typeof listReviewsFn !== 'function' && typeof listSessionsFn !== 'function') return
    setLoadingHistory(true)
    try {
      const [reviewsRes, sessionsRes] = await Promise.all([
        typeof listReviewsFn === 'function' ? listReviewsFn(signal).catch(() => null) : Promise.resolve(null),
        typeof listSessionsFn === 'function' ? listSessionsFn({}, signal).catch(() => null) : Promise.resolve(null),
      ])
      if (signal?.aborted) return
      if (reviewsRes && reviewsRes.ok) setPersistedReviews(reviewsRes.value)
      if (sessionsRes && sessionsRes.ok) {
        const nextRunning = new Set<string>()
        for (const item of sessionsRes.value.items) {
          if (item.running) nextRunning.add(item.sessionId)
        }
        tracker.runningSessions.clear()
        for (const id of nextRunning) tracker.runningSessions.add(id)
        setRunningSessionIds(nextRunning)
      }
    } catch { /* ignore history read failures */ }
    finally {
      if (!signal?.aborted) setLoadingHistory(false)
    }
  }

  const stopReview = async (stamp: string, sessionId: SessionCreateValue['sessionId']) => {
    const cancelFn = ctx.remote.session.cancel as ((req: { sessionId: SessionCreateValue['sessionId'] }) => Promise<{ ok: true; value: unknown } | { ok: false; error: { message: string } }>) | undefined
    if (typeof cancelFn !== 'function') return
    setStoppingByStamp(prev => ({ ...prev, [stamp]: true }))
    setError('')
    try {
      const res = await cancelFn({ sessionId })
      if (!res.ok) throw new Error(res.error.message)
      for (const item of tracker.runs) {
        if (item.sessionId === sessionId) item.phase = 'ended'
      }
      tracker.runningSessions.delete(sessionId)
      setRuns(tracker.runs.map(item => ({ ...item })))
      setRunningSessionIds(new Set(tracker.runningSessions))
      void refreshHistory()
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setStoppingByStamp(prev => {
        const next = { ...prev }
        delete next[stamp]
        return next
      })
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void ctx.remote.session.modelCatalog().then(valueOf).then(result => {
      if (signal.aborted) return
      setCatalog(result)
      if (result.default !== undefined) {
        setSelection(JSON.stringify([result.default.provider, result.default.model]))
      }
    }).catch((reason: unknown) => { if (!signal.aborted) setError(String(reason)) })
    void ctx.remote.session.canOpenWorkspacePath().then(result => {
      if (!signal.aborted && result.ok) setCanOpen(result.value)
    }).catch(() => undefined)
    void refreshHistory(signal)
    return () => controller.abort()
  }, [ctx])

  useEffect(() => {
    const sync = () => {
      setRuns(tracker.runs.map(item => ({ ...item })))
      setRunningSessionIds(new Set(tracker.runningSessions))
    }
    tracker.listeners.add(sync)
    return () => { tracker.listeners.delete(sync) }
  }, [tracker])

  const pollTargets = (() => {
    const targets = new Map<string, 'waiting' | 'running' | 'ended'>()
    for (const item of persistedReviews) {
      if (item.sessionId && runningSessionIds.has(item.sessionId)) {
        targets.set(item.stamp, 'running')
      }
    }
    for (const item of runs) {
      targets.set(item.stamp, item.phase)
    }
    return [...targets.entries()].map(([stamp, phase]) => ({ stamp, phase }))
  })()

  const activeRunStampsKey = pollTargets.map(r => `${r.stamp}:${r.phase}`).join('|')
  useEffect(() => {
    if (pollTargets.length === 0) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    async function pollAll() {
      let needsAnotherPoll = false
      for (const item of pollTargets) {
        if (signal.aborted) return
        const existingHtml = reportsByStamp[item.stamp]?.html
        if (item.phase === 'ended' && existingHtml) continue
        try {
          const result = await ctx.remote.codeReview.report(item.stamp, signal)
          if (signal.aborted) return
          if (result.ok) {
            setReportsByStamp(prev => ({ ...prev, [item.stamp]: result.value }))
            if (result.value.html === null && item.phase !== 'ended') needsAnotherPoll = true
          } else if (item.phase !== 'ended') {
            needsAnotherPoll = true
          }
        } catch (reason: unknown) {
          if (!signal.aborted) setError(String(reason))
        }
      }
      if (!signal.aborted && needsAnotherPoll) {
        timer = setTimeout(() => { void pollAll() }, 2000)
      } else if (!signal.aborted) {
        void refreshHistory(signal)
      }
    }
    void pollAll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [ctx, activeRunStampsKey])

  const run = runs[0]
  const latestReport = run ? reportsByStamp[run.stamp] : undefined
  const models = catalog?.groups.flatMap(group => group.models.map(model => ({
    key: JSON.stringify([group.id, model.id]),
    label: group.name + ' / ' + model.name,
    value: { provider: group.id, model: model.id } satisfies ModelSelection,
  }))) ?? []
  const model = models.find(item => item.key === selection)?.value
  const [preview, setPreview] = useState<ReviewDiffStat>()
  const previewRequest = useRef<AbortController>()
  const [previewing, setPreviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => ctx.workspaces.list.subscribe(() => { setWorkspaces(ctx.workspaces.list.getSnapshot().items) }), [ctx])
  useEffect(() => {
    setBranches(undefined)
    setPreview(undefined)
    setBase('')
    setHead('')
    setAutomaticOverride('')
    setBranchQuery('')
    if (workspace === undefined) {
      setLoadingBranches(false)
      return
    }
    let active = true
    setLoadingBranches(true)
    void ctx.remote.codeReview.listBranches(workspace.workspaceId).then(valueOf).then(result => {
      if (active) {
        setBranches(result)
        setBase(result.automaticBase ?? '')
        setHead(result.current ?? '')
      }
    }).catch((reason: unknown) => { if (active) setError(String(reason)) })
      .finally(() => { if (active) setLoadingBranches(false) })
    return () => { active = false }
  }, [ctx, workspace])

  useEffect(() => () => previewRequest.current?.abort(), [])

  useEffect(() => {
    if (!previewModalOpen && fullscreenFile === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (fullscreenFile !== null) setFullscreenFile(null)
      else setPreviewModalOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [previewModalOpen, fullscreenFile])

  function clearPreview() {
    previewRequest.current?.abort()
    previewRequest.current = undefined
    setPreview(undefined)
    setPreviewing(false)
    setDiffFilter('')
    setExpandedFiles({})
    setFileDiffs({})
    setFileDiffLoading({})
    setFileDiffErrors({})
    setFullscreenFile(null)
    setPreviewModalOpen(false)
    setModalSelectedPath(null)
  }

  async function ensureFileDiffLoaded(file: ReviewDiffFile) {
    if (!workspace || !preview) return
    const key = `${preview.base}:${preview.head}:${file.path}`
    if (fileDiffs[key] !== undefined || fileDiffLoading[key]) return
    const fn = ctx.remote.codeReview.fileDiff as (
      workspaceId: WorkspaceId,
      req: { base: string; head: string; path: string },
    ) => Promise<{ ok: true; value: ReviewFileDiff } | { ok: false; error: { message: string } }>
    if (typeof fn !== 'function') return
    setFileDiffLoading(prev => ({ ...prev, [key]: true }))
    setFileDiffErrors(prev => ({ ...prev, [key]: '' }))
    try {
      const result = valueOf(await fn(workspace.workspaceId, {
        base: preview.base,
        head: preview.head,
        path: file.path,
      }))
      setFileDiffs(prev => ({ ...prev, [key]: result }))
    } catch (reason: unknown) {
      setFileDiffErrors(prev => ({ ...prev, [key]: reason instanceof Error ? reason.message : String(reason) }))
    } finally {
      setFileDiffLoading(prev => ({ ...prev, [key]: false }))
    }
  }

  async function toggleFileDiff(file: ReviewDiffFile) {
    if (!workspace || !preview) return
    const key = `${preview.base}:${preview.head}:${file.path}`
    const willOpen = !expandedFiles[key]
    setExpandedFiles(prev => ({ ...prev, [key]: willOpen }))
    if (!willOpen) return
    await ensureFileDiffLoaded(file)
  }

  function openPreviewWorkspace() {
    if (!preview) return
    setPreviewModalOpen(true)
    const files = preview.files ?? []
    const preferred = files.find(f => f.path === modalSelectedPath) ?? files[0]
    if (preferred) {
      setModalSelectedPath(preferred.path)
      void ensureFileDiffLoaded(preferred)
    }
  }

  function changeWorkspace(value: WorkspaceView | undefined) {
    clearPreview()
    setBranches(undefined)
    setWorkspace(value)
  }

  async function loadPreview(workspaceId: WorkspaceId) {
    clearPreview()
    const request = new AbortController()
    previewRequest.current = request
    setPreviewing(true)
    setError('')
    try {
      const range = mode === 'manual' ? { base, head } : automaticOverride ? { base: automaticOverride } : {}
      const result = valueOf(await ctx.remote.codeReview.diffStat(workspaceId, range, request.signal))
      if (!request.signal.aborted) setPreview(result)
    } catch (reason: unknown) {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (!request.signal.aborted) setPreviewing(false)
    }
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() } catch (reason: unknown) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }

  async function choose() {
    const desktop = (globalThis as typeof globalThis & {
      __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> }
    }).__DSH_DIRECTORY_PICKER__
    const path = desktop !== undefined
      ? await desktop.pick()
      : typeof ctx.uiWorkspace.pickDirectory === 'function'
        ? await ctx.uiWorkspace.pickDirectory()
        : valueOf(await ctx.remote.directoryPicker.pick())
    if (path !== null) {
      const created = valueOf(await ctx.remote.workspace.create({ path })).workspace
      changeWorkspace(created)
    }
  }

  async function start(workspaceId: WorkspaceId, target: ReviewDiffStat, selectedModel: ModelSelection) {
    const { sessionId, codeReview } = valueOf(await ctx.remote.session.create({ workspaceId, codeReview: true }))
    if (codeReview === undefined) throw new Error('The host did not allocate a code review report directory.')
    const { stamp, directory } = codeReview
    const report = { directory, html: null }
    valueOf(await ctx.remote.session.selectModel({ sessionId, ...selectedModel, saveDefault: false }))
    const trimmedFocus = focus.trim()
    const promptLines = [
      `Use the bundled private-code-review skill for a read-only, offline code review of Git range ${target.base}..${target.head} (full diff between base and head without merge-base filtering).`,
      `Keep the repository unchanged and save all artifacts inside ${JSON.stringify(report.directory)}.`,
      `Step 1: Run scripts/prepare_review.py with Python (python3/py -3) when available, or fall back to \`node scripts/prepare_review.mjs\` when Python is unavailable (--repo . --range ${target.base}..${target.head} --out ${JSON.stringify(report.directory)}) to generate targets.json, coverage_skeleton.json, and review_brief.md instead of hand-counting line numbers.`,
      'Step 2: Review in risk-ordered batches across all 8 dimensions ([语法], [兜底], [业务], [安全], [依赖] when manifests changed, [死循环]/[资源泄漏], [性能], [可维护性] including Ponytail lean checks: dead/speculative code, reinventing existing repo helpers or stdlib, single-use YAGNI abstractions, missing regression test on high-risk logic, while honoring explicit `shortcut:` comments); verify every radar clue in review_brief.md, read full function/component bodies, and check callers or cross-end consumers.',
      'Step 3: Run a devil\'s-advocate verify pass on draft P0/P1 findings against upstream guards, report only concrete, reproducible defects and quantified maintainability/lean issues with category prefixes in titles and smallest-possible Ponytail fixes (prefer deleting code; never add unnecessary layers or config; drop generic/unproven advice), reuse coverage_skeleton.json with real check notes (replace all placeholder notes), and render the HTML report with scripts/render_report.py (or `node scripts/render_report.mjs` when Python is unavailable) --manifest targets.json.',
    ]
    if (trimmedFocus !== '') {
      promptLines.push(`Additional review focus requested by the user: ${trimmedFocus}`)
    }
    const prompt = promptLines.join('\n')
    const summary = parseDiffSummary(target.stat)
    const activeBaseRef = mode === 'manual' ? base : (automaticOverride || branches?.automaticBase || '')
    const activeHeadRef = mode === 'manual' ? head : (branches?.current || 'HEAD')
    const now = Date.now()
    const next: ReviewRun = {
      sessionId,
      stamp,
      report,
      workspaceName: workspace?.title ?? workspace?.path.split(/[\\/]/u).filter(Boolean).at(-1),
      workspacePath: workspace?.path,
      baseRef: activeBaseRef ? shortRef(activeBaseRef) : undefined,
      headRef: activeHeadRef ? shortRef(activeHeadRef) : undefined,
      baseSha: target.base,
      headSha: target.head,
      model: `${selectedModel.provider} / ${selectedModel.model}`,
      fileCount: target.files?.length ?? summary?.files,
      insertions: summary?.insertions,
      deletions: summary?.deletions,
      focus: trimmedFocus || undefined,
      createdAt: now,
      phase: 'waiting',
    }
    if (typeof ctx.remote.codeReview.saveMeta === 'function') {
      void ctx.remote.codeReview.saveMeta({
        stamp,
        sessionId,
        workspaceName: next.workspaceName,
        workspacePath: next.workspacePath,
        baseRef: next.baseRef,
        headRef: next.headRef,
        baseSha: next.baseSha,
        headSha: next.headSha,
        model: next.model,
        fileCount: next.fileCount,
        insertions: next.insertions,
        deletions: next.deletions,
        focus: next.focus,
        createdAt: now,
      }).catch(() => undefined)
    }
    tracker.runs = [next, ...tracker.runs.filter(item => item.stamp !== stamp)]
    try {
      valueOf(await ctx.remote.session.prompt({
        sessionId, mode: 'queue', requestId: crypto.randomUUID() as SessionRequestId,
        content: [{ type: 'text', text: prompt }],
      }))
    } catch (reason) {
      tracker.runs = tracker.runs.filter(item => item.stamp !== stamp)
      setRuns(tracker.runs.map(item => ({ ...item })))
      throw reason
    }
    setRuns(tracker.runs.map(item => ({ ...item })))
    setViewTab('list')
  }

  const rangeReady = workspace !== undefined
    && branches !== undefined
    && (mode === 'manual' ? Boolean(base && head) : Boolean(automaticOverride || branches.automaticBase !== null))
  const hasDiff = Boolean(preview?.stat.trim())
  const canStart = !busy && hasDiff && workspace !== undefined && model !== undefined
  const runReady = run !== undefined && run.phase === 'ended' && Boolean(latestReport?.html)
  const runActive = run !== undefined && (run.phase === 'waiting' || run.phase === 'running')
  const diffSummary = preview !== undefined ? parseDiffSummary(preview.stat) : undefined
  const step1Done = rangeReady
  const step2Done = hasDiff
  const step3Done = runReady
  const workspaceOptions = workspace !== undefined && !workspaces.some(item => item.workspaceId === workspace.workspaceId)
    ? [workspace, ...workspaces]
    : workspaces
  const allBranches = branches?.branches ?? []
  const matchedBranches = matchBranches(allBranches, branchQuery)
  const hasBranchQuery = branchQuery.trim().length > 0
  const autoBaseOptions = optionsWithSelected(matchedBranches, allBranches, automaticOverride)
  const manualBaseOptions = optionsWithSelected(matchedBranches, allBranches, base)
  const manualHeadOptions = optionsWithSelected(matchedBranches, allBranches, head)

  const mergedReviews = (() => {
    const byStamp = new Map<string, {
      stamp: string
      sessionId?: SessionCreateValue['sessionId'] | undefined
      workspaceName?: string | undefined
      workspacePath?: string | undefined
      baseRef?: string | undefined
      headRef?: string | undefined
      baseSha?: string | undefined
      headSha?: string | undefined
      model?: string | undefined
      fileCount?: number | undefined
      insertions?: number | undefined
      deletions?: number | undefined
      focus?: string | undefined
      createdAt: number
      directory: string
      html: string | null
      phase: 'waiting' | 'running' | 'ended'
    }>()
    for (const item of persistedReviews) {
      const liveReport = reportsByStamp[item.stamp]
      const isLiveRunning = Boolean(item.sessionId && runningSessionIds.has(item.sessionId))
      byStamp.set(item.stamp, {
        ...item,
        html: liveReport?.html ?? item.html,
        sessionId: item.sessionId as SessionCreateValue['sessionId'] | undefined,
        phase: isLiveRunning ? 'running' : 'ended',
      })
    }
    for (const item of runs) {
      const liveReport = reportsByStamp[item.stamp]
      const prev = byStamp.get(item.stamp)
      byStamp.set(item.stamp, {
        stamp: item.stamp,
        sessionId: item.sessionId,
        workspaceName: item.workspaceName ?? prev?.workspaceName,
        workspacePath: item.workspacePath ?? prev?.workspacePath,
        baseRef: item.baseRef ?? prev?.baseRef,
        headRef: item.headRef ?? prev?.headRef,
        baseSha: item.baseSha ?? prev?.baseSha,
        headSha: item.headSha ?? prev?.headSha,
        model: item.model ?? prev?.model,
        fileCount: item.fileCount ?? prev?.fileCount,
        insertions: item.insertions ?? prev?.insertions,
        deletions: item.deletions ?? prev?.deletions,
        focus: item.focus ?? prev?.focus,
        createdAt: item.createdAt,
        directory: liveReport?.directory ?? prev?.directory ?? item.report.directory,
        html: liveReport?.html ?? prev?.html ?? item.report.html,
        phase: item.phase,
      })
    }
    return [...byStamp.values()].sort((a, b) => b.createdAt - a.createdAt)
  })()

  const activeCount = mergedReviews.filter(r => r.phase === 'waiting' || r.phase === 'running').length
  const completedCount = mergedReviews.filter(r => r.phase === 'ended').length
  const visibleReviews = mergedReviews.filter(r => {
    if (listFilter === 'active') return r.phase === 'waiting' || r.phase === 'running'
    if (listFilter === 'completed') return r.phase === 'ended'
    return true
  })

  const filteredPreviewFiles = (() => {
    const list = preview?.files ?? []
    const q = diffFilter.trim().toLowerCase()
    if (!q) return list
    return list.filter(f => f.path.toLowerCase().includes(q) || (f.oldPath?.toLowerCase().includes(q) ?? false))
  })()

  return (
    <section className={css.page} aria-label={t('panel')}>
      <div className={css.scroll}>
        <div className={css.content}>
          <header className={css.hero}>
            <div className={css.heroIdentity}>
              <div className={css.heroEmblem}>
                <IconShieldCode size={20} />
              </div>
              <div className={css.heroText}>
                <h1 className={css.heading}>{t('panel')}</h1>
                <p className={css.subtitle}>{t('subtitle')}</p>
              </div>
            </div>
            <div className={css.viewTabs} role="tablist" aria-label={t('panel')}>
              <button
                type="button"
                role="tab"
                aria-selected={viewTab === 'new'}
                className={cn(css.viewTab, viewTab === 'new' && css.viewTabActive)}
                onClick={() => setViewTab('new')}
              >
                {t('tabNewReview')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewTab === 'list'}
                className={cn(css.viewTab, viewTab === 'list' && css.viewTabActive)}
                onClick={() => { setViewTab('list'); void refreshHistory() }}
              >
                <span>{t('tabReviewList')}</span>
                {(activeCount > 0 || mergedReviews.length > 0) && (
                  <span className={cn(css.tabBadge, activeCount > 0 && css.tabBadgeRunning)}>
                    {activeCount > 0 ? activeCount : mergedReviews.length}
                  </span>
                )}
              </button>
            </div>
          </header>

          {error !== '' && (
            <p className={css.errorBanner} role="alert">
              <IconAlert className={css.errorIcon} />
              <span>{error}</span>
            </p>
          )}

          {viewTab === 'list' ? (
            <div className={css.listView}>
              <div className={css.listToolbar}>
                <div className={css.filterGroup}>
                  <button
                    type="button"
                    className={cn(css.filterPill, listFilter === 'all' && css.filterPillActive)}
                    onClick={() => setListFilter('all')}
                  >
                    {t('filterAll')} ({mergedReviews.length})
                  </button>
                  <button
                    type="button"
                    className={cn(css.filterPill, listFilter === 'active' && css.filterPillActive)}
                    onClick={() => setListFilter('active')}
                  >
                    {t('filterActive')} ({activeCount})
                  </button>
                  <button
                    type="button"
                    className={cn(css.filterPill, listFilter === 'completed' && css.filterPillActive)}
                    onClick={() => setListFilter('completed')}
                  >
                    {t('filterCompleted')} ({completedCount})
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className={css.secondaryButton} disabled={loadingHistory} onClick={() => { void refreshHistory() }}>
                    {t('refreshList')}
                  </button>
                  <button type="button" className={css.primaryButton} onClick={() => setViewTab('new')}>
                    {t('tabNewReview')}
                  </button>
                </div>
              </div>

              {visibleReviews.length === 0 ? (
                <div className={css.reviewListEmptyCard}>
                  <IconShieldCode size={22} />
                  <p className={css.previewEmptyTitle}>{t('reviewListEmpty')}</p>
                  <p className={css.previewEmptyHint}>{t('reviewListEmptyHint')}</p>
                </div>
              ) : (
                <div className={css.reviewListGrid}>
                  {visibleReviews.map(item => {
                    const isItemActive = item.phase === 'waiting' || item.phase === 'running'
                    const isItemReady = item.phase === 'ended' && Boolean(item.html)
                    const statusText = t(isItemReady ? 'ready' : item.phase)
                    return (
                      <div key={item.stamp} className={cn(css.reviewRecordCard, isItemActive && css.reviewRecordActive)}>
                        <div className={css.reviewRecordTop}>
                          <div>
                            <div className={css.reviewRecordTitle}>
                              <span className={cn(
                                css.telemetryDot,
                                isItemActive && css.telemetryDotPulse,
                                isItemReady && css.telemetryDotReady,
                              )} />
                              <span>{item.workspaceName || item.stamp}</span>
                              {item.baseRef && item.headRef && (
                                <span className={css.shaPill}>{item.headRef} → {item.baseRef}</span>
                              )}
                              {!item.baseRef && item.baseSha && item.headSha && (
                                <span className={css.shaPill}>{shortSha(item.baseSha)}…{shortSha(item.headSha)}</span>
                              )}
                            </div>
                            <div className={css.reviewRecordMeta}>
                              <span role="status">{statusText}</span>
                              {item.model && <span>{item.model}</span>}
                              {item.fileCount !== undefined && <span>{item.fileCount} {t('diffFiles')}</span>}
                              {item.insertions !== undefined && <span className={css.statAdd}>+{item.insertions}</span>}
                              {item.deletions !== undefined && <span className={css.statDel}>-{item.deletions}</span>}
                              <span>{t('reviewTimeLabel')}: {new Date(item.createdAt).toLocaleString()}</span>
                            </div>
                          </div>

                          <div className={css.runActions}>
                            {isItemActive && item.sessionId && (
                              <button
                                type="button"
                                className={css.dangerButton}
                                disabled={Boolean(stoppingByStamp[item.stamp])}
                                onClick={() => { void stopReview(item.stamp, item.sessionId!) }}
                              >
                                <span>{stoppingByStamp[item.stamp] ? t('stoppingReview') : t('stopReview')}</span>
                              </button>
                            )}
                            {canOpen && item.html && (
                              <button
                                type="button"
                                className={css.primaryButton}
                                onClick={() => {
                                  const htmlPath = item.html
                                  if (htmlPath) void perform(async () => { valueOf(await ctx.remote.session.openWorkspacePath({ path: htmlPath })) })
                                }}
                              >
                                <IconExternal />
                                <span>{t('openReport')}</span>
                              </button>
                            )}
                            {canOpen && !item.html && (
                              <button
                                type="button"
                                className={css.secondaryButton}
                                onClick={() => {
                                  void perform(async () => { valueOf(await ctx.remote.session.openWorkspacePath({ path: item.directory })) })
                                }}
                              >
                                <span>{t('openReportDir')}</span>
                              </button>
                            )}
                            {item.sessionId && (
                              <button
                                type="button"
                                className={css.secondaryButton}
                                onClick={() => ctx.uiWorkspace.openSession(item.sessionId!)}
                              >
                                <span>{t('openSession')}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {item.focus && <div className={css.reviewRecordFocus}>{item.focus}</div>}

                        {(isItemActive || isItemReady) && (
                          <div className={css.progressTrack} aria-hidden="true">
                            <div className={isItemReady ? css.progressFillReady : css.progressFillActive} />
                          </div>
                        )}

                        <div className={css.reportPathBox}>
                          <span className={css.reportLabel}>{t('report')}</span>
                          <code className={css.reportCode}>{item.html ?? item.directory}</code>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className={css.stepper} aria-hidden="true">
                <div className={cn(css.stepItem, step1Done ? css.stepDone : css.stepActive)}>
                  <span className={css.stepBadge}>{step1Done ? <IconCheck /> : '01'}</span>
                  <span className={css.stepLabel}>{t('stepTarget')}</span>
                </div>
                <div className={cn(css.stepItem, step2Done ? css.stepDone : step1Done && css.stepActive)}>
                  <span className={css.stepBadge}>{step2Done ? <IconCheck /> : '02'}</span>
                  <span className={css.stepLabel}>{t('stepPreview')}</span>
                </div>
                <div className={cn(css.stepItem, step3Done ? css.stepDone : (step2Done || run !== undefined) && css.stepActive)}>
                  <span className={css.stepBadge}>{step3Done ? <IconCheck /> : '03'}</span>
                  <span className={css.stepLabel}>{t('stepAudit')}</span>
                </div>
              </div>

              <div className={css.workbench}>
            <div className={css.configCard}>
              {/* 1. Repository selector */}
              <div className={css.section}>
                <div className={css.sectionHeader}>
                  <span className={css.sectionTitle}>
                    <IconFolder />
                    <span>{t('scopeSection')}</span>
                  </span>
                  {branches?.current && (
                    <span className={css.branchChip} title={branches.current}>
                      <IconBranch />
                      <span className={css.branchChipText}>{t('currentBranchTag')}: {shortRef(branches.current)}</span>
                    </span>
                  )}
                </div>

                <div className={css.workspaceRow}>
                  <label className={cn(css.field, css.workspaceSelectField)}>
                    <span className={css.fieldLabel}>{t('workspace')}</span>
                    <span className={css.selectWrap}>
                      <select
                        className={css.select}
                        disabled={busy}
                        value={workspace?.workspaceId ?? ''}
                        onChange={event => {
                          setError('')
                          changeWorkspace(workspaces.find(item => item.workspaceId === event.target.value))
                        }}
                      >
                        <option value="">{t('choose')}</option>
                        {workspaceOptions.map(item => <option key={item.workspaceId} value={item.workspaceId}>{item.path}</option>)}
                      </select>
                      <IconChevronDown className={css.selectChevron} />
                    </span>
                  </label>
                  <div className={css.field} style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className={css.secondaryButton}
                      disabled={busy}
                      onClick={() => { void perform(choose) }}
                    >
                      <IconFolder />
                      <span>{t('choose')}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className={css.sectionDivider} />

              {/* 2. Diff range mode & branches */}
              <div className={css.section}>
                <div className={css.sectionHeader}>
                  <span className={css.sectionTitle}>
                    <IconBranch />
                    <span>{t('rangeSection')}</span>
                  </span>
                </div>

                <div className={css.modeGrid}>
                  <label className={cn(css.modeCard, mode === 'current' && css.modeCardActive, busy && css.modeCardDisabled)}>
                    <input
                      className={css.radioInput}
                      type="radio"
                      name="review-diff-mode"
                      checked={mode === 'current'}
                      disabled={busy}
                      onChange={() => { setMode('current'); clearPreview() }}
                    />
                    <span className={css.radioRing} aria-hidden="true">
                      <span className={css.radioDot} />
                    </span>
                    <span className={css.modeCopy}>
                      <span className={css.modeTitle}>{t('current')}</span>
                      <span className={css.modeHint}>{t('currentHint')}</span>
                    </span>
                  </label>

                  <label className={cn(css.modeCard, mode === 'manual' && css.modeCardActive, busy && css.modeCardDisabled)}>
                    <input
                      className={css.radioInput}
                      type="radio"
                      name="review-diff-mode"
                      checked={mode === 'manual'}
                      disabled={busy}
                      onChange={() => { setMode('manual'); clearPreview() }}
                    />
                    <span className={css.radioRing} aria-hidden="true">
                      <span className={css.radioDot} />
                    </span>
                    <span className={css.modeCopy}>
                      <span className={css.modeTitle}>{t('manual')}</span>
                      <span className={css.modeHint}>{t('manualHint')}</span>
                    </span>
                  </label>
                </div>

                {loadingBranches && (
                  <p className={css.inlineHint}>{t('loadingBranches')}</p>
                )}

                {branches !== undefined && allBranches.length > 0 && (
                  <div className={css.branchSearchBlock}>
                    <div className={css.searchWrap}>
                      <IconSearch className={css.searchIcon} />
                      <input
                        type="search"
                        className={css.searchInput}
                        aria-label={t('branchSearchLabel')}
                        placeholder={t('branchSearchPlaceholder')}
                        disabled={busy}
                        value={branchQuery}
                        onChange={event => setBranchQuery(event.target.value)}
                      />
                      {hasBranchQuery && (
                        <span className={css.searchMeta}>
                          <span className={css.searchCount}>{matchedBranches.length}/{allBranches.length}</span>
                          <button
                            type="button"
                            className={css.searchClear}
                            aria-label={t('branchSearchClear')}
                            disabled={busy}
                            onClick={() => setBranchQuery('')}
                          >
                            <IconClose />
                          </button>
                        </span>
                      )}
                    </div>
                    {hasBranchQuery && matchedBranches.length === 0 && (
                      <p className={css.inlineHint}>{t('branchSearchEmpty')}</p>
                    )}
                  </div>
                )}

                {mode === 'current' && branches !== undefined && (
                  <label className={css.field}>
                    <span className={css.fieldLabel}>{t('base')}</span>
                    <span className={css.selectWrap}>
                      <select
                        className={css.select}
                        disabled={busy}
                        value={automaticOverride}
                        onChange={event => {
                          setAutomaticOverride(event.target.value)
                          clearPreview()
                        }}
                      >
                        <option value="">{t('auto')}{branches.automaticBase === null ? '' : ' (' + branches.automaticBase + ')'}</option>
                        {autoBaseOptions.map(branch => <option key={branch} value={branch}>{branch}</option>)}
                      </select>
                      <IconChevronDown className={css.selectChevron} />
                    </span>
                  </label>
                )}

                {mode === 'current' && branches !== undefined && !automaticOverride && branches.automaticBase === null && (
                  <p className={cn(css.inlineHint, css.inlineWarn)}>{t('noAutoBaseHint')}</p>
                )}

                {mode === 'manual' && (
                  <div className={css.manualGrid}>
                    <label className={css.field}>
                      <span className={css.fieldLabel}>{t('head')}</span>
                      <span className={css.selectWrap}>
                        <select
                          className={css.select}
                          disabled={busy}
                          value={head}
                          onChange={event => { setHead(event.target.value); clearPreview() }}
                        >
                          <option value="" />
                          {manualHeadOptions.map(branch => <option key={branch} value={branch}>{branch}</option>)}
                        </select>
                        <IconChevronDown className={css.selectChevron} />
                      </span>
                    </label>
                    <button
                      type="button"
                      className={css.swapButton}
                      aria-label={t('swapBranches')}
                      title={t('swapBranches')}
                      disabled={busy || (!base && !head)}
                      onClick={() => {
                        setBase(head)
                        setHead(base)
                        clearPreview()
                      }}
                    >
                      <IconArrowRight />
                    </button>
                    <label className={css.field}>
                      <span className={css.fieldLabel}>{t('base')}</span>
                      <span className={css.selectWrap}>
                        <select
                          className={css.select}
                          disabled={busy}
                          value={base}
                          onChange={event => { setBase(event.target.value); clearPreview() }}
                        >
                          <option value="" />
                          {manualBaseOptions.map(branch => <option key={branch} value={branch}>{branch}</option>)}
                        </select>
                        <IconChevronDown className={css.selectChevron} />
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div className={css.sectionDivider} />

              {/* 3. Review model & launch actions */}
              <div className={css.section}>
                <div className={css.sectionHeader}>
                  <span className={css.sectionTitle}>
                    <IconCpu />
                    <span>{t('modelSection')}</span>
                  </span>
                </div>

                <label className={css.field}>
                  <span className={css.fieldLabel}>{t('model')}</span>
                  <span className={css.selectWrap}>
                    <select
                      className={css.select}
                      disabled={busy || models.length === 0}
                      value={selection}
                      onChange={event => setSelection(event.target.value)}
                    >
                      <option value="">{catalog !== undefined && models.length === 0 ? t('noModels') : t('model')}</option>
                      {models.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
                    </select>
                    <IconChevronDown className={css.selectChevron} />
                  </span>
                </label>

                <label className={css.field}>
                  <span className={css.fieldLabel}>{t('focusLabel')}</span>
                  <textarea
                    className={css.focusInput}
                    rows={2}
                    disabled={busy}
                    placeholder={t('focusPlaceholder')}
                    value={focus}
                    onChange={event => setFocus(event.target.value)}
                  />
                </label>

                <div className={css.actionRow}>
                  <button
                    type="button"
                    className={cn(css.secondaryButton, css.previewButton)}
                    disabled={busy || previewing || !rangeReady}
                    onClick={() => { if (workspace !== undefined) void loadPreview(workspace.workspaceId) }}
                  >
                    <IconDiff />
                    <span>{t('preview')}</span>
                  </button>

                  <button
                    type="button"
                    className={css.primaryButton}
                    disabled={!canStart}
                    onClick={() => {
                      if (workspace !== undefined && preview !== undefined && model !== undefined) {
                        void perform(() => start(workspace.workspaceId, preview, model))
                      }
                    }}
                  >
                    <IconSparkPlay />
                    <span>{t('start')}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className={css.inspectorColumn}>
              {/* Diff preview console */}
              <div className={css.previewCard}>
                <div className={css.previewHeader}>
                  <span className={css.previewHeaderLeft}>
                    <IconDiff className={css.previewIcon} />
                    <span>{t('previewTitle')}</span>
                  </span>
                  {preview !== undefined && (
                    <span className={css.previewHeaderRight}>
                      <span className={css.shaPill}>
                        {shortSha(preview.base)}…{shortSha(preview.head)}
                      </span>
                      <button
                        type="button"
                        className={css.previewExpandBtn}
                        onClick={openPreviewWorkspace}
                      >
                        <IconExternal />
                        <span>{t('diffExpandWorkspace')}</span>
                      </button>
                    </span>
                  )}
                </div>

                {diffSummary !== undefined && (
                  <div className={css.metricsStrip}>
                    {diffSummary.files !== undefined && (
                      <span className={css.metricChip}>{diffSummary.files} {t('diffFiles')}</span>
                    )}
                    {diffSummary.insertions !== undefined && (
                      <span className={cn(css.metricChip, css.metricAdded)}>+{diffSummary.insertions} {t('diffLinesAdded')}</span>
                    )}
                    {diffSummary.deletions !== undefined && (
                      <span className={cn(css.metricChip, css.metricDeleted)}>-{diffSummary.deletions} {t('diffLinesRemoved')}</span>
                    )}
                  </div>
                )}

                <div className={css.previewBody}>
                  {previewing ? (
                    <div className={css.skeletonStack} aria-busy="true">
                      <span className={css.inlineHint}>{t('previewing')}</span>
                      <div className={cn(css.skeletonLine, css.skeletonLineWide)} />
                      <div className={cn(css.skeletonLine, css.skeletonLineMid)} />
                      <div className={cn(css.skeletonLine, css.skeletonLineWide)} />
                      <div className={cn(css.skeletonLine, css.skeletonLineShort)} />
                    </div>
                  ) : preview !== undefined ? (
                    preview.files && preview.files.length > 0 ? (
                      <>
                        <div className={css.diffToolbar}>
                          <span className={css.diffHintText}>{t('diffClickHint')}</span>
                          {preview.files.length > 5 && (
                            <input
                              type="search"
                              className={css.diffFilterInput}
                              value={diffFilter}
                              onChange={e => setDiffFilter(e.target.value)}
                              placeholder={t('diffFilterPlaceholder')}
                            />
                          )}
                        </div>
                        <div className={css.diffFileList} aria-label={t('preview')}>
                          {filteredPreviewFiles.map(file => {
                            const key = `${preview.base}:${preview.head}:${file.path}`
                            const isOpen = Boolean(expandedFiles[key])
                            const detail = fileDiffs[key]
                            const isLoading = Boolean(fileDiffLoading[key])
                            const detailErr = fileDiffErrors[key]
                            const statusClass =
                              file.status === 'A' ? css.statusA
                                : file.status === 'D' ? css.statusD
                                  : file.status === 'R' || file.status === 'C' ? css.statusR
                                    : css.statusM
                            const statusLabel = t(`diffStatus${file.status}` as keyof typeof zh)
                            return (
                              <div key={file.path} className={css.diffFileItem}>
                                <button
                                  type="button"
                                  className={css.diffFileRow}
                                  aria-expanded={isOpen}
                                  onClick={() => { void toggleFileDiff(file) }}
                                >
                                  <span className={css.diffFileLeft}>
                                    <span className={cn(css.diffChevron, isOpen && css.diffChevronOpen)}>▸</span>
                                    <span className={cn(css.diffStatusBadge, statusClass)}>{statusLabel}</span>
                                    <span className={css.diffFilePath}>
                                      {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                                    </span>
                                  </span>
                                  <span className={css.diffFileStats}>
                                    {file.binary ? (
                                      <span className={css.statBin}>BIN</span>
                                    ) : (
                                      <>
                                        {file.additions !== null && file.additions > 0 && <span className={css.statAdd}>+{file.additions}</span>}
                                        {file.deletions !== null && file.deletions > 0 && <span className={css.statDel}>-{file.deletions}</span>}
                                      </>
                                    )}
                                  </span>
                                </button>
                                {isOpen && (
                                  <div className={css.diffDetailPane}>
                                    {isLoading ? (
                                      <div className={css.diffNotice}>{t('diffLoading')}</div>
                                    ) : detailErr ? (
                                      <div className={css.diffNotice}>{detailErr}</div>
                                    ) : detail ? (
                                      <>
                                        <div className={css.diffDetailBar}>
                                          <span>{file.path}</span>
                                          <button
                                            type="button"
                                            className={css.diffExpandBtn}
                                            onClick={() => setFullscreenFile(detail)}
                                          >
                                            {t('diffFullscreen')}
                                          </button>
                                        </div>
                                        <UnifiedPatchView diff={detail} t={t} />
                                      </>
                                    ) : null}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </>
                    ) : (
                      <pre className={css.diffOutput} aria-label={t('preview')}>
                        {preview.stat.trim() || t('empty')}
                      </pre>
                    )
                  ) : (
                    <div className={css.previewEmpty}>
                      <div className={css.previewEmptyGlyph}>
                        <IconDiff />
                      </div>
                      <p className={css.previewEmptyTitle}>{t('previewEmptyTitle')}</p>
                      <p className={css.previewEmptyHint}>{t('previewEmptyHint')}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Active mission run card OR read-only standby guarantee */}
              {run !== undefined ? (
                <div className={cn(css.runCard, runReady && css.runCardReady)}>
                  <div className={css.runHeader}>
                    <div className={css.runTitleGroup}>
                      <span className={cn(
                        css.telemetryDot,
                        runActive && css.telemetryDotPulse,
                        runReady && css.telemetryDotReady,
                      )} />
                      <div>
                        <div className={css.runEyebrow}>{t('runPanelTitle')}</div>
                        <p className={css.runStatusText} role="status">
                          {t(runReady ? 'ready' : run.phase)}
                        </p>
                      </div>
                    </div>
                  </div>

                  {(runActive || runReady) && (
                    <div className={css.progressTrack} aria-hidden="true">
                      <div className={runReady ? css.progressFillReady : css.progressFillActive} />
                    </div>
                  )}

                  <div className={css.reportPathBox}>
                    <span className={css.reportLabel}>{t('report')}</span>
                    <code className={css.reportCode}>{latestReport?.html ?? run.report.directory}</code>
                  </div>

                  <div className={css.runActions}>
                    {runActive && (
                      <button
                        type="button"
                        className={css.dangerButton}
                        disabled={Boolean(stoppingByStamp[run.stamp])}
                        onClick={() => { void stopReview(run.stamp, run.sessionId) }}
                      >
                        <span>{stoppingByStamp[run.stamp] ? t('stoppingReview') : t('stopReview')}</span>
                      </button>
                    )}
                    {canOpen && latestReport?.html && (
                      <button
                        type="button"
                        className={css.primaryButton}
                        onClick={() => {
                          const path = latestReport.html
                          if (path !== null) void perform(async () => { valueOf(await ctx.remote.session.openWorkspacePath({ path })) })
                        }}
                      >
                        <IconExternal />
                        <span>{t('openReport')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={css.secondaryButton}
                      onClick={() => ctx.uiWorkspace.openSession(run.sessionId)}
                    >
                      <span>{t('openSession')}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className={css.standbyCard}>
                  <IconShieldCode size={18} className={css.standbyIcon} />
                  <div className={css.standbyBody}>
                    <p className={css.standbyTitle}>{t('standbyTitle')}</p>
                    <p className={css.standbyDesc}>{t('standbyDesc')}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
          </>
          )}
        </div>
      </div>

      {previewModalOpen && preview !== undefined && (
        <div
          className={css.diffModalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={t('diffWorkspaceTitle')}
          onClick={() => setPreviewModalOpen(false)}
        >
          <div className={css.previewWorkspaceCard} onClick={e => e.stopPropagation()}>
            <div className={css.previewWorkspaceHeader}>
              <div className={css.previewWorkspaceTitleGroup}>
                <IconDiff className={css.previewIcon} />
                <span className={css.previewWorkspaceTitle}>{t('diffWorkspaceTitle')}</span>
                <span className={css.shaPill}>
                  {shortSha(preview.base)}…{shortSha(preview.head)}
                </span>
                {diffSummary !== undefined && (
                  <div className={css.previewWorkspaceMetrics}>
                    {diffSummary.files !== undefined && (
                      <span className={css.metricChip}>{diffSummary.files} {t('diffFiles')}</span>
                    )}
                    {diffSummary.insertions !== undefined && (
                      <span className={cn(css.metricChip, css.metricAdded)}>+{diffSummary.insertions}</span>
                    )}
                    {diffSummary.deletions !== undefined && (
                      <span className={cn(css.metricChip, css.metricDeleted)}>-{diffSummary.deletions}</span>
                    )}
                  </div>
                )}
              </div>
              <div className={css.previewWorkspaceHeaderActions}>
                {(preview.files?.length ?? 0) > 0 && (
                  <input
                    type="search"
                    className={css.previewWorkspaceFilter}
                    value={diffFilter}
                    onChange={e => setDiffFilter(e.target.value)}
                    placeholder={t('diffFilterPlaceholder')}
                  />
                )}
                <button type="button" className={css.secondaryButton} onClick={() => setPreviewModalOpen(false)}>
                  {t('diffClose')}
                </button>
              </div>
            </div>

            {preview.files && preview.files.length > 0 ? (
              <div className={css.previewWorkspaceBody}>
                <aside className={css.previewWorkspaceSidebar} aria-label={t('preview')}>
                  {filteredPreviewFiles.map((file) => {
                    const isSelected = modalSelectedPath === file.path
                    const statusClass =
                      file.status === 'A' ? css.statusA
                        : file.status === 'D' ? css.statusD
                          : file.status === 'R' || file.status === 'C' ? css.statusR
                            : css.statusM
                    const statusLabel = t(`diffStatus${file.status}` as keyof typeof zh)
                    const slashIdx = file.path.lastIndexOf('/')
                    const dirPart = slashIdx >= 0 ? file.path.slice(0, slashIdx + 1) : ''
                    const basePart = slashIdx >= 0 ? file.path.slice(slashIdx + 1) : file.path
                    return (
                      <button
                        key={file.path}
                        type="button"
                        className={cn(css.wsFileRow, isSelected && css.wsFileRowActive)}
                        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                        onClick={() => {
                          setModalSelectedPath(file.path)
                          void ensureFileDiffLoaded(file)
                        }}
                      >
                        <div className={css.wsFileTop}>
                          <span className={cn(css.diffStatusBadge, statusClass)}>{statusLabel}</span>
                          <span className={css.wsFileName}>{basePart}</span>
                          <span className={css.diffFileStats}>
                            {file.binary ? (
                              <span className={css.statBin}>BIN</span>
                            ) : (
                              <>
                                {file.additions !== null && file.additions > 0 && <span className={css.statAdd}>+{file.additions}</span>}
                                {file.deletions !== null && file.deletions > 0 && <span className={css.statDel}>-{file.deletions}</span>}
                              </>
                            )}
                          </span>
                        </div>
                        {dirPart && <div className={css.wsFileDir}>{dirPart}</div>}
                      </button>
                    )
                  })}
                </aside>
                <div className={css.previewWorkspaceMain}>
                  {(() => {
                    const activeFile = preview.files.find(f => f.path === modalSelectedPath) ?? filteredPreviewFiles[0]
                    if (!activeFile) {
                      return <div className={css.previewWorkspaceEmpty}>{t('diffSelectFileHint')}</div>
                    }
                    const key = `${preview.base}:${preview.head}:${activeFile.path}`
                    const detail = fileDiffs[key]
                    const isLoading = Boolean(fileDiffLoading[key])
                    const detailErr = fileDiffErrors[key]
                    return (
                      <>
                        <div className={css.previewWorkspaceFileBar}>
                          <span className={css.previewWorkspaceFilePath}>
                            {activeFile.oldPath ? `${activeFile.oldPath} → ${activeFile.path}` : activeFile.path}
                          </span>
                          <span className={css.diffFileStats}>
                            {activeFile.binary ? (
                              <span className={css.statBin}>BIN</span>
                            ) : (
                              <>
                                {activeFile.additions !== null && activeFile.additions > 0 && <span className={css.statAdd}>+{activeFile.additions}</span>}
                                {activeFile.deletions !== null && activeFile.deletions > 0 && <span className={css.statDel}>-{activeFile.deletions}</span>}
                              </>
                            )}
                          </span>
                        </div>
                        <div className={css.previewWorkspaceDiffScroll}>
                          {isLoading ? (
                            <div className={css.diffNotice}>{t('diffLoading')}</div>
                          ) : detailErr ? (
                            <div className={css.diffNotice}>{detailErr}</div>
                          ) : detail ? (
                            <UnifiedPatchView diff={detail} fullscreen t={t} />
                          ) : (
                            <div className={css.diffNotice}>{t('diffLoading')}</div>
                          )}
                        </div>
                      </>
                    )
                  })()}
                </div>
              </div>
            ) : (
              <div className={css.previewWorkspaceDiffScroll}>
                <pre className={css.diffOutput} style={{ maxHeight: 'none' }}>
                  {preview.stat.trim() || t('empty')}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {fullscreenFile !== null && (
        <div className={css.diffModalBackdrop} onClick={() => setFullscreenFile(null)}>
          <div className={css.diffModalCard} onClick={e => e.stopPropagation()}>
            <div className={css.diffModalHeader}>
              <span className={css.diffModalTitle}>
                {fullscreenFile.path} ({shortSha(fullscreenFile.base)}…{shortSha(fullscreenFile.head)})
              </span>
              <button type="button" className={css.secondaryButton} onClick={() => setFullscreenFile(null)}>
                {t('diffClose')}
              </button>
            </div>
            <UnifiedPatchView diff={fullscreenFile} fullscreen t={t} />
          </div>
        </div>
      )}
    </section>
  )
}

export const inject = [
  'slots', 'locale', 'remote', 'remote.codeReview', 'remote.directoryPicker', 'remote.session', 'remote.workspace',
  'remoteAccess', 'workspaces', 'uiWorkspace',
]

/** Register the panel and rail together for peers allowed to read branch metadata. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('review.local', { zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en }))
  const t = ctx.locale.bind('review.local')
  const tracker: ReviewTracker = { runs: [], runningSessions: new Set(), listeners: new Set() }
  ctx.effect(() => ctx.remote.$on('api-session/status', (sessionId, running) => {
    const hadRunning = tracker.runningSessions.has(sessionId)
    let changed = false
    if (running) {
      if (!hadRunning) {
        tracker.runningSessions.add(sessionId)
        changed = true
      }
    } else if (hadRunning) {
      tracker.runningSessions.delete(sessionId)
      changed = true
    }
    for (const run of tracker.runs) {
      if (run.sessionId === sessionId && (running || run.phase === 'running')) {
        run.phase = running ? 'running' : 'ended'
        changed = true
      }
    }
    if (changed) {
      for (const listener of tracker.listeners) listener()
    }
  }))
  ctx.remoteAccess.whenAccess('codeReview/listBranches', function* () {
    yield ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: panel, inject: () => ({ ctx, tracker }),
    }, ReviewPage))
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: panel, order: 16, label: () => t('panel'),
    }, ({ size, active }: { size?: number; active?: boolean }) => <IconShieldCode size={size ?? 16} active={active} />))
  })
}
