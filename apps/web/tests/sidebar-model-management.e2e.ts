/** Exercise the shared provider form, conversation catalog, and latency probes through the Web UI. */
import { once } from 'node:events'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspaceZh, saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

it('uses a saved backup key for model probes and a conversation', async () => {
  const models = ['gpt-5.6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-6-astra'] as const
  const probed: string[] = []
  const rejectedKeys: string[] = []
  const primary = 'local-router4-fixture'
  const backup = 'local-router4-backup-fixture'
  const gateway = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ data: [...models, 'not-selected'].map(id => ({ id })) }))
      return
    }
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end()
      return
    }
    if (request.headers.authorization !== `Bearer ${backup}`) {
      rejectedKeys.push(request.headers.authorization ?? '')
      response.writeHead(429, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'fixture rate limit' } }))
      return
    }
    let body = ''
    for await (const bytes of request) body += bytes
    let payload: unknown
    try { payload = JSON.parse(body) }
    catch (_error: unknown) {
      response.writeHead(400).end()
      return
    }
    if (typeof payload !== 'object' || payload === null || !('model' in payload) || typeof payload.model !== 'string') {
      response.writeHead(400).end()
      return
    }
    probed.push(payload.model)
    const chunk = { id: 'probe-fixture', object: 'chat.completion.chunk', created: 1, model: payload.model }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }] })}\n\n`)
    response.end(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  onTestFinished(() => new Promise<void>((resolve, reject) => {
    gateway.close((error) => { if (error === undefined) resolve(); else reject(error) })
    gateway.closeAllConnections()
  }))
  const address = gateway.address()
  if (address === null || typeof address === 'string') throw new Error('Fixture must listen on a loopback port')

  const scaffold = await launchWebScaffold({})
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ZH_BROWSER_LOCALE })
  onTestFailed(() => saveFailureShot(page, 'web-e2e-sidebar-model-management'))
  await page.goto(scaffold.authenticatedUrl)
  await page.getByRole('button', { name: '模型管理', exact: true }).click()
  await page.getByRole('button', { name: '添加供应商', exact: true }).click()

  const settings = page.getByRole('dialog', { name: '设置' })
  await settings.getByRole('tab', { name: '自定义模型 API' }).click()
  const custom = settings.getByRole('tabpanel', { name: '自定义模型 API' })
  await custom.getByLabel('Provider ID').fill('router4')
  await custom.getByLabel('API 地址').fill(`http://127.0.0.1:${String(address.port)}/v1`)
  await custom.getByLabel('API 密钥', { exact: true }).fill(primary)
  await custom.getByRole('button', { name: '添加备用 Key', exact: true }).click()
  await custom.getByLabel('备用 Key 1', { exact: true }).fill(backup)
  await custom.getByRole('button', { name: '获取可用模型' }).click()

  const picker = page.getByRole('dialog', { name: '选择模型' })
  for (const id of models) await picker.getByRole('checkbox', { name: id, exact: true }).check()
  await picker.getByRole('checkbox', { name: 'not-selected', exact: true }).uncheck()
  await picker.getByRole('button', { name: '更新列表', exact: true }).click()
  await custom.getByRole('button', { name: '创建提供商', exact: true }).click()
  await custom.waitFor({ state: 'hidden' })
  if (await settings.isVisible()) await settings.getByRole('button', { name: '关闭', exact: true }).click()

  const provider = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: '展开模型列表', exact: true }) })
    .filter({ hasText: 'router4' })
  await provider.getByRole('button', { name: '展开模型列表', exact: true }).click()
  const expanded = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: '收起模型列表', exact: true }) })
    .filter({ hasText: 'router4' })
  expect(await expanded.getByText('not-selected', { exact: true }).count()).toBe(0)
  await expanded.getByRole('button', { name: '全部测速', exact: true }).click()
  for (const id of models) {
    const row = expanded.getByRole('listitem').filter({ hasText: id })
    await row.getByText(/^首字 \d/).waitFor()
  }
  expect([...probed].sort()).toEqual([...models].sort())
  expect(rejectedKeys).toEqual(models.map(() => `Bearer ${primary}`))

  await expanded.getByRole('button', { name: '编辑', exact: true }).click()
  const saved = settings.getByLabel('已保存的 API Key', { exact: true })
  await saved.nth(1).waitFor()
  expect(await saved.evaluateAll(inputs => inputs.map(input => input.getAttribute('value')))).toEqual(['••••••••', '••••••••'])
  const show = settings.getByRole('button', { name: '显示密钥', exact: true })
  await show.first().click()
  await expect.poll(() => saved.first().inputValue()).toBe(primary)
  await settings.getByRole('button', { name: '隐藏密钥', exact: true }).click()
  expect(await saved.first().inputValue()).toBe('••••••••')
  await show.nth(1).click()
  await expect.poll(() => saved.nth(1).inputValue()).toBe(backup)
  await settings.getByRole('button', { name: '隐藏密钥', exact: true }).click()
  expect(await saved.nth(1).inputValue()).toBe('••••••••')

  await settings.getByRole('button', { name: '关闭', exact: true }).click()
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd, 'backup-key', false)
  await page.getByRole('button', { name: /^选择模型/ }).click()
  await page.getByRole('menuitem', { name: /^模型/ }).click()
  await page.getByRole('menuitemradio', { name: models[0], exact: true }).click()
  const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
  const settled = scaffold.whenTurnSettled()
  await composer.fill('用备用密钥回复。')
  await composer.press('Enter')
  const session = scaffold.ctx.sessions.get(await settled)
  await page.getByText('ok', { exact: true }).waitFor()
  expect(session?.snapshotEvents().filter(event => event.type === 'turn/end').at(-1)).toMatchObject({
    data: { reason: { kind: 'completed' } },
  })
  expect(probed).toHaveLength(models.length + 1)
  expect(probed.at(-1)).toBe(models[0])
  expect(rejectedKeys).toHaveLength(models.length + 1)
})
