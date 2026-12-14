/** Verify model routing and child-only credentials without calling a provider. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { reviewEnvironment } from '../src/review-environment.ts'

it('adapts the configured route and rejects unsupported protocols and missing credentials', async () => {
  const ctx = new Context()
  const profile: { api?: string; baseURL: string; apiKeyEnv: string } = {
    api: 'openai-completions', baseURL: 'https://gateway.test/v1', apiKeyEnv: 'REVIEW_KEY',
  }
  let token: string | undefined = 'test-secret'
  const disposers = [
    ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'custom', model: 'review-model' }) }),
    ctx.reflect.provide('llm', { listConfigurableProviders: () => [{ provider: 'custom', settingsNs: 'models', settingsPath: ['providers', 'custom'] }] }),
    ctx.reflect.provide('settings', { describe: () => [{ ns: 'models', value: { providers: { custom: profile } } }] }),
    ctx.reflect.provide('credentials', { resolve: async () => token === undefined ? undefined : { value: token } }),
  ]
  try {
    expect(await reviewEnvironment(ctx)).toMatchObject({ OCR_LLM_URL: profile.baseURL, OCR_LLM_MODEL: 'review-model', OCR_LLM_PROTOCOL: 'openai', OCR_LLM_TOKEN: 'test-secret' })
    expect(JSON.stringify(profile)).not.toContain('test-secret')
    profile.api = 'anthropic-messages'
    expect((await reviewEnvironment(ctx)).OCR_LLM_PROTOCOL).toBe('anthropic')
    profile.api = 'google-generative-ai'
    expect((await reviewEnvironment(ctx)).OCR_LLM_PROTOCOL).toBe('openai')
    delete profile.api
    expect((await reviewEnvironment(ctx)).OCR_LLM_PROTOCOL).toBe('openai')
    profile.api = 'openai-responses'
    token = undefined
    await expect(reviewEnvironment(ctx)).rejects.toThrow('API key')
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await ctx.fiber.dispose()
  }
})
