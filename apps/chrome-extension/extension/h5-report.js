import { scrub } from './evidence.js'

const outcomes = {
  clicked: 'h5Clicked', passed: 'h5Passed', expectation: 'h5ExpectationMissing',
  missing: 'h5ButtonMissing', ambiguous: 'h5ButtonAmbiguous', blocked: 'h5ButtonBlocked',
  'too-many': 'h5TooManyButtons', interrupted: 'h5Interrupted',
}
const endings = {
  done: 'h5Done', failed: 'h5Failed', stopped: 'h5Stopped', changed: 'h5PageChanged',
  detached: 'h5Detached', debugger: 'h5Debugger', access: 'pageAccess', error: 'h5Error',
  'click-unknown': 'h5ClickUnknown',
}

/** Present only bounded, scrubbed report text to both the panel and HTML exporter. */
export function describeTest(report, text, locale) {
  const steps = report.steps.map((step, index) => {
    const rows = []
    if (step.expectation) rows.push(text('h5Expected', scrub(step.expectation)))
    if (step.notice) rows.push(text(step.notice === 'click-unknown' ? 'h5ClickUnknown' : 'h5NotAttempted'))
    if (!step.requests.length) rows.push(text('h5NoRequests'))
    for (const request of step.requests) {
      const result = [request.status, request.failure ? scrub(request.failure) : undefined, request.ms === undefined ? text('h5Unfinished') : `${request.ms} ms`]
      rows.push(`${request.method} ${request.url} — ${result.filter(value => value !== undefined).join(' · ')}`)
    }
    if (step.truncated) rows.push(text('h5RequestLimit'))
    if (!step.image) rows.push(text(step.imageIssue === 'too-large' ? 'h5ImageLimit' : 'h5ImageUnavailable'))
    return { title: `${index + 1}. ${scrub(step.button)} — ${text(outcomes[step.outcome])}`, rows, image: step.image }
  })
  const allRequests = report.steps.flatMap(step => step.requests)
  const failed = allRequests.filter(request => request.failure || request.status >= 400).length
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'long' }).format(new Date(report.startedAt))
  return {
    title: text('h5TestReport'),
    summary: [
      report.url,
      time,
      text(endings[report.end] ?? 'h5Error'),
      text('h5StepCount', [report.steps.length, report.total]),
      text('h5RequestCount', [allRequests.length, failed]),
    ].join('\n'),
    steps,
  }
}

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = value => value.replace(/[&<>"']/g, char => escapes[char])

/** Produce an offline HTML report from escaped text and bounded JPEG captures. */
export function testReportHtml(report, locale, imageLabel) {
  const blocks = report.steps.map(step => {
    const image = step.image && /^[A-Za-z0-9+/]+={0,2}$/.test(step.image)
      ? `<img alt="${escapeHtml(imageLabel)}" src="data:image/jpeg;base64,${step.image}">`
      : ''
    return `<section><h2>${escapeHtml(step.title)}</h2><pre>${escapeHtml(step.rows.join('\n'))}</pre>${image}</section>`
  })
  return `<!doctype html>
<html lang="${escapeHtml(locale)}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapeHtml(report.title)}</title>
<style>
  :root { color-scheme: light dark; font: 15px/1.6 system-ui, sans-serif; }
  body { max-width: 64rem; padding: 0 1rem; margin: 2rem auto; }
  h1 { font-size: 1.6rem; }
  h2 { font-size: 1.1rem; overflow-wrap: anywhere; }
  section { border-block-start: 1px solid GrayText; padding-bottom: 1rem; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  img { display: block; max-width: 100%; height: auto; border: 1px solid GrayText; }
</style>
<h1>${escapeHtml(report.title)}</h1>
<pre>${escapeHtml(report.summary)}</pre>
${blocks.join('\n')}
</html>`
}
