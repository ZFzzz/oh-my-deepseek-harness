import { safeURL, scrub } from './evidence.js'

const maxSteps = 8
const maxRequests = 40
const screenshotLimit = 1_500_000

/** Each line names one button and may specify visible text after a vertical bar. */
export function parseTestSteps(input) {
  const lines = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (!lines.length || lines.length > maxSteps) return undefined
  const steps = lines.map(line => {
    const [button, expectation, ...extra] = line.split('|').map(value => value.trim())
    if (!button || button.length > 120 || expectation === '' || expectation?.length > 120 || extra.length) return undefined
    return { button, expectation }
  })
  return steps.every(Boolean) ? steps : undefined
}

/** Inspect matching controls in the isolated main frame. Only the click action interacts with the page. */
function pageStep(origin, action, value) {
  if (location.origin !== origin) return 'changed'
  if (action === 'check') return 'ready'
  if (action === 'expect') return document.body?.innerText.includes(value) ? 'matched' : 'missing'

  const candidates = document.querySelectorAll('button, input[type="button"], input[type="submit"], [role="button"], [role="tab"], summary, a[href^="#"]')
  if (candidates.length > 2000) return 'too-many'
  const normalize = value => value.trim().replace(/\s+/g, ' ')
  const blocked = element => element.matches(':disabled') || element.closest('[aria-disabled="true"]')
  const controls = new Map()
  for (const element of candidates) {
    if (!(element instanceof HTMLElement) || element.closest('[inert], [aria-hidden="true"]')) continue
    if (!element.getClientRects().length || getComputedStyle(element).visibility !== 'visible') continue
    const label = element.getAttribute('aria-label') || (element instanceof HTMLInputElement ? element.value : element.innerText)
    const name = normalize(label)
    const matches = controls.get(name)
    if (matches) matches.push(element)
    else controls.set(name, [element])
  }
  if (action === 'suggest') {
    const labels = []
    const readLabels = /^(?:查询|搜索|筛选|查看|展开|加载结果|(?:search|filter)\b|(?:load|view|open|show) (?:results|details)\b)/iu
    const stateChanges = /提交|保存|删除|付款|确认|发布|购买|发送|撤销|重置|\b(?:submit|save|delete|remove|pay|confirm|publish|buy|send|reset|revoke)\b/iu
    for (const [label, [element, duplicate]] of controls) {
      if (duplicate || !label || label.length > 120 || label.includes('|') || blocked(element)) continue
      if (element.matches('input[type="submit"], button[type="submit"], button[type="reset"], a') || stateChanges.test(label)) continue
      if (element instanceof HTMLButtonElement && element.form && element.type !== 'button') continue
      if (element.matches('[role="tab"][aria-selected="true"]')) continue
      if (element.matches('[role="tab"], summary') || readLabels.test(label)) labels.push(label)
      if (labels.length >= value) break
    }
    return labels
  }
  const buttons = controls.get(normalize(value)) ?? []
  if (!buttons.length) return 'missing'
  if (buttons.length > 1) return 'ambiguous'
  const [button] = buttons
  if (blocked(button)) return 'blocked'
  button.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  const rect = button.getBoundingClientRect()
  const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
  if (!hit || !button.contains(hit)) return 'blocked'
  button.click()
  return 'clicked'
}

/**
 * Read candidate steps from the current main document without running them.
 * @param tab - Authorized tab and its current URL.
 * @returns The parser-compatible draft and the document eligible to run it, if any.
 */
export async function suggestH5Steps(tab) {
  const origin = new URL(tab.url).origin
  const [entry] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, func: pageStep, args: [origin, 'suggest', maxSteps],
  })
  if (!entry?.documentId || entry.result === 'changed') throw new Error('page-changed')
  if (!Array.isArray(entry.result) || !entry.result.length) return undefined
  return { documentId: entry.documentId, text: entry.result.join('\n') }
}

class RunStopped extends Error {
  constructor(code, options) {
    super(code, options)
    this.code = code
  }
}

/**
 * Execute one reviewed plan in its starting document. Keeps completed steps and an
 * interrupted step for export, detaches the debugger, and never retries a click.
 * @param options - Starting tab, reviewed steps, cancellation, progress, and optional document identity hooks.
 * @returns The recorded steps and how the run ended.
 */
export async function runH5Test({ tab, steps, signal, progress, documentId, onDocument }) {
  const url = safeURL(tab.url)
  const report = { url, startedAt: new Date().toISOString(), total: steps.length, steps: [] }
  if (!url) return { ...report, end: 'changed' }
  const origin = new URL(url).origin
  const target = { tabId: tab.id }
  const cancel = new AbortController()
  let attached = false
  let mainFrame
  let currentStep
  const requests = new Map()
  const command = (method, params) => chrome.debugger.sendCommand(target, method, params)
  const stop = code => cancel.abort(new RunStopped(code))
  const userStop = () => stop('stopped')
  const onActivate = info => { if (info.windowId === tab.windowId && info.tabId !== tab.id) stop('changed') }
  const onRemove = id => { if (id === tab.id) stop('changed') }
  const onDetach = (source) => {
    if (source.tabId !== tab.id) return
    attached = false
    stop('detached')
  }

  function onEvent(source, method, params) {
    if (source.tabId !== tab.id || cancel.signal.aborted) return
    if ((method === 'Page.frameNavigated' && !params.frame.parentId)
      || (method === 'Page.frameStartedNavigating' && params.frameId === mainFrame
        && ['differentDocument', 'reload', 'reloadBypassingCache', 'restore'].includes(params.navigationType))) {
      stop('changed')
      return
    }
    if (!currentStep) return
    if (method === 'Network.requestWillBeSent') {
      if (params.redirectResponse) complete(params, params.redirectResponse.status)
      if (params.frameId !== mainFrame || !['Fetch', 'XHR'].includes(params.type)) return
      const requestURL = safeURL(params.request.url)
      if (!requestURL) return
      if (currentStep.requests.length >= maxRequests) {
        currentStep.truncated = true
        return
      }
      const row = { url: requestURL, method: params.request.method.slice(0, 20) }
      currentStep.requests.push(row)
      requests.set(params.requestId, { row, started: params.timestamp })
      currentStep.lastActivity = performance.now()
      return
    }
    const entry = requests.get(params.requestId)
    if (!entry) return
    if (method === 'Network.responseReceived') entry.row.status = params.response.status
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      complete(params, entry.row.status, method === 'Network.loadingFailed' ? scrub(params.errorText).slice(0, 120) : undefined)
    }
  }

  function complete(params, status, failure) {
    const entry = requests.get(params.requestId)
    if (!entry) return
    Object.assign(entry.row, { status, ms: Math.max(0, Math.round((params.timestamp - entry.started) * 1000)), failure })
    requests.delete(params.requestId)
    currentStep.lastActivity = performance.now()
  }

  async function checkTab() {
    cancel.signal.throwIfAborted()
    const active = await chrome.tabs.get(tab.id).catch(error => { throw new RunStopped('changed', { cause: error }) })
    cancel.signal.throwIfAborted()
    if (!active.active || !active.url || new URL(active.url).origin !== origin) throw new RunStopped('changed')
  }

  async function inPage(action, value = '') {
    await checkTab()
    const [entry] = await chrome.scripting.executeScript({
      target: documentId ? { tabId: tab.id, documentIds: [documentId] } : { tabId: tab.id },
      func: pageStep, args: [origin, action, value],
    }).catch(error => {
      throw new RunStopped(action === 'click' ? 'click-unknown' : documentId ? 'changed' : 'access', { cause: error })
    })
    cancel.signal.throwIfAborted()
    if (!entry?.documentId || entry.result === 'changed') throw new RunStopped('changed')
    documentId = entry.documentId
    return entry.result
  }

  async function screenshot(step) {
    await inPage('check')
    let image
    try {
      image = await command('Page.captureScreenshot', { format: 'jpeg', quality: 72, captureBeyondViewport: false })
    } catch (error) {
      console.debug('Nous·Quest H5 screenshot:', error.name)
      step.imageIssue = 'unavailable'
      return
    }
    await inPage('check')
    if (!image?.data || image.data.length > screenshotLimit) step.imageIssue = image?.data ? 'too-large' : 'unavailable'
    else step.image = image.data
  }

  signal.addEventListener('abort', userStop, { once: true })
  chrome.tabs.onActivated.addListener(onActivate)
  chrome.tabs.onRemoved.addListener(onRemove)
  chrome.debugger.onDetach.addListener(onDetach)
  chrome.debugger.onEvent.addListener(onEvent)
  try {
    if (signal.aborted) userStop()
    await inPage('check')
    onDocument?.(documentId)
    try {
      await chrome.debugger.attach(target, '1.3')
      attached = true
      await command('Page.enable')
      const { frameTree } = await command('Page.getFrameTree')
      mainFrame = frameTree.frame.id
      await command('Network.enable')
    } catch (error) {
      console.debug('Nous·Quest H5 debugger:', error.name)
      throw new RunStopped('debugger')
    }
    await inPage('check')
    for (const plan of steps) {
      currentStep = { ...plan, outcome: 'interrupted', requests: [], lastActivity: performance.now(), notice: 'not-attempted' }
      report.steps.push(currentStep)
      progress(report.steps.length)
      await inPage('check')
      currentStep.notice = 'click-unknown'
      const outcome = await inPage('click', plan.button)
      delete currentStep.notice
      if (outcome !== 'clicked') {
        currentStep.outcome = outcome
      } else {
        currentStep.outcome = 'clicked'
        const started = performance.now()
        const deadline = started + 5500
        let matched = !plan.expectation
        do {
          await new Promise(resolve => setTimeout(resolve, 120))
          matched = !plan.expectation || await inPage('expect', plan.expectation) === 'matched'
          const now = performance.now()
          if (matched && now - started >= 1000 && !requests.size && now - currentStep.lastActivity >= 350) break
          cancel.signal.throwIfAborted()
        } while (performance.now() < deadline)
        if (plan.expectation) currentStep.outcome = matched ? 'passed' : 'expectation'
      }
      await screenshot(currentStep)
      if (!['clicked', 'passed'].includes(currentStep.outcome)) {
        report.end = 'failed'
        break
      }
      requests.clear()
    }
    report.end ??= 'done'
  } catch (error) {
    report.end = cancel.signal.reason?.code ?? (error instanceof RunStopped ? error.code : 'error')
    if (!(error instanceof RunStopped)) console.debug('Nous·Quest H5 test:', error.name)
  } finally {
    signal.removeEventListener('abort', userStop)
    chrome.tabs.onActivated.removeListener(onActivate)
    chrome.tabs.onRemoved.removeListener(onRemove)
    chrome.debugger.onDetach.removeListener(onDetach)
    chrome.debugger.onEvent.removeListener(onEvent)
    if (attached) await chrome.debugger.detach(target).catch(error => console.debug('Nous·Quest H5 detach:', error.name))
    for (const step of report.steps) delete step.lastActivity
  }
  return report
}
