import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import LocalCredentialProvider from '@deepseek-ai/dsh-credentials-local'
import { DSH_LAUNCH_ENVIRONMENT_KEY, createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import WebRuntime from '@deepseek-ai/dsh-web'
import * as webApiPlugin from '@deepseek-ai/dsh-web-deepseek-api'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.unstubAllGlobals()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function mount(config: Record<string, unknown> = {}, environment: Record<string, string> = {}) {
  const ctx = new Context()
  cleanups.push(async () => { await ctx.fiber.dispose() })
  const sent: Array<{ endpoint: string; authorization: string | null; accountToken: string | null }> = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const endpoint = String(input)
    const headers = new Headers(init?.headers)
    sent.push({ endpoint, authorization: headers.get('authorization'), accountToken: headers.get('x-dsh-auth-token') })
    return endpoint.endsWith('/search')
      ? Response.json({ results: [] })
      : Response.json({ content: '# Page' })
  })
  vi.stubGlobal('fetch', fetchMock)
  ctx.provide(DSH_LAUNCH_ENVIRONMENT_KEY, createLaunchEnvironmentSnapshot([{ source: 'process', values: environment }]))
  await ctx.plugin(WebRuntime, { searchProvider: 'deepseek-search-api', fetchProvider: 'deepseek-fetch-api' })
  await ctx.plugin(webApiPlugin, config)
  return { ctx, sent, fetchMock }
}

describe('web-deepseek-api credential resolution', () => {
  it('keeps both capabilities unavailable without an API key, despite a legacy account service', async () => {
    const { ctx, sent, fetchMock } = await mount()
    const resolveToken = vi.fn(async () => 'account-token')
    ctx.provide('deepseekAccount', { resolveToken } as never)
    expect([await ctx.web.searchReady(), await ctx.web.fetchReady()]).toEqual([false, false])
    await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_PROVIDER_CREDENTIAL_MISSING' })
    await expect(ctx.web.fetch({ url: 'https://example.test/' })).rejects.toMatchObject({ code: 'WEB_PROVIDER_CREDENTIAL_MISSING' })
    expect(resolveToken).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('adds and removes a stored API key dynamically and never reads an account token', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-web-deepseek-api-credentials-'))
    cleanups.push(async () => { await rm(directory, { recursive: true, force: true }) })
    const { ctx, sent } = await mount()
    await ctx.plugin(LocalCredentialProvider, { path: join(directory, '.credentials.yaml'), watch: false })
    const resolveToken = vi.fn(async () => 'account-token')
    ctx.provide('deepseekAccount', { resolveToken } as never)
    const key = credentialRef('DEEPSEEK_API_KEY')

    expect([await ctx.web.searchReady(), await ctx.web.fetchReady()]).toEqual([false, false])
    await ctx.credentials.set(key, 'stored-key')
    expect([await ctx.web.searchReady(), await ctx.web.fetchReady()]).toEqual([true, true])
    await ctx.web.search({ query: 'q' })
    await ctx.web.fetch({ url: 'https://example.test/' })
    expect(sent).toEqual([
      { endpoint: 'https://api.deepseek.com/v1/tools/search', authorization: 'Bearer stored-key', accountToken: null },
      { endpoint: 'https://api.deepseek.com/v1/tools/fetch', authorization: 'Bearer stored-key', accountToken: null },
    ])

    await ctx.credentials.unset(key)
    expect([await ctx.web.searchReady(), await ctx.web.fetchReady()]).toEqual([false, false])
    expect(resolveToken).not.toHaveBeenCalled()
  })

  it('uses each capability key reference and endpoint independently', async () => {
    const { ctx, sent } = await mount(
      { searchBaseURL: 'https://search.test/v1/tools', searchApiKeyEnv: 'SEARCH_KEY',
        fetchBaseURL: 'https://fetch.test/v1/tools', fetchApiKeyEnv: 'FETCH_KEY' },
      { SEARCH_KEY: 'search-key', FETCH_KEY: 'fetch-key' },
    )
    await ctx.web.search({ query: 'q' })
    await ctx.web.fetch({ url: 'https://example.test/' })
    expect(sent).toEqual([
      { endpoint: 'https://search.test/v1/tools/search', authorization: 'Bearer search-key', accountToken: null },
      { endpoint: 'https://fetch.test/v1/tools/fetch', authorization: 'Bearer fetch-key', accountToken: null },
    ])
  })

  it('keeps a useful HTTP error and configured-endpoint guidance', async () => {
    const { ctx, sent } = await mount({}, { DEEPSEEK_API_KEY: 'env-key' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('private provider body', { status: 401 })))
    await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: expect.stringContaining('HTTP 401'),
    })
    expect(sent).toHaveLength(0)
  })
})
