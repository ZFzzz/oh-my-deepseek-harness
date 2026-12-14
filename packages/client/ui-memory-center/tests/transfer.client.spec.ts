// @vitest-environment jsdom
/**
 * The memory transfer supplement: export-file parsing rejects malformed
 * documents, the mount installs only the methods the live namespace lacks,
 * and the download helper writes one dated JSON file through an object URL.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TypertClientRemote, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { MemoryExportResult, MemoryView } from '@deepseek-ai/dsh-nq-memory'
import { downloadMemoryExport, mountMemoryTransfer, readExportDocument } from '../src/client/transfer.ts'

const record: MemoryView = {
  id: 'm-1', layer: 'long', scope: 'owner', ownerId: 'local', sessionId: 's-1',
  sourceChannel: 'web', title: '偏好', content: '回答用中文', tags: ['偏好'], importance: 4,
  createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, accessedAt: 1_700_000_000_000,
  expiresAt: null, status: 'active',
}

const envelope: MemoryExportResult = {
  format: 'nq-memory-export', version: 1, exportedAt: 1_700_000_000_000, ownerId: 'local', records: [record],
}

/** One Remote face whose namespace carries exactly the given methods. */
function remoteWith(methods: readonly string[], mount?: TypertClientRemote['$mount']): TypertClientRemote {
  const namespace: Record<string, () => void> = {}
  for (const method of methods) namespace[method] = () => {}
  return { nqMemory: namespace, ...(mount === undefined ? {} : { $mount: mount }) } as never
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('readExportDocument', () => {
  it('accepts a versioned envelope and keeps its records in file order', () => {
    const parsed = readExportDocument(JSON.stringify(envelope))
    expect(parsed).toEqual({ ok: true, records: [record] })
  })

  it('rejects unreadable JSON, foreign documents, and missing record fields', () => {
    expect(readExportDocument('{not json')).toEqual({ ok: false })
    expect(readExportDocument(JSON.stringify({ hello: 'world' }))).toEqual({ ok: false })
    expect(readExportDocument(JSON.stringify({ ...envelope, format: 'other' }))).toEqual({ ok: false })
    expect(readExportDocument(JSON.stringify({ ...envelope, version: 2 }))).toEqual({ ok: false })
    const { id: _id, ...withoutId } = record
    expect(readExportDocument(JSON.stringify({ ...envelope, records: [withoutId] }))).toEqual({ ok: false })
    expect(readExportDocument(JSON.stringify({ ...envelope, records: 'nope' }))).toEqual({ ok: false })
  })
})

describe('mountMemoryTransfer', () => {
  it('mounts both transfer descriptors when the namespace lacks them', async () => {
    const mount = vi.fn((_contribution: TypertRemoteContribution) => Promise.resolve(async () => {}))
    const remote = remoteWith(['list', 'save', 'forget'], mount)
    const dispose = await mountMemoryTransfer(remote)
    expect(mount).toHaveBeenCalledTimes(1)
    const contribution = mount.mock.calls[0]![0]
    expect(contribution.package).toBe('@deepseek-ai/dsh-client-ui-memory-center')
    expect(contribution.descriptors.map(descriptor => `${descriptor.namespace}/${descriptor.method}`))
      .toEqual(['nqMemory/export', 'nqMemory/import', 'nqMemory/setAutomationModel', 'nqMemory/setLifecyclePolicy', 'nqMemory/projectSummary', 'nqMemory/consolidateNow', 'nqMemory/restore', 'nqMemory/emptyTrash'])
    expect(typeof dispose).toBe('function')
    await dispose?.()
  })

  it('mounts only the missing method when the generated artifact carries one', async () => {
    const mount = vi.fn((_contribution: TypertRemoteContribution) => Promise.resolve(async () => {}))
    const dispose = await mountMemoryTransfer(remoteWith(['list', 'save', 'forget', 'export'], mount))
    expect(mount).toHaveBeenCalledTimes(1)
    expect(mount.mock.calls[0]![0].descriptors.map(descriptor => descriptor.method))
      .toEqual(['import', 'setAutomationModel', 'setLifecyclePolicy', 'projectSummary', 'consolidateNow', 'restore', 'emptyTrash'])
    await dispose?.()
  })

  it('stands down when both methods are already mounted or no mount is available', async () => {
    const mount = vi.fn((_contribution: TypertRemoteContribution) => Promise.resolve(async () => {}))
    await expect(mountMemoryTransfer(remoteWith(['list', 'save', 'forget', 'export', 'import', 'setAutomationModel', 'setLifecyclePolicy', 'projectSummary', 'consolidateNow', 'restore', 'emptyTrash'], mount))).resolves.toBeUndefined()
    expect(mount).not.toHaveBeenCalled()
    await expect(mountMemoryTransfer(remoteWith(['list']))).resolves.toBeUndefined()
  })
})

describe('downloadMemoryExport', () => {
  it('writes one dated JSON download and releases the object URL', () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:memory-export')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const anchors: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      anchors.push(this)
    })
    downloadMemoryExport(envelope)
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0]![0] as Blob
    expect(blob.type).toBe('application/json')
    expect(anchors).toHaveLength(1)
    expect(anchors[0]!.download).toBe('nq-memory-export-2023-11-14.json')
    expect(anchors[0]!.href).toBe('blob:memory-export')
    expect(anchors[0]!.isConnected).toBe(false)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:memory-export')
  })
})
