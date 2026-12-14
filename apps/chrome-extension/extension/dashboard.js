import { safeURL, scrub } from './evidence.js'

/**
 * Sample rendered dashboard data in the authorized top frame. See the preview
 * for exact coverage. Resource timings are scoped to the document, not its current filters.
 * @returns {object} A bounded sample of the current page and observed requests.
 */
export function collectDashboard() {
  const root = [...document.querySelectorAll('main, [role="main"]')].find(visible) ?? document.body
  const omitted = new Set()
  function visible(node) {
    return node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && !node.closest('[aria-hidden="true"]')
  }
  function clip(text, limit, section) {
    const value = (text ?? '').trim()
    if (value.length > limit) omitted.add(section)
    return value.slice(0, limit)
  }
  function sample(items, limit, section) {
    if (items.length > limit) omitted.add(section)
    return items.slice(0, limit)
  }
  function matching(scope, selector) {
    return [...scope.querySelectorAll(selector)].filter(visible)
  }
  function renderedText(scope, limit, section) {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, node => {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT
      if (node.matches('select, textarea, input, script, style, template, [aria-hidden="true"]')
        || (!visible(node) && getComputedStyle(node).display !== 'contents')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_SKIP
    })
    const parts = []
    let length = 0
    while (walker.nextNode()) {
      const value = walker.currentNode.textContent.replace(/\s+/g, ' ').trim()
      if (!value) continue
      const available = limit - length - Number(parts.length > 0)
      if (available <= 0) { omitted.add(section); break }
      parts.push(clip(value, available, section))
      if (value.length > available) break
      length += value.length + Number(parts.length > 1)
    }
    return parts.join(' ')
  }
  const name = (node, section) => clip(node.getAttribute('aria-label') || node.innerText, 120, section)
  const headings = sample(matching(root, 'h1, h2, h3, [role="heading"]'), 12, 'headings')
    .map(node => name(node, 'headings')).filter(Boolean)
  const filters = []
  for (const node of matching(document, 'select, input[type="date"], input[type="month"], input[type="week"], [role="tab"][aria-selected="true"], [role="combobox"]')) {
    const label = node.getAttribute('aria-label')
      || [...(node.labels ?? [])].filter(visible).map(item => renderedText(item, 120, 'filters')).join(' ')
      || node.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id))
        .filter(item => item && visible(item)).map(item => renderedText(item, 120, 'filters')).join(' ')
    let value
    if (node instanceof HTMLSelectElement) value = [...node.selectedOptions].map(option => option.label).join(', ')
    else if (node instanceof HTMLInputElement) {
      if (!['date', 'month', 'week'].includes(node.type)) continue
      value = node.value
    } else value = node.innerText || (node.getAttribute('role') === 'tab' ? label : '')
    if (value) filters.push({ label: clip(label, 120, 'filters'), value: clip(value, 160, 'filters') })
  }
  const tables = sample(matching(root, 'table, [role="table"], [role="grid"]'), 4, 'tables').map(table => {
    const rowSelector = 'tr, [role="row"]'
    const rows = matching(table, rowSelector)
      .filter(row => row.closest('table, [role="table"], [role="grid"]') === table)
    return {
      label: clip(table.getAttribute('aria-label') || (table.caption && visible(table.caption) ? renderedText(table.caption, 120, 'tables') : ''), 120, 'tables'),
      rows: sample(rows, 18, 'tables').map(row =>
        sample(matching(row, 'th, td, [role="cell"], [role="columnheader"], [role="rowheader"], [role="gridcell"]')
          .filter(cell => cell.closest(rowSelector) === row), 10, 'tables').map(cell => {
          const text = renderedText(cell, 150, 'tables')
          const role = cell.getAttribute('role')
          const header = cell.tagName === 'TH' || role === 'columnheader' || role === 'rowheader'
          const columns = cell.colSpan ?? Number(cell.getAttribute('aria-colspan') || 1)
          const rows = cell.rowSpan ?? Number(cell.getAttribute('aria-rowspan') || 1)
          return header || rows !== 1 || columns !== 1 ? { text, ...(header ? { header } : {}), ...(rows !== 1 ? { rows } : {}), ...(columns !== 1 ? { columns } : {}) } : text
        })),
    }
  }).filter(table => table.rows.some(row => row.length))
  const chartLabels = sample(matching(root, 'canvas, svg[role="img"], svg[aria-label], svg:has(> title), svg:has(text)'), 8, 'chartLabels')
    .map(chart => {
      const text = chart.getAttribute('aria-label') || [...chart.querySelectorAll('title, desc, text')]
        .filter(node => !node.closest('[aria-hidden="true"]') && (!node.matches('text') || visible(node)))
        .map(node => node.textContent).join(' · ')
      return clip(text, 500, 'chartLabels')
    }).filter(Boolean)
  const requests = performance.getEntriesByType('resource')
    .filter(entry => ['fetch', 'xmlhttprequest'].includes(entry.initiatorType))
    .slice().reverse()
  const sampleRequests = sample(requests, 20, 'requests').map(entry => ({
    url: entry.name, type: entry.initiatorType, status: entry.responseStatus || undefined,
    durationMs: Math.round(entry.duration),
  }))
  return {
    url: location.href, title: clip(document.title, 160, 'title'), capturedAt: new Date().toISOString(),
    headings, filters: sample(filters, 12, 'filters'), tables, chartLabels,
    visibleText: visible(root) ? renderedText(root, 4300, 'visibleText') : '',
    requests: sampleRequests, omitted: [...omitted],
  }
}

/**
 * Sanitize the sample and keep the JSON complete under the chat evidence limit.
 * @param {object} sample The sample returned by collectDashboard.
 * @returns {object | undefined} The evidence, or undefined when the page yielded no data.
 */
export function dashboardEvidence(sample) {
  if (!sample) return undefined
  const { url, requests, omitted, ...fields } = sample
  const safeRequests = requests.map(row => ({ ...row, url: safeURL(row.url) })).filter(row => row.url)
  if (!fields.visibleText && !fields.headings.length && !fields.filters.length && !fields.tables.length
    && !fields.chartLabels.length && !safeRequests.length) return undefined
  const result = JSON.parse(JSON.stringify({
    ...fields, url: safeURL(url), requests: safeRequests,
    ...(safeRequests.length ? { requestScope: 'Recent Fetch/XHR entries for this document. Filter or route attribution and response bodies are unavailable.' } : {}),
    omitted,
  }, (_key, value) => typeof value === 'string' ? scrub(value) : value))
  function omit(section) {
    if (!result.omitted.includes(section)) result.omitted.push(section)
  }
  while (JSON.stringify(result, null, 1).length > 14_000) {
    if (result.visibleText.length > 500) {
      result.visibleText = result.visibleText.slice(0, 500)
      omit('visibleText')
    } else if (result.tables.length) {
      const table = result.tables.at(-1)
      if (table.rows.length > 1) table.rows.pop()
      else result.tables.pop()
      omit('tables')
    } else {
      const section = ['requests', 'chartLabels', 'filters', 'headings'].find(item => result[item].length)
      if (!section) return undefined
      result[section].pop()
      omit(section)
    }
  }
  return result
}

/**
 * Prepare one selected JSON response for review, removing common credential fields.
 * @param {object} request The observed request summary.
 * @param {string} body The response text.
 * @param {object} [batch] The filter snapshot and observation start selected by the user.
 * @returns {object} The response evidence, with a flag when only a sample fits.
 */
export function dashboardResponse(request, body, batch) {
  const credential = /^(?:authorization|proxyauthorization|cookie|setcookie|password|passwd|secret|clientsecret|credentials?|tokens?|accesstoken|refreshtoken|idtoken|csrftoken|xsrftoken|apikey|xapikey|(?:session|sso)(?:id|key|token))$/i
  function clean(value, width, depth) {
    if (typeof value === 'string') {
      const text = scrub(value)
      if (text.length > width * 24) partial = true
      return text.slice(0, width * 24)
    }
    if (value === null || typeof value !== 'object') return value
    if (depth === 0) { partial = true; return null }
    if (Array.isArray(value)) {
      if (value.length > width) partial = true
      return value.slice(0, width).map(item => clean(item, width, depth - 1))
    }
    const entries = Object.entries(value).filter(([key]) => !credential.test(key.replace(/[^a-z]/gi, '')))
    if (entries.length > width) partial = true
    return Object.fromEntries(entries.slice(0, width).map(([key, item]) => [scrub(key), clean(item, width, depth - 1)]))
  }
  let parsed
  try { parsed = JSON.parse(body) }
  catch (error) { throw new Error('dashboard-response-unavailable', { cause: error }) }
  if (parsed === null || typeof parsed !== 'object') throw new Error('dashboard-response-unavailable')
  let partial = false
  for (const width of [64, 24, 12, 6, 2]) {
    const data = clean(parsed, width, 16)
    const result = { request, data, partial, ...(batch && { batch: {
      ...batch, attribution: 'The request was observed during this window; its connection to the recorded filters is unverified.',
    } }) }
    if (JSON.stringify(result, null, 1).length <= 14_000) return result
    partial = true
  }
  throw new Error('dashboard-response-limit')
}
