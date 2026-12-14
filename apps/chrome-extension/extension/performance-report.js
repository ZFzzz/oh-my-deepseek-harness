import { safeURL, scrub } from './evidence.js'

/** Collect the current document's buffered timings without reload or debugger access. */
export function collectPerformance() {
  const navigation = performance.getEntriesByType('navigation')[0]
  const paints = Object.fromEntries(performance.getEntriesByType('paint').map(entry => [entry.name, entry.startTime]))
  const resources = performance.getEntriesByType('resource')
  return {
    url: location.href,
    timing: [
      navigation?.responseStart, paints['first-contentful-paint'],
      navigation?.domContentLoadedEventEnd, navigation?.loadEventEnd,
    ],
    count: resources.length,
    slowest: resources.sort((left, right) => right.duration - left.duration).slice(0, 15).map(entry => ({
      url: entry.name, milliseconds: entry.duration, bytes: entry.transferSize, delivery: entry.deliveryType,
    })),
  }
}

/** Format a shareable report without URL queries, credentials, or fragments. */
export function formatPerformance(sample, message, language) {
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 1 })
  const unavailable = message('reportUnavailable')
  const time = value => Number.isFinite(value) && value > 0 ? message('reportMilliseconds', number.format(value)) : unavailable
  const lines = [message('performance'), scrub(safeURL(sample.url)), '', message('reportNavigation')]
  for (const [index, key] of ['reportTTFB', 'reportFCP', 'reportDOM', 'reportLoad'].entries()) {
    lines.push(`${message(key)}  ${time(sample.timing[index])}`)
  }
  lines.push('', message('reportResources', number.format(sample.count)))
  for (const row of sample.slowest) {
    const url = scrub(safeURL(row.url)) || message('reportNonHttp')
    const bytes = row.bytes > 0 ? message('reportBytes', number.format(row.bytes)) : unavailable
    const delivery = row.delivery === 'cache' ? ` · ${message('reportCached')}` : ''
    lines.push(`${time(row.milliseconds)} · ${bytes}${delivery}  ${url}`)
  }
  lines.push('', message('reportLimit'))
  return lines.join('\n')
}
