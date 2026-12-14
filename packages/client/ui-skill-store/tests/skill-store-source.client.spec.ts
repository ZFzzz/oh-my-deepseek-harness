/**
 * Skill store source: the installed catalog follows framework subscribers,
 * registry outcomes map transport and typed failures for the page, installs
 * refresh the catalog, and uninstalls dedupe per slug.
 */
import { describe, expect, it, vi } from 'vitest'
import { createSkillStoreSource, type SkillStoreDependencies } from '../src/client/skill-store-source.ts'
import type { SkillStoreListResult, SkillStoreDetailResult } from '@deepseek-ai/dsh-nq-skill-store/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'

const installed = { slug: 'pdf-tools', version: '1.0.0', installedAt: 1, files: 2, totalBytes: 20, verdict: 'clean' as const }

function deps(overrides: Partial<SkillStoreDependencies> = {}): SkillStoreDependencies {
  return {
    search: async () => ({ ok: true as const, value: { items: [], source: 'https://clawhub.test', fetchedAt: 1 } }),
    detail: async (): Promise<RemoteResult<SkillStoreDetailResult>> => ({ ok: true as const, value: { skill: { slug: 'x', displayName: 'X', summary: '', ownerHandle: '', latestVersion: null, downloads: 0, installs: 0, stars: 0, updatedAt: null, topics: [], description: '', changelog: null, license: null }, source: 'https://clawhub.test', fetchedAt: 1 } }),
    prepare: async () => ({ ok: true as const, value: { ok: false, code: 'not-found' as const, slug: 'x', version: null, source: 'https://clawhub.test', fetchedAt: 1 } }),
    install: async () => ({ ok: true as const, value: { ok: true as const, skill: installed } }),
    list: async () => ({ ok: true as const, value: { skills: [installed], root: '/tmp/skills' } }),
    uninstall: async () => ({ ok: true as const, value: { removed: true } }),
    subscribeReset: () => () => {},
    ...overrides,
  }
}

describe('skill store source', () => {
  it('maps a Remote failure on search to a transport outcome', async () => {
    const source = createSkillStoreSource(deps({ search: async () => ({ ok: false as const }) as never }))
    expect(await source.onSearch('pdf')).toEqual({ failed: 'transport' })
  })

  it('maps typed prepare failures to their code for localized errors', async () => {
    const source = createSkillStoreSource(deps())
    const outcome = await source.onPrepare('x', null)
    expect(outcome).toEqual({ failed: 'not-found' })
  })

  it('serves a ready report with its token', async () => {
    const report = { verdict: 'clean' as const, findings: [], files: [], totalBytes: 0, archiveBytes: 0, skillName: 'x' }
    const source = createSkillStoreSource(deps({
      prepare: async () => ({ ok: true as const, value: { ok: true as const, report, reportToken: 'tok', slug: 'x', version: null, source: 'https://clawhub.test', fetchedAt: 1 } }),
    }))
    const outcome = await source.onPrepare('x', null)
    expect(outcome).toMatchObject({ report, reportToken: 'tok' })
  })

  it('refreshes the installed catalog after a successful install', async () => {
    const list = vi.fn(async (): Promise<RemoteResult<SkillStoreListResult>> => ({ ok: true as const, value: { skills: [], root: '/tmp/skills' } }))
    const source = createSkillStoreSource(deps({ list }))
    const unsubscribe = source.hooks.catalog.subscribe(() => {})
    await vi.waitFor(() => { expect(source.hooks.catalog.getSnapshot().status).toBe('ready') })
    expect(list).toHaveBeenCalledTimes(1)
    list.mockImplementation(async () => ({ ok: true as const, value: { skills: [installed], root: '/tmp/skills' } }))
    const outcome = await source.onInstall('pdf-tools', 'tok')
    expect(outcome).toEqual({ installed })
    expect(source.hooks.catalog.getSnapshot().skills.map(skill => skill.slug)).toEqual(['pdf-tools'])
    unsubscribe()
  })

  it('refuses a failed install without touching the catalog', async () => {
    const list = vi.fn(async (): Promise<RemoteResult<SkillStoreListResult>> => ({ ok: true as const, value: { skills: [], root: '/tmp' } }))
    const source = createSkillStoreSource(deps({
      list,
      install: async () => ({ ok: true as const, value: { ok: false as const, code: 'vetting-danger' as const } }),
    }))
    const unsubscribe = source.hooks.catalog.subscribe(() => {})
    await vi.waitFor(() => { expect(source.hooks.catalog.getSnapshot().status).toBe('ready') })
    const outcome = await source.onInstall('pdf-tools', 'tok')
    expect(outcome).toEqual({ failed: 'vetting-danger' })
    expect(list).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('dedupes a concurrent uninstall of the same slug', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const uninstall = vi.fn(async () => { await gate; return { ok: true as const, value: { removed: true } } })
    const source = createSkillStoreSource(deps({ uninstall, list: async (): Promise<RemoteResult<SkillStoreListResult>> => ({ ok: true as const, value: { skills: [installed], root: '/tmp' } }) }))
    const unsubscribe = source.hooks.catalog.subscribe(() => {})
    await vi.waitFor(() => { expect(source.hooks.catalog.getSnapshot().status).toBe('ready') })
    const first = source.onUninstall('pdf-tools')
    expect(source.hooks.catalog.getSnapshot().uninstalling).toEqual(['pdf-tools'])
    expect(await source.onUninstall('pdf-tools')).toBe('pending')
    release()
    expect(await first).toBe('removed')
    expect(uninstall).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('shows the retry state when the catalog read fails', async () => {
    let failing = true
    const source = createSkillStoreSource(deps({
      list: async (): Promise<RemoteResult<SkillStoreListResult>> => {
        if (failing) return { ok: false as const } as never
        return { ok: true as const, value: { skills: [installed], root: '/tmp' } }
      },
    }))
    const unsubscribe = source.hooks.catalog.subscribe(() => {})
    await vi.waitFor(() => { expect(source.hooks.catalog.getSnapshot().status).toBe('error') })
    failing = false
    await source.onRetry()
    expect(source.hooks.catalog.getSnapshot().status).toBe('ready')
    unsubscribe()
  })
})
