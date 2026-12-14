/** Exercise the real Chromium toolbar action without persistent site permissions. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { unzipSync, zipSync } from 'fflate'
import { createServer as startVite } from 'vite'

const sourceExtension = resolve(process.argv[2] ?? join(import.meta.dirname, '../../chrome-extension/extension'))
const vueDirectory = new URL('../../../website/node_modules/vue/dist/', import.meta.url)
const [vueDev, vueProd] = await Promise.all([
  readFile(new URL('vue.global.js', vueDirectory)),
  readFile(new URL('vue.global.prod.js', vueDirectory)),
])
const root = await realpath(await mkdtemp(join(tmpdir(), 'nousquest-chrome-toolbar-')))
const extension = join(root, 'extension')
const prPatch = '--- a/src/fixture.js\n+++ b/src/fixture.js\n@@ -7 +7 @@\n-return 0\n+return 1\n'
const codingPatch = '--- a/src/fixture.js\n+++ b/src/fixture.js\n@@ -7,2 +9,3 @@\n  heading\n-  old value\n+  new value\n+\n@@ -0,0 +40,1 @@\n+next section\n'
// CODING Enterprise renders two pairs of gutters and code cells per row.
function codingCell(number, marker, code) {
  const css = marker ? ` ${marker}__test` : ''
  return `<th class="diff-line-number__test${css}" data-line-data="${number}"></th><td class="diff-line-code__test${css}"><svg><title>Comment</title></svg><pre>${code}</pre></td>`
}
function codingRow(old, next) {
  return `<tr class="diff-line__test">${codingCell(...old)}${codingCell(...next)}</tr>`
}
const server = createServer((request, response) => {
  if (request.url === '/project/git/merge/124/files') {
    const empty = ['', 'empty', '']
    const gap = '<tr class="diff-line__test hunk__test"><th colspan="3">Expand unchanged lines</th><td></td></tr>'
    const table = rows => `<table class="diff-table__test inline__test split-diff__test"><tbody>${rows}</tbody></table>`
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><title>CODING Enterprise changes</title>
      <div data-path="src/fixture.js"><div>${table(
        codingRow([7, '', ' heading'], [9, '', ' heading'])
        + codingRow([8, 'gd', '  <span>old</span> value'], [10, 'gi', '  <span>new</span> value'])
        + codingRow(empty, [11, 'gi', ''])
        + gap
        + codingRow([31, '', ' skipped context'], [39, '', ' skipped context']).replace('<tr ', '<tr hidden ')
        + codingRow(empty, [40, 'gi', 'next section'])
      )}</div></div>
      <div data-path="src/collapsed.js" hidden>${table(codingRow(empty, [1, 'gi', 'collapsed change']))}</div>`)
    return
  }
  if (request.url === '/git/merge/123') {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><title>PR changes</title><pre>${prPatch}</pre>`)
    return
  }
  if (request.url?.startsWith('/api/delivery?')) {
    response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
    response.end(JSON.stringify({
      unit: 'days', teams: [{ name: 'Payments', p50: 2.25, p85: 5.75 }, { name: 'Web', p50: 3, p85: 8 }],
      access_token: 'fixture-api-secret', meta: { 'X-Api-Key': 'fixture-nested-secret' },
    }))
    return
  }
  if (request.url?.startsWith('/dashboard')) {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    if (request.url.startsWith('/dashboard-empty')) {
      response.end('<!doctype html><title>Empty dashboard</title><main></main>')
      return
    }
    response.end(`<!doctype html><title>Delivery dashboard</title>
      <main>
        <h1>Engineering delivery</h1>
        <label>Team <select><option>All teams</option><option selected>Payments</option></select></label>
        <label>Start date <input type="date" value="2026-10-01"></label>
        <label>API token <input type="password" value="fixture-password"></label>
        <label>Notes <textarea>fixture-textarea</textarea></label>
        <button type="button" onclick="fetch('/api/delivery?key=fixture-dashboard-query', { method: 'POST', body: 'fixture-request-body' })">Apply filters</button>
        <p>Median lead time: 2.25 days</p>
        <p hidden>Hidden dashboard text</p>
        <canvas aria-label="P85 delivery lead time in days"></canvas>
        <table><caption>Delivery by team</caption><tr><th>Team</th><th>P85 (days)</th></tr><tr><td>Payments</td><td>5.75</td></tr></table>
      </main>`)
    return
  }
  if (request.url?.startsWith('/api/test-results?')) {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"message":"Results loaded","private":"fixture-body-secret"}')
    return
  }
  if (request.url === '/api/test-failure') {
    response.writeHead(500, { 'content-type': 'application/json' })
    response.end('{"error":"fixture-failure"}')
    return
  }
  if (request.url === '/vue-dev.js' || request.url === '/vue-prod.js') {
    response.setHeader('content-type', 'text/javascript')
    response.end(request.url === '/vue-dev.js' ? vueDev : vueProd)
    return
  }
  const vue = request.url === '/vue-prod' ? 'prod' : request.url === '/vue-dev' ? 'dev' : undefined
  const heading = request.headers.host.startsWith('localhost:') ? 'Second fixture'
    : request.url === '/other' ? 'Same origin, new document' : 'First fixture'
  response.setHeader('content-type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><title>${heading}</title><h1>${heading}</h1>
    <form id="fixture">
      <label>Issue title <input name="title"></label>
      <label>Description <textarea name="description"></textarea></label>
      <label>API token <input name="api_token"></label>
      <button type="submit">Submit</button>
    </form>
    <aside hidden>Hidden content <h2>Hidden heading</h2></aside>
    <div id="test-h5">
      <button id="load-results" type="button">Load results</button>
      <button id="open-details" type="button">Open details</button>
      <button id="navigate" type="button">Navigate away</button>
      <button type="button">Duplicate</button><button type="button">Duplicate</button>
      <p id="test-result"></p>
    </div>
    <script>
      const result = document.getElementById('test-result')
      document.getElementById('load-results').onclick = async () => {
        const reply = await fetch('/api/test-results?token=fixture-query-secret', {
          headers: { 'x-test-secret': 'fixture-header-secret' }
        }).then(response => response.json())
        result.textContent = reply.message
      }
      document.getElementById('open-details').onclick = async () => {
        history.pushState({}, '', '#details')
        const response = await fetch('/api/test-failure')
        result.textContent = response.ok ? 'Details loaded' : 'Details unavailable'
      }
      document.getElementById('navigate').onclick = () => { location.href = '/other' }
    </script>
    ${vue ? `<div id="vue"></div><script src="/vue-${vue}.js"></script>
    <script>
      const { createApp, h } = Vue
      const Field = { name: 'IssueField', __file: '/local/checkout/IssueField.vue', render: () => h('h2', 'Issue editor') }
      const Form = { name: 'IssueForm', data: () => ({ draft: 'private-vue-state' }),
        render: () => h('section', [h(Field)]) }
      createApp({ name: 'IssueApp', render: () => h('main', [h(Form)]) }).mount('#vue')
    </script>` : ''}`)
})

async function until(read, matches, label) {
  const deadline = Date.now() + 8_000
  let value
  do {
    value = await read()
    if (matches(value)) return value
    await delay(50)
  } while (Date.now() < deadline)
  assert.fail(`${label}: ${JSON.stringify(value)}`)
}

// Playwright does not expose browser side panels as Page objects.
async function attachPanel(connection, targetId) {
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: false })
  let sequence = 0
  return async expression => {
    const id = ++sequence
    const controller = new AbortController()
    const receive = event => event.sessionId === sessionId && JSON.parse(event.message).id === id
    const result = new Promise((resolve, reject) => {
      const listener = event => {
        if (receive(event)) resolve(JSON.parse(event.message))
      }
      controller.signal.addEventListener('abort', () => {
        connection.off('Target.receivedMessageFromTarget', listener)
        reject(controller.signal.reason)
      }, { once: true })
      connection.on('Target.receivedMessageFromTarget', listener)
    })
    const timeout = setTimeout(() => controller.abort(new Error('Side panel evaluation timed out')), 8_000)
    try {
      const [, message] = await Promise.all([connection.send('Target.sendMessageToTarget', {
        sessionId, message: JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }),
      }), result])
      assert.ok(!message.error && !message.result.exceptionDetails, JSON.stringify(message))
      return message.result.result.value
    } finally {
      clearTimeout(timeout)
      controller.abort()
    }
  }
}

let context
try {
  await cp(sourceExtension, extension, { recursive: true })
  const panelScript = join(extension, 'panel.js')
  const panelSource = await readFile(panelScript, 'utf8')
  await writeFile(panelScript, `
    globalThis.desktopStatus = { ok: false, error: 'desktop-unavailable' };
    chrome.runtime.sendNativeMessage = async () => globalThis.desktopStatus;
    globalThis.mockReply = '[{"id":1,"value":"Test issue"},{"id":2,"value":"Steps to reproduce"}]';
    globalThis.prMessages = [];
    chrome.runtime.connectNative = () => {
      let respond;
      return {
        onDisconnect: { addListener() {} },
        onMessage: { addListener(listener) { respond = listener } },
        postMessage(message) {
          if (message.op === 'prompt') globalThis.lastPrompt = message;
          if (message.op.startsWith('pr-')) globalThis.prMessages.push(message);
          const prView = { rows: 2, reviewed: 0, batches: 0, files: 1, skipped: 0, route: { provider: 'fixture', model: 'short' },
            label: '/git/merge/123', source: 'page', digest: 'fixture-digest', status: 'waiting', sessionId: 'pr-fixture-session' };
          const finished = globalThis.prMessages.filter(entry => entry.op === 'pr-retry').length > 1;
          const currentPR = finished ? { ...prView, reviewed: 2, batches: 1, status: 'done' } : prView;
          const value = {
            status: { ready: true, bridgeId: 'mock-bridge', promptImages: true, figmaDesign: true, prReview: true },
            'connector-capabilities': { promptImages: globalThis.oldConnector !== true, figmaDesign: true },
            'figma-design': { source: JSON.stringify({ nodes: { [message.node]: { document: { type: 'FRAME', absoluteBoundingBox: { width: 375 } } } } }) },
            prompt: { sessionId: 'mock-session' },
            poll: { done: true, kind: 'completed', text: globalThis.mockReply },
            'pr-put': { captured: 1, sealed: true },
            'pr-retry': currentPR,
            'pr-step': currentPR,
            'pr-get': currentPR,
            'pr-result': { first: { file: 'src/fixture.js', old: 7 }, last: { file: 'src/fixture.js', new: 7 }, sessionId: prView.sessionId, text: 'Fixture review finding.' },
          }[message.op];
          queueMicrotask(() => respond({ ok: true, value }));
        }
      }
    };
    ${panelSource}
  `)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  const first = `http://127.0.0.1:${port}/`
  const second = `http://localhost:${port}/`
  context = await chromium.launchPersistentContext(join(root, 'browser-profile'), {
    channel: 'chromium', headless: process.env.NQ_CHROME_HEADED !== '1', locale: 'en-US',
    args: ['--enable-unsafe-extension-debugging', '--isolate-origins=https://dds.lanhuapp.com',
      `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 8_000 })
  const id = new URL(worker.url()).host
  const site = context.pages()[0]
  const connection = await context.browser().newBrowserCDPSession()
  const activate = async url => {
    const targets = await connection.send('Target.getTargets', { filter: [{ type: 'tab' }] })
    const tab = targets.targetInfos.find(target => target.url === url)
    assert.ok(tab, `Missing Chromium tab ${url}`)
    await connection.send('Extensions.triggerAction', { id, targetId: tab.targetId })
  }
  const activeURL = () => worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    return tab?.url
  })

  await site.goto(`${first}?key=never-share-this`)
  assert.equal(await activeURL(), undefined)
  await activate(`${first}?key=never-share-this`)
  assert.equal(await activeURL(), `${first}?key=never-share-this`, 'Toolbar action must grant activeTab')
  const panelURL = `chrome-extension://${id}/panel.html`
  const target = await until(async () => (await connection.send('Target.getTargets')).targetInfos.find(item => item.url === panelURL), Boolean, 'Missing side panel')
  const evaluate = await attachPanel(connection, target.targetId)
  const connectionLabel = () => evaluate("document.querySelector('#connection')?.textContent")
  const expectConnection = async key => {
    const localized = await evaluate(`chrome.i18n.getMessage('${key}')`)
    await until(connectionLabel, value => value === localized, `Panel did not show ${key}`)
  }
  await expectConnection('desktopUnavailable')
  const label = () => evaluate("document.querySelector('#page')?.textContent")
  const evidence = () => evaluate("document.querySelector('#evidence').value")
  const read = () => evaluate("document.querySelector('#read').click()")
  await until(label, value => value === first, 'Panel did not show the first site')
  await read()
  await until(evidence, value => value.includes('First fixture'), 'Panel did not read the first site')
  const structure = () => evaluate("document.querySelector('#structure-text').value")
  const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`)
  await site.locator('[name=api_token]').fill('private-form-value')
  await click('structure-read')
  const outline = await until(structure, value => value.includes('<h1> First fixture'), 'Missing page outline')
  assert.match(outline, /<form>\n  <label> Issue title\n    <input type=text>/)
  assert.ok(!outline.includes('Hidden heading') && !outline.includes('private-form-value'))
  await until(evidence, value => value.includes('<form>'), 'Page outline was not staged automatically')
  const outlineDraft = await evidence()
  await click('structure-attach')
  assert.equal(await evidence(), outlineDraft, 'Manually attaching the staged outline created a duplicate')
  await click('vue-read')
  const noVueHint = await evaluate("chrome.i18n.getMessage('noVueTree')")
  await until(structure, value => value === noVueHint, 'Missing empty Vue state')
  assert.equal(await evaluate("document.querySelector('#structure-attach').disabled"), true)
  await evaluate('globalThis.desktopStatus = { ok: true, value: { ready: false } }')
  await expectConnection('desktopStarting')
  await evaluate('globalThis.desktopStatus = { ok: true, value: { ready: true } }')
  await expectConnection('connected')

  await evaluate("document.querySelector('#perf').click()")
  const report = await until(() => evaluate("document.querySelector('#report-text').value"), Boolean, 'Missing performance report')
  const ttfb = await evaluate("chrome.i18n.getMessage('reportTTFB')")
  assert.ok(report.includes(ttfb))
  assert.equal(await evaluate(`{
    const field = document.querySelector('#report-text')
    const scroller = document.querySelector('main')
    document.querySelector('#structure').hidden && document.activeElement === field && field.scrollTop === 0
      && field.getBoundingClientRect().top >= scroller.getBoundingClientRect().top
  }`), true)
  assert.ok(!report.includes('never-share-this'))
  await until(evidence, value => value.includes(ttfb), 'Report was not staged automatically')
  assert.equal(await evaluate('globalThis.lastPrompt'), undefined, 'Generating a report sent it without approval')
  await evaluate("document.querySelector('#question').value = 'Review page evidence'; document.querySelector('#send').click()")
  const pagePrompt = await until(() => evaluate('globalThis.lastPrompt'), Boolean, 'Page evidence was not sent')
  assert.match(pagePrompt.evidence, /<h1> First fixture/)
  assert.ok(pagePrompt.evidence.includes(ttfb) && !pagePrompt.evidence.includes('never-share-this'))

  const h5Status = () => evaluate("document.querySelector('#h5-status').textContent")
  const h5Results = () => evaluate("document.querySelector('#h5-results').textContent")
  const h5Draft = () => evaluate("document.querySelector('#h5-steps').value")
  const clearH5Draft = () => evaluate(`{
    const input = document.querySelector('#h5-steps');
    input.value = '';
    input.dispatchEvent(new Event('input'));
  }`)
  const suggestH5 = async () => {
    await evaluate("document.querySelector('#h5-test').open = true; document.querySelector('#h5-suggest').click()")
    await until(() => evaluate("!document.querySelector('#h5-suggest').disabled"), Boolean, 'H5 planning did not finish')
  }
  const startH5 = async steps => {
    await evaluate(`document.querySelector('#h5-test').open = true;
      document.querySelector('#h5-steps').value = ${JSON.stringify(steps)};
      document.querySelector('#h5-run').click()`)
    await until(() => evaluate("!document.querySelector('#h5-run').disabled"), Boolean, 'H5 test did not finish')
  }
  await site.locator('#test-h5').evaluate(element => {
    element.insertAdjacentHTML('beforeend', [
      '<details><summary>More information</summary>Extra</details>',
      '<button role="tab" type="button" aria-selected="false">Overview</button>',
      '<button role="tab" type="button">Delete account</button>',
      '<button role="tab" type="button">Repeated tab</button><button role="tab" type="button">Repeated tab</button>',
      '<button type="button" aria-hidden="true">Filter</button>',
      '<button type="button" disabled>Search</button>',
    ].join(''))
  })
  await suggestH5()
  assert.equal(await h5Draft(), 'Load results\nOpen details\nMore information\nOverview')
  assert.equal(await site.locator('#test-result').textContent(), '')
  assert.equal(await site.locator('#test-h5 details').getAttribute('open'), null)
  assert.equal(await h5Results(), '')
  assert.equal(site.url(), `${first}?key=never-share-this`)
  await evaluate("document.body.style.maxWidth = '320px'")
  assert.equal(await evaluate(`{
    const row = document.querySelector('#h5-suggest').parentElement;
    const bounds = row.getBoundingClientRect();
    [...row.querySelectorAll('button:not([hidden])')].every(button => {
      const rect = button.getBoundingClientRect();
      return rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right;
    })
  }`), true, 'H5 actions should fit the narrow side panel')
  await evaluate("document.body.style.removeProperty('max-width')")
  await site.reload()
  await startH5('Load results')
  assert.ok((await h5Status()).includes(await evaluate("chrome.i18n.getMessage('h5PageChanged')")))
  assert.equal(await site.locator('#test-result').textContent(), '')
  await site.locator('#test-h5').evaluate(element => { element.hidden = true })
  await suggestH5()
  assert.equal(await h5Status(), await evaluate("chrome.i18n.getMessage('h5NoSuggestions')"))
  assert.equal(await h5Draft(), 'Load results')
  await site.locator('#test-h5').evaluate(element => { element.hidden = false })
  await suggestH5()
  assert.equal(await h5Draft(), 'Load results\nOpen details')
  await startH5('Load results | Results loaded\nOpen details | Details unavailable')
  const h5Report = await h5Results()
  assert.match(h5Report, /GET http:\/\/127\.0\.0\.1:\d+\/api\/test-results — 200 · \d+ ms/)
  assert.match(h5Report, /GET http:\/\/127\.0\.0\.1:\d+\/api\/test-failure — 500 · \d+ ms/, `${await h5Status()}\n${site.url()}\n${h5Report}`)
  assert.ok(!h5Report.includes('fixture-query-secret') && !h5Report.includes('fixture-header-secret') && !h5Report.includes('fixture-body-secret'))
  assert.equal(await site.locator('#test-result').textContent(), 'Details unavailable')
  assert.equal(site.url(), `${first}?key=never-share-this#details`)
  assert.equal(await evaluate("document.querySelectorAll('#h5-results img[src^=\"data:image/jpeg;base64,\"]').length"), 2)
  await evaluate(`document.body.style.maxWidth = '320px';
    for (const row of document.querySelectorAll('#h5-results details')) row.open = true`)
  assert.equal(await until(() => evaluate(`[...document.querySelectorAll('#h5-results img')].every(image =>
    image.naturalWidth > 0 && image.getBoundingClientRect().width <= image.parentElement.clientWidth)`), Boolean, 'Step JPEGs did not render at narrow width'), true)
  await evaluate("document.body.style.removeProperty('max-width')")
  const requestCount = await evaluate("chrome.i18n.getMessage('h5RequestCount', ['2', '1'])")
  assert.ok((await h5Status()).includes(requestCount))
  await click('h5-attach')
  const h5DraftEvidence = await until(evidence, value => value.includes('/api/test-failure'), 'H5 text results did not enter the composer')
  assert.ok(!h5DraftEvidence.includes('base64') && !h5DraftEvidence.includes('fixture-query-secret'))
  await evaluate(`{
    const create = URL.createObjectURL;
    URL.createObjectURL = blob => { void blob.text().then(html => { globalThis.h5Export = html }); return create(blob) };
    document.querySelector('#h5-export').click()
    URL.createObjectURL = create;
  }`)
  const html = await until(() => evaluate("globalThis.h5Export"), Boolean, 'H5 report download was not generated')
  assert.match(html, /Content-Security-Policy/)
  assert.equal([...html.matchAll(/src="data:image\/jpeg;base64,/g)].length, 2)
  assert.ok(!html.includes('never-share-this'))
  await clearH5Draft()
  await startH5('Duplicate\nLoad results')
  const ambiguous = await evaluate("chrome.i18n.getMessage('h5ButtonAmbiguous')")
  assert.ok((await h5Results()).includes(ambiguous))
  assert.equal(await evaluate("document.querySelectorAll('#h5-results details').length"), 1)
  await startH5('Navigate away\nLoad results')
  await site.waitForURL(`${first}other`)
  const changed = await evaluate("chrome.i18n.getMessage('h5PageChanged')")
  assert.ok((await h5Status()).includes(changed))
  assert.equal(await evaluate("document.querySelectorAll('#h5-results img').length"), 0)
  await site.goto(`${first}?key=never-share-this`)
  await until(label, value => value === first, 'Panel did not return to first fixture')
  await suggestH5()
  assert.equal(await h5Draft(), 'Load results\nOpen details')
  const templateNames = ['性能测试报告', '技术测试报告', '用户验收报告']
  const markers = ['系统测试总结', '测试基本信息', '验收环境描述']
  const templateDir = process.env.NQ_TEST_COMPANY_TEMPLATE_DIR
  const templates = await Promise.all(templateNames.map(async (name, index) => {
    const filename = `${name}-模板.docx`
    const bytes = templateDir ? await readFile(join(templateDir, filename)) : zipSync({
      'word/document.xml': Buffer.from(`<w:document><w:p>${markers[index]} fixture-template-example</w:p></w:document>`),
      'word/styles.xml': Buffer.from('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'),
    })
    return [filename, Buffer.from(bytes).toString('base64')]
  }))
  await evaluate(`{
    for (const selector of ['#h5-test', '#company-h5']) document.querySelector(selector).open = true;
    const input = document.getElementById('company-templates');
    const data = new DataTransfer();
    for (const [name, bytes] of ${JSON.stringify(templates)}) data.items.add(new File([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], name));
    input.files = data.files;
    input.dispatchEvent(new Event('change'));
  }`)
  await until(() => evaluate("!document.getElementById('company-forget').hidden"), Boolean, 'Company templates were not loaded')
  const companyStatus = () => evaluate("document.getElementById('company-status').textContent")
  const expectCompanyStatus = async key => {
    const expected = await evaluate(`chrome.i18n.getMessage('${key}')`)
    await until(companyStatus, value => value === expected, `Company plans did not show ${key}`)
  }
  for (const [name, steps] of [['Acceptance fixture A', 'Load results'], ['Acceptance fixture B', 'Open details']]) {
    await evaluate(`document.getElementById('company-project').value = ${JSON.stringify(name)};
      document.getElementById('h5-steps').value = ${JSON.stringify(steps)};
      document.getElementById('company-status').textContent = ''`)
    await click('company-save-plan')
    await expectCompanyStatus('companyPlanSaved')
  }
  assert.deepEqual(await evaluate("[...document.getElementById('company-plans').options].map(option => option.textContent)"),
    ['Acceptance fixture B', 'Acceptance fixture A'])
  await evaluate("document.getElementById('company-plans').selectedIndex = 1")
  await click('company-load-plan')
  await expectCompanyStatus('companyPlanLoaded')
  assert.equal(await h5Draft(), 'Load results')
  await evaluate(`document.getElementById('h5-steps').value = ${JSON.stringify('Load results | Results loaded\nOpen details | Details unavailable')}`)
  await evaluate(`{
    const original = URL.createObjectURL;
    URL.createObjectURL = blob => {
      if (blob.type === 'application/zip') {
        const reader = new FileReader();
        reader.onload = () => { globalThis.localZip = reader.result.split(',')[1] };
        reader.readAsDataURL(blob);
        return '#fixture-download';
      }
      return original(blob);
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.href !== location.href.split('#')[0] + '#fixture-download') click.call(this); };
    document.querySelector('#company-project').value = 'H5 Browser Fixture';
    document.querySelector('#company-environment').value = 'Local fixture';
    document.querySelector('#company-run').click();
  }`)
  const archive = Buffer.from(await until(() => evaluate('globalThis.localZip'), Boolean, 'Company report ZIP was not generated'), 'base64')
  const bundle = unzipSync(archive)
  const evidenceRun = JSON.parse(Buffer.from(bundle['evidence.json']).toString())
  assert.deepEqual(evidenceRun.steps.map(step => [step.button, step.outcome]), [
    ['Load results', 'passed'],
    ['Open details', 'passed'],
  ])
  assert.equal(evidenceRun.steps[0].requests[0].status, 200)
  assert.equal(evidenceRun.steps[1].requests[0].status, 500)
  for (const step of evidenceRun.steps) assert.ok(bundle[step.screenshot]?.length)
  assert.ok(!JSON.stringify(evidenceRun).includes('fixture-query-secret'))
  const reports = ['performance-test-report', 'technical-test-report', 'user-acceptance-report']
  for (const [index, name] of templateNames.entries()) {
    const doc = unzipSync(bundle[`${reports[index]}.docx`])
    const xml = Buffer.from(doc['word/document.xml']).toString()
    assert.ok(xml.includes(name) && xml.includes('H5 Browser Fixture') && xml.includes('Load results'))
    assert.ok(!xml.includes('fixture-template-example') && !xml.includes('fixture-body-secret'))
    assert.ok(doc['word/media/step-1.jpg'].length > 0)
  }
  if (process.env.NQ_TEST_COMPANY_REPORT_ZIP) await writeFile(process.env.NQ_TEST_COMPANY_REPORT_ZIP, archive)
  await clearH5Draft()
  await site.goto(`${first}?key=never-share-this`)
  await until(label, value => value === first, 'Panel did not return to the replica fixture')
  await click('diag')
  await until(() => evaluate("!document.getElementById('capture').hidden"), Boolean, 'Replica request observation did not start')
  await Promise.all([site.waitForResponse(response => response.url().includes('/api/test-results')), site.locator('#load-results').click()])
  await until(async () => { await click('capture'); return evidence() }, value => value.includes('/api/test-results'), 'Diagnostics did not observe the API')
  await evaluate("globalThis.localZip = undefined; document.getElementById('replica').open = true; document.getElementById('replica-export').click()")
  const files = unzipSync(Buffer.from(await until(() => evaluate('globalThis.localZip'), Boolean, 'Replica ZIP not generated'), 'base64'))
  const routes = JSON.parse(Buffer.from(files['src/api-routes.json']).toString())
  const route = routes.find(item => item.url.endsWith('/api/test-results'))
  assert.equal(route.method, 'GET')
  assert.equal(route.status, 200)
  assert.ok(!JSON.stringify(routes).includes('fixture-query-secret'))
  const snapshot = Buffer.from(files['src/snapshot.json']).toString()
  assert.ok(snapshot.includes('First fixture') && !snapshot.includes('private-form-value') && !snapshot.includes('fixture-header-secret'))
  assert.ok(!snapshot.includes('"style"'))
  await click('diag')
  const diagnosisLabel = await evaluate("chrome.i18n.getMessage('diagnose')")
  await until(() => evaluate("document.getElementById('diag').textContent"), value => value === diagnosisLabel, 'Diagnostics did not stop')
  const replica = join(root, 'replica')
  const modules = join(replica, 'node_modules')
  await mkdir(modules, { recursive: true })
  await Promise.all([
    symlink(dirname(fileURLToPath(import.meta.resolve('vite/package.json'))), join(modules, 'vite'), 'junction'),
    symlink(fileURLToPath(new URL('..', vueDirectory)), join(modules, 'vue'), 'junction'),
    ...Object.entries(files).map(async ([name, bytes]) => {
      const path = join(replica, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, bytes)
    }),
  ])
  const replicaServer = await startVite({ root: replica, server: { port: 0 } })
  try {
    await replicaServer.listen()
    const page = await context.newPage()
    await page.goto(replicaServer.resolvedUrls.local[0])
    await page.getByRole('heading', { name: 'First fixture' }).waitFor({ timeout: 8_000 })
    await page.getByRole('button', { name: '运行 Mock' }).first().click()
    await page.getByText(/200 .*"mock":true/).waitFor()
    await page.close()
    await site.bringToFront()
  } finally {
    await replicaServer.close()
  }
  await until(label, value => value === first, 'Panel did not return to the test page after preview')
  await site.locator('#test-result').evaluate(node => { node.textContent = '' })
  await evaluate(`document.querySelector('#h5-steps').value = 'Load results | Never matches\\nOpen details';
    document.querySelector('#h5-run').click()`)
  await until(() => site.locator('#test-result').textContent(), value => value === 'Results loaded', 'H5 click did not run before cancellation')
  await click('h5-abort')
  const stopped = await evaluate("chrome.i18n.getMessage('h5Stopped')")
  await until(h5Status, value => value.includes(stopped), 'H5 stop was not reported')
  assert.equal(await evaluate("document.querySelectorAll('#h5-results details').length"), 1)
  assert.equal(site.url(), `${first}?key=never-share-this`)

  const requestPlan = async () => {
    await evaluate(`document.querySelector('#question').value = 'Enter a test issue';
      document.querySelector('#plan-request').click()`)
    await until(() => evaluate("!document.querySelector('#plan').hidden"), Boolean, 'Fill plan was not shown')
  }
  await requestPlan()
  const fields = JSON.parse(await evaluate("globalThis.lastPrompt.evidence"))
  assert.deepEqual(fields.map(field => field.label), ['Issue title', 'Description'])
  const title = site.locator('[name=title]')
  assert.equal(await title.inputValue(), '', 'The form changed before approval')
  await evaluate("document.querySelector('#plan-apply').click()")
  await until(() => title.inputValue(), value => value === 'Test issue', 'Title was not filled')
  assert.equal(await site.locator('[name=description]').inputValue(), 'Steps to reproduce')
  assert.equal(site.url(), `${first}?key=never-share-this`)
  await requestPlan()
  await title.fill('User edit')
  await evaluate("document.querySelector('#plan-apply').click()")
  await until(() => evaluate("document.querySelector('#status').dataset.error"), value => value === 'true', 'Stale fill did not fail')
  assert.equal(await title.inputValue(), 'User edit')
  await requestPlan()

  await site.goto(`${first}other`)
  await until(() => evidence(), value => value === '', 'Previous document evidence survived same-origin navigation')
  assert.equal(await evaluate("document.querySelector('#plan').hidden"), true)
  assert.equal(await evaluate("document.querySelector('#report').hidden"), true)
  assert.equal(await title.inputValue(), '')
  await read()
  await until(evidence, value => value.includes('Same origin, new document'), 'Panel did not follow the newly loaded document')
  await site.reload()
  await until(evidence, value => value === '', 'Previous document evidence survived a reload')

  const dashboardURL = `${first}dashboard?key=fixture-page-query`
  await site.goto(dashboardURL)
  await until(label, value => value === `${first}dashboard`, 'Panel did not follow the dashboard')
  assert.equal(await evaluate("document.getElementById('company-plans-row').hidden"), true)
  await click('company-load-plan')
  await expectCompanyStatus('companyPlanMissing')
  assert.equal(await evaluate("document.getElementById('company-plans').options.length"), 0)
  const dashboardData = () => evaluate("document.getElementById('dashboard-data').value")
  const status = () => evaluate("document.getElementById('status').textContent")
  const expectStatus = async key => {
    const expected = await evaluate(`chrome.i18n.getMessage('${key}')`)
    await until(status, value => value === expected, `Dashboard did not show ${key}`)
  }
  await evaluate("document.getElementById('dashboard').open = true")
  await click('dashboard-list-responses')
  await expectStatus('dashboardStartDiagnosis')
  const applyFilters = () => Promise.all([
    site.waitForResponse(response => response.url().includes('/api/delivery')),
    site.getByRole('button', { name: 'Apply filters' }).click(),
  ])
  await applyFilters()
  await site.waitForFunction(() => performance.getEntriesByType('resource').some(row => row.name.includes('/api/delivery')))
  await click('dashboard-read')
  const pageData = JSON.parse(await until(dashboardData, Boolean, 'Dashboard preview did not render'))
  assert.equal(pageData.url, `${first}dashboard`)
  assert.deepEqual(pageData.filters, [{ label: 'Team', value: 'Payments' }, { label: 'Start date', value: '2026-10-01' }])
  assert.deepEqual(pageData.tables[0].rows[0], [{ text: 'Team', header: true }, { text: 'P85 (days)', header: true }])
  assert.deepEqual(pageData.tables[0].rows[1], ['Payments', '5.75'])
  assert.deepEqual(pageData.chartLabels, ['P85 delivery lead time in days'])
  assert.match(pageData.visibleText, /Median lead time: 2.25 days/)
  assert.ok(!/fixture-|Hidden dashboard text|All teams/.test(await dashboardData()))
  assert.equal(pageData.requests[0].url, `${first}api/delivery`)
  assert.equal(await evidence(), '')
  await evaluate("document.body.style.maxWidth = '320px'")
  assert.equal(await evaluate(`[...document.querySelectorAll('#dashboard button:not(#dashboard-load-response), #dashboard textarea')]
    .every(element => element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().right <= 320)`), true)
  await evaluate("document.body.style.removeProperty('max-width')")
  await click('dashboard-attach')
  await expectStatus('dashboardAttached')
  await click('diag')
  await until(() => evaluate("!document.getElementById('capture').hidden"), Boolean, 'Dashboard diagnostics did not start')
  await click('dashboard-list-responses')
  await expectStatus('dashboardNoResponses')
  await applyFilters()
  await until(async () => {
    await click('dashboard-list-responses')
    return evaluate("document.querySelectorAll('#dashboard-response option').length")
  }, Boolean, 'The response before the collection marker was not captured')
  await click('dashboard-mark')
  await expectStatus('dashboardMarked')
  await click('dashboard-list-responses')
  await expectStatus('dashboardNoResponses')
  await site.locator('select').selectOption({ label: 'All teams' })
  await applyFilters()
  await site.evaluate(url => fetch(url).then(response => response.text()), `${second}api/delivery?key=fixture-cross-origin`)
  await until(async () => {
    await click('dashboard-list-responses')
    return evaluate("document.querySelectorAll('#dashboard-response option').length")
  }, Boolean, 'Same-origin JSON did not appear')
  const options = await evaluate("[...document.querySelectorAll('#dashboard-response option')].map(option => option.textContent)")
  assert.equal(options.length, 1)
  assert.ok(options[0].includes(`${first}api/delivery`) && !options[0].includes('fixture-'))
  await evaluate("document.body.style.maxWidth = '320px'")
  assert.equal(await evaluate(`[...document.querySelectorAll('#dashboard-response-picker button, #dashboard-response-picker select')]
    .every(element => element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().right <= 320)`), true)
  await evaluate("document.body.style.removeProperty('max-width')")
  await click('dashboard-load-response')
  const responseData = JSON.parse(await until(dashboardData, value => value.includes('"request"'), 'Selected JSON did not appear'))
  assert.equal(responseData.request.method, 'POST')
  assert.equal(responseData.data.teams[1].p85, 8)
  assert.equal(responseData.partial, false)
  assert.deepEqual(responseData.data.meta, {})
  assert.deepEqual(responseData.batch.filtersAtStart, pageData.filters)
  assert.match(responseData.batch.attribution, /unverified/)
  assert.ok(Date.parse(responseData.request.observedAt) >= Date.parse(responseData.batch.since))
  assert.ok(!/fixture-/.test(await dashboardData()))
  assert.ok(!(await evidence()).includes('"teams"'), 'Unreviewed response was attached')
  await click('dashboard-attach')
  await until(evidence, value => value.includes('"teams"'), 'The selected response was not attached')
  await evaluate(`document.getElementById('question').value = 'Compare P85 by team in days';
    document.getElementById('send').click()`)
  const dashboardPrompt = await until(() => evaluate("globalThis.lastPrompt"), value => value?.question === 'Compare P85 by team in days', 'The analysis question did not reach the desktop bridge')
  assert.match(dashboardPrompt.evidence, /Delivery by team/)
  assert.match(dashboardPrompt.evidence, /"p85": 8/)
  assert.ok(!/fixture-/.test(dashboardPrompt.evidence))
  await until(() => evaluate("!document.getElementById('send').disabled"), Boolean, 'The dashboard turn did not settle')
  await click('diag')
  await until(() => evaluate("document.getElementById('dashboard-response-picker').hidden"), Boolean, 'Stopped capture left stale responses available')
  await site.goto(`${first}dashboard-empty`)
  await until(dashboardData, value => value === '', 'Dashboard data survived navigation')
  assert.equal(await evaluate("document.getElementById('dashboard-response-picker').hidden"), true)
  await click('dashboard-read')
  await expectStatus('dashboardEmpty')

  for (const mode of ['dev', 'prod']) {
    await site.goto(`${first}vue-${mode}`)
    await until(label, value => value === `${first}vue-${mode}`, 'Panel did not follow Vue page')
    await click('vue-read')
    const tree = await until(structure, value => value.includes('IssueApp'), `Missing Vue ${mode} tree`)
    assert.match(tree, /^IssueApp \[Vue 3\]\n  IssueForm\n    IssueField — IssueField\.vue$/)
    assert.ok(!tree.includes('/local/checkout') && !tree.includes('private-vue-state'))
    await until(evidence, value => value.includes('IssueField.vue'), 'Vue tree was not staged automatically')
  }
  await site.goto(second)
  assert.equal(await activeURL(), undefined)
  await until(structure, value => value === '', 'Previous Vue snapshot survived navigation')
  const accessHint = await evaluate("chrome.i18n.getMessage('pageAccess')")
  await click('vue-read')
  await until(() => evaluate("document.querySelector('#status').textContent"), value => value === accessHint, 'Vue inspection did not request access')
  assert.equal(await structure(), '')
  await read()
  await until(() => evaluate("document.querySelector('#status').textContent"), value => value === accessHint, 'Panel did not request access')
  assert.ok(!(await evidence()).includes('Second fixture'))

  await activate(second)
  await until(label, value => value === second, 'Panel did not switch to the newly authorized site')
  await read()
  const preview = await until(evidence, value => value.includes('Second fixture'), 'Panel did not read the second site')
  assert.ok(!preview.includes('First fixture') && !preview.includes('Same origin, new document'))

  const lanhu = 'https://lanhuapp.com/design-fixture'
  const figma = 'https://www.figma.com/design/FileKey/fixture?node-id=1-2'
  const lanhuCode = 'https://lanhuapp.com/code-fixture'
  const lanhuBrokenCode = lanhuCode + '-broken'
  const dds = 'https://dds.lanhuapp.com/code-fixture'
  const asset = 'https://alipic.lanhuapp.com/design-fixture.png'
  const missingAsset = 'https://alipic.lanhuapp.com/missing-design-fixture.png'
  const pixel = await site.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 4
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, 4, 4)
    return canvas.toDataURL().split(',')[1]
  })
  await context.route(asset, route => route.fulfill({ contentType: 'image/png', body: Buffer.from(pixel, 'base64') }))
  await context.route(missingAsset, route => route.fulfill({ status: 404 }))
  await context.route(url => url.href === lanhuCode || url.href === lanhuBrokenCode, route => route.fulfill({
    contentType: 'text/html',
    body: `<iframe id="dds" src="${dds}${route.request().url() === lanhuBrokenCode ? '?broken' : ''}#/?version_id=fixture"></iframe>`,
  }))
  await context.route(url => url.origin + url.pathname === dds, route => route.fulfill({
    contentType: 'text/html',
    body: `<div class="design-preview"><img src="${asset}"></div>
      <iframe id="iframePreview" srcdoc='<!doctype html><style>body{margin:0}.page{position:relative;width:2px;height:2px}</style>
      <div class="page"><img src="${new URL(route.request().url()).search ? missingAsset : asset}" width="2" height="2"><button style="position:absolute;left:0;top:0;width:1px;height:1px;background:red;border:0;padding:0" aria-label="Filter"></button></div>'></iframe>`,
  }))
  await site.goto(lanhuCode)
  await activate(lanhuCode)
  await until(label, value => value === lanhuCode, 'Panel did not switch to the Lanhu code page')
  await click('design-frame-read')
  const expectedDiff = await evaluate("chrome.i18n.getMessage('lanhuSummary', ['2', '2', '1', '4', '16', '25.00', '4', '4'])")
  await until(() => evaluate("document.querySelector('#lanhu-summary').textContent || document.querySelector('#status').textContent"),
    value => value === expectedDiff, 'Lanhu code preview did not compare at the original 2x resolution')
  await site.goto(lanhuBrokenCode)
  await activate(lanhuBrokenCode)
  await until(label, value => value === lanhuBrokenCode, 'Panel did not switch to the broken Lanhu preview')
  assert.equal(await evaluate("document.querySelector('#lanhu-result').hidden"), true)
  await click('design-frame-read')
  const assetHint = await evaluate("chrome.i18n.getMessage('lanhuAssetDecode')")
  await until(() => evaluate("document.querySelector('#status').textContent"), value => value === assetHint,
    'Missing asset did not prevent the comparison')
  assert.equal(await evaluate("document.querySelector('#lanhu-result').hidden"), true)
  await context.route(lanhu, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>该设计图无标注</h1><div style="position:fixed;inset:100px 0 0;background:#db514d"></div>' }))
  await context.route(figma, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<p id="inspector">width: 375px; gap: 12px;</p>' }))
  await site.goto(lanhu)
  await activate(lanhu)
  await until(label, value => value === lanhu, 'Panel did not switch to the design page')
  assert.equal(await evaluate("document.querySelector('#lanhu-result').hidden"), true)
  await evaluate("document.querySelector('#design').open = true; globalThis.lastPrompt = undefined")
  const statusText = () => evaluate("document.querySelector('#status').textContent")
  await click('design-frame-read')
  const codeHint = await evaluate("chrome.i18n.getMessage('lanhuOpenCode')")
  await until(statusText, value => value === codeHint, 'Missing Lanhu code preview notice')
  const hint = await evaluate("chrome.i18n.getMessage('designUnannotated')")
  await click('design-read')
  await until(statusText, value => value === hint, 'Missing Lanhu no-annotations notice')
  await click('design-capture')
  await until(() => evaluate("document.querySelector('#design-source').naturalWidth"), Boolean, 'Missing design screenshot')
  await evaluate(
    "document.body.style.maxWidth = '320px';" +
    "{ const image = document.querySelector('#design-source'); const r = image.getBoundingClientRect();" +
    " image.setPointerCapture = () => {};" +
    " for (const [type, x, y] of [['pointerdown', .25, .5], ['pointerup', .75, .75]]) {" +
    "   image.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, clientX: r.left + r.width * x, clientY: r.top + r.height * y })); } }",
  )
  await until(() => evaluate("document.querySelector('#design-crop').naturalWidth"), Boolean, 'Missing cropped screenshot')
  assert.deepEqual(await evaluate(
    "{ const image = document.querySelector('#design-crop'); const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d');" +
    " ctx.drawImage(image, 0, 0, 1, 1); Array.from(ctx.getImageData(0, 0, 1, 1).data) }",
  ), [219, 81, 77, 255], 'Crop must contain the fixture artboard pixels')
  assert.equal(await evaluate("document.querySelector('#design-crop').width <= document.querySelector('#design-controls').clientWidth"), true)
  const comparison = () => evaluate("document.querySelector('#design-compare-result').textContent")
  const compareCrop = mode => evaluate(
    "{ const image = document.querySelector('#design-crop'); const canvas = document.createElement('canvas');" +
    " const ctx = canvas.getContext('2d'); const input = document.querySelector('#design-compare-file');" +
    " canvas.width = image.naturalWidth + Number(" + JSON.stringify(mode === 'size') + "); canvas.height = image.naturalHeight;" +
    " ctx.drawImage(image, 0, 0); if (" + JSON.stringify(mode === 'pixel') + ") { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); }" +
    " canvas.toBlob(blob => { const dt = new DataTransfer(); dt.items.add(new File([blob], 'implementation.png', { type: 'image/png' }));" +
    " input.files = dt.files; input.dispatchEvent(new Event('change')); }); }",
  )
  const pixels = await evaluate("(document.querySelector('#design-crop').naturalWidth * document.querySelector('#design-crop').naturalHeight).toLocaleString()")
  for (const [mode, count] of [['same', '0'], ['pixel', '1']]) {
    await compareCrop(mode)
    const expected = await evaluate("chrome.i18n.getMessage('designCompareResult', " + JSON.stringify([count, pixels]) + ")")
    await until(comparison, value => value === expected, 'Unexpected pixel difference count')
  }
  await compareCrop('size')
  const mismatch = await evaluate("{ const image = document.querySelector('#design-crop'); const w = image.naturalWidth; const h = image.naturalHeight; chrome.i18n.getMessage('designCompareSize', [w, h, w + 1, h].map(String)) }")
  await until(comparison, value => value === mismatch, 'Comparison must reject mismatched dimensions')
  assert.equal(await evaluate("document.querySelector('#design-attached').hidden"), true)
  await click('design-image-attach')
  await until(() => evaluate("!document.querySelector('#design-attached').hidden"), Boolean, 'Missing attached image preview')
  assert.equal(await evaluate('globalThis.lastPrompt'), undefined, 'Preview must never submit to the desktop')
  await evaluate("globalThis.oldConnector = true; document.querySelector('#question').value = 'Recreate the artboard'; document.querySelector('#send').click()")
  const upgrade = await evaluate("chrome.i18n.getMessage('connectorVersion')")
  await until(statusText, value => value === upgrade, 'Missing old connector error')
  assert.equal(await evaluate('globalThis.lastPrompt'), undefined)
  await evaluate("globalThis.oldConnector = false; document.querySelector('#send').click()")
  const imagePrompt = await until(() => evaluate('globalThis.lastPrompt'), Boolean, 'Design image was not sent')
  assert.equal(imagePrompt.image.mediaType, 'image/png')
  assert.match(imagePrompt.image.data, /^iVBORw0KGgo/)
  assert.equal(imagePrompt.evidence, '')
  await site.goto(figma)
  await activate(figma)
  await until(label, value => value === figma.split('?')[0], 'Panel did not switch to the Figma fixture')
  assert.equal(await evaluate("document.querySelector('#design-source').hasAttribute('src')"), false)
  assert.equal(await evaluate("document.querySelector('#design-attached').hidden"), true)
  await site.locator('#inspector').evaluate(element => window.getSelection().selectAllChildren(element))
  await evaluate("document.querySelector('#design').open = true")
  await click('design-read')
  await until(() => evaluate("document.querySelector('#design-attributes').value"), value => value === 'width: 375px; gap: 12px;', 'Annotation values did not reach the review')
  assert.equal(await evidence(), '')
  await click('design-text-attach')
  await until(evidence, value => value.includes('width: 375px; gap: 12px;') && value.includes('Figma'), 'Fixture annotations did not reach the composer')
  await evaluate('globalThis.lastPrompt = undefined')
  await click('design-frame-read')
  const frameSource = await until(() => evaluate("document.querySelector('#design-frame-json').value"), value => value.includes('absoluteBoundingBox'), 'Figma source did not reach the side panel')
  assert.equal(await evaluate('globalThis.lastPrompt'), undefined)
  assert.equal(await evaluate("document.querySelector('#design-frame-attached').hidden"), true)
  await click('design-frame-attach')
  await until(() => evaluate("!document.querySelector('#design-frame-attached').hidden"), Boolean, 'Figma source did not attach')
  await evaluate("document.querySelector('#question').value = 'Recreate this frame'; document.querySelector('#send').click()")
  const designPrompt = await until(() => evaluate('globalThis.lastPrompt'), Boolean, 'Frame data was not sent')
  assert.deepEqual(JSON.parse(designPrompt.design), JSON.parse(frameSource))
  await site.goto(second)
  await until(() => evaluate("document.querySelector('#design-frame-json').value"), value => value === '', 'Figma source survived navigation')
  const codingURL = `${first}project/git/merge/124/files`
  await site.goto(codingURL)
  await activate(codingURL)
  await until(label, value => value === codingURL, 'Panel did not switch to the CODING file comparison')
  await site.locator('pre').first().evaluate(element => window.getSelection().selectAllChildren(element))
  await evaluate("document.querySelector('#pr-review').open = true")
  await until(() => evaluate("!document.querySelector('#pr-capture').disabled"), Boolean, 'PR controls did not restore')
  await click('pr-capture')
  await until(() => evaluate("document.querySelector('#pr-preview').value"), value => value === codingPatch, 'CODING split diff lost a line, path, number or gap')
  await click('pr-run')
  assert.deepEqual(await evaluate('globalThis.prMessages'), [], 'CODING diff sent without consent')
  const prURL = `${first}git/merge/123`
  await site.goto(prURL)
  await activate(prURL)
  await until(label, value => value === prURL, 'Panel did not switch to the PR')
  await evaluate("document.querySelector('#pr-review').open = true")
  await until(() => evaluate("!document.querySelector('#pr-capture').disabled"), Boolean, 'PR controls did not restore')
  await click('pr-capture')
  await until(() => evaluate("document.querySelector('#pr-preview').value"), value => value === prPatch, 'No exact visible diff preview')
  await click('pr-run')
  assert.deepEqual(await evaluate('globalThis.prMessages'), [], 'PR diff sent without consent')
  await click('pr-authorize')
  await click('pr-run')
  await until(() => evaluate("document.querySelector('#pr-session').textContent"), value => value.includes('pr-fixture-session'), 'Missing trajectory Session ID')
  await click('pr-pause')
  const prPaused = await evaluate("chrome.i18n.getMessage('prPaused')")
  await until(() => evaluate("document.querySelector('#pr-status').textContent"), value => value.startsWith(prPaused), 'PR review did not pause')
  assert.equal(await evaluate("document.querySelector('#pr-progress').value"), 0)
  await click('pr-run')
  await until(() => evaluate("document.querySelector('#pr-progress').value"), value => value === 2, 'PR review did not resume')
  const messages = await evaluate('globalThis.prMessages')
  const upload = messages.filter(entry => entry.op === 'pr-put')
  assert.equal(upload.length, 1)
  assert.equal(upload[0].text, prPatch)
  assert.ok(messages.every(entry => entry.id === upload[0].id), 'Resuming changed the snapshot')
  await evaluate(`{
    const create = URL.createObjectURL;
    URL.createObjectURL = blob => {
      void blob.text().then(text => { globalThis.prMarkdown = text });
      return create(blob);
    };
  }`)
  await click('pr-export')
  const markdown = await until(() => evaluate('globalThis.prMarkdown'), Boolean, 'No downloaded review')
  assert.match(markdown, /src\/fixture\.js .*7/)
  assert.match(markdown, /Fixture review finding\./)
  assert.ok(markdown.includes(await evaluate("chrome.i18n.getMessage('prPageCoverage')")))
  console.log('Chrome toolbar, connection, navigation, dashboard analysis, H5 test reports, performance report, confirmed fill, page outline, Vue 3 trees, design evidence and resumable PR review passed')
} finally {
  try { await context?.close() }
  finally {
    if (server.listening) await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
}
