/**
 * ui-skill-store browser half on a real cordis Context with fake Remote and
 * access faces: the Skills and Store tabs mount together only while the
 * Peer may read nqSkillStore/list, the inject face routes registry calls
 * through the nqSkillStore Remote, and the node half stays inert.
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { StaticRemoteAccess, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyLocale, inject as localeInject } from '@deepseek-ai/dsh-client-locale/client'
import type { SkillStoreListResult, SkillStoreSearchResult } from '@deepseek-ai/dsh-nq-skill-store/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { apply, inject } from '../src/client/index.ts'
import { apply as applyNode } from '../src/index.ts'
import type { SkillStoreInjected } from '../src/client/skill-store-source.ts'
import { zh } from '../src/client/locales.ts'

const Empty = () => null

/** One search hit the stub Remote returns. */
const hit = {
  slug: 'pdf-tools', displayName: 'PDF Tools', summary: 'Read and write PDFs.', ownerHandle: 'acme',
  latestVersion: '1.2.0', downloads: 10, installs: 3, stars: 2, updatedAt: null, topics: [],
}

interface RemoteStubInput {
  search?: (request: { query?: string }) => Promise<RemoteResult<SkillStoreSearchResult>>
  list?: () => Promise<RemoteResult<SkillStoreListResult>>
}

// A Service preserves the associated namespace lookup used by the real Gateway.
class RemoteStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'remote')
  }
}

async function baseContext(remote: RemoteStubInput, allows: (action: string) => boolean = () => true): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  new StaticRemoteAccess(ctx, allows)
  new RemoteStub(ctx)
  await ctx.plugin({ apply(provider: Context) {
    provider.provide('remote.nqSkillStore', {
      search: remote.search ?? (() => Promise.resolve({ ok: true, value: { items: [hit], source: 'https://clawhub.test', fetchedAt: 1_700_000_000_000 } })),
      detail: () => Promise.resolve({ ok: true, value: { skill: { ...hit, description: '# PDF Tools', changelog: null, license: null }, source: 'https://clawhub.test', fetchedAt: 1_700_000_000_000 } }),
      prepare: () => Promise.resolve({ ok: true, value: { ok: false, code: 'disabled', slug: 'pdf-tools', version: null, source: 'https://clawhub.test', fetchedAt: 1_700_000_000_000 } }),
      install: () => Promise.resolve({ ok: true, value: { ok: false, code: 'token-mismatch' } }),
      list: remote.list ?? (() => Promise.resolve({ ok: true, value: { skills: [], root: '/tmp/skills' } })),
      uninstall: () => Promise.resolve({ ok: true, value: { removed: false } }),
    } as never)
  } }).await()
  ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
  ctx.slots.register({
    name: 'root',
    children: {
      'plugins.tab': { kind: 'list', scope: 'root' },
    },
  } as never, Empty)
  return ctx
}

/** The Store tab entry whose inject face is the registry source. */
function storeEntry(ctx: Context): StoredEntry {
  const entry = ctx.slots.entries('plugins.tab').find(item => item.options.id === 'store')
  if (entry === undefined) throw new Error('skill store tab entry not registered')
  return entry
}

function injectedFace(entry: StoredEntry): SkillStoreInjected {
  const face = entry.inject?.()
  if (face === undefined) throw new Error('slot entry injected no face')
  return face as unknown as SkillStoreInjected
}

describe('ui-skill-store browser half', () => {
  it('declares only the services used by registration', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.nqSkillStore', 'remoteAccess'])
  })

  it('keeps the node half inert', () => {
    expect(applyNode()).toBeUndefined()
  })

  it('mounts the Skills and Store tabs together when access is granted', async () => {
    const ctx = await baseContext({})
    try {
      ctx.locale.setLocale('zh')
      await ctx.plugin({ inject: [...inject], apply }).await()
      const tabs = ctx.slots.entries('plugins.tab')
      expect(tabs.map(entry => entry.options.id)).toEqual(['skills', 'store'])
      expect(tabs.map(entry => entry.options.order)).toEqual([5, 6])
      expect(tabs.map(entry => (entry.options.label as () => string)())).toEqual([zh['tab.skills'], zh['tab.store']])
      expect(ctx.locale.bind('skill.store')('panel')).toBe(zh.panel)
    } finally { await ctx.fiber.dispose() }
  })

  it('mounts nothing when the Peer may not list the store', async () => {
    const ctx = await baseContext({}, action => action !== 'nqSkillStore/list')
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      expect(ctx.slots.entries('plugins.tab')).toEqual([])
    } finally { await ctx.fiber.dispose() }
  })

  it('routes search through the Remote with provenance', async () => {
    const search = vi.fn(async () => ({ ok: true as const, value: { items: [hit], source: 'https://clawhub.test', fetchedAt: 42 } }))
    const ctx = await baseContext({ search })
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      const face = injectedFace(storeEntry(ctx))
      const outcome = await face.onSearch('pdf')
      expect(search).toHaveBeenCalledWith({ query: 'pdf', limit: 20 })
      expect(outcome).toEqual({ items: [hit], source: 'https://clawhub.test', fetchedAt: 42 })
    } finally { await ctx.fiber.dispose() }
  })

  it('keeps the installed catalog observable and refreshes on subscribe', async () => {
    const list = vi.fn(async () => ({ ok: true as const, value: { skills: [{ slug: 'pdf-tools', version: null, installedAt: 5, files: 1, totalBytes: 10, verdict: 'clean' as const }], root: '/tmp/skills' } }))
    const ctx = await baseContext({ list })
    try {
      await ctx.plugin({ inject: [...inject], apply }).await()
      const face = injectedFace(storeEntry(ctx))
      let notified = 0
      const unsubscribe = face.hooks.catalog.subscribe(() => { notified += 1 })
      await vi.waitFor(() => {
        expect(face.hooks.catalog.getSnapshot().status).toBe('ready')
      })
      expect(list).toHaveBeenCalled()
      expect(face.hooks.catalog.getSnapshot().skills.map(skill => skill.slug)).toEqual(['pdf-tools'])
      expect(face.hooks.catalog.getSnapshot().root).toBe('/tmp/skills')
      expect(notified).toBeGreaterThan(0)
      unsubscribe()
    } finally { await ctx.fiber.dispose() }
  })
})
