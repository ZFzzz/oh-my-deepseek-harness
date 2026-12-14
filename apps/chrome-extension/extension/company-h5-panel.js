import { companyReportBundle, loadCompanyTemplates } from './company-h5-report.js'
import { safeURL } from './evidence.js'
import { collectPerformance } from './performance-report.js'
import { parseTestSteps } from './h5-test.js'

const templateKey = 'company-h5:templates'
const planKey = 'company-h5:last-plan'
const plansPrefix = 'company-h5:plans:'
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Own the local company template selection, reusable plan, and Word download. */
export function registerCompanyH5Panel({ el, text, current, injected, stepsInput, setSteps, run }) {
  const status = el('company-status')
  const runButton = el('company-run')
  const input = el('company-templates')
  const exportButton = el('company-export')
  const forgetButton = el('company-forget')
  const plans = el('company-plans')
  const fields = ['company-project', 'company-id', 'company-environment'].map(el)
  let pageRevision = 0
  let templates
  let report
  let active = false
  let runActive = false
  const say = key => { status.textContent = text(key) }
  const sync = () => {
    const busy = active || runActive
    runButton.disabled = busy
    input.disabled = busy
    exportButton.disabled = busy
    forgetButton.disabled = busy
    forgetButton.hidden = !templates
    el('company-load-plan').disabled = busy
    el('company-save-plan').disabled = busy
    plans.disabled = busy
    for (const field of fields) field.readOnly = busy
  }
  const restore = async () => {
    active = true
    sync()
    try {
      const cached = (await chrome.storage.local.get(templateKey))[templateKey]
      if (cached?.length !== 3) return
      templates = cached.map(({ styles, theme, page }) => ({
        styles: encoder.encode(styles), theme: theme && encoder.encode(theme), page,
      }))
      say('companyTemplatesReady')
    } catch (error) {
      console.debug('Nous·Quest company templates:', error.name)
      say('companyTemplatesStorage')
    } finally {
      active = false
      sync()
    }
  }
  void restore()

  input.addEventListener('change', async () => {
    if (active || !input.files?.length) return
    active = true
    sync()
    let prepared
    try {
      prepared = await loadCompanyTemplates([...input.files])
    } catch (error) {
      console.debug('Nous·Quest company templates:', error.name)
      say('companyTemplatesInvalid')
    }
    if (prepared) {
      templates = prepared
      try {
        await chrome.storage.local.set({ [templateKey]: prepared.map(({ styles, theme, page }) => ({
          styles: decoder.decode(styles), theme: theme && decoder.decode(theme), page,
        })) })
        say('companyTemplatesReady')
      } catch (error) {
        console.debug('Nous·Quest company templates:', error.name)
        say('companyTemplatesStorage')
      }
    }
    input.value = ''
    active = false
    sync()
  })

  forgetButton.addEventListener('click', async () => {
    if (active) return
    active = true
    sync()
    try {
      await chrome.storage.local.remove(templateKey)
      templates = undefined
      say('companyTemplates')
    } catch (error) {
      console.debug('Nous·Quest company templates:', error.name)
      say('companyTemplatesStorage')
    } finally {
      active = false
      sync()
    }
  })

  async function onCurrentPage(operation) {
    if (active) return
    active = true
    sync()
    try {
      const tab = await current()
      const url = safeURL(tab.url)
      const key = `${plansPrefix}${url}`
      const records = await chrome.storage.local.get([key, planKey])
      const legacy = records[planKey]
      const saved = records[key] ?? (legacy?.url === url ? [legacy] : [])
      const latest = await current()
      if (!url || latest.id !== tab.id || latest.url !== tab.url) throw new Error('page-changed')
      await operation({ saved, url, key, revision: pageRevision })
    } catch (error) {
      console.debug('Nous·Quest company plan:', error.name)
      say('companyPlanMissing')
    } finally {
      active = false
      sync()
    }
  }

  const identity = ({ details }) => JSON.stringify(details.map(value => value.trim()))
  function renderPlans(url, saved, selection) {
    plans.replaceChildren(...saved.map(item => {
      const option = document.createElement('option')
      option.value = identity(item)
      option.textContent = item.details.filter(Boolean).join(' · ') || text('companyUnnamedPlan')
      return option
    }))
    plans.dataset.page = url
    if (saved.some(item => identity(item) === selection)) plans.value = selection
    el('company-plans-row').hidden = !saved.length
  }

  async function savePlans({ saved, key, url, revision }, steps, details) {
    const plan = { url, steps, details }
    const id = identity(plan)
    const updated = [plan, ...saved.filter(item => identity(item) !== id)].slice(0, 12)
    await chrome.storage.local.set({ [key]: updated })
    if (revision === pageRevision) renderPlans(url, updated, id)
  }

  el('company-load-plan').addEventListener('click', () => {
    void onCurrentPage(({ url, saved }) => {
      const selected = plans.dataset.page === url ? plans.value : undefined
      renderPlans(url, saved, selected)
      const plan = saved.find(item => identity(item) === plans.value)
      if (!plan) { say('companyPlanMissing'); return }
      setSteps(plan.steps)
      fields.forEach((field, index) => { field.value = plan.details[index] })
      say('companyPlanLoaded')
    })
  })

  el('company-save-plan').addEventListener('click', () => {
    const steps = stepsInput.value
    const details = fields.map(field => field.value)
    if (!parseTestSteps(steps)) { say('h5InvalidSteps'); return }
    void onCurrentPage(async page => {
      await savePlans(page, steps, details)
      say('companyPlanSaved')
    })
  })

  function download() {
    const url = URL.createObjectURL(new Blob([report], { type: 'application/zip' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'nousquest-h5-company-reports.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  exportButton.addEventListener('click', () => { if (report) download() })
  runButton.addEventListener('click', async () => {
    if (active) return
    if (!templates) { say('companyTemplates'); return }
    active = true
    sync()
    say('companyGenerating')
    const options = { steps: stepsInput.value, details: fields.map(field => field.value), revision: pageRevision }
    const [project, id, environment] = options.details
    try {
      const result = await run(async tab => {
        options.url = safeURL(tab.url)
        options.performance = await injected(collectPerformance)
        const latest = await current()
        if (tab.id !== latest.id || tab.url !== latest.url) throw new Error('page-changed')
      })
      if (!result) { say('companyRunUnavailable'); return }
      report = await companyReportBundle({ templates, run: result, performance: options.performance, project, id, environment })
      exportButton.hidden = false
      try {
        const { url, steps, details, revision } = options
        const key = `${plansPrefix}${url}`
        const records = await chrome.storage.local.get([key, planKey])
        const legacy = records[planKey]
        await savePlans({ key, url, revision, saved: records[key] ?? (legacy?.url === url ? [legacy] : []) }, steps, details)
        say('companyReportReady')
      } catch (error) {
        console.debug('Nous·Quest company plan:', error.name)
        say('companyReportReadyWithoutPlan')
      }
      download()
    } catch (error) {
      console.debug('Nous·Quest company report:', error.name)
      say('companyReportFailed')
    } finally {
      active = false
      sync()
    }
  })
  return {
    setRunning(value) { runActive = value; sync() },
    clearPlans() {
      pageRevision++
      renderPlans('', [])
    },
  }
}
