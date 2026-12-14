import { safeURL, scrub } from './evidence.js'

/** Observe metadata during user-started capture. Read response contents only through the selected-response action. */
export async function capture(tab, expectedOrigin, onStop) {
  const target = { tabId: tab.id }
  const pending = new Map()
  let mainFrame
  let mainLoader
  const jsonResponses = new Map()
  const events = []
  const scriptIds = new Map()
  const frames = trace => trace?.callFrames?.slice(0, 8).map(frame => ({
    fn: scrub(frame.functionName).slice(0, 100), url: safeURL(frame.url), line: frame.lineNumber + 1, column: frame.columnNumber + 1,
  })).filter(frame => frame.url) ?? []
  const add = event => { events.push(event); if (events.length > 36) events.shift() }
  function event(source, method, data) {
    if (source.tabId !== tab.id || stopped) return
    if (method === 'Page.frameNavigated' && !data.frame.parentId) {
      mainFrame = data.frame.id
      mainLoader = data.frame.loaderId
      jsonResponses.clear()
      if (!sameOrigin(data.frame.url)) void stop(true)
      return
    }
    if (method === 'Debugger.scriptParsed') {
      const url = safeURL(data.url)
      if (url) {
        if (scriptIds.size >= 300) scriptIds.delete(scriptIds.keys().next().value)
        scriptIds.set(url, { id: data.scriptId, map: data.sourceMapURL })
      }
    }
    if (method === 'Runtime.exceptionThrown') {
      const detail = data.exceptionDetails
      add({ kind: 'exception', text: scrub(detail.exception?.description ?? detail.text).slice(0, 500), stack: frames(detail.stackTrace) })
    }
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(data.type)) {
      add({ kind: `console.${data.type}`, text: scrub(data.args.filter(arg => typeof arg.value === 'string').map(arg => arg.value).join(' ')).slice(0, 500), stack: frames(data.stackTrace) })
    }
    if (method === 'Network.requestWillBeSent') {
      if (data.type === 'Document' && mainFrame === data.frameId && !sameOrigin(data.request.url)) {
        void stop(true)
        return
      }
      const url = safeURL(data.request.url)
      if (url) {
        const previous = pending.get(data.requestId)
        if (pending.size >= 240) pending.delete(pending.keys().next().value)
        const api = data.frameId === mainFrame && ['Fetch', 'XHR'].includes(data.type)
        const eligible = api && data.loaderId === mainLoader && sameOrigin(data.request.url)
          && (!data.redirectResponse || previous?.loader === mainLoader)
        pending.set(data.requestId, {
          url, method: data.request.method, start: data.timestamp, stack: frames(data.initiator?.stack), api,
          loader: eligible ? mainLoader : undefined,
        })
      }
    }
    const request = pending.get(data.requestId)
    if (!request) return
    if (method === 'Network.requestServedFromCache') request.cache = true
    if (method === 'Network.responseReceived') {
      request.status = data.response.status
      request.cache = request.cache || data.response.fromDiskCache || data.response.fromPrefetchCache || false
      request.serviceWorker = data.response.fromServiceWorker
      request.json = sameOrigin(data.response.url) && /^application\/(?:[\w.+-]+\+)?json$/i.test(data.response.mimeType)
    }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      pending.delete(data.requestId)
      const { start, loader, json, ...row } = request
      const ms = Math.round((data.timestamp - start) * 1000)
      if (method === 'Network.loadingFinished' && loader && loader === mainLoader && json && row.status >= 200 && row.status < 300) {
        if (jsonResponses.size >= 20) jsonResponses.delete(jsonResponses.keys().next().value)
        jsonResponses.set(data.requestId, {
          size: data.encodedDataLength,
          request: { url: row.url, method: row.method, status: row.status, ms, observedAt: new Date().toISOString() },
        })
      }
      add({ kind: 'request', ...row, ms, ...(method === 'Network.loadingFailed' ? { failure: scrub(data.errorText).slice(0, 180) } : {}) })
    }
  }
  let stopped = false
  const timeout = setTimeout(() => { void stop(true) }, 120000)
  function detached(source) { if (source.tabId === tab.id) void stop(false) }
  function sameOrigin(url) {
    try { return new URL(url).origin === expectedOrigin } catch { return false }
  }
  function updated(tabId, change) {
    if (tabId === tab.id && change.url && !sameOrigin(change.url)) void stop(true)
  }
  async function stop(detach) {
    if (stopped) return
    stopped = true
    jsonResponses.clear()
    clearTimeout(timeout)
    chrome.debugger.onEvent.removeListener(event)
    chrome.debugger.onDetach.removeListener(detached)
    chrome.tabs.onUpdated.removeListener(updated)
    if (detach) await chrome.debugger.detach(target).catch(() => {})
    onStop()
  }

  await chrome.debugger.attach(target, '1.3').catch(async error => { await stop(false); throw error })
  chrome.debugger.onEvent.addListener(event)
  chrome.debugger.onDetach.addListener(detached)
  chrome.tabs.onUpdated.addListener(updated)
  try {
    const current = await chrome.tabs.get(tab.id)
    if (new URL(current.url).origin !== expectedOrigin) throw new Error('tab-changed')
    await chrome.debugger.sendCommand(target, 'Page.enable')
    const result = await chrome.debugger.sendCommand(target, 'Page.getFrameTree')
    mainFrame = result.frameTree.frame.id
    mainLoader = result.frameTree.frame.loaderId
    if (!sameOrigin(result.frameTree.frame.url)) throw new Error('tab-changed')
    await Promise.all(['Debugger.enable', 'Runtime.enable', 'Network.enable'].map(method => chrome.debugger.sendCommand(target, method)))
  } catch (error) { await stop(true); throw error }
  return {
    events,
    scriptIds,
    jsonResponses: () => [...jsonResponses].reverse().map(([id, { request }]) => [id, request]),
    async jsonResponse(id) {
      const selection = jsonResponses.get(id)
      if (!selection) throw new Error('dashboard-response-unavailable')
      if (selection.size > 512 * 1024) throw new Error('dashboard-response-limit')
      const result = await chrome.debugger.sendCommand(target, 'Network.getResponseBody', { requestId: id })
        .catch(error => { throw new Error('dashboard-response-unavailable', { cause: error }) })
      if (jsonResponses.get(id) !== selection) throw new Error('dashboard-response-unavailable')
      if (result.base64Encoded) throw new Error('dashboard-response-unavailable')
      if (new TextEncoder().encode(result.body).byteLength > 512 * 1024) throw new Error('dashboard-response-limit')
      return { request: selection.request, body: result.body }
    },
    async source(url) {
      const script = scriptIds.get(url)
      if (stopped || !script) return undefined
      const result = await chrome.debugger.sendCommand(target, 'Debugger.getScriptSource', { scriptId: script.id })
      return scrub(result.scriptSource).slice(0, 6000)
    },
    stop: () => stop(true),
  }
}
