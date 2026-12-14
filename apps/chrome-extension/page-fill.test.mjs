import assert from 'node:assert/strict'
import test from 'node:test'
import { parseFillPlan } from './extension/page-fill.js'
import { formatPerformance } from './extension/performance-report.js'

test('only accepts unique known field IDs and bounded literal text', () => {
  const fields = [{ id: 1, label: 'Issue title' }, { id: 2, label: 'Description' }]
  assert.deepEqual(parseFillPlan('[{"id":1,"value":"Hello"},{"id":2,"value":""}]', fields), [
    { id: 1, value: 'Hello' }, { id: 2, value: '' },
  ])
  for (const reply of [
    '[];location.reload()', '{"id":1,"value":"hello"}', '[{"id":1,"value":"Hello","selector":"input"}]',
    '[{"id":3,"value":"unknown"}]', '[{"id":"1","value":"wrong type"}]', '[{"id":1,"value":false}]',
    '[{"id":1,"value":"one"},{"id":1,"value":"two"}]', JSON.stringify([{ id: 1, value: 'x'.repeat(4001) }]),
  ]) assert.equal(parseFillPlan(reply, fields), undefined)
})

test('report omits URL secrets and does not infer caching from zero transfer size', () => {
  const report = formatPerformance({
    url: 'https://user:password@example.com/page?token=private#fragment',
    timing: [12.3, undefined, 60, 0],
    count: 2,
    slowest: [
      { url: 'https://static.example.com/a.js?key=private', milliseconds: 120, bytes: 0 },
      { url: 'https://example.com/b.js', milliseconds: 30, bytes: 0, delivery: 'cache' },
    ],
  }, (key, value) => value === undefined ? key : `${value} ${key}`, 'en-US')
  assert.doesNotMatch(report, /password|private|fragment/)
  assert.match(report, /reportFCP  reportUnavailable/)
  assert.match(report, /reportLoad  reportUnavailable/)
  assert.match(report, /reportUnavailable  https:\/\/static.example.com\/a.js/)
  assert.match(report, /reportCached  https:\/\/example.com\/b.js/)
})
