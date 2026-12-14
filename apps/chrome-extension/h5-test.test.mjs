import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testReportHtml } from './extension/h5-report.js'
import { parseTestSteps } from './extension/h5-test.js'

test('accepts exact button labels and optional expected text with bounded step counts', () => {
  assert.deepEqual(parseTestSteps(' 查询 | 查询结果 \r\n\n 查看详情 '), [
    { button: '查询', expectation: '查询结果' },
    { button: '查看详情', expectation: undefined },
  ])
  for (const invalid of ['', '查询 | ', '| 查询结果', '查询 | A | B', '查询\n'.repeat(9), 'A'.repeat(121)]) {
    assert.equal(parseTestSteps(invalid), undefined)
  }
})

test('exports report text as inert HTML and embeds only base64 JPEG captures', () => {
  const output = testReportHtml({
    title: 'H5 <report>', summary: 'https://example.test/<script>',
    steps: [
      { title: 'Click <img>', rows: ['<script>alert(1)</script>'], image: 'invalid" onerror="alert(1)' },
      { title: 'Screenshot', rows: [], image: '/9j/4AA=' },
    ],
  }, 'en', 'Screenshot')
  assert.ok(output.includes('H5 &lt;report&gt;'))
  assert.ok(output.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(!output.includes('<script>') && !output.includes('onerror='))
  assert.equal([...output.matchAll(/src="data:image\/jpeg;base64,/g)].length, 1)
})
