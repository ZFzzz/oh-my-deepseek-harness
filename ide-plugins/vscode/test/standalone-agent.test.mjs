import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { buildStandaloneWebviewHtml } = require('../src/webview-html.js')
const {
  splitApiKeys,
  loadNousQuestHomeProviders,
  fetchProviderModels,
} = require('../src/config-store.js')
const { streamCompletion, LlmRequestError } = require('../src/llm-client.js')
const { executeTool, needsApproval } = require('../src/tools.js')
const { SessionStore, buildSystemPrompt, findBalancedSplitIndex } = require('../src/agent-loop.js')

test('standalone webview HTML contains valid, syntax-clean inline script and CSP nonce', () => {
  const html = buildStandaloneWebviewHtml()
  const nonceMatch = /script-src 'nonce-([a-f0-9]+)'/u.exec(html)
  assert.ok(nonceMatch, 'CSP should carry a script nonce')
  const scriptMatch = new RegExp(`<script nonce="${nonceMatch[1]}">([\\s\\S]*?)</script>`, 'u').exec(html)
  assert.ok(scriptMatch, 'script tag should match CSP nonce')
  // Compiling with Function validates full JS syntax of the embedded webview runtime.
  assert.doesNotThrow(() => new Function(scriptMatch[1]))
})

test('loadNousQuestHomeProviders imports cordis.patch.yml + .credentials.yaml cleanly', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nq-vscode-cfg-'))
  try {
    fs.mkdirSync(path.join(tmp, 'profiles', 'desktop'), { recursive: true })
    fs.writeFileSync(path.join(tmp, '.credentials.yaml'), [
      'version: 1',
      'refs:',
      '  DEMO_API_KEY: "sk-key-1, sk-key-2"',
    ].join('\n'))
    fs.writeFileSync(path.join(tmp, 'profiles', 'desktop', 'cordis.patch.yml'), [
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      demo:',
      '        displayName: Demo Gateway',
      '        api: openai-completions',
      '        baseURL: https://demo.example/v1/',
      '        apiKeyEnv: DEMO_API_KEY',
      '        models:',
      '          - id: demo-coder',
      '            name: Demo Coder',
      '            contextWindow: 128000',
    ].join('\n'))

    const providers = loadNousQuestHomeProviders(tmp)
    assert.equal(providers.length, 1)
    assert.equal(providers[0].id, 'demo')
    assert.equal(providers[0].name, 'Demo Gateway')
    assert.equal(providers[0].baseUrl, 'https://demo.example/v1')
    assert.deepEqual(providers[0].apiKeys, ['sk-key-1', 'sk-key-2'])
    assert.equal(providers[0].models[0].id, 'demo-coder')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('fetchProviderModels fails over across multiple API keys', async () => {
  const seenAuth = []
  const mockFetch = async (_url, init) => {
    seenAuth.push(init.headers.authorization)
    if (seenAuth.length === 1) {
      return new Response('invalid key', { status: 401 })
    }
    return new Response(JSON.stringify({ data: [{ id: 'glm-5.4' }, { id: 'deepseek-r1' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  const models = await fetchProviderModels({
    baseUrl: 'https://api.example/v1',
    protocol: 'openai-completions',
    apiKeys: splitApiKeys('sk-bad\nsk-good'),
  }, mockFetch)
  assert.deepEqual(seenAuth, ['Bearer sk-bad', 'Bearer sk-good'])
  assert.deepEqual(models.map(m => m.id), ['glm-5.4', 'deepseek-r1'])
})

test('streamCompletion streams OpenAI reasoning + text + tool calls with key failover', async () => {
  let attempts = 0
  const sseBody = [
    'data: {"choices":[{"delta":{"reasoning_content":"先查文件"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"好的，我来读取。"}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"a.ts\\"}"}}]}}]}\n\n',
    'data: [DONE]\n\n',
  ].join('')

  const mockFetch = async () => {
    attempts += 1
    if (attempts === 1) return new Response('rate limited', { status: 429 })
    return new Response(sseBody, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }

  const deltas = []
  const result = await streamCompletion({
    provider: { protocol: 'openai-completions', baseUrl: 'https://api.example/v1', apiKeys: ['k1', 'k2'] },
    model: 'demo-model',
    systemPrompt: 'sys',
    messages: [{ role: 'user', content: 'hi' }],
    onDelta: d => deltas.push(d),
    fetchImpl: mockFetch,
  })
  assert.equal(attempts, 2)
  assert.equal(result.reasoning, '先查文件')
  assert.equal(result.text, '好的，我来读取。')
  assert.equal(result.toolCalls.length, 1)
  assert.equal(result.toolCalls[0].name, 'read_file')
  assert.equal(result.toolCalls[0].arguments, '{"path":"a.ts"}')
  assert.equal(deltas.length, 2)
})

test('streamCompletion classifies CONTEXT_WINDOW_EXCEEDED without burning backup keys', async () => {
  let attempts = 0
  const mockFetch = async () => {
    attempts += 1
    return new Response('maximum context length exceeded', { status: 400 })
  }
  await assert.rejects(
    () => streamCompletion({
      provider: { protocol: 'openai-completions', baseUrl: 'https://api.example/v1', apiKeys: ['k1', 'k2'] },
      model: 'demo-model',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'huge' }],
      fetchImpl: mockFetch,
    }),
    (err) => err instanceof LlmRequestError && err.code === 'CONTEXT_WINDOW_EXCEEDED',
  )
  assert.equal(attempts, 1)
})

test('workspace tools read, edit, write, search, and obey permission modes', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'nq-vscode-ws-'))
  try {
    const w = await executeTool('write_file', { path: 'src/demo.js', content: 'const a = 1\nconst b = 2\n' }, { workspaceRoot: ws })
    assert.equal(w.ok, true)

    const r = await executeTool('read_file', { path: 'src/demo.js', start_line: 1, end_line: 2 }, { workspaceRoot: ws })
    assert.equal(r.ok, true)
    assert.match(r.output, /1: const a = 1/)

    const e = await executeTool('edit_file', { path: 'src/demo.js', target: 'const b = 2', replacement: 'const b = 42' }, { workspaceRoot: ws })
    assert.equal(e.ok, true)
    assert.match(fs.readFileSync(path.join(ws, 'src/demo.js'), 'utf8'), /const b = 42/)

    const s = await executeTool('search_code', { pattern: 'const b = 42' }, { workspaceRoot: ws })
    assert.equal(s.ok, true)
    assert.match(s.output, /demo\.js/)

    assert.equal(needsApproval('read_file', 'ask'), false)
    assert.equal(needsApproval('edit_file', 'ask'), true)
    assert.equal(needsApproval('edit_file', 'auto-edit'), false)
    assert.equal(needsApproval('run_command', 'auto-edit'), true)
    assert.equal(needsApproval('run_command', 'full-auto'), false)
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('agent loop system prompt composes Grill-me + Ponytail and SessionStore persists sessions', () => {
  const prompt = buildSystemPrompt({
    workspaceRoot: '/tmp/proj',
    activeFile: '/tmp/proj/app.ts',
    workMode: 'grill',
    ponytailActive: true,
  })
  assert.match(prompt, /Grill-me/)
  assert.match(prompt, /Ponytail/)

  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nq-vscode-sessions-'))
  try {
    const store = new SessionStore(storeDir)
    const s1 = store.create('/tmp/proj')
    s1.title = '测试会话'
    store.save(s1)
    assert.equal(store.list().length, 1)
    assert.equal(store.load(s1.id).title, '测试会话')
  } finally {
    fs.rmSync(storeDir, { recursive: true, force: true })
  }

  // Balanced split never separates an assistant tool call from its tool result.
  const msgs = [
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'read_file', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'c1', name: 'read_file', content: 'ok' },
    { role: 'assistant', content: 'done' },
  ]
  assert.equal(findBalancedSplitIndex(msgs, 2), 1)
})
