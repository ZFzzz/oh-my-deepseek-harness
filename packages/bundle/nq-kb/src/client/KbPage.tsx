/** Nous·Quest Local Document Directory Knowledge Base UI panel. */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  KbAvailableModelOption,
  KbCollection,
  KbCollectionDigest,
  KbDocDetailResult,
  KbDocument,
  KbEmbeddingConfigInput,
  KbLlmModelRef,
  KbRerankConfigInput,
  KbScope,
  KbSearchHit,
  KbStatePayload,
  KbSyncProgress,
} from '../types.ts'
import type { KbLocaleKey } from './locales.ts'
import css from './KbPage.module.css'

export interface KbPageProps {
  readonly t: (key: KbLocaleKey, params?: Record<string, string | number>) => string
  readonly resolveDirectoryPicker?: (() => (() => Promise<string | null>) | undefined) | undefined
}

function KbBookSvg({ size = 18, active = false }: { readonly size?: number; readonly active?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M10 5.4C8.45 4.25 6.3 3.75 3.75 3.75C3.2 3.75 2.75 4.2 2.75 4.75V14.4C2.75 14.95 3.2 15.4 3.75 15.4C6.3 15.4 8.45 15.9 10 17C11.55 15.9 13.7 15.4 16.25 15.4C16.8 15.4 17.25 14.95 17.25 14.4V4.75C17.25 4.2 16.8 3.75 16.25 3.75C13.7 3.75 11.55 4.25 10 5.4Z"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.14 : 0}
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10 5.4V17" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
      <path d="M5.4 7.7H7.6M5.4 10.6H7.6M12.4 7.7H14.6M12.4 10.6H14.6" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
    </svg>
  )
}

export function KbIcon({ size = 18, active = false }: PropsRuntime<'sidebar.panellist'>) {
  return <KbBookSvg size={size} active={active} />
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const data = await res.json().catch(() => ({})) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`)
  }
  return data as T
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatTime(ms: number | null): string {
  if (!ms) return ''
  try {
    return new Date(ms).toLocaleString()
  } catch {
    return ''
  }
}

export function KbPage({ t, resolveDirectoryPicker }: KbPageProps) {
  const [state, setState] = useState<KbStatePayload | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [documents, setDocuments] = useState<readonly KbDocument[]>([])
  const [fileFilter, setFileFilter] = useState('')
  const [progressMap, setProgressMap] = useState<Record<string, KbSyncProgress>>({})
  const [syncNotice, setSyncNotice] = useState<string>('')
  const [reembedBusy, setReembedBusy] = useState(false)
  const [error, setError] = useState<string>('')

  // Search & AI Q&A state
  const [detailTab, setDetailTab] = useState<'qa' | 'wiki' | 'files'>('qa')
  const [queryMode, setQueryMode] = useState<'ask' | 'chunks'>('ask')
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchHits, setSearchHits] = useState<readonly KbSearchHit[] | null>(null)
  const [aiAnswer, setAiAnswer] = useState<string>('')
  const [aiAnswerModel, setAiAnswerModel] = useState<string>('')
  const [aiCopied, setAiCopied] = useState(false)
  const [highlightedHitId, setHighlightedHitId] = useState<string | null>(null)
  const [expandedHitIds, setExpandedHitIds] = useState<Record<string, boolean>>({})

  // Collection AI Wiki Digest state
  const [digest, setDigest] = useState<KbCollectionDigest | null>(null)
  const [digestBusy, setDigestBusy] = useState(false)

  // Selected document AI knowledge card state
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null)
  const [docDetail, setDocDetail] = useState<KbDocDetailResult | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [docSummarizing, setDocSummarizing] = useState(false)

  // KB AI model selection state
  const [kbLlmOptions, setKbLlmOptions] = useState<readonly KbAvailableModelOption[]>([])
  const [kbLlmDefault, setKbLlmDefault] = useState<KbLlmModelRef | null>(null)
  const [kbLlmSelected, setKbLlmSelected] = useState<string>('')

  // Add Directory modal state
  const [showAddModal, setShowAddModal] = useState(false)
  const [addPath, setAddPath] = useState('')
  const [addName, setAddName] = useState('')
  const [addScope, setAddScope] = useState<KbScope>('global')
  const [addProjectPath, setAddProjectPath] = useState('')
  const [addDesc, setAddDesc] = useState('')
  const [addAutoWatch, setAddAutoWatch] = useState(true)
  const [addBusy, setAddBusy] = useState(false)
  const [addError, setAddError] = useState('')

  // Embedding & optional Reranker config modal state
  const [showEmbedModal, setShowEmbedModal] = useState(false)
  const [embedEnabled, setEmbedEnabled] = useState(false)
  const [embedBaseUrl, setEmbedBaseUrl] = useState('http://127.0.0.1:11434/v1')
  const [embedModel, setEmbedModel] = useState('bge-m3')
  const [embedApiKey, setEmbedApiKey] = useState('')
  const [embedTesting, setEmbedTesting] = useState(false)
  const [embedSaving, setEmbedSaving] = useState(false)
  const [embedMessage, setEmbedMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [rerankEnabled, setRerankEnabled] = useState(false)
  const [rerankBaseUrl, setRerankBaseUrl] = useState('')
  const [rerankModel, setRerankModel] = useState('bgereranker_v2')
  const [rerankApiKey, setRerankApiKey] = useState('')
  const [rerankTesting, setRerankTesting] = useState(false)
  const [rerankMessage, setRerankMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const loadState = useCallback(async () => {
    try {
      const next = await apiFetch<KbStatePayload>('/nq-kb/state')
      setState(next)
      setSelectedId(prev => {
        if (prev && next.collections.some(c => c.id === prev)) return prev
        return next.collections[0]?.id ?? null
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const loadDocuments = useCallback(async (collectionId: string) => {
    try {
      const res = await apiFetch<{ documents: KbDocument[] }>(`/nq-kb/documents?id=${encodeURIComponent(collectionId)}`)
      setDocuments(res.documents)
    } catch {
      setDocuments([])
    }
  }, [])

  // Subscribe to SSE live state & sync progress updates
  useEffect(() => {
    void loadState()
    const es = new EventSource('/nq-kb/events')
    es.addEventListener('state', (evt) => {
      try {
        const next = JSON.parse((evt as MessageEvent<string>).data) as KbStatePayload
        setState(next)
        setSelectedId(prev => (prev && next.collections.some(c => c.id === prev) ? prev : next.collections[0]?.id ?? null))
      } catch { /* ignore */ }
    })
    es.addEventListener('progress', (evt) => {
      try {
        const prog = JSON.parse((evt as MessageEvent<string>).data) as KbSyncProgress
        setProgressMap(prev => {
          const copy = { ...prev }
          if (prog.phase === 'done' || prog.phase === 'error') delete copy[prog.collectionId]
          else copy[prog.collectionId] = prog
          return copy
        })
        if (prog.phase === 'done') {
          setSyncNotice(
            prog.message
              ? `${t('syncDoneNotice', { added: prog.added, updated: prog.updated, removed: prog.removed, skipped: prog.skipped })}（${prog.message}）`
              : t('syncDoneNotice', { added: prog.added, updated: prog.updated, removed: prog.removed, skipped: prog.skipped }),
          )
        }
      } catch { /* ignore */ }
    })
    return () => { es.close() }
  }, [loadState, t])

  const selected: KbCollection | null = useMemo(
    () => state?.collections.find(c => c.id === selectedId) ?? null,
    [state, selectedId],
  )

  useEffect(() => {
    if (selected?.id) {
      void loadDocuments(selected.id)
      void apiFetch<{ digest: KbCollectionDigest | null }>(`/nq-kb/digest?collectionId=${encodeURIComponent(selected.id)}`)
        .then(res => setDigest(res.digest))
        .catch(() => setDigest(null))
      setSearchHits(null)
      setAiAnswer('')
      setAiAnswerModel('')
      setHighlightedHitId(null)
      setSelectedDocId(null)
      setDocDetail(null)
    } else {
      setDocuments([])
      setDigest(null)
      setSelectedDocId(null)
      setDocDetail(null)
    }
  }, [selected?.id, selected?.lastSyncedAt, loadDocuments])

  const filteredDocs = useMemo(() => {
    const q = fileFilter.trim().toLowerCase()
    if (!q) return documents
    return documents.filter(d => d.relPath.toLowerCase().includes(q))
  }, [documents, fileFilter])

  const openAddModal = () => {
    setAddPath('')
    setAddName('')
    setAddScope('global')
    setAddProjectPath('')
    setAddDesc('')
    setAddAutoWatch(true)
    setAddError('')
    setShowAddModal(true)
  }

  const resolvePicker = useCallback((): (() => Promise<string | null>) | undefined => {
    const resolved = resolveDirectoryPicker?.()
    if (resolved) return resolved
    const desktop = (globalThis as typeof globalThis & {
      __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> }
    }).__DSH_DIRECTORY_PICKER__
    return desktop && typeof desktop.pick === 'function' ? () => desktop.pick() : undefined
  }, [resolveDirectoryPicker])

  const pickDirectory = async (target: 'root' | 'project') => {
    const picker = resolvePicker()
    if (!picker) return
    try {
      const chosen = await picker()
      if (!chosen) return
      if (target === 'root') {
        setAddPath(chosen)
        if (!addName.trim()) {
          const base = chosen.split(/[\\/]/u).filter(Boolean).at(-1) ?? ''
          setAddName(base)
        }
      } else {
        setAddProjectPath(chosen)
      }
    } catch (err) {
      setAddError(err instanceof Error ? err.message : String(err))
    }
  }

  const submitAdd = async () => {
    if (!addPath.trim()) {
      setAddError(t('fieldPathPlaceholder'))
      return
    }
    setAddBusy(true)
    setAddError('')
    try {
      const res = await apiFetch<{ collection: KbCollection }>('/nq-kb/collections', {
        method: 'POST',
        body: JSON.stringify({
          rootPath: addPath.trim(),
          name: addName.trim() || undefined,
          scope: addScope,
          projectPath: addScope === 'project' ? (addProjectPath.trim() || addPath.trim()) : null,
          description: addDesc.trim(),
          autoWatch: addAutoWatch,
        }),
      })
      setShowAddModal(false)
      setSelectedId(res.collection.id)
      await loadState()
    } catch (err) {
      setAddError(err instanceof Error ? err.message : String(err))
    } finally {
      setAddBusy(false)
    }
  }

  const openEmbedModal = () => {
    const cfg = state?.embedding
    const rCfg = state?.rerank
    setEmbedEnabled(cfg?.enabled ?? false)
    setEmbedBaseUrl(cfg?.baseUrl || 'http://127.0.0.1:11434/v1')
    setEmbedModel(cfg?.model || 'bge-m3')
    setEmbedApiKey('')
    setEmbedMessage(null)
    setRerankEnabled(rCfg?.enabled ?? false)
    setRerankBaseUrl(rCfg?.baseUrl || '')
    setRerankModel(rCfg?.model || 'bgereranker_v2')
    setRerankApiKey('')
    setRerankMessage(null)
    void apiFetch<{
      current: KbLlmModelRef | null
      defaultModel: KbLlmModelRef | null
      available: readonly KbAvailableModelOption[]
    }>('/nq-kb/models').then((res) => {
      setKbLlmOptions(res.available)
      setKbLlmDefault(res.defaultModel)
      setKbLlmSelected(res.current ? `${res.current.provider}::${res.current.model}` : '')
    }).catch(() => {
      setKbLlmOptions([])
    })
    setShowEmbedModal(true)
  }

  const runTestRerank = async () => {
    setRerankTesting(true)
    setRerankMessage(null)
    try {
      const payload: KbRerankConfigInput = {
        enabled: true,
        baseUrl: (rerankBaseUrl.trim() || embedBaseUrl.trim()),
        model: rerankModel.trim(),
        ...(rerankApiKey.trim() ? { apiKey: rerankApiKey.trim() } : embedApiKey.trim() ? { apiKey: embedApiKey.trim() } : {}),
      }
      const res = await apiFetch<{ ok: true; topScore: number; latencyMs: number } | { ok: false; error: string }>(
        '/nq-kb/rerank/test',
        { method: 'POST', body: JSON.stringify(payload) },
      )
      setRerankMessage(
        res.ok
          ? { ok: true, text: t('rerankTestSuccess', { score: res.topScore, ms: res.latencyMs }) }
          : { ok: false, text: t('testFailed', { error: res.error }) },
      )
    } catch (err) {
      setRerankMessage({ ok: false, text: t('testFailed', { error: err instanceof Error ? err.message : String(err) }) })
    } finally {
      setRerankTesting(false)
    }
  }

  const runTestEmbed = async () => {
    setEmbedTesting(true)
    setEmbedMessage(null)
    try {
      const payload: KbEmbeddingConfigInput = {
        enabled: true,
        baseUrl: embedBaseUrl.trim(),
        model: embedModel.trim(),
        ...(embedApiKey.trim() ? { apiKey: embedApiKey.trim() } : {}),
      }
      const res = await apiFetch<{ ok: true; dimensions: number; latencyMs: number } | { ok: false; error: string }>(
        '/nq-kb/embedding/test',
        { method: 'POST', body: JSON.stringify(payload) },
      )
      setEmbedMessage(
        res.ok
          ? { ok: true, text: t('testSuccess', { dim: res.dimensions, ms: res.latencyMs }) }
          : { ok: false, text: t('testFailed', { error: res.error }) },
      )
    } catch (err) {
      setEmbedMessage({ ok: false, text: t('testFailed', { error: err instanceof Error ? err.message : String(err) }) })
    } finally {
      setEmbedTesting(false)
    }
  }

  const saveEmbed = async () => {
    setEmbedSaving(true)
    setEmbedMessage(null)
    try {
      const payload: KbEmbeddingConfigInput = {
        enabled: embedEnabled,
        baseUrl: embedBaseUrl.trim(),
        model: embedModel.trim(),
        ...(embedApiKey.trim() ? { apiKey: embedApiKey.trim() } : {}),
      }
      const rerankPayload: KbRerankConfigInput = {
        enabled: rerankEnabled,
        baseUrl: rerankBaseUrl.trim(),
        model: rerankModel.trim(),
        ...(rerankApiKey.trim() ? { apiKey: rerankApiKey.trim() } : {}),
      }
      await apiFetch('/nq-kb/embedding', { method: 'POST', body: JSON.stringify(payload) })
      await apiFetch('/nq-kb/rerank', { method: 'POST', body: JSON.stringify(rerankPayload) })
      const sep = kbLlmSelected.indexOf('::')
      const llmModel: KbLlmModelRef | null = sep > 0
        ? { provider: kbLlmSelected.slice(0, sep), model: kbLlmSelected.slice(sep + 2) }
        : null
      await apiFetch('/nq-kb/llm-config', { method: 'POST', body: JSON.stringify({ model: llmModel }) })
      await loadState()
      setShowEmbedModal(false)
    } catch (err) {
      setEmbedMessage({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setEmbedSaving(false)
    }
  }

  const patchSelected = async (patch: Record<string, unknown>) => {
    if (!selected) return
    setError('')
    try {
      await apiFetch('/nq-kb/collections', {
        method: 'PATCH',
        body: JSON.stringify({ id: selected.id, ...patch }),
      })
      await loadState()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const triggerSync = async (force = false) => {
    if (!selected) return
    setError('')
    setSyncNotice('')
    try {
      await apiFetch('/nq-kb/sync', {
        method: 'POST',
        body: JSON.stringify({ id: selected.id, force }),
      })
      await loadState()
      await loadDocuments(selected.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const [removingCollection, setRemovingCollection] = useState(false)

  const removeSelected = async () => {
    if (!selected || removingCollection) return
    if (!window.confirm(t('confirmRemove', { name: selected.name }))) return
    setRemovingCollection(true)
    setError('')
    try {
      await apiFetch(`/nq-kb/collections?id=${encodeURIComponent(selected.id)}`, { method: 'DELETE' })
      setSelectedId(null)
      setDocuments([])
      setDigest(null)
      setSelectedDocId(null)
      setDocDetail(null)
      clearSearch()
      await loadState()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRemovingCollection(false)
    }
  }

  const removeIndexedDoc = async (docId: string, relPath: string) => {
    if (!selected) return
    if (!window.confirm(`仅从念起知识库索引中移除「${relPath}」的切片与向量数据？不会修改或删除磁盘上的原文件。`)) return
    setError('')
    try {
      await apiFetch(
        `/nq-kb/documents?collectionId=${encodeURIComponent(selected.id)}&docId=${encodeURIComponent(docId)}`,
        { method: 'DELETE' },
      )
      if (selectedDocId === docId) {
        setSelectedDocId(null)
        setDocDetail(null)
      }
      await loadDocuments(selected.id)
      await loadState()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const clearSearch = () => {
    setSearchQuery('')
    setSearchHits(null)
    setAiAnswer('')
    setAiAnswerModel('')
    setHighlightedHitId(null)
    setExpandedHitIds({})
  }

  const runSearch = async () => {
    if (!selected || !searchQuery.trim()) return
    setSearching(true)
    setError('')
    setAiCopied(false)
    setHighlightedHitId(null)

    if (queryMode === 'chunks') {
      setAiAnswer('')
      setAiAnswerModel('')
      try {
        const res = await apiFetch<{ hits: KbSearchHit[] }>('/nq-kb/search', {
          method: 'POST',
          body: JSON.stringify({ query: searchQuery.trim(), collectionId: selected.id, topK: 8 }),
        })
        setSearchHits(res.hits)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSearching(false)
      }
      return
    }

    // Streaming AI RAG Q&A over /nq-kb/ask
    setAiAnswer('')
    setAiAnswerModel('')
    setSearchHits(null)
    try {
      const res = await fetch('/nq-kb/ask', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: searchQuery.trim(), collectionId: selected.id, topK: 8 }),
      })
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`)
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let eventType = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let idx: number
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          eventType = ''
          let dataStr = ''
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim()
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim()
          }
          if (!dataStr) continue
          try {
            const payload = JSON.parse(dataStr) as {
              hits?: KbSearchHit[]
              delta?: string
              answer?: string
              model?: string
              error?: string
            }
            if (eventType === 'hits' && Array.isArray(payload.hits)) {
              setSearchHits(payload.hits)
            } else if (eventType === 'delta' && typeof payload.delta === 'string') {
              setAiAnswer(prev => prev + payload.delta)
            } else if (eventType === 'done') {
              if (typeof payload.answer === 'string' && payload.answer.length > 0) setAiAnswer(payload.answer)
              if (typeof payload.model === 'string') setAiAnswerModel(payload.model)
            } else if (eventType === 'error' && payload.error) {
              setError(payload.error)
            }
          } catch {
            // ignore malformed frame
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSearching(false)
    }
  }

  const runOrganizeWiki = async (force: boolean) => {
    if (!selected) return
    setDigestBusy(true)
    setError('')
    try {
      const res = await apiFetch<{ digest: KbCollectionDigest }>('/nq-kb/digest', {
        method: 'POST',
        body: JSON.stringify({ collectionId: selected.id, force }),
      })
      setDigest(res.digest)
      await loadState()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDigestBusy(false)
    }
  }

  const openDocumentCard = async (docId: string) => {
    if (selectedDocId === docId) {
      setSelectedDocId(null)
      setDocDetail(null)
      return
    }
    setSelectedDocId(docId)
    setDocLoading(true)
    setError('')
    try {
      const res = await apiFetch<KbDocDetailResult>(`/nq-kb/doc-detail?docId=${encodeURIComponent(docId)}`)
      setDocDetail(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setDocDetail(null)
    } finally {
      setDocLoading(false)
    }
  }

  const runSummarizeDoc = async (docId: string, force: boolean) => {
    setDocSummarizing(true)
    setError('')
    try {
      const res = await apiFetch<{ summary: KbDocDetailResult['summary'] }>('/nq-kb/doc-summarize', {
        method: 'POST',
        body: JSON.stringify({ docId, force }),
      })
      setDocDetail(prev => (prev && prev.document.id === docId ? { ...prev, summary: res.summary } : prev))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDocSummarizing(false)
    }
  }

  const triggerReembedAll = async () => {
    setReembedBusy(true)
    setError('')
    try {
      const res = await apiFetch<{ started: number }>('/nq-kb/reembed-all', { method: 'POST', body: '{}' })
      if (res.started > 0) {
        setSyncNotice(t('reembedStarted', { count: res.started }))
      }
      await loadState()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setReembedBusy(false)
    }
  }

  const activeProgress = selected ? progressMap[selected.id] : undefined
  const hasAnyProgress = Object.keys(progressMap).length > 0
  const hasDesktopPicker = Boolean(resolvePicker())
  const missingVectorStats = useMemo(() => {
    if (!state?.embedding.enabled || !state.embedding.model) return { chunks: 0, collections: 0 }
    let chunks = 0
    let collections = 0
    for (const col of state.collections) {
      if (!col.enabled) continue
      const missing = Math.max(0, col.chunkCount - col.embeddedChunkCount)
      if (missing > 0) {
        chunks += missing
        collections++
      }
    }
    return { chunks, collections }
  }, [state])

  return (
    <div className={css.page}>
      <aside className={css.sidebar}>
        <div className={css.sidebarHeader}>
          <div className={css.sidebarTitleRow}>
            <h1 className={css.sidebarTitle}>{t('title')}</h1>
            <div className={css.headerActions}>
              <button type="button" className={css.btnPrimary} onClick={openAddModal}>
                + {t('addDirectory')}
              </button>
            </div>
          </div>
          <div className={css.modeStrip}>
            <span>
              {state?.embedding.enabled && state.embedding.model
                ? t('modeHybrid', { model: state.embedding.model })
                : t('modeLexical')}
              {state?.rerank?.enabled && state.rerank.model ? t('modeRerankSuffix') : ''}
            </span>
            <button type="button" className={css.btnOutline} style={{ padding: '3px 8px', fontSize: 11.5 }} onClick={openEmbedModal}>
              {t('embeddingConfig')}
            </button>
          </div>
        </div>

        <div className={css.collectionList}>
          {(state?.collections ?? []).map((col) => {
            const isActive = col.id === selected?.id
            return (
              <button
                key={col.id}
                type="button"
                className={`${css.collectionCard} ${isActive ? css.collectionCardActive : ''}`}
                onClick={() => { setSelectedId(col.id); setSyncNotice(''); setError('') }}
              >
                <div className={css.cardTop}>
                  <span className={css.cardName}>{col.name}</span>
                  <span className={css.scopePill}>
                    {!col.enabled ? t('disabledBadge') : col.scope === 'project' ? t('scopeProject') : t('scopeGlobal')}
                  </span>
                </div>
                <div className={css.cardMeta}>
                  <span>{t('statsSummary', { files: col.fileCount, chunks: col.chunkCount })}</span>
                  <span className={css.watchStatus}>
                    <span className={`${css.watchDot} ${col.watching ? '' : css.watchDotOff}`} />
                    {col.watching ? t('watching') : t('watchOff')}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </aside>

      <main className={css.main}>
        {error && <div className={css.errorBanner}>{error}</div>}
        {missingVectorStats.chunks > 0 && state?.embedding.model && (
          <div className={`${css.noticeBanner} ${css.noticeBannerRow}`}>
            <span>
              {t('missingVectorBanner', {
                chunks: missingVectorStats.chunks,
                collections: missingVectorStats.collections,
                model: state.embedding.model,
              })}
            </span>
            <button
              type="button"
              className={css.btnPrimary}
              style={{ padding: '4px 10px', fontSize: 12 }}
              disabled={reembedBusy || hasAnyProgress}
              onClick={() => { void triggerReembedAll() }}
            >
              {reembedBusy || hasAnyProgress ? t('reembeddingAll') : t('reembedAll')}
            </button>
          </div>
        )}

        {!selected ? (
          <div className={css.emptyState}>
            <div className={css.emptyIcon}><KbBookSvg size={26} /></div>
            <h2>{t('emptyTitle')}</h2>
            <p>{t('emptyDesc')}</p>
            <button type="button" className={css.btnPrimary} onClick={openAddModal}>
              + {t('addDirectory')}
            </button>
          </div>
        ) : (
          <>
            <div className={css.detailHeader}>
              <div className={css.detailTitleBlock}>
                <h2 className={css.detailTitle}>
                  {selected.name}
                  <span className={css.scopePill}>
                    {selected.scope === 'project' ? t('scopeProject') : t('scopeGlobal')}
                  </span>
                </h2>
                <div className={css.pathLine}>{selected.rootPath}</div>
                {selected.description && <div className={css.descLine}>{selected.description}</div>}
                <div className={css.toggleRow}>
                  <label className={css.toggleLabel}>
                    <input
                      type="checkbox"
                      checked={selected.enabled}
                      onChange={(e) => { void patchSelected({ enabled: e.target.checked }) }}
                    />
                    {t('toggleEnabled')}
                  </label>
                  <label className={css.toggleLabel}>
                    <input
                      type="checkbox"
                      checked={selected.autoWatch}
                      onChange={(e) => { void patchSelected({ autoWatch: e.target.checked }) }}
                    />
                    {t('toggleWatch')}
                  </label>
                  <span>
                    {selected.lastSyncedAt
                      ? t('lastSynced', { time: formatTime(selected.lastSyncedAt) })
                      : t('neverSynced')}
                  </span>
                  {state?.embedding.enabled && (
                    <span>{t('vectorSummary', { embedded: selected.embeddedChunkCount, chunks: selected.chunkCount })}</span>
                  )}
                </div>
              </div>

              <div className={css.detailActions}>
                <button type="button" className={css.btnPrimary} disabled={Boolean(activeProgress)} onClick={() => { void triggerSync(false) }}>
                  {activeProgress ? t('syncing') : t('syncNow')}
                </button>
                <button type="button" className={css.btnOutline} disabled={Boolean(activeProgress)} onClick={() => { void triggerSync(true) }}>
                  {t('rebuildIndex')}
                </button>
                <button type="button" className={css.btnDanger} disabled={removingCollection} onClick={() => { void removeSelected() }}>
                  {removingCollection ? '正在移除…' : t('removeIndex')}
                </button>
              </div>
            </div>

            {selected.lastError && <div className={css.errorBanner}>{selected.lastError}</div>}
            {syncNotice && <div className={css.noticeBanner}>{syncNotice}</div>}

            {activeProgress && (
              <div className={css.progressBox}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>
                    {activeProgress.phase === 'scanning'
                      ? t('syncPhaseScanning')
                      : activeProgress.phase === 'embedding'
                        ? t('syncPhaseEmbedding', { processed: activeProgress.processed, total: activeProgress.total })
                        : t('syncPhaseIndexing', { processed: activeProgress.processed, total: activeProgress.total })}
                  </span>
                  <span>{activeProgress.currentFile ?? ''}</span>
                </div>
                <div className={css.progressTrack}>
                  <div
                    className={css.progressFill}
                    style={{ width: `${activeProgress.total > 0 ? Math.min(100, Math.round((activeProgress.processed / activeProgress.total) * 100)) : 20}%` }}
                  />
                </div>
              </div>
            )}

            {/* Detail Workspace Tabs */}
            <div className={css.kbTabs} role="tablist" aria-label="知识库功能视图">
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === 'qa'}
                className={`${css.kbTab} ${detailTab === 'qa' ? css.kbTabActive : ''}`}
                onClick={() => setDetailTab('qa')}
              >
                AI 问答与检索
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === 'wiki'}
                className={`${css.kbTab} ${detailTab === 'wiki' ? css.kbTabActive : ''}`}
                onClick={() => setDetailTab('wiki')}
              >
                知识总览（AI 规整）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === 'files'}
                className={`${css.kbTab} ${detailTab === 'files' ? css.kbTabActive : ''}`}
                onClick={() => setDetailTab('files')}
              >
                {t('filesHeading')}（{documents.length}）
              </button>
            </div>

            {/* Tab 1: AI RAG Q&A + Chunk Search */}
            {detailTab === 'qa' && (
            <section className={css.section}>
              <div className={css.sectionTitleRow}>
                <h3 className={css.sectionTitle}>
                  {queryMode === 'ask' ? '知识库 AI 问答（基于文档有据回答）' : t('searchHeading')}
                </h3>
                <div className={css.modePills} role="group" aria-label="检索模式">
                  <button
                    type="button"
                    className={`${css.modePill} ${queryMode === 'ask' ? css.modePillActive : ''}`}
                    onClick={() => setQueryMode('ask')}
                  >
                    AI 综合问答
                  </button>
                  <button
                    type="button"
                    className={`${css.modePill} ${queryMode === 'chunks' ? css.modePillActive : ''}`}
                    onClick={() => setQueryMode('chunks')}
                  >
                    原始切片检索
                  </button>
                </div>
              </div>
              <div className={css.searchBar}>
                <input
                  className={css.input}
                  value={searchQuery}
                  onChange={(e) => {
                    const next = e.target.value
                    setSearchQuery(next)
                    if (!next.trim()) {
                      setSearchHits(null)
                      setAiAnswer('')
                      setAiAnswerModel('')
                      setHighlightedHitId(null)
                      setExpandedHitIds({})
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runSearch()
                    else if (e.key === 'Escape' && (searchQuery || searchHits !== null || aiAnswer)) clearSearch()
                  }}
                  placeholder={queryMode === 'ask'
                    ? '向知识库提问，AI 将检索相关文档并整理带来源引用的结构化回答…'
                    : t('searchPlaceholder')}
                />
                <button type="button" className={css.btnPrimary} disabled={searching || !searchQuery.trim()} onClick={() => { void runSearch() }}>
                  {searching ? (queryMode === 'ask' ? '生成中…' : '检索中…') : (queryMode === 'ask' ? 'AI 提问' : t('searchAction'))}
                </button>
                {(searchQuery.length > 0 || searchHits !== null || aiAnswer.length > 0) && (
                  <button type="button" className={css.btnOutline} disabled={searching} onClick={clearSearch}>
                    {t('searchClear')}
                  </button>
                )}
              </div>

              {queryMode === 'ask' && (aiAnswer.length > 0 || (searching && searchHits !== null)) && (
                <div className={css.aiAnswerCard}>
                  <div className={css.aiAnswerHeader}>
                    <span className={css.aiBadge}>
                      ✦ AI 综合整理回答
                      {aiAnswerModel && aiAnswerModel !== 'none' && (
                        <span className={css.aiModelTag}>{aiAnswerModel}</span>
                      )}
                    </span>
                    {aiAnswer.length > 0 && !searching && (
                      <button
                        type="button"
                        className={css.btnOutline}
                        style={{ padding: '3px 10px', fontSize: 12 }}
                        onClick={() => {
                          const refs = (searchHits ?? []).map((h, i) => `[${i + 1}] ${h.relPath} (${h.location})`).join('\n')
                          const payload = `问题：${searchQuery}\n\n回答：\n${aiAnswer}${refs ? `\n\n引用来源：\n${refs}` : ''}`
                          void navigator.clipboard?.writeText(payload).then(() => {
                            setAiCopied(true)
                            setTimeout(() => setAiCopied(false), 2000)
                          })
                        }}
                      >
                        {aiCopied ? '已复制问答与引用 ✓' : '复制问答与引用'}
                      </button>
                    )}
                  </div>
                  <div className={css.aiAnswerBody}>
                    {aiAnswer || '正在阅读检索到的文档片段并整理结论…'}
                  </div>
                  {searchHits && searchHits.length > 0 && (
                    <div className={css.citationRow}>
                      {searchHits.map((hit, idx) => (
                        <button
                          key={hit.chunkId}
                          type="button"
                          className={css.citationChip}
                          onClick={() => {
                            setHighlightedHitId(hit.chunkId)
                            setExpandedHitIds(prev => ({ ...prev, [hit.chunkId]: true }))
                          }}
                        >
                          [{idx + 1}] {hit.relPath} · {hit.location}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {searchHits !== null && (
                searchHits.length === 0 ? (
                  <div style={{ color: 'var(--dsw-alias-label-secondary, #64748b)', fontSize: 13 }}>{t('searchEmpty')}</div>
                ) : (
                  <div className={css.hitList}>
                    {searchHits.map((hit, idx) => {
                      const expanded = Boolean(expandedHitIds[hit.chunkId])
                      const highlighted = highlightedHitId === hit.chunkId
                      return (
                        <div key={hit.chunkId} className={`${css.hitCard} ${highlighted ? css.hitCardHighlighted : ''}`}>
                          <div className={css.hitHeader}>
                            <span className={css.hitSource}>
                              [{idx + 1}] {hit.relPath} · {hit.location}
                            </span>
                            <span className={css.hitMeta}>
                              {hit.matchMode === 'reranked'
                                ? t('searchModeReranked')
                                : hit.matchMode === 'hybrid'
                                  ? t('searchModeHybrid')
                                  : t('searchModeLexical')} · {hit.score}
                            </span>
                          </div>
                          {hit.heading && hit.heading !== hit.relPath && (
                            <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #64748b)' }}>{hit.heading}</div>
                          )}
                          <p className={css.hitSnippet}>{expanded ? hit.content : hit.snippet}</p>
                          {hit.content.length > hit.snippet.length && (
                            <button
                              type="button"
                              className={css.expandBtn}
                              onClick={() => setExpandedHitIds(prev => ({ ...prev, [hit.chunkId]: !expanded }))}
                            >
                              {expanded ? t('collapseContent') : t('expandContent')}
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              )}
            </section>
            )}

            {/* Tab 2: Collection AI Wiki Overview */}
            {detailTab === 'wiki' && (
              <section className={css.section}>
                {digest ? (
                  <div className={css.wikiCard}>
                    <div className={css.aiAnswerHeader}>
                      <span className={css.aiBadge}>
                        ✦ 知识库智能总览与规整说明
                        <span className={css.aiModelTag}>{digest.model}</span>
                        <span className={css.aiModelTag}>覆盖 {digest.docCount} 篇文档 · 更新于 {formatTime(digest.updatedAt)}</span>
                      </span>
                      <button
                        type="button"
                        className={css.btnOutline}
                        disabled={digestBusy}
                        onClick={() => { void runOrganizeWiki(true) }}
                      >
                        {digestBusy ? 'AI 规整中…' : '重新 AI 规整'}
                      </button>
                    </div>
                    <div className={css.wikiBody}>{digest.overviewMarkdown}</div>
                  </div>
                ) : (
                  <div className={css.wikiEmpty}>
                    <h3 style={{ margin: 0, fontSize: 15 }}>尚未生成该知识库的 AI 规整总览</h3>
                    <p style={{ margin: 0, maxWidth: 460, fontSize: 13, color: 'var(--dsw-alias-label-secondary, #64748b)', lineHeight: 1.6 }}>
                      点击下方按钮后，大模型会通读该目录的索引文档，自动提炼知识库定位、主题导航地图、核心规范结论以及重复/冲突规整建议，并缓存在本地 SQLite 中（不会自动偷偷消耗 Token）。
                    </p>
                    <button
                      type="button"
                      className={css.btnPrimary}
                      disabled={digestBusy || documents.length === 0}
                      onClick={() => { void runOrganizeWiki(false) }}
                    >
                      {digestBusy ? '正在调用大模型规整知识库…' : '✦ 一键 AI 规整知识库'}
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* Tab 3: Indexed Files List + Document AI Knowledge Card */}
            {detailTab === 'files' && (
            <section className={css.section}>
              <div className={css.sectionTitleRow}>
                <h3 className={css.sectionTitle}>
                  {t('filesHeading')}（{documents.length}）<span style={{ fontWeight: 400, fontSize: 12, color: 'var(--dsw-alias-label-secondary, #64748b)' }}> · 点击任意文档查看 AI 摘要与切片</span>
                </h3>
                <input
                  className={css.input}
                  style={{ maxWidth: 240 }}
                  value={fileFilter}
                  onChange={(e) => setFileFilter(e.target.value)}
                  placeholder={t('filesFilterPlaceholder')}
                />
              </div>

              {selectedDocId && (
                <div className={css.docCard}>
                  {docLoading ? (
                    <div style={{ fontSize: 13, color: 'var(--dsw-alias-label-secondary, #64748b)' }}>正在加载文档详情…</div>
                  ) : docDetail ? (
                    <>
                      <div className={css.aiAnswerHeader}>
                        <div>
                          <strong style={{ fontSize: 14 }}>{docDetail.document.relPath}</strong>
                          <span style={{ marginLeft: 10, fontSize: 12, color: 'var(--dsw-alias-label-secondary, #64748b)' }}>
                            {formatSize(docDetail.document.sizeBytes)} · {docDetail.document.chunkCount} 个切片
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className={css.btnPrimary}
                            disabled={docSummarizing}
                            onClick={() => { void runSummarizeDoc(docDetail.document.id, Boolean(docDetail.summary)) }}
                          >
                            {docSummarizing
                              ? 'AI 整理中…'
                              : docDetail.summary ? '重新生成摘要' : '✦ AI 生成摘要与要点'}
                          </button>
                          <button
                            type="button"
                            className={css.btnDanger}
                            onClick={() => { void removeIndexedDoc(docDetail.document.id, docDetail.document.relPath) }}
                          >
                            移出索引
                          </button>
                          <button
                            type="button"
                            className={css.btnOutline}
                            onClick={() => { setSelectedDocId(null); setDocDetail(null) }}
                          >
                            收起
                          </button>
                        </div>
                      </div>
                      {docDetail.summary ? (
                        <>
                          <div style={{ fontSize: 13.5, lineHeight: 1.65 }}>{docDetail.summary.summary}</div>
                          {docDetail.summary.keyPoints.length > 0 && (
                            <ul className={css.keyPointList}>
                              {docDetail.summary.keyPoints.map((pt, idx) => <li key={idx}>{pt}</li>)}
                            </ul>
                          )}
                          {docDetail.summary.tags.length > 0 && (
                            <div className={css.docTagList}>
                              {docDetail.summary.tags.map(tag => <span key={tag} className={css.docTag}>#{tag}</span>)}
                              <span className={css.aiModelTag}>{docDetail.summary.model}</span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div style={{ fontSize: 12.5, color: 'var(--dsw-alias-label-secondary, #64748b)' }}>
                          该文档尚未生成 AI 摘要。点击右上角「AI 生成摘要与要点」可提炼文档概述、核心要点与标签（生成后本地缓存，文档未变更不再重复消耗 Token）。
                        </div>
                      )}
                      {docDetail.chunks.length > 0 && (
                        <details>
                          <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--dsw-alias-label-secondary, #475569)' }}>
                            查看文档切片原文（前 {docDetail.chunks.length} 段）
                          </summary>
                          <div className={css.hitList} style={{ marginTop: 8 }}>
                            {docDetail.chunks.map(chunk => (
                              <div key={chunk.chunkIndex} className={css.hitCard}>
                                <div className={css.hitHeader}>
                                  <span className={css.hitSource}>{chunk.location}{chunk.heading ? ` · ${chunk.heading}` : ''}</span>
                                </div>
                                <p className={css.hitSnippet} style={{ whiteSpace: 'pre-wrap' }}>{chunk.content.slice(0, 600)}</p>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                    </>
                  ) : null}
                </div>
              )}

              {filteredDocs.length === 0 ? (
                <div style={{ color: 'var(--dsw-alias-label-secondary, #64748b)', fontSize: 13 }}>{t('filesEmpty')}</div>
              ) : (
                <table className={css.fileTable}>
                  <thead>
                    <tr>
                      <th>文件</th>
                      <th>切片</th>
                      <th>大小</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDocs.slice(0, 200).map((doc) => (
                      <tr
                        key={doc.id}
                        className={`${css.docRowClickable} ${selectedDocId === doc.id ? css.docRowActive : ''}`}
                        onClick={() => { if (doc.status === 'ok') void openDocumentCard(doc.id) }}
                      >
                        <td style={{ wordBreak: 'break-all' }}>{doc.relPath}</td>
                        <td>{doc.chunkCount}</td>
                        <td>{formatSize(doc.sizeBytes)}</td>
                        <td>
                          {doc.status === 'ok' ? (
                            <span className={css.statusOk}>{t('statusOk')}</span>
                          ) : doc.status === 'skipped' ? (
                            <span className={css.statusSkipped}>{t('statusSkipped')}{doc.errorMessage ? `（${doc.errorMessage}）` : ''}</span>
                          ) : (
                            <span className={css.statusError}>{t('statusError')}{doc.errorMessage ? `：${doc.errorMessage}` : ''}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            )}
          </>
        )}
      </main>

      {/* Mount Directory Modal */}
      {showAddModal && (
        <div className={css.modalBackdrop} onClick={() => { if (!addBusy) setShowAddModal(false) }}>
          <div className={css.modalCard} onClick={(e) => e.stopPropagation()}>
            <h3 className={css.modalTitle}>{t('modalAddTitle')}</h3>
            {addError && <div className={css.errorBanner}>{addError}</div>}

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('fieldPath')}</label>
              <div className={css.inputRow}>
                <input
                  className={css.input}
                  value={addPath}
                  onChange={(e) => setAddPath(e.target.value)}
                  placeholder={t('fieldPathPlaceholder')}
                />
                {hasDesktopPicker && (
                  <button type="button" className={css.btnOutline} onClick={() => { void pickDirectory('root') }}>
                    {t('pickFolder')}
                  </button>
                )}
              </div>
            </div>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('fieldName')}</label>
              <input
                className={css.input}
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder={t('fieldNamePlaceholder')}
              />
            </div>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('fieldScope')}</label>
              <select className={css.select} value={addScope} onChange={(e) => setAddScope(e.target.value as KbScope)}>
                <option value="global">{t('scopeGlobalDesc')}</option>
                <option value="project">{t('scopeProjectDesc')}</option>
              </select>
            </div>

            {addScope === 'project' && (
              <div className={css.field}>
                <label className={css.fieldLabel}>{t('fieldProjectPath')}</label>
                <div className={css.inputRow}>
                  <input
                    className={css.input}
                    value={addProjectPath}
                    onChange={(e) => setAddProjectPath(e.target.value)}
                    placeholder={addPath || t('fieldPathPlaceholder')}
                  />
                  {hasDesktopPicker && (
                    <button type="button" className={css.btnOutline} onClick={() => { void pickDirectory('project') }}>
                      {t('pickFolder')}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('fieldDesc')}</label>
              <input
                className={css.input}
                value={addDesc}
                onChange={(e) => setAddDesc(e.target.value)}
                placeholder={t('fieldDescPlaceholder')}
              />
            </div>

            <label className={css.toggleLabel}>
              <input type="checkbox" checked={addAutoWatch} onChange={(e) => setAddAutoWatch(e.target.checked)} />
              <span>{t('fieldAutoWatch')}</span>
            </label>

            <div className={css.modalFooter}>
              <button type="button" className={css.btnOutline} disabled={addBusy} onClick={() => setShowAddModal(false)}>
                {t('cancel')}
              </button>
              <button type="button" className={css.btnPrimary} disabled={addBusy} onClick={() => { void submitAdd() }}>
                {addBusy ? t('syncing') : t('confirmAdd')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional Embedding Config Modal */}
      {showEmbedModal && (
        <div className={css.modalBackdrop} onClick={() => { if (!embedSaving) setShowEmbedModal(false) }}>
          <div className={css.modalCard} onClick={(e) => e.stopPropagation()}>
            <h3 className={css.modalTitle}>{t('modalEmbedTitle')}</h3>
            <div className={css.field}>
              <label className={css.fieldLabel}>AI 问答与知识规整模型（用于知识库提问、文档摘要与整库规整）</label>
              <select
                className={css.select}
                value={kbLlmSelected}
                onChange={(e) => setKbLlmSelected(e.target.value)}
              >
                <option value="">
                  跟随念起主默认模型{kbLlmDefault ? `（${kbLlmDefault.provider} / ${kbLlmDefault.model}）` : ''}
                </option>
                {kbLlmOptions.map(opt => (
                  <option key={`${opt.provider}::${opt.model}`} value={`${opt.provider}::${opt.model}`}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <hr style={{ border: 0, borderTop: '1px solid var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.09))', margin: '2px 0' }} />
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--dsw-alias-label-secondary, #64748b)', lineHeight: 1.6 }}>
              {t('embedHelp')}
            </p>

            <label className={css.toggleLabel}>
              <input type="checkbox" checked={embedEnabled} onChange={(e) => setEmbedEnabled(e.target.checked)} />
              <strong>{t('embedEnable')}</strong>
            </label>

            <div className={css.presetRow}>
              <button
                type="button"
                className={css.btnOutline}
                onClick={() => {
                  setEmbedEnabled(true)
                  setEmbedBaseUrl('http://127.0.0.1:11434/v1')
                  setEmbedModel('bge-m3')
                }}
              >
                {t('presetOllama')}
              </button>
              <button
                type="button"
                className={css.btnOutline}
                onClick={() => {
                  setEmbedEnabled(true)
                  setEmbedBaseUrl('https://api.siliconflow.cn/v1')
                  setEmbedModel('BAAI/bge-m3')
                }}
              >
                {t('presetOpenAi')}
              </button>
            </div>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('fieldBaseUrl')}</label>
              <input className={css.input} value={embedBaseUrl} onChange={(e) => setEmbedBaseUrl(e.target.value)} />
            </div>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('fieldModel')}</label>
              <input className={css.input} value={embedModel} onChange={(e) => setEmbedModel(e.target.value)} />
            </div>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('fieldApiKey')}</label>
              <input
                className={css.input}
                type="password"
                value={embedApiKey}
                onChange={(e) => setEmbedApiKey(e.target.value)}
                placeholder={state?.embedding.hasApiKey ? t('fieldApiKeySaved', { preview: state.embedding.apiKeyPreview }) : ''}
              />
            </div>

            {embedMessage && (
              <div className={embedMessage.ok ? css.noticeBanner : css.errorBanner}>{embedMessage.text}</div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className={css.btnOutline} disabled={embedTesting || !embedBaseUrl.trim() || !embedModel.trim()} onClick={() => { void runTestEmbed() }}>
                {embedTesting ? t('testing') : t('testConnection')}
              </button>
            </div>

            <hr style={{ border: 0, borderTop: '1px solid var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.09))', margin: '2px 0' }} />

            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{t('rerankSectionTitle')}</div>

            <label className={css.toggleLabel}>
              <input type="checkbox" checked={rerankEnabled} onChange={(e) => setRerankEnabled(e.target.checked)} />
              <strong>{t('rerankEnable')}</strong>
            </label>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('rerankBaseUrlLabel')}</label>
              <input
                className={css.input}
                value={rerankBaseUrl}
                onChange={(e) => setRerankBaseUrl(e.target.value)}
                placeholder={embedBaseUrl || 'http://127.0.0.1:8000/v1'}
              />
            </div>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('rerankModelLabel')}</label>
              <input
                className={css.input}
                value={rerankModel}
                onChange={(e) => setRerankModel(e.target.value)}
                placeholder={t('rerankModelPlaceholder')}
              />
            </div>

            <div className={css.field}>
              <label className={css.fieldLabel}>{t('rerankApiKeyLabel')}</label>
              <input
                className={css.input}
                type="password"
                value={rerankApiKey}
                onChange={(e) => setRerankApiKey(e.target.value)}
                placeholder={state?.rerank?.hasApiKey ? t('fieldApiKeySaved', { preview: state.rerank.apiKeyPreview }) : ''}
              />
            </div>

            {rerankMessage && (
              <div className={rerankMessage.ok ? css.noticeBanner : css.errorBanner}>{rerankMessage.text}</div>
            )}

            <div className={css.modalFooter}>
              <button type="button" className={css.btnOutline} disabled={rerankTesting || !(rerankBaseUrl.trim() || embedBaseUrl.trim()) || !rerankModel.trim()} onClick={() => { void runTestRerank() }}>
                {rerankTesting ? t('testing') : t('testRerank')}
              </button>
              <button type="button" className={css.btnOutline} disabled={embedSaving} onClick={() => setShowEmbedModal(false)}>
                {t('cancel')}
              </button>
              <button type="button" className={css.btnPrimary} disabled={embedSaving} onClick={() => { void saveEmbed() }}>
                {embedSaving ? t('saving') : t('save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
