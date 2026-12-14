/**
 * The memory center catalog source: first-subscriber reads, epoch retirement,
 * mutation readback, typed save rejections, deletion single-flight, and the
 * connection-reset invalidation.
 */
import { describe, expect, it, vi } from 'vitest'
import type { MemoryCandidate, MemoryListRequest, MemoryListResult, MemorySaveRequest, MemoryView } from '@deepseek-ai/dsh-nq-memory/types'
import type { MemoryExportResult, MemoryImportResult } from '@deepseek-ai/dsh-nq-memory'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { createMemorySource, type MemoryDependencies } from '../src/client/memory-source.ts'

const record: MemoryView = {
  id: 'm-1', layer: 'long', scope: 'owner', ownerId: 'local', sessionId: 's-1',
  sourceChannel: 'web', title: '偏好', content: '回答用中文', tags: [], importance: 3,
  createdAt: 1, updatedAt: 2, accessedAt: 3, expiresAt: null, status: 'active',
}
const candidate: MemoryCandidate = {
  id: 'c-1', ownerId: 'local', channel: 'web', sessionId: 's-1', sourceRevision: 2, sourceSeq: 9,
  extractedAt: 10, extractor: 'test-model', title: '偏好', content: '回答用中文', tags: ['语言'], confidence: 0.9,
  status: 'pending',
}

const okList = (records: readonly MemoryView[] = [record]): RemoteResult<MemoryListResult> =>
  ({ ok: true, value: { records } })

const okExport: RemoteResult<MemoryExportResult> = {
  ok: true,
  value: { format: 'nq-memory-export', version: 1, exportedAt: 9, ownerId: 'local', records: [record] },
}

const okImport: RemoteResult<MemoryImportResult> = {
  ok: true,
  value: {
    ok: true, imported: 1, duplicates: 0, rejected: 0,
    outcomes: [{ index: 0, status: 'imported', id: 'm-1' }],
  },
}

function deps(over: Partial<MemoryDependencies> = {}): MemoryDependencies {
  return {
    list: () => Promise.resolve(okList()),
    candidates: () => Promise.resolve({ ok: true, value: [candidate] }),
    projects: () => Promise.resolve({ ok: true, value: { projects: [] } }),
    save: () => Promise.resolve({ ok: true, value: { ok: true, record } }),
    verifyRecall: () => Promise.resolve({ ok: true, value: { ok: true, paused: false, records: [], text: '' } }),
    setProjectPaused: () => Promise.resolve({ ok: true, value: { updated: true } }),
    forget: () => Promise.resolve({ ok: true, value: { removed: true } }),
    export: () => Promise.resolve(okExport),
    import: () => Promise.resolve(okImport),
    subscribeReset: () => () => {},
    ...over,
  }
}

/** Subscribe, settle the first read, and hand back the teardown. */
async function opened(source: ReturnType<typeof createMemorySource>) {
  const listener = vi.fn()
  const dispose = source.hooks.catalog.subscribe(listener)
  for (let tick = 0; tick < 6; tick++) await Promise.resolve()
  return { listener, dispose }
}

describe('createMemorySource', () => {
  it('reads on the first subscriber and publishes the ranked records', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const source = createMemorySource(deps({ list }))
    expect(source.hooks.catalog.getSnapshot().status).toBe('loading')
    const { dispose } = await opened(source)
    expect(list).toHaveBeenCalledTimes(1)
    const snapshot = source.hooks.catalog.getSnapshot()
    expect(snapshot.status).toBe('ready')
    expect(snapshot.settled).toBe(true)
    expect(snapshot.records).toEqual([record])
    dispose()
  })

  it('publishes review candidates and refreshes after an explicit decision', async () => {
    const decideCandidate = vi.fn(() => Promise.resolve({ ok: true as const, value: { decided: true } }))
    const candidates = vi.fn(() => Promise.resolve({ ok: true as const, value: [candidate] }))
    const source = createMemorySource(deps({ candidates, decideCandidate }))
    const { dispose } = await opened(source)
    expect(source.hooks.catalog.getSnapshot().candidates).toEqual([candidate])
    await expect(source.onDecideCandidate({ id: candidate.id, decision: 'confirm' })).resolves.toBe(true)
    expect(decideCandidate).toHaveBeenCalledWith({ id: candidate.id, decision: 'confirm' })
    expect(candidates).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('shows when the automation owner is unavailable and refreshes pause state after changing it', async () => {
    const automationStatus = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, value: { available: false, enabled: true, paused: true, usedToday: 0, dailyBudget: 12000 } })
      .mockResolvedValueOnce({ ok: true as const, value: { available: true, enabled: true, paused: true, usedToday: 300, dailyBudget: 12000 } })
    const setAutomationPaused = vi.fn(() => Promise.resolve({ ok: true as const, value: { updated: true } }))
    const source = createMemorySource(deps({ automationStatus, setAutomationPaused }))
    const { dispose } = await opened(source)
    expect(source.hooks.catalog.getSnapshot().automation?.available).toBe(false)
    await expect(source.onSetAutomationPaused(true)).resolves.toBe(true)
    expect(setAutomationPaused).toHaveBeenCalledWith({ paused: true })
    expect(source.hooks.catalog.getSnapshot().automation).toMatchObject({ available: true, paused: true, usedToday: 300 })
    dispose()
  })

  it('keeps ordinary catalog reads available when an older Host has no candidate endpoint', async () => {
    const source = createMemorySource(deps({ candidates: undefined }))
    const { dispose } = await opened(source)
    expect(source.hooks.catalog.getSnapshot()).toMatchObject({ status: 'ready', records: [record] })
    dispose()
  })

  it('keeps the last records and reports an error when a refresh fails, then recovers on retry', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce(okList())
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Unavailable', {}) })
      .mockResolvedValueOnce(okList([]))
    const source = createMemorySource(deps({ list }))
    const { dispose } = await opened(source)
    await source.onRetry()
    const failed = source.hooks.catalog.getSnapshot()
    expect(failed.status).toBe('error')
    expect(failed.records).toEqual([record])
    await source.onRetry()
    expect(source.hooks.catalog.getSnapshot().status).toBe('ready')
    expect(source.hooks.catalog.getSnapshot().records).toEqual([])
    dispose()
  })

  it('treats a transport rejection like a Remote failure', async () => {
    const list = vi.fn().mockRejectedValue(new Error('Disconnected'))
    const source = createMemorySource(deps({ list }))
    const { dispose } = await opened(source)
    expect(source.hooks.catalog.getSnapshot().status).toBe('error')
    dispose()
  })

  it('returns the stored record and reads the catalog back after a save', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const save = vi.fn((_request: MemorySaveRequest) => Promise.resolve({ ok: true as const, value: { ok: true as const, record } }))
    const source = createMemorySource(deps({ list, save }))
    const { dispose } = await opened(source)
    const request: MemorySaveRequest = { layer: 'long', title: '偏好', content: '回答用中文', recallScope: 'manual' }
    await expect(source.onSave(request)).resolves.toEqual({ saved: record })
    expect(save).toHaveBeenCalledWith(request)
    expect(list).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('maps typed save rejections without a readback and contains transport failures', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const save = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'sensitive-content' } })
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'owner-mismatch' } })
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'invalid-input' } })
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createMemorySource(deps({ list, save }))
    const { dispose } = await opened(source)
    const request: MemorySaveRequest = { layer: 'long', title: 't', content: 'c', recallScope: 'manual' }
    await expect(source.onSave(request)).resolves.toEqual({ failed: 'sensitive-content' })
    await expect(source.onSave(request)).resolves.toEqual({ failed: 'owner-mismatch' })
    await expect(source.onSave(request)).resolves.toEqual({ failed: 'invalid-input' })
    await expect(source.onSave(request)).resolves.toEqual({ failed: 'transport' })
    expect(list).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('single-flights a deletion, refreshes after the acknowledged removal, and keeps rows on failure', async () => {
    let resolveForget: ((value: RemoteResult<{ removed: boolean }>) => void) | undefined
    const forget = vi.fn(() => new Promise<RemoteResult<{ removed: boolean }>>((resolve) => { resolveForget = resolve }))
    const list = vi.fn(() => Promise.resolve(okList()))
    const source = createMemorySource(deps({ list, forget }))
    const { dispose } = await opened(source)
    const first = source.onDelete('m-1')
    expect(source.hooks.catalog.getSnapshot().deleting).toEqual(['m-1'])
    await expect(source.onDelete('m-1')).resolves.toBe('pending')
    resolveForget!({ ok: true, value: { removed: true } })
    await expect(first).resolves.toBe('deleted')
    expect(source.hooks.catalog.getSnapshot().deleting).toEqual([])
    expect(list).toHaveBeenCalledTimes(2)

    const failing = createMemorySource(deps({ forget: () => Promise.resolve({ ok: true, value: { removed: false } }) }))
    const second = await opened(failing)
    await expect(failing.onDelete('m-1')).resolves.toBe('failed')
    expect(failing.hooks.catalog.getSnapshot().records).toEqual([record])
    second.dispose()
    dispose()
  })

  it('retires outstanding reads when the last subscriber leaves', async () => {
    let resolveList: ((value: RemoteResult<MemoryListResult>) => void) | undefined
    const list = vi.fn(() => new Promise<RemoteResult<MemoryListResult>>((resolve) => { resolveList = resolve }))
    const source = createMemorySource(deps({ list }))
    const listener = vi.fn()
    const dispose = source.hooks.catalog.subscribe(listener)
    dispose()
    resolveList!(okList())
    for (let tick = 0; tick < 6; tick++) await Promise.resolve()
    expect(source.hooks.catalog.getSnapshot().records).toEqual([])
    expect(source.hooks.catalog.getSnapshot().settled).toBe(false)
  })

  it('exports the backup envelope without changing the catalog', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const exportAll = vi.fn(() => Promise.resolve(okExport))
    const source = createMemorySource(deps({ list, export: exportAll }))
    const { dispose } = await opened(source)
    await expect(source.onExport()).resolves.toEqual({ exported: okExport.value })
    expect(exportAll).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('contains export failures as transport without a file', async () => {
    const exportAll = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Unavailable', {}) })
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createMemorySource(deps({ export: exportAll }))
    const { dispose } = await opened(source)
    await expect(source.onExport()).resolves.toEqual({ failed: 'transport' })
    await expect(source.onExport()).resolves.toEqual({ failed: 'transport' })
    dispose()
  })

  it('imports records, reads the catalog back, and returns the counts', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const importRecords = vi.fn((_request: { records: readonly MemoryView[] }) => Promise.resolve(okImport))
    const source = createMemorySource(deps({ list, import: importRecords }))
    const { dispose } = await opened(source)
    await expect(source.onImport([record])).resolves.toEqual({ imported: 1, duplicates: 0, rejected: 0 })
    expect(importRecords).toHaveBeenCalledWith({ records: [record] })
    expect(list).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('maps typed import rejections without a readback and contains transport failures', async () => {
    const list = vi.fn(() => Promise.resolve(okList()))
    const importRecords = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'invalid-input' } })
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Unavailable', {}) })
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createMemorySource(deps({ list, import: importRecords }))
    const { dispose } = await opened(source)
    await expect(source.onImport([record])).resolves.toEqual({ failed: 'invalid-input' })
    await expect(source.onImport([record])).resolves.toEqual({ failed: 'transport' })
    await expect(source.onImport([record])).resolves.toEqual({ failed: 'transport' })
    expect(list).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('keeps the latest filters when an earlier search resolves last', async () => {
    let finishOld: ((value: RemoteResult<MemoryListResult>) => void) | undefined
    const list = vi.fn((request: MemoryListRequest) => request.query === 'old'
      ? new Promise<RemoteResult<MemoryListResult>>((resolve) => { finishOld = resolve })
      : Promise.resolve(okList(request.query === 'new' ? [record] : [])))
    const source = createMemorySource(deps({ list }))
    const { dispose } = await opened(source)
    const old = source.onQuery({ query: 'old' })
    await source.onQuery({ query: 'new', includeArchived: true, offset: 50 })
    finishOld!(okList([]))
    await old
    expect(source.hooks.catalog.getSnapshot()).toMatchObject({ records: [record], offset: 50, status: 'ready' })
    dispose()
  })

  it('keeps settled records and metadata mounted while a filter query is loading (no flash)', async () => {
    let resolveNext: ((value: RemoteResult<MemoryListResult>) => void) | undefined
    const list = vi.fn()
      .mockResolvedValueOnce(okList([record]))
      .mockImplementationOnce(() => new Promise<RemoteResult<MemoryListResult>>((resolve) => { resolveNext = resolve }))
    const automationStatus = vi.fn(() => Promise.resolve({
      ok: true as const,
      value: {
        available: true,
        enabled: true,
        paused: false,
        autoConsolidate: true,
        usedToday: 0,
        dailyBudget: 120_000,
      },
    }))
    const source = createMemorySource(deps({ list, automationStatus }))
    const { dispose } = await opened(source)

    const inflight = source.onQuery({ includeArchived: true })
    const duringLoad = source.hooks.catalog.getSnapshot()
    expect(duringLoad.status).toBe('loading')
    expect(duringLoad.settled).toBe(true)
    expect(duringLoad.records).toEqual([record])
    expect(duringLoad.automation?.autoConsolidate).toBe(true)

    resolveNext!(okList([record]))
    await inflight
    expect(source.hooks.catalog.getSnapshot().status).toBe('ready')
    dispose()
  })

  it('reloads the catalog when the connection resets', async () => {
    let reset: (() => void) | undefined
    const list = vi.fn(() => Promise.resolve(okList()))
    const source = createMemorySource(deps({
      list,
      subscribeReset: (listener) => { reset = listener; return () => { reset = undefined } },
    }))
    const { dispose } = await opened(source)
    expect(list).toHaveBeenCalledTimes(1)
    reset!()
    for (let tick = 0; tick < 6; tick++) await Promise.resolve()
    expect(list).toHaveBeenCalledTimes(2)
    dispose()
    expect(reset).toBeUndefined()
  })

  it('publishes the assignable projects beside the records and keeps them when a project read fails', async () => {
    const project = { projectKey: 'a'.repeat(64), path: '/tmp/project-a', title: 'project-a' }
    const projects = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { projects: [project] } })
      .mockRejectedValueOnce(new Error('Disconnected'))
    const source = createMemorySource(deps({ projects }))
    const { dispose } = await opened(source)
    expect(source.hooks.catalog.getSnapshot().projects).toEqual([project])
    await source.onRetry()
    const snapshot = source.hooks.catalog.getSnapshot()
    expect(snapshot.status).toBe('ready')
    expect(snapshot.projects).toEqual([project])
    dispose()
  })

  it('returns the fresh-session preview and contains verification failures as transport', async () => {
    const preview = { ok: true as const, paused: false, records: [{ id: 'm-1', title: '偏好' }], text: '## Durable memory' }
    const verifyRecall = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: preview })
      .mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'invalid-input' } })
      .mockRejectedValueOnce(new Error('Disconnected'))
    const list = vi.fn(() => Promise.resolve(okList()))
    const source = createMemorySource(deps({ list, verifyRecall }))
    const { dispose } = await opened(source)
    await expect(source.onVerifyRecall({ query: '偏好' })).resolves.toEqual(preview)
    expect(verifyRecall).toHaveBeenCalledWith({ query: '偏好' })
    await expect(source.onVerifyRecall({ projectKey: 'bad' })).resolves.toEqual({ ok: false, code: 'invalid-input' })
    await expect(source.onVerifyRecall({})).resolves.toEqual({ failed: 'transport' })
    expect(list).toHaveBeenCalledTimes(1)
    dispose()
  })
})
