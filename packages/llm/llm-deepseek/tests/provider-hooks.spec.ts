/** Provider-owned connection readiness and model admission on the shared DeepSeek adapter. */
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmError } from '@deepseek-ai/dsh-llm'
import type { AnonymousUserId } from '@deepseek-ai/dsh-anonymous-user-id'
import { DeepSeekAdapter, registerDeepSeekProvider, resolveAdapterOptions } from '../src/index.ts'
import type { DeepSeekAdapterOptions, DeepSeekCatalogModel } from '../src/index.ts'
import { options as request, prepareExtensions } from './helpers.ts'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

const endpoint = (models: DeepSeekCatalogModel[] = []) => resolveAdapterOptions({ baseURL: 'http://127.0.0.1:1', models })

async function route(hooks: Pick<DeepSeekAdapterOptions, 'connect' | 'admit' | 'discoverModels'>) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin({
    name: 'fixture-route',
    inject: ['llm'],
    apply: (child: Context) => {
      registerDeepSeekProvider(child, 'fixture-route', 'fixture-route', {
        options: () => endpoint(), resolveAuth: () => Promise.resolve({ headers: {} }), ...hooks,
      })
    },
  })
  return ctx
}

it('resolves exact models and prepared calls from the asynchronous connection', async () => {
  const signals: Array<AbortSignal | undefined> = []
  const ctx = await route({
    connect: (signal) => {
      signals.push(signal)
      return Promise.resolve(endpoint([{ id: 'remote', contextWindow: 42 }]))
    },
  })
  await expect(ctx.llm.resolveModelInfo('fixture-route', 'remote')).resolves.toMatchObject({ context: { contextWindow: 42 } })
  const controller = new AbortController()
  await expect(ctx.llm.prepareCall({ provider: 'fixture-route', model: 'remote' }, controller.signal))
    .resolves.toMatchObject({ context: { contextWindow: 42 } })
  expect(signals).toContain(controller.signal)
})

it('refuses a model before a prepared call exists', async () => {
  const ctx = await route({
    admit: (_connection, model) => {
      if (model === 'blocked') throw new LlmError('blocked by fixture', 'CLIENT_UPGRADE_REQUIRED')
    },
  })
  await expect(ctx.llm.prepareCall({ provider: 'fixture-route', model: 'blocked' }))
    .rejects.toMatchObject({ code: 'CLIENT_UPGRADE_REQUIRED' })
  await expect(ctx.llm.prepareCall({ provider: 'fixture-route', model: 'open' })).resolves.toBeDefined()
})

it('refuses a model on a direct adapter stream', () => {
  const adapter = new DeepSeekAdapter({
    options: () => endpoint(),
    resolveAuth: () => Promise.resolve({ headers: {} }),
    resolveUserId: () => 'fixture-user' as AnonymousUserId,
    prepareExtensions,
    admit: () => { throw new LlmError('blocked by fixture', 'MODEL_UNSUPPORTED') },
  })
  expect(() => adapter.stream(request({ provider: 'fixture-route', model: 'blocked' }))).toThrow(/blocked by fixture/)
})

it('serves the adapter catalog through settings-namespace discovery', async () => {
  const ctx = await route({
    connect: () => Promise.resolve(endpoint()),
    discoverModels: provider => Promise.resolve([
      { provider, id: 'chat', name: 'Chat', inputModalities: ['text'] },
      { provider, id: 'reasoner', name: 'Reasoner' },
    ]),
  })
  await expect(ctx.llm.discoverModels('fixture-route', { provider: 'fixture-route' })).resolves.toEqual([
    { id: 'chat', name: 'Chat', inputModalities: ['text'] },
    { id: 'reasoner', name: 'Reasoner' },
  ])
})

it('refuses discovery drafts that name another route', async () => {
  const ctx = await route({ connect: () => Promise.resolve(endpoint()) })
  await expect(ctx.llm.discoverModels('fixture-route', { provider: 'other-route' }))
    .rejects.toMatchObject({ code: 'INVALID_DISCOVERY' })
})

it('does not register a credential-gated route when its plugin disposes during the lookup', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  const check = Promise.withResolvers<boolean>()
  const fiber = await ctx.plugin({
    name: 'delayed-fixture-route',
    inject: ['llm'],
    apply: (child: Context) => {
      registerDeepSeekProvider(child, 'delayed-fixture-route', 'delayed-fixture-route', {
        options: () => endpoint(),
        resolveAuth: () => Promise.resolve({ headers: {} }),
        routeAvailable: () => check.promise,
      })
    },
  })

  await fiber.dispose()
  check.resolve(true)
  await Promise.resolve()
  await Promise.resolve()
  expect(ctx.llm.listProviders()).toEqual([])
})
