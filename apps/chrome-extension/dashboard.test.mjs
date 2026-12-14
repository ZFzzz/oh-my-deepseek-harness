import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dashboardEvidence, dashboardResponse } from './extension/dashboard.js'

const request = { url: 'https://dashboard.example/api/delivery', method: 'POST', status: 200, ms: 42 }

test('dashboard evidence drops URL queries and keeps complete bounded JSON', () => {
  const sample = {
    url: 'https://dashboard.example/delivery?token=page-secret#month', title: 'Delivery',
    capturedAt: '2026-11-20T04:00:00.000Z', headings: ['Delivery'], filters: [],
    tables: [{ label: 'Metrics', rows: [['Team', 'P85'], ...Array.from({ length: 40 }, () => ['x'.repeat(600), '5.75'])] }],
    chartLabels: [], visibleText: 'x'.repeat(4300), requests: [
      { url: 'https://dashboard.example/api/delivery?key=request-secret', durationMs: 42 },
      { url: 'blob:https://dashboard.example/path', durationMs: 0 },
    ],
    omitted: [],
  }
  const data = dashboardEvidence(sample)
  const json = JSON.stringify(data, null, 1)
  assert.ok(json.length <= 14_000)
  assert.ok(!json.includes('secret'))
  assert.equal(data.url, 'https://dashboard.example/delivery')
  assert.deepEqual(data.requests, [{ url: request.url, durationMs: 42 }])
  assert.ok(data.omitted.includes('tables'))
  assert.deepEqual(data.tables[0].rows[0], ['Team', 'P85'])
})

test('API evidence removes common credential fields and retains metric types', () => {
  const body = JSON.stringify({
    p50: 0, p85: 5.75, targetMet: false, previous: null,
    metadata: { 'Set-Cookie': 'response-secret', note: 'Bearer abc.def', url: 'https://dashboard.example/?token=hidden' },
  })
  assert.deepEqual(dashboardResponse(request, body), {
    request,
    data: {
      p50: 0, p85: 5.75, targetMet: false, previous: null,
      metadata: { note: '[redacted]', url: 'https://dashboard.example/' },
    },
    partial: false,
  })
})

test('oversized arrays retain a bounded prefix and are marked partial', () => {
  const rows = Array.from({ length: 300 }, (_, index) => ({ index, note: 'x'.repeat(300) }))
  const result = dashboardResponse(request, JSON.stringify({ unit: 'days', rows }))
  assert.equal(result.partial, true)
  assert.equal(result.data.unit, 'days')
  assert.ok(result.data.rows.length > 0 && result.data.rows.length < rows.length)
  assert.equal(result.data.rows[0].index, 0)
  assert.ok(JSON.stringify(result, null, 1).length <= 14_000)
})

test('malformed or scalar response bodies cannot become dashboard evidence', () => {
  for (const body of ['<html>', 'null', 'true']) {
    assert.throws(() => dashboardResponse(request, body), { message: 'dashboard-response-unavailable' })
  }
})
