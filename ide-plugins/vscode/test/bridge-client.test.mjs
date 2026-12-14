import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  resolveDiscoveryPath,
  readDiscoveryInfo,
  probeDesktopBridge,
  buildWorkbenchUrl,
  pushIdeCommand,
  subscribeIdeActions,
} = require('../src/bridge-client.js')
const {
  buildCodeContextPrompt,
  buildDiagnosticsPrompt,
  buildGitReviewPrompt,
} = require('../src/context-formatter.js')

test('resolveDiscoveryPath respects platform defaults and env override', () => {
  assert.equal(
    resolveDiscoveryPath('darwin', {}, '/Users/demo'),
    '/Users/demo/Library/Application Support/nousquest-ide/desktop.json',
  )
  assert.equal(
    resolveDiscoveryPath('win32', { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' }, 'C:\\Users\\demo'),
    'C:\\Users\\demo\\AppData\\Roaming/nousquest-ide/desktop.json'.replaceAll('/', process.platform === 'win32' ? '\\' : '/'),
  )
  assert.equal(
    resolveDiscoveryPath('linux', { NQ_IDE_DISCOVERY_DIR: '/custom/dir' }, '/home/demo'),
    '/custom/dir/desktop.json',
  )
})

test('probeDesktopBridge, pushIdeCommand, and subscribeIdeActions work against loopback bridge', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-vscode-test-'))
  const token = 'a'.repeat(64)
  const receivedPushes = []
  let sseClient = null

  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(403)
      res.end()
      return
    }
    if (req.url === '/ide-api/status' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, value: { ready: true, appVersion: '2.3.3', bridgeId: 'b1' } }))
      return
    }
    if (req.url === '/ide-api/push' && req.method === 'POST') {
      const chunks = []
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        receivedPushes.push(parsed)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, value: { id: parsed.id, delivered: true, queued: false } }))
      })
      return
    }
    if (req.url === '/ide-api/ide-events' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(': connected\n\n')
      sseClient = res
      res.write(`data: ${JSON.stringify({ type: 'open-file', path: '/tmp/foo.ts', line: 18 })}\n\n`)
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const discoveryPath = join(dir, 'desktop.json')
  await writeFile(discoveryPath, JSON.stringify({ version: 1, port, token, appVersion: '2.3.3' }))

  try {
    const info = await readDiscoveryInfo(discoveryPath)
    assert.equal(info.port, port)
    assert.equal(info.token, token)

    const status = await probeDesktopBridge(discoveryPath)
    assert.equal(status.state, 'connected')
    assert.equal(status.appVersion, '2.3.3')

    const url = buildWorkbenchUrl(info, '/repo/app')
    assert.ok(url.includes(`ideToken=${token}`))
    assert.ok(url.includes('client=vscode'))
    assert.ok(url.includes(encodeURIComponent('/repo/app')))

    const pushed = await pushIdeCommand(info, { type: 'insert-prompt', text: 'hello', source: 'vscode' })
    assert.equal(pushed.ok, true)
    assert.equal(receivedPushes.length, 1)
    assert.equal(receivedPushes[0].text, 'hello')

    const action = await new Promise((resolve) => {
      const unsub = subscribeIdeActions(info, (evt) => {
        unsub()
        resolve(evt)
      })
    })
    assert.equal(action.type, 'open-file')
    assert.equal(action.path, '/tmp/foo.ts')
    assert.equal(action.line, 18)
  } finally {
    if (sseClient) sseClient.end()
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
    await rm(dir, { recursive: true, force: true })
  }
})

test('context formatters produce structured markdown prompts', () => {
  const codePrompt = buildCodeContextPrompt({
    filePath: '/repo/src/index.ts',
    workspacePath: '/repo',
    languageId: 'typescript',
    code: 'export const x = 1',
    startLine: 10,
    endLine: 12,
    instruction: '请解释代码',
  })
  assert.ok(codePrompt.includes('src/index.ts:L10-L12'))
  assert.ok(codePrompt.includes('```typescript'))

  const diagPrompt = buildDiagnosticsPrompt({
    filePath: '/repo/src/index.ts',
    workspacePath: '/repo',
    languageId: 'typescript',
    diagnostics: [{ line: 5, severity: 'Error', message: 'Cannot find name x', source: 'ts', code: '2304' }],
  })
  assert.ok(diagPrompt.includes('第 5 行 (Error)'))
  assert.ok(diagPrompt.includes('[ts 2304]'))

  const reviewPrompt = buildGitReviewPrompt('/repo')
  assert.ok(reviewPrompt.includes('/repo'))
})
