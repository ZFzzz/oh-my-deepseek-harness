import { describeTest, testReportHtml } from './h5-report.js'
import { parseTestSteps, runH5Test, suggestH5Steps } from './h5-test.js'
import { registerCompanyH5Panel } from './company-h5-panel.js'

/** Own a single side-panel test run and its local report. */
export function registerH5TestPanel({ el, text, current, injected, canRun, running, stageReport }) {
  const stepsInput = el('h5-steps')
  const status = el('h5-status')
  const results = el('h5-results')
  const exportButton = el('h5-export')
  const attachButton = el('h5-attach')
  const abortButton = el('h5-abort')
  const runButton = el('h5-run')
  const suggestButton = el('h5-suggest')
  const locale = chrome.i18n.getUILanguage()
  let controller
  let report
  let reportPage
  let suggesting = false
  let suggestedPage

  const company = registerCompanyH5Panel({
    el, text, current, injected, stepsInput, run,
    setSteps: value => {
      suggestedPage = undefined
      stepsInput.value = value
    },
  })
  const showError = (error, fallback) => {
    status.textContent = text(error.message === 'page-changed' ? 'h5PageChanged' : error.message === 'page-access' ? 'pageAccess' : fallback)
    console.debug('Nous·Quest H5 panel:', error.name)
  }
  const setBusy = value => {
    suggestButton.disabled = value
    runButton.disabled = value
    stepsInput.readOnly = value
    running(value)
    company.setRunning(value)
  }

  suggestButton.addEventListener('click', async () => {
    if (controller || suggesting) return
    if (!canRun()) {
      status.textContent = text('h5Busy')
      return
    }
    suggesting = true
    setBusy(true)
    status.textContent = text('h5Suggesting')
    const previous = stepsInput.value
    try {
      const tab = await current()
      const draft = await suggestH5Steps(tab)
      const latest = await current()
      if (latest.id !== tab.id || latest.url !== tab.url) throw new Error('page-changed')
      if (stepsInput.value !== previous) {
        status.textContent = ''
        return
      }
      if (!draft) {
        status.textContent = text('h5NoSuggestions')
        return
      }
      suggestedPage = { tabId: tab.id, url: tab.url, documentId: draft.documentId }
      stepsInput.value = draft.text
      status.textContent = text('h5SuggestionsReady')
    } catch (error) {
      showError(error, 'h5SuggestFailed')
    } finally {
      suggesting = false
      setBusy(false)
    }
  })
  stepsInput.addEventListener('input', () => {
    if (!stepsInput.value.trim()) suggestedPage = undefined
  })
  async function run(beforeRun) {
    if (controller || suggesting) return
    if (!canRun()) {
      status.textContent = text('h5Busy')
      return
    }
    const steps = parseTestSteps(stepsInput.value)
    if (!steps) {
      status.textContent = text('h5InvalidSteps')
      return
    }
    controller = new AbortController()
    setBusy(true)
    status.textContent = text('h5Starting')
    try {
      const tab = await current()
      if (suggestedPage && (suggestedPage.tabId !== tab.id || suggestedPage.url !== tab.url)) {
        throw new Error('page-changed')
      }
      abortButton.hidden = false
      results.replaceChildren()
      exportButton.hidden = true
      attachButton.hidden = true
      report = undefined
      reportPage = undefined
      if (beforeRun) await beforeRun(tab)
      const run = await runH5Test({
        tab, steps, signal: controller.signal, documentId: suggestedPage?.documentId,
        onDocument: documentId => { reportPage = { tabId: tab.id, documentId } },
        progress: index => { status.textContent = text('h5Progress', [index, steps.length]) },
      })
      report = describeTest(run, text, locale)
      status.textContent = report.summary
      for (const step of report.steps) {
        const item = document.createElement('details')
        const label = document.createElement('summary')
        label.textContent = step.title
        const rows = document.createElement('pre')
        rows.textContent = step.rows.join('\n')
        item.append(label, rows)
        if (step.image) {
          const image = document.createElement('img')
          image.src = `data:image/jpeg;base64,${step.image}`
          image.alt = text('h5Screenshot')
          item.append(image)
        }
        results.append(item)
      }
      exportButton.hidden = false
      attachButton.hidden = reportPage === undefined || run.steps.length === 0 || run.end === 'changed'
      return run
    } catch (error) {
      showError(error, 'h5Error')
    } finally {
      controller = undefined
      abortButton.hidden = true
      setBusy(false)
    }
  }
  runButton.addEventListener('click', () => { void run() })

  abortButton.addEventListener('click', () => controller?.abort())
  attachButton.addEventListener('click', async () => {
    const reviewed = report
    const page = reportPage
    try {
      const tab = await current()
      if (!reviewed || !page || tab.id !== page.tabId || attachButton.hidden) throw new Error('page-changed')
      const [entry] = await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [page.documentId] }, func: () => true })
        .catch(() => { throw new Error('page-changed') })
      const latest = await current()
      if (entry?.result !== true || latest.id !== tab.id || latest.url !== tab.url || reviewed !== report || attachButton.hidden) {
        throw new Error('page-changed')
      }
      stageReport(reviewed.title, [reviewed.summary, ...reviewed.steps.map(step => [step.title, ...step.rows].join('\n'))].join('\n\n'))
    } catch (error) {
      showError(error, 'h5Error')
    }
  })
  exportButton.addEventListener('click', () => {
    if (!report) return
    const html = testReportHtml(report, locale, text('h5Screenshot'))
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'nousquest-h5-test.html'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  window.addEventListener('pagehide', () => controller?.abort())
  return { clearPlans: () => { attachButton.hidden = true; company.clearPlans() } }
}
