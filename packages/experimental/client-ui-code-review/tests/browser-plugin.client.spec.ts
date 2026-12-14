/**
 * ui-code-review browser half on a real cordis Context with fake Remote and
 * access faces: the panel and sidebar entry mount together only while the
 * Peer may read nqCodeReview/workspaces, the inject face routes start/status/
 * cancel/report through the nqCodeReview Remote, and the node half stays inert.
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { resolveSlotLabel, type StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { StaticRemoteAccess, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyLocale, inject as localeInject } from '@deepseek-ai/dsh-client-locale/client'
import type {
  CodeReviewCancelResult, CodeReviewReportFormat, CodeReviewReportResult, CodeReviewRunStatus,
  CodeReviewRunsResult, CodeReviewStartRequest, CodeReviewStartResult, CodeReviewStatusResult,
  CodeReviewWorkspace, CodeReviewWorkspacesResult,
} from '@deepseek-ai/dsh-nq-code-review/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { apply, inject } from '../src/client/index.ts'
import { apply as applyNode } from '../src/index.ts'
import type { CodeReviewInjected } from '../src/client/code-review-source.ts'
import { zh } from '../src/client/locales.ts'

const Empty = () => null

const workspace: CodeReviewWorkspace = { id: 'w-1', path: '/repo', title: 'Repo' }
const runningRun: CodeReviewRunStatus = { runId: 'r-1', workspacePath: '/repo', state: 'running', startedAt: 1 }

/** The nqCodeReview Remote methods the cases stub. */
interface RemoteStubInput {
  workspaces?: () => Promise<RemoteResult<CodeReviewWorkspacesResult>>
  start?: (request: CodeReviewStartRequest) => Promise<RemoteResult<CodeReviewStartResult>>
  status?: (request: { runId: string }) => Promise<RemoteResult<CodeReviewStatusResult>>
  cancel?: (request: { runId: string }) => Promise<RemoteResult<CodeReviewCancelResult>>
  runs?: () => Promise<RemoteResult<CodeReviewRunsResult>>
  report?: (request: { runId: string; format: CodeReviewReportFormat }) => Promise<RemoteResult<CodeReviewReportResult>>
}

/** Contributions the fake Gateway mounted, reset per context. */
let mounted: TypertRemoteContribution[] = []
/** The disposer every fake mount returns. */
const unmount = vi.fn(async () => {})

// A Service preserves the associated namespace lookup used by the real Gateway.
class RemoteStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'remote')
  }
  async $mount(contribution: TypertRemoteContribution) {
    mounted.push(contribution)
    return unmount
  }
}

async function baseContext(
  remote: RemoteStubInput,
  allows: (action: string) => boolean = () => true,
): Promise<Context> {
  mounted = []
  unmount.mockClear()
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  new StaticRemoteAccess(ctx, allows)
  new RemoteStub(ctx)
  await ctx.plugin({ apply(provider: Context) {
    provider.provide('remote.nqCodeReview', {
      workspaces: remote.workspaces ?? (() => Promise.resolve({ ok: true, value: { workspaces: [workspace] } })),
      start: remote.start ?? (() => Promise.resolve({ ok: true, value: { ok: true, runId: 'r-1' } })),
      status: remote.status ?? (() => Promise.resolve({ ok: true, value: { ok: true, run: runningRun } })),
      cancel: remote.cancel ?? (() => Promise.resolve({ ok: true, value: { cancelled: true } })),
      runs: remote.runs ?? (() => Promise.resolve({ ok: true, value: { runs: [] } })),
      report: remote.report ?? (() => Promise.resolve({
        ok: true,
        value: { ok: true, content: '# report', fileName: 'report.md' },
      })),
    } as never)
  } }).await()
  ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
  ctx.slots.register({
    name: 'root',
    children: {
      main: { kind: 'keyed', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
    },
  } as never, Empty)
  return ctx
}

function injectedFace(entry: StoredEntry): CodeReviewInjected {
  const face = entry.inject?.()
  if (face === undefined) throw new Error('slot entry injected no face')
  // The slot registry type-erases the face; this entry registers CodeReviewInjected.
  return face as never
}

describe('ui-code-review browser half', () => {
  it('declares only the services used by registration', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remoteAccess'])
  })

  it('keeps the node half inert', () => {
    expect(() => { applyNode() }).not.toThrow()
  })

  it('mounts the panel and the sidebar entry together while workspace access is allowed', async () => {
    const ctx = await baseContext({})
    try {
      ctx.locale.setLocale('zh')
      await ctx.plugin({ inject: [...inject], apply }).await()
      const main = ctx.slots.entries('main')
      expect(main).toHaveLength(1)
      expect(main[0]!.options.key).toBe('code-review')
      expect(mounted).toHaveLength(1)
      expect(mounted[0]!.package).toBe('@deepseek-ai/dsh-nq-code-review')

      const sidebar = ctx.slots.entries('sidebar.panellist')
      expect(sidebar).toHaveLength(1)
      expect(sidebar[0]!.options.id).toBe('code-review')
      expect(sidebar[0]!.options.order).toBe(16)
      expect(resolveSlotLabel(sidebar[0]!.options.label)).toBe(zh.panel)
    } finally { await ctx.fiber.dispose() }
  })

  it('mounts nothing while workspace access is denied', async () => {
    const ctx = await baseContext({}, action => action !== 'nqCodeReview/workspaces')
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      expect(ctx.slots.entries('main')).toEqual([])
      expect(ctx.slots.entries('sidebar.panellist')).toEqual([])
    } finally { await ctx.fiber.dispose() }
  })

  it('routes the inject face through the nqCodeReview Remote', async () => {
    const workspaces = vi.fn(() => Promise.resolve({ ok: true as const, value: { workspaces: [workspace] } }))
    const runs = vi.fn(() => Promise.resolve({ ok: true as const, value: { runs: [] } }))
    const start = vi.fn((_request: CodeReviewStartRequest) => Promise.resolve({ ok: true as const, value: { ok: true as const, runId: 'r-1' } }))
    const status = vi.fn((_request: { runId: string }) => Promise.resolve({
      ok: true as const,
      value: { ok: true as const, run: runningRun },
    }))
    const cancel = vi.fn((_request: { runId: string }) => Promise.resolve({
      ok: true as const,
      value: { cancelled: true },
    }))
    const report = vi.fn((_request: { runId: string; format: CodeReviewReportFormat }) => Promise.resolve({
      ok: true as const, value: { ok: true as const, content: '{}', fileName: 'review.json' },
    }))
    const ctx = await baseContext({ workspaces, runs, start, status, cancel, report })
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      const face = injectedFace(ctx.slots.entries('main')[0]!)
      const dispose = face.hooks.review.subscribe(vi.fn())
      await face.onRetry()
      expect(workspaces).toHaveBeenCalledTimes(2)
      expect(runs).toHaveBeenCalledTimes(2)
      expect(face.hooks.review.getSnapshot().workspaces).toEqual([workspace])

      const request: CodeReviewStartRequest = {
        workspacePath: '/repo', target: { kind: 'commit', commit: 'abc123' },
      }
      await expect(face.onStart(request)).resolves.toEqual({ started: 'r-1' })
      expect(start).toHaveBeenCalledWith(request)
      expect(status).toHaveBeenCalledWith({ runId: 'r-1' })
      expect(face.hooks.review.getSnapshot().viewed).toEqual(runningRun)

      await face.onCancel()
      expect(cancel).toHaveBeenCalledWith({ runId: 'r-1' })

      await expect(face.onExport('r-1', 'json')).resolves.toEqual({
        ok: true, content: '{}', fileName: 'review.json',
      })
      expect(report).toHaveBeenCalledWith({ runId: 'r-1', format: 'json' })

      await face.onSelectRun('r-2')
      expect(status).toHaveBeenCalledWith({ runId: 'r-2' })
      dispose()
    } finally { await ctx.fiber.dispose() }
  })

  it('retires the review subscription when the plugin disposes', async () => {
    const workspaces = vi.fn(() => Promise.resolve({ ok: true as const, value: { workspaces: [workspace] } }))
    const ctx = await baseContext({ workspaces })
    await ctx.plugin({ inject: [...inject], apply }).await()
    const face = injectedFace(ctx.slots.entries('main')[0]!)
    const dispose = face.hooks.review.subscribe(vi.fn())
    await face.onRetry()
    const reads = workspaces.mock.calls.length
    await ctx.fiber.dispose()
    expect(unmount).toHaveBeenCalledTimes(1)
    // The late unsubscribe after disposal must not throw or read again.
    dispose()
    await Promise.resolve()
    expect(workspaces.mock.calls.length).toBe(reads)
  })
})
