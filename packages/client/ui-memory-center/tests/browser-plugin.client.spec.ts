/**
 * ui-memory-center browser half on a real cordis Context with fake Remote and
 * access faces: the panel and sidebar entry mount together only while the
 * Peer may read nqMemory/list, the inject face routes list/save/forget through
 * the nqMemory Remote, and the node half stays inert.
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { StaticRemoteAccess, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyLocale, inject as localeInject } from '@deepseek-ai/dsh-client-locale/client'
import type { MemoryListResult, MemoryProjectListResult, MemoryRecallVerifyResult, MemorySaveRequest, MemoryView } from '@deepseek-ai/dsh-nq-memory/types'
import type { MemoryExportResult, MemoryImportRequest, MemoryImportResult } from '@deepseek-ai/dsh-nq-memory'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { TypertClientRemote, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { apply, inject } from '../src/client/index.ts'
import { apply as applyNode } from '../src/index.ts'
import type { MemoryCenterInjected } from '../src/client/memory-source.ts'
import { zh } from '../src/client/locales.ts'

const Empty = () => null

/** One durable record the stub Remote lists. */
const record: MemoryView = {
  id: 'm-1', layer: 'long', scope: 'owner', ownerId: 'local', sessionId: 'memory-center',
  sourceChannel: 'web', title: '偏好', content: '回答用中文', tags: ['偏好'], importance: 4,
  createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, accessedAt: 1_700_000_000_000,
  expiresAt: null, status: 'active',
}

/** The nqMemory Remote methods the cases stub. */
interface RemoteStubInput {
  list?: () => Promise<RemoteResult<MemoryListResult>>
  projects?: () => Promise<RemoteResult<MemoryProjectListResult>>
  verifyRecall?: () => Promise<RemoteResult<MemoryRecallVerifyResult>>
  save?: (request: MemorySaveRequest) => Promise<RemoteResult<{ ok: true; record: MemoryView }>>
  forget?: (request: { id: string }) => Promise<RemoteResult<{ removed: boolean }>>
  export?: () => Promise<RemoteResult<MemoryExportResult>>
  import?: (request: MemoryImportRequest) => Promise<RemoteResult<MemoryImportResult>>
}

/** One backup envelope the stub Remote exports. */
const envelope: MemoryExportResult = {
  format: 'nq-memory-export', version: 1, exportedAt: 1_700_000_000_000, ownerId: 'local', records: [record],
}

/** One successful import result the stub Remote returns. */
const imported: MemoryImportResult = {
  ok: true, imported: 1, duplicates: 0, rejected: 0,
  outcomes: [{ index: 0, status: 'imported', id: 'm-1' }],
}

// A Service preserves the associated namespace lookup used by the real Gateway.
class RemoteStub extends Service {
  constructor(ctx: Context, mount?: TypertClientRemote['$mount']) {
    super(ctx, 'remote')
    if (mount !== undefined) Object.assign(this, { $mount: mount })
  }
}

async function baseContext(
  remote: RemoteStubInput,
  allows: (action: string) => boolean = () => true,
  mount?: TypertClientRemote['$mount'],
): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  new StaticRemoteAccess(ctx, allows)
  new RemoteStub(ctx, mount)
  await ctx.plugin({ apply(provider: Context) {
    provider.provide('remote.nqMemory', {
      list: remote.list ?? (() => Promise.resolve({ ok: true, value: { records: [record] } })),
      projects: remote.projects ?? (() => Promise.resolve({ ok: true, value: { projects: [] } })),
      verifyRecall: remote.verifyRecall ?? (() => Promise.resolve({ ok: true, value: { ok: true, paused: false, records: [], text: '' } })),
      save: remote.save ?? (() => Promise.resolve({ ok: true, value: { ok: true, record } })),
      forget: remote.forget ?? (() => Promise.resolve({ ok: true, value: { removed: true } })),
      export: remote.export ?? (() => Promise.resolve({ ok: true, value: envelope })),
      import: remote.import ?? (() => Promise.resolve({ ok: true, value: imported })),
    } as never)
  } }).await()
  ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  ctx.provide('uiWorkspace', { openSession: vi.fn() } as never)
  await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
  ctx.slots.register({
    name: 'root',
    children: {
      main: { kind: 'keyed', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
      'conversation.chat.assistant-actions': { kind: 'list', scope: 'session' },
      'conversation.input.overlay': { kind: 'list', scope: 'session' },
    },
  } as never, Empty)
  return ctx
}

function injectedFace(entry: StoredEntry): MemoryCenterInjected {
  const face = entry.inject?.()
  if (face === undefined) throw new Error('slot entry injected no face')
  return face as unknown as MemoryCenterInjected
}

/** Face the chat action row registers: open the save dialog on one message text. */
interface SaveActionInjected {
  readonly open: (text: string) => void
}

/** Face the composer overlay registers: the per-session save draft behind the dialog. */
interface SaveDialogInjected {
  readonly hooks: { readonly dialog: { getSnapshot: () => { open: boolean; content: string } } }
}

describe('ui-memory-center browser half', () => {
  it('declares only the services used by registration', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.nqMemory', 'remoteAccess', 'uiWorkspace'])
  })

  it('keeps the node half inert', () => {
    expect(() => { applyNode() }).not.toThrow()
  })

  it('mounts the panel and the sidebar entry together while list access is allowed', async () => {
    const ctx = await baseContext({})
    try {
      ctx.locale.setLocale('zh')
      await ctx.plugin({ inject: [...inject], apply }).await()
      const main = ctx.slots.entries('main')
      expect(main).toHaveLength(1)
      expect(main[0]!.options.key).toBe('memory')
      const rail = ctx.slots.entries('sidebar.panellist')
      expect(rail).toHaveLength(1)
      expect(rail[0]!.options.id).toBe('memory')
      expect(rail[0]!.options.order).toBe(15)
      expect(ctx.locale.bind('memory.center')('panel')).toBe(zh.panel)
    } finally { await ctx.fiber.dispose() }
  })

  it('mounts nothing when the Peer may not read the memory catalog', async () => {
    const ctx = await baseContext({}, action => action !== 'nqMemory/list')
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      expect(ctx.slots.entries('main')).toEqual([])
      expect(ctx.slots.entries('sidebar.panellist')).toEqual([])
    } finally { await ctx.fiber.dispose() }
  })

  it('routes the inject face through the nqMemory Remote and refreshes after writes', async () => {
    const list = vi.fn(() => Promise.resolve({ ok: true as const, value: { records: [record] } }))
    const save = vi.fn((_request: MemorySaveRequest) => Promise.resolve({ ok: true as const, value: { ok: true as const, record } }))
    const forget = vi.fn((_request: { id: string }) => Promise.resolve({ ok: true as const, value: { removed: true } }))
    const ctx = await baseContext({ list, save, forget })
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      const face = injectedFace(ctx.slots.entries('main')[0]!)
      const dispose = face.hooks.catalog.subscribe(vi.fn())
      await face.onRetry()
      expect(list).toHaveBeenCalledTimes(2)
      expect(face.hooks.catalog.getSnapshot().records).toEqual([record])

      const saved = await face.onSave({ layer: 'long', title: '偏好', content: '回答用中文', recallScope: 'manual' })
      expect(saved).toEqual({ saved: record })
      expect(save).toHaveBeenCalledTimes(1)
      expect(list).toHaveBeenCalledTimes(3)

      await expect(face.onDelete('m-1')).resolves.toBe('deleted')
      expect(forget).toHaveBeenCalledWith({ id: 'm-1' })
      expect(list).toHaveBeenCalledTimes(4)
      dispose()
    } finally { await ctx.fiber.dispose() }
  })

  it('routes export and import through the nqMemory Remote and refreshes after an import', async () => {
    const list = vi.fn(() => Promise.resolve({ ok: true as const, value: { records: [record] } }))
    const exportAll = vi.fn(() => Promise.resolve({ ok: true as const, value: envelope }))
    const importRecords = vi.fn((_request: MemoryImportRequest) => Promise.resolve({ ok: true as const, value: imported }))
    const ctx = await baseContext({ list, export: exportAll, import: importRecords })
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      const face = injectedFace(ctx.slots.entries('main')[0]!)
      const dispose = face.hooks.catalog.subscribe(vi.fn())
      await face.onRetry()
      await expect(face.onExport()).resolves.toEqual({ exported: envelope })
      expect(exportAll).toHaveBeenCalledTimes(1)
      await expect(face.onImport([record])).resolves.toEqual({ imported: 1, duplicates: 0, rejected: 0 })
      expect(importRecords).toHaveBeenCalledWith({ records: [record] })
      expect(list).toHaveBeenCalledTimes(3)
      dispose()
    } finally { await ctx.fiber.dispose() }
  })

  it('mounts the transfer descriptors the live namespace lacks and unmounts them on disposal', async () => {
    const disposeMount = vi.fn(() => Promise.resolve())
    const mount = vi.fn((_contribution: TypertRemoteContribution) => Promise.resolve(disposeMount))
    const ctx = new Context()
    await ctx.plugin(SlotRegistry).await()
    new StaticRemoteAccess(ctx, () => true)
    new RemoteStub(ctx, mount)
    await ctx.plugin({ apply(provider: Context) {
      // The generated artifact's methods are present; export/import are not.
      provider.provide('remote.nqMemory', {
        list: () => Promise.resolve({ ok: true, value: { records: [record] } }),
        save: () => Promise.resolve({ ok: true, value: { ok: true, record } }),
        forget: () => Promise.resolve({ ok: true, value: { removed: true } }),
      } as never)
    } }).await()
    ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  ctx.provide('uiWorkspace', { openSession: vi.fn() } as never)
    await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
    ctx.slots.register({
      name: 'root',
      children: {
        main: { kind: 'keyed', scope: 'root' },
        'sidebar.panellist': { kind: 'list', scope: 'root' },
      },
    } as never, Empty)
    await ctx.plugin({ inject: [...inject], apply }).await()
    await vi.waitFor(() => { expect(mount).toHaveBeenCalledTimes(1) })
    const contribution = mount.mock.calls[0]![0]
    expect(contribution.package).toBe('@deepseek-ai/dsh-client-ui-memory-center')
    expect(contribution.descriptors.map(descriptor => `${descriptor.namespace}/${descriptor.method}`))
      .toEqual(['nqMemory/export', 'nqMemory/import', 'nqMemory/setAutomationModel', 'nqMemory/setLifecyclePolicy', 'nqMemory/projectSummary', 'nqMemory/consolidateNow', 'nqMemory/restore', 'nqMemory/emptyTrash'])
    await ctx.fiber.dispose()
    expect(disposeMount).toHaveBeenCalledTimes(1)
  })

  it('retires the catalog subscription when the plugin disposes', async () => {
    const list = vi.fn(() => Promise.resolve({ ok: true as const, value: { records: [record] } }))
    const ctx = await baseContext({ list })
    await ctx.plugin({ inject: [...inject], apply }).await()
    const face = injectedFace(ctx.slots.entries('main')[0]!)
    const dispose = face.hooks.catalog.subscribe(vi.fn())
    await face.onRetry()
    const reads = list.mock.calls.length
    await ctx.fiber.dispose()
    // The late unsubscribe after disposal must not throw or read again.
    dispose()
    await Promise.resolve()
    expect(list.mock.calls.length).toBe(reads)
  })

  it('mounts the save-as-memory chat entries beside the panel and withdraws them with the fiber', async () => {
    const ctx = await baseContext({})
    const fiber = await ctx.plugin({ inject: [...inject], apply }).await()
    expect(ctx.slots.entries('conversation.chat.assistant-actions').map(entry => entry.options.id)).toEqual(['save-memory'])
    expect(ctx.slots.entries('conversation.input.overlay').map(entry => entry.options.id)).toEqual(['save-memory-dialog'])
    const actions = ctx.slots.entries('conversation.chat.assistant-actions')[0]!
    // Stored entries erase positional injectors; this registration owns the
    // session-bound save action face.
    const actionFace = actions.inject as NonNullable<typeof actions.inject> & ((sessionId: SessionId) => SaveActionInjected)
    actionFace(SessionId('s1')).open('回答正文')
    const dialog = ctx.slots.entries('conversation.input.overlay')[0]!
    const dialogFace = (dialog.inject as NonNullable<typeof dialog.inject>
      & ((sessionId: SessionId) => SaveDialogInjected))(SessionId('s1'))
    expect(dialogFace.hooks.dialog.getSnapshot().open).toBe(true)
    expect(dialogFace.hooks.dialog.getSnapshot().content).toBe('回答正文')
    await fiber.dispose()
    expect(ctx.slots.entries('conversation.chat.assistant-actions')).toHaveLength(0)
    expect(ctx.slots.entries('conversation.input.overlay')).toHaveLength(0)
  })
})
