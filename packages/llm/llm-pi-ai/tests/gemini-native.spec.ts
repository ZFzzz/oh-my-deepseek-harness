/** Native Gemini requests use Google's content and tool protocol. */
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import * as LlmPiAi from '@deepseek-ai/dsh-llm-pi-ai'
import { assemble } from './assemble.ts'
import { closeMockServers, mockServer } from './mock-server.ts'

let context: Context | undefined
afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  await closeMockServers()
  vi.unstubAllEnvs()
})

it.each([
  ['', '/v1beta'],
  ['/gateway', '/gateway/v1beta'],
  ['/v1beta', '/v1beta'],
  ['/v1beta/', '/v1beta'],
  ['/v1', '/v1'],
  ['/v1alpha', '/v1alpha'],
])('streams through a custom Gemini route at %s with native authentication', async (suffix, versionedPath) => {
  vi.stubEnv('NQ_GEMINI_FIXTURE_KEY', 'gemini-fixture-key')
  const server = await mockServer([{ events: [JSON.stringify({
    candidates: [{ content: { role: 'model', parts: [{ text: 'Hello Gemini' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 },
  })] }])
  const ctx = new Context()
  context = ctx
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmPiAi, { providers: { 'gemini-fixture': {
    api: 'google-generative-ai', baseURL: `${server.url}${suffix}`, apiKeyEnv: 'NQ_GEMINI_FIXTURE_KEY',
    models: [{ id: 'gemini-test', contextWindow: 65536, maxTokens: 8192 }],
  } } })
  const result = await assemble(ctx, { provider: 'gemini-fixture', model: 'gemini-test',
    messages: [createUserMessage({ content: [{ type: 'text', text: 'Hello' }], source: { kind: 'test' } })], tools: [], system: 'Be concise.' })
  expect(result.finish).toEqual({ kind: 'stop' })
  expect(result.message.content).toEqual([{ type: 'text', text: 'Hello Gemini' }])
  expect(server.paths[0]).toContain(`${versionedPath}/models/gemini-test:streamGenerateContent`)
  expect(server.headers[0]?.['x-goog-api-key']).toBe('gemini-fixture-key')
  expect(server.headers[0]?.authorization).toBeUndefined()
  expect(server.requests[0]).toMatchObject({ contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] })
  expect(JSON.stringify(server.requests)).not.toContain('gemini-fixture-key')
})


it('replays Gemini tool signatures and native function results on the next step', async () => {
  vi.stubEnv('NQ_GEMINI_FIXTURE_KEY', 'gemini-fixture-key')
  const server = await mockServer([
    { events: [JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{
      functionCall: { name: 'read_file', args: { path: 'README.md' } },
      thoughtSignature: 'b3BhcXVlLXNpZ25lZC1wYXJ0',
    }] }, finishReason: 'STOP' }] })] },
    { events: [JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'File read.' }] }, finishReason: 'STOP' }] })] },
  ])
  const ctx = new Context()
  context = ctx
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmPiAi, { providers: { 'gemini-fixture': {
    api: 'google-generative-ai', baseURL: `${server.url}/v1beta`, apiKeyEnv: 'NQ_GEMINI_FIXTURE_KEY',
    models: [{ id: 'gemini-test', contextWindow: 65536, maxTokens: 8192 }],
  } } })
  const messages = [createUserMessage({ content: [{ type: 'text', text: 'Read the file' }], source: { kind: 'test' } })]
  const tools = [{ name: 'read_file', description: 'Read a project file', parameters: {
    type: 'object', properties: { path: { type: 'string' } }, required: ['path'],
  } }]
  const first = await assemble(ctx, { provider: 'gemini-fixture', model: 'gemini-test', messages, tools })
  expect(first.finish).toEqual({ kind: 'tool-calls' })
  const call = first.message.content[0]
  expect(call).toMatchObject({ type: 'tool-call', name: 'read_file', arguments: '{"path":"README.md"}' })
  if (call?.type !== 'tool-call') throw new Error('Expected a tool call')
  const second = await assemble(ctx, { provider: 'gemini-fixture', model: 'gemini-test', tools,
    messages: [...messages, first.message, createToolResultMessage({ callId: call.id,
      content: [{ type: 'text', text: 'Project documentation' }], isError: false,
    })],
  })
  expect(second.finish).toEqual({ kind: 'stop' })
  expect(second.message.content).toEqual([{ type: 'text', text: 'File read.' }])
  expect(server.requests[1]).toMatchObject({ contents: [
    { role: 'user' },
    { role: 'model', parts: [{ functionCall: { name: 'read_file', args: { path: 'README.md' } }, thoughtSignature: 'b3BhcXVlLXNpZ25lZC1wYXJ0' }] },
    { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { output: 'Project documentation' } } }] },
  ] })
})
