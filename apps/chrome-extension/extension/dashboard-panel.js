import { collectDashboard, dashboardEvidence, dashboardResponse } from './dashboard.js'

/** Register the dashboard preview and attachment controls for the active page. */
export function registerDashboardPanel({ el, text, current, injected, onClick, feedback, addEvidence, getMonitor }) {
  const read = el('dashboard-read')
  const load = el('dashboard-load-response')
  const attach = el('dashboard-attach')
  const results = el('dashboard-result')
  const responsePicker = el('dashboard-response-picker')
  const options = el('dashboard-response')
  let draft
  let responseMonitor
  let batch

  function clearResponses() {
    responseMonitor = undefined
    batch = undefined
    responsePicker.hidden = true
    options.replaceChildren()
  }

  onClick('dashboard-mark', async () => {
    const monitor = getMonitor()
    if (!monitor) { feedback(text('dashboardStartDiagnosis')); return }
    loading(true)
    try {
      const sample = dashboardEvidence(await injected(collectDashboard))
      if (monitor !== getMonitor()) throw new Error('page-changed')
      if (!sample) { feedback(text('dashboardEmpty')); return }
      batch = { since: sample.capturedAt, page: sample.url, filtersAtStart: sample.filters }
      responsePicker.hidden = true
      options.replaceChildren()
      show(sample, 'dashboardPageData')
      feedback(text('dashboardMarked'))
    } finally {
      loading(false)
    }
  }, 'pageAccess')

  function loading(value) {
    read.disabled = value
    load.disabled = value
    attach.disabled = value
  }

  function show(value, title) {
    draft = { value, title }
    el('dashboard-data').value = JSON.stringify(value, null, 1)
    results.hidden = false
  }

  onClick('dashboard-read', async () => {
    loading(true)
    try {
      const sample = dashboardEvidence(await injected(collectDashboard))
      if (!sample) { feedback(text('dashboardEmpty')); return }
      show(sample, 'dashboardPageData')
      if (sample.omitted.length) feedback(text('dashboardPartial'))
    } finally {
      loading(false)
    }
  }, 'pageAccess')

  onClick('dashboard-list-responses', async () => {
    await current()
    responseMonitor = getMonitor()
    const responses = (responseMonitor?.jsonResponses() ?? []).filter(([, row]) => !batch || row.observedAt >= batch.since)
    options.replaceChildren(...responses.map(([id, row]) => {
      const option = document.createElement('option')
      option.value = id
      const observed = new Date(row.observedAt).toLocaleTimeString(chrome.i18n.getUILanguage())
      option.textContent = `${observed} · ${row.method} ${row.url} · ${row.status} · ${text('reportMilliseconds', row.ms)}`
      return option
    }))
    responsePicker.hidden = !responses.length
    if (!responses.length) feedback(text(responseMonitor ? 'dashboardNoResponses' : 'dashboardStartDiagnosis'))
  }, 'pageAccess')

  onClick('dashboard-load-response', async () => {
    const monitor = responseMonitor
    const id = options.value
    loading(true)
    try {
      const tab = await current()
      if (!monitor || monitor !== getMonitor() || !id) throw new Error('dashboard-response-unavailable')
      const { request, body } = await monitor.jsonResponse(id)
      const latest = await current()
      if (responseMonitor !== monitor || getMonitor() !== monitor || tab.id !== latest.id || tab.url !== latest.url) {
        throw new Error('page-changed')
      }
      const sample = dashboardResponse(request, body, batch)
      show(sample, 'dashboardResponseData')
      if (sample.partial) feedback(text('dashboardPartial'))
    } finally {
      loading(false)
    }
  }, 'dashboardResponseUnavailable')

  onClick('dashboard-attach', async () => {
    const selected = draft
    await current()
    if (!selected || draft !== selected) return
    if (!addEvidence(text(selected.title), selected.value, { allowTruncation: false })) {
      feedback(text('dashboardEvidenceFull'), true)
      return
    }
    feedback(text('dashboardAttached'))
  }, 'pageAccess')

  return {
    clearResponses,
    clear() {
      draft = undefined
      results.hidden = true
      el('dashboard-data').value = ''
      clearResponses()
    },
  }
}
