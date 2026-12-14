/**
 * Loopback discovery, status probe, context push, and SSE back-channel client
 * for the Nous·Quest Desktop IDE Bridge (`nousquest-ide/desktop.json`).
 */

const fs = require('node:fs')
const fsp = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

/**
 * Resolve the user-scoped discovery file path written by Nous·Quest Desktop.
 * @param {NodeJS.Platform} [platform]
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [homeDir]
 * @returns {string}
 */
function resolveDiscoveryPath(platform = process.platform, env = process.env, homeDir = os.homedir()) {
  if (env.NQ_IDE_DISCOVERY_DIR && env.NQ_IDE_DISCOVERY_DIR.trim()) {
    return path.join(env.NQ_IDE_DISCOVERY_DIR.trim(), 'desktop.json')
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'nousquest-ide', 'desktop.json')
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming')
    return path.join(appData, 'nousquest-ide', 'desktop.json')
  }
  const xdg = env.XDG_CONFIG_HOME || path.join(homeDir, '.config')
  return path.join(xdg, 'nousquest-ide', 'desktop.json')
}

/**
 * Read and validate `desktop.json`. Returns `null` if Desktop is not running or invalid.
 * @param {string} [discoveryPath]
 * @returns {Promise<{ port: number, token: string, appVersion?: string, pid?: number } | null>}
 */
async function readDiscoveryInfo(discoveryPath = resolveDiscoveryPath()) {
  try {
    const raw = await fsp.readFile(discoveryPath, 'utf8')
    if (raw.length > 4096) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    if (!Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535) return null
    if (typeof parsed.token !== 'string' || !/^[a-f0-9]{64}$/u.test(parsed.token)) return null
    return {
      port: parsed.port,
      token: parsed.token,
      appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : undefined,
      pid: Number.isInteger(parsed.pid) ? parsed.pid : undefined,
    }
  } catch {
    return null
  }
}

/**
 * Perform a loopback JSON HTTP request to the IDE bridge (bypassing any system HTTP proxy).
 * @param {{ port: number, token: string }} endpoint
 * @param {'GET' | 'POST'} method
 * @param {string} route
 * @param {object} [body]
 * @param {number} [timeoutMs]
 * @returns {Promise<{ status: number, json: any }>}
 */
function bridgeJsonRequest(endpoint, method, route, body, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8')
    const headers = {
      authorization: `Bearer ${endpoint.token}`,
      connection: 'close',
    }
    if (payload !== undefined) {
      headers['content-type'] = 'application/json'
      headers['content-length'] = String(payload.byteLength)
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: endpoint.port,
      path: route,
      method,
      headers,
      timeout: timeoutMs,
    }, (res) => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        try {
          resolve({ status: res.statusCode || 0, json: JSON.parse(text) })
        } catch {
          resolve({ status: res.statusCode || 0, json: null })
        }
      })
    })
    req.on('timeout', () => { req.destroy(new Error('timeout')) })
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

/**
 * Probe the running Desktop IDE Bridge.
 * @param {string} [discoveryPath]
 * @returns {Promise<
 *   | { state: 'connected', port: number, token: string, appVersion?: string, bridgeId?: string }
 *   | { state: 'starting', port: number, token: string, appVersion?: string }
 *   | { state: 'offline' }
 * >}
 */
async function probeDesktopBridge(discoveryPath = resolveDiscoveryPath()) {
  const info = await readDiscoveryInfo(discoveryPath)
  if (!info) return { state: 'offline' }
  try {
    const res = await bridgeJsonRequest(info, 'GET', '/ide-api/status')
    if (res.status === 200 && res.json && res.json.ok === true && res.json.value) {
      if (res.json.value.ready === true) {
        return {
          state: 'connected',
          port: info.port,
          token: info.token,
          appVersion: res.json.value.appVersion || info.appVersion,
          bridgeId: res.json.value.bridgeId,
        }
      }
      return {
        state: 'starting',
        port: info.port,
        token: info.token,
        appVersion: res.json.value.appVersion || info.appVersion,
      }
    }
  } catch {
    // Stale discovery file or desktop restarting.
  }
  return { state: 'offline' }
}

/**
 * Build the authenticated workbench iframe URL for VS Code.
 * @param {{ port: number, token: string }} endpoint
 * @param {string} [workspacePath]
 * @returns {string}
 */
function buildWorkbenchUrl(endpoint, workspacePath) {
  const params = new URLSearchParams()
  params.set('ideToken', endpoint.token)
  params.set('client', 'vscode')
  if (workspacePath) params.set('workspace', workspacePath)
  return `http://127.0.0.1:${endpoint.port}/?${params.toString()}`
}

/**
 * Push a command (e.g. `insert-prompt`, `sync-context`) to the embedded Nous·Quest workbench.
 * @param {{ port: number, token: string }} endpoint
 * @param {object} command
 * @returns {Promise<{ ok: boolean, id?: string, delivered?: boolean, queued?: boolean }>}
 */
async function pushIdeCommand(endpoint, command) {
  const withId = { id: crypto.randomUUID(), ...command }
  const res = await bridgeJsonRequest(endpoint, 'POST', '/ide-api/push', withId, 5000)
  if (res.status === 200 && res.json && res.json.ok === true) {
    return { ok: true, ...res.json.value }
  }
  return { ok: false }
}

/**
 * Subscribe to the IDE Bridge SSE back-channel (`/ide-api/ide-events`) for `open-file` callbacks.
 * @param {{ port: number, token: string }} endpoint
 * @param {(action: any) => void} onAction
 * @param {() => void} [onDisconnect]
 * @returns {() => void}
 */
function subscribeIdeActions(endpoint, onAction, onDisconnect) {
  let disposed = false
  let buffer = ''
  const req = http.request({
    hostname: '127.0.0.1',
    port: endpoint.port,
    path: '/ide-api/ide-events',
    method: 'GET',
    headers: {
      authorization: `Bearer ${endpoint.token}`,
      accept: 'text/event-stream',
    },
  }, (res) => {
    if (res.statusCode !== 200) {
      res.resume()
      if (!disposed && onDisconnect) onDisconnect()
      return
    }
    res.setEncoding('utf8')
    res.on('data', (chunk) => {
      buffer += chunk
      let idx
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data:')) continue
          const jsonText = line.slice(5).trim()
          if (!jsonText) continue
          try { onAction(JSON.parse(jsonText)) } catch {}
        }
      }
    })
    res.on('end', () => {
      if (!disposed && onDisconnect) onDisconnect()
    })
  })
  req.on('error', () => {
    if (!disposed && onDisconnect) onDisconnect()
  })
  req.end()
  return () => {
    disposed = true
    req.destroy()
  }
}

/**
 * Watch the discovery file directory for instant reconnection when Desktop starts or restarts.
 * @param {string} discoveryPath
 * @param {() => void} onChange
 * @returns {() => void}
 */
function watchDiscoveryDirectory(discoveryPath, onChange) {
  const dir = path.dirname(discoveryPath)
  const fileName = path.basename(discoveryPath)
  let watcher = null
  let timer = null
  const trigger = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { timer = null; onChange() }, 250)
  }
  try {
    if (fs.existsSync(dir)) {
      watcher = fs.watch(dir, (_evt, changed) => {
        if (!changed || changed === fileName) trigger()
      })
      watcher.on('error', () => {})
    }
  } catch {
    // Directory may not exist yet; polling covers startup.
  }
  return () => {
    if (timer) clearTimeout(timer)
    if (watcher) {
      try { watcher.close() } catch {}
    }
  }
}

module.exports = {
  resolveDiscoveryPath,
  readDiscoveryInfo,
  probeDesktopBridge,
  buildWorkbenchUrl,
  pushIdeCommand,
  subscribeIdeActions,
  watchDiscoveryDirectory,
}
