import { createServer } from 'node:http'
import { connect as connectSocket, type Socket } from 'node:net'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startIdeBridge, type IdeBridgeHandle } from '../src/ide-bridge.ts'

describe('IDE loopback bridge', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      if (fn !== undefined) await fn().catch(() => undefined)
    }
  })

  async function startMockHost(): Promise<{ url: string; cookie: string; seenCookies: string[] }> {
    const seenCookies: string[] = []
    const server = createServer((req, res) => {
      seenCookies.push(req.headers.cookie ?? '')
      if (req.url === '/' || req.url === '/index.html') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        })
        res.end('<!doctype html><html><head><title>Nous·Quest</title></head><body><div id="root"></div></body></html>')
        return
      }
      if (req.url === '/api/ping') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, cookie: req.headers.cookie, ideHeader: req.headers['x-nq-ide-token'] ?? null }))
        return
      }
      if (req.url === '/assets/app.js') {
        res.writeHead(200, { 'content-type': 'text/javascript' })
        res.end('console.log("ok")')
        return
      }
      if (req.url === '/plugins/??@deepseek-ai/dsh-client-modules/client.js,@deepseek-ai/dsh-client-ui-chat/client.js&rev=deadbeef') {
        res.writeHead(200, { 'content-type': 'text/javascript' })
        res.end('window.__ModuleLoader__.load({id:"@deepseek-ai/dsh-client-modules"})')
        return
      }
      res.writeHead(404)
      res.end()
    })

    const upgradeSockets = new Set<Socket>()
    server.on('upgrade', (req, socket: Socket) => {
      upgradeSockets.add(socket)
      socket.on('close', () => { upgradeSockets.delete(socket) })
      seenCookies.push(`WS:${req.headers.cookie ?? ''}`)
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
      socket.on('data', (chunk) => {
        socket.write(Buffer.concat([Buffer.from('ECHO:'), chunk]))
      })
    })

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => { resolve() })
    })
    cleanups.push(async () => {
      for (const s of upgradeSockets) s.destroy()
      const closed = new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      server.closeAllConnections()
      await closed
    })
    const addr = server.address()
    if (typeof addr !== 'object' || addr === null) throw new Error('mock host failed to bind')
    return { url: `http://127.0.0.1:${addr.port}/?token=secret-host-launch`, cookie: 'dsh-auth-test=valid-cookie', seenCookies }
  }

  async function startTestBridge(host: { url: string; cookie: string } | undefined): Promise<IdeBridgeHandle> {
    const dir = await mkdtemp(join(tmpdir(), 'nq-ide-bridge-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const bridge = await startIdeBridge({
      directory: dir,
      host: () => host,
      appVersion: '2.3.3',
    })
    cleanups.push(() => bridge.stop())
    return bridge
  }

  it('publishes discovery file and cleans it up on stop', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nq-ide-bridge-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const bridge = await startIdeBridge({ directory: dir, host: () => undefined, appVersion: '2.3.3' })
    const raw = JSON.parse(await readFile(bridge.discoveryPath, 'utf8')) as { port: number; token: string; appVersion: string }
    expect(raw.port).toBe(bridge.port)
    expect(raw.token).toBe(bridge.token)
    expect(raw.token).toMatch(/^[a-f0-9]{64}$/u)
    expect(raw.appVersion).toBe('2.3.3')

    await bridge.stop()
    await expect(stat(bridge.discoveryPath)).rejects.toThrow()
  })

  it('enforces authentication on status, HTML entry, and API proxy', async () => {
    const host = await startMockHost()
    const bridge = await startTestBridge(host)
    const base = `http://127.0.0.1:${bridge.port}`

    expect((await fetch(`${base}/ide-api/status`)).status).toBe(403)
    expect((await fetch(`${base}/ide-api/status`, {
      headers: { authorization: `Bearer ${bridge.token}`, origin: 'https://evil.example' },
    })).status).toBe(403)

    const statusRes = await fetch(`${base}/ide-api/status`, {
      headers: { authorization: `Bearer ${bridge.token}` },
    })
    expect(statusRes.status).toBe(200)
    const statusJson = await statusRes.json() as { ok: boolean; value: { ready: boolean; appVersion: string } }
    expect(statusJson.ok).toBe(true)
    expect(statusJson.value.ready).toBe(true)
    expect(statusJson.value.appVersion).toBe('2.3.3')

    // Root HTML without token is rejected; with token it injects IDE runtime and strips frame restrictions.
    expect((await fetch(`${base}/`)).status).toBe(403)
    const htmlRes = await fetch(`${base}/?ideToken=${bridge.token}&client=vscode`)
    expect(htmlRes.status).toBe(200)
    expect(htmlRes.headers.get('x-frame-options')).toBeNull()
    expect(htmlRes.headers.get('content-security-policy')).not.toContain('frame-ancestors')
    const html = await htmlRes.text()
    expect(html).toContain('data-nq-ide-bridge="1"')
    expect(html).toContain(bridge.token)

    // API proxy forwards host cookie and strips IDE token header.
    expect((await fetch(`${base}/api/ping`)).status).toBe(403)
    const apiRes = await fetch(`${base}/api/ping`, {
      headers: { 'x-nq-ide-token': bridge.token },
    })
    expect(apiRes.status).toBe(200)
    const apiJson = await apiRes.json() as { ok: boolean; cookie: string; ideHeader: string | null }
    expect(apiJson.cookie).toBe(host.cookie)
    expect(apiJson.ideHeader).toBeNull()

    // Static assets are served without cookie dependency for iframe ESM imports.
    const assetRes = await fetch(`${base}/assets/app.js`)
    expect(assetRes.status).toBe(200)

    // Combo plugin bundle URLs (`??...@scope/pkg/client.js&rev=...`) must reach the Host verbatim without URLSearchParams re-encoding.
    const comboRes = await fetch(`${base}/plugins/??@deepseek-ai/dsh-client-modules/client.js,@deepseek-ai/dsh-client-ui-chat/client.js&rev=deadbeef`)
    expect(comboRes.status).toBe(200)
    expect(await comboRes.text()).toContain('@deepseek-ai/dsh-client-modules')
  })

  it('queues and delivers IDE push commands and open-file actions over SSE', async () => {
    const host = await startMockHost()
    const bridge = await startTestBridge(host)
    const base = `http://127.0.0.1:${bridge.port}`

    // Push before workbench connects → should queue cleanly.
    const pushRes = await fetch(`${base}/ide-api/push`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bridge.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'insert-prompt', text: '解释这段代码', source: 'vscode' }),
    })
    expect(pushRes.status).toBe(200)
    const pushJson = await pushRes.json() as { ok: boolean; value: { queued: boolean } }
    expect(pushJson.value.queued).toBe(true)

    // Connect workbench SSE and verify queued event arrives immediately.
    const wbAbort = new AbortController()
    const wbStream = await fetch(`${base}/ide-api/workbench-events?__nq_ide_token=${bridge.token}`, { signal: wbAbort.signal })
    expect(wbStream.status).toBe(200)
    const wbReader = wbStream.body!.getReader()
    const decoder = new TextDecoder()
    let wbText = ''
    while (!wbText.includes('解释这段代码')) {
      const { value, done } = await wbReader.read()
      if (done) break
      wbText += decoder.decode(value, { stream: true })
    }
    wbAbort.abort()
    expect(wbText).toContain('"type":"insert-prompt"')
    expect(wbText).toContain('解释这段代码')

    // Connect IDE SSE and send an open-file action from workbench.
    const ideAbort = new AbortController()
    const ideStream = await fetch(`${base}/ide-api/ide-events`, {
      headers: { authorization: `Bearer ${bridge.token}` },
      signal: ideAbort.signal,
    })
    expect(ideStream.status).toBe(200)
    const ideReader = ideStream.body!.getReader()
    const actionRes = await fetch(`${base}/ide-api/action`, {
      method: 'POST',
      headers: { 'x-nq-ide-token': bridge.token, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'open-file', path: '/tmp/demo.ts', line: 42 }),
    })
    expect(actionRes.status).toBe(200)
    let ideText = ''
    while (!ideText.includes('/tmp/demo.ts')) {
      const { value, done } = await ideReader.read()
      if (done) break
      ideText += decoder.decode(value, { stream: true })
    }
    ideAbort.abort()
    expect(ideText).toContain('"line":42')
  })

  it('tunnels authenticated WebSocket upgrades to the Host with hostCookie', async () => {
    const host = await startMockHost()
    const bridge = await startTestBridge(host)

    const response = await new Promise<string>((resolve, reject) => {
      const socket = connectSocket(bridge.port, '127.0.0.1', () => {
        socket.write([
          `GET /connect?__nq_ide_token=${bridge.token} HTTP/1.1`,
          `Host: 127.0.0.1:${bridge.port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n'))
      })
      let data = ''
      let sentPing = false
      socket.on('data', (chunk) => {
        data += chunk.toString('utf8')
        if (!sentPing && data.includes('101 Switching Protocols')) {
          sentPing = true
          socket.write('hello-ws')
        } else if (data.includes('ECHO:hello-ws')) {
          socket.end()
          resolve(data)
        }
      })
      socket.on('error', reject)
    })

    expect(response).toContain('101 Switching Protocols')
    expect(response).toContain('ECHO:hello-ws')
    expect(host.seenCookies).toContain(`WS:${host.cookie}`)
  })
})
