import { collectPRDiff } from './pr-diff.js'
import { scrub } from './evidence.js'

const storeKey = 'nousquest-pr-review'
const maxSource = 2 * 1024 * 1024
const chunkSize = 64 * 1024

/** Mount the resumable review controls. Only metadata is kept in Chrome storage. */
export function registerPRReview({ el, text, current, injected, native, onClick, hasActiveTurn }) {
  const section = el('pr-review')
  const status = el('pr-status')
  const runner = el('pr-run')
  const downloadable = el('pr-export')
  const controls = el('pr-controls')
  const check = el('pr-authorize')
  const progress = el('pr-progress')
  let saved
  let view
  let prepared
  let handling = false
  let stopped = false
  let restored = false
  let restoring = false
  let note = ''

  function render(nextNote = note) {
    note = nextNote
    el('pr-capture').disabled = handling || !restored
    el('pr-import').disabled = handling || !restored
    check.disabled = handling
    check.parentElement.hidden = !prepared
    el('pr-preview').hidden = !prepared
    runner.disabled = !restored || handling || (!saved && !prepared) || (!!prepared && !check.checked) || (!prepared && view?.status === 'done')
    runner.textContent = text(prepared ? 'prStart' : 'prResume')
    downloadable.disabled = handling || !!prepared || !view?.batches
    el('pr-pause').hidden = !handling
    el('pr-pause').disabled = stopped
    progress.hidden = !view || !!prepared
    if (view) {
      progress.max = view.rows
      progress.value = view.reviewed
    }
    el('pr-session').textContent = !prepared && view?.sessionId ? text('desktopSession', view.sessionId) : ''
    const counts = !prepared && view ? [view.label, text('prProgress', [view.reviewed, view.rows, view.batches, view.files, view.skipped]), view.route && `${view.route.provider} / ${view.route.model}`].filter(Boolean).join('\n') : ''
    status.textContent = [note, counts].filter(Boolean).join('\n')
  }

  function stateText() {
    if (view?.issue) {
      const key = { 'pr-row-too-large': 'prRowTooLarge', 'pr-outcome-unknown': 'prOutcomeUnknown', 'pr-batch-failed': 'prBatchFailed' }[view.issue.code]
      return [text(key ?? 'prFailed'), view.issue.detail].filter(Boolean).join(' · ')
    }
    return text(view?.status === 'done' ? 'prDone' : view?.status === 'waiting' ? 'prWaiting' : 'prReady')
  }

  async function perform(run) {
    if (handling || hasActiveTurn()) throw new Error('operation-busy')
    handling = true
    stopped = false
    render(text('prWorking'))
    try { await run() }
    catch (error) {
      render(text('prCheckAfterError'))
      throw error
    } finally {
      handling = false
      render()
    }
  }

  async function prepare(diff, kind, label, tab) {
    if (!diff || diff.length > maxSource || diff.includes('\0')) throw new Error('pr-size')
    const raw = diff.replaceAll('\r\n', '\n')
    if (!/^@@ -\d/m.test(raw) || !/^--- .+\n\+\+\+ /m.test(raw)) throw new Error('pr-invalid-diff')
    const patch = raw.split('\n').map(line => /^[+\- ]/u.test(line) && !/^(--- |\+\+\+ )/u.test(line) ? line[0] + scrub(line.slice(1)) : scrub(line)).join('\n')
    const bytes = new TextEncoder().encode(patch)
    if (bytes.length > maxSource) throw new Error('pr-size')
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    const digest = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
    // Split on Unicode code point boundaries so Native Messaging text encoding is lossless.
    const chunks = []
    for (let i = 0; i < patch.length;) {
      let end = Math.min(i + chunkSize, patch.length)
      if (/^[\uD800-\uDBFF]$/u.test(patch[end - 1]) && end < patch.length) end--
      chunks.push(patch.slice(i, end))
      i = end
    }
    if (chunks.length > 32) throw new Error('pr-size')
    prepared = { tab, chunks, source: { digest, chunks: chunks.length, kind, label: scrub(label).slice(0, 160) || 'PR diff', language: String(chrome.i18n.getUILanguage()).startsWith('zh') ? 'zh' : 'en' } }
    check.checked = false
    el('pr-preview').value = patch
    render(text(kind === 'page' ? 'prPreviewPage' : 'prPreviewPatch', [prepared.source.label, patch.length]))
  }

  onClick('pr-capture', () => perform(async () => {
    const tab = await current()
    const parsed = new URL(tab.url)
    // Enterprise Coding can run on a custom host; match the application route, not the domain.
    if (!/(?:^|\/)(?:git\/merge|merge_requests|pull_requests|pulls|pull-requests)\/\d+(?:[/?#]|$)/iu.test(parsed.pathname + parsed.hash)) throw new Error('pr-page')
    const result = await injected(collectPRDiff)
    if (!result?.diff) throw new Error(result?.error ?? 'pr-no-diff')
    await prepare(result.diff, 'page', parsed.pathname + (parsed.hash.split('?')[0] || ''), tab)
  }), 'prFailed')

  onClick('pr-import', () => el('pr-patch').click(), 'prFailed')
  el('pr-patch').addEventListener('change', () => {
    const file = el('pr-patch').files?.[0]
    el('pr-patch').value = ''
    if (file) void perform(async () => {
      if (file.size > maxSource) throw new Error('pr-size')
      await prepare(await file.text(), 'patch', file.name)
    }).catch(error => render(text(error.message === 'pr-size' ? 'prSize' : 'prInvalidDiff')))
  })
  check.addEventListener('change', () => render())
  el('pr-pause').addEventListener('click', () => {
    stopped = true
    render(text('prPausing'))
  })

  async function restore() {
    restoring = true
    try {
      saved = (await chrome.storage.local.get(storeKey))[storeKey]
      if (saved?.sealed) view = await native({ op: 'pr-get', id: saved.id })
      render(view ? stateText() : saved ? text('prUploadIncomplete') : '')
    } catch {
      render(text('prCheckAfterError'))
    } finally {
      restored = true
      restoring = false
      render()
    }
  }
  section.addEventListener('toggle', () => {
    if (section.open && !restored && !restoring) void restore()
  })

  onClick('pr-run', () => perform(async () => {
    const capabilities = await native({ op: 'status' })
    if (!capabilities.ready) throw new Error('desktop-starting')
    if (!capabilities.prReview) throw new Error('connector-version')
    if (prepared) {
      if (!check.checked) return
      if (prepared.tab) {
        const tab = await current()
        if (tab.id !== prepared.tab.id || tab.url !== prepared.tab.url) throw new Error('page-changed')
      }
      const { chunks, source } = prepared
      const id = saved?.digest === source.digest && !saved.sealed ? saved.id : crypto.randomUUID()
      saved = { id, digest: source.digest, sealed: false }
      view = undefined
      await chrome.storage.local.set({ [storeKey]: saved })
      for (let index = 0; index < chunks.length && !stopped; index++) {
        render(text('prUploading', [index + 1, chunks.length]))
        const receipt = await native({ op: 'pr-put', id, text: chunks[index], index, source })
        if (receipt.sealed) {
          saved = { ...saved, sealed: true }
          await chrome.storage.local.set({ [storeKey]: saved })
          break
        }
      }
      if (!saved.sealed) return render(text('prUploadIncomplete'))
      prepared = undefined
      el('pr-preview').value = ''
    }
    if (!saved) return
    if (!saved.sealed) {
      view = await native({ op: 'pr-get', id: saved.id })
      saved = { ...saved, sealed: true }
      await chrome.storage.local.set({ [storeKey]: saved })
    }
    let retry = true
    let waiting = 0
    while (!stopped && !hasActiveTurn()) {
      view = await native({ op: retry ? 'pr-retry' : 'pr-step', id: saved.id })
      retry = false
      render(stateText())
      if (view.status === 'done' || view.status === 'paused') return
      if (view.status === 'waiting') {
        if (++waiting >= 60) break
        await new Promise(resolve => setTimeout(resolve, 1400))
      } else waiting = 0
    }
    render(text('prPaused'))
  }), 'prFailed')

  onClick('pr-export', () => perform(async () => {
    if (!saved || !view) return
    const lines = [`# ${text('prTitle')} — ${view.label}`, '', text(view.source === 'page' ? 'prPageCoverage' : 'prPatchCoverage'),
      text('prProgress', [view.reviewed, view.rows, view.batches, view.files, view.skipped]),
      `SHA-256: ${view.digest}`, `Model: ${view.route?.provider ?? '?'}/${view.route?.model ?? '?'}`, '']
    if (view.status !== 'done') lines.push(text('prIncompleteReport'), '')
    const address = row => `${row.file} (−${row.old ?? '—'} / +${row.new ?? '—'})`
    for (let index = 0; index < view.batches; index++) {
      if (stopped) return render(text('prPaused'))
      const result = await native({ op: 'pr-result', id: saved.id, index })
      lines.push(`## ${index + 1}. ${address(result.first)} — ${address(result.last)}`, `Session: ${result.sessionId}`, '', result.text, '')
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `nousquest-pr-review-${saved.id.slice(0, 8)}.md`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    render(stateText())
  }), 'prFailed')

  controls.hidden = false
  render()
  return { clearPage: () => {
    if (prepared?.tab) {
      prepared = undefined
      el('pr-preview').value = ''
      check.checked = false
      render(view ? stateText() : '')
    }
  } }
}
