import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { currentPage } from './extension/current-page.js'

test('synchronizes the current page before a page operation', async () => {
  const tab = { id: 2, url: 'https://example.test/page' }
  let state = { tabId: 1, origin: 'https://old.test' }
  const result = await currentPage({
    activeTab: async () => tab,
    getState: () => state,
    isSubmitting: () => false,
    switchPage: async selected => { state = { tabId: selected.id, origin: new URL(selected.url).origin } },
  })
  assert.deepEqual(result, tab)
})

test('rejects an operation if the active page changes while the panel synchronizes', async () => {
  const tabs = [{ id: 2, url: 'https://example.test/page' }, { id: 3, url: 'https://elsewhere.test/' }]
  let state = { tabId: 1, origin: 'https://old.test' }
  await assert.rejects(currentPage({
    activeTab: async () => tabs.shift(),
    getState: () => state,
    isSubmitting: () => false,
    switchPage: async selected => { state = { tabId: selected.id, origin: new URL(selected.url).origin } },
  }), { message: 'page-changed' })
})

test('does not switch conversations during an in-flight submission', async () => {
  let switched = false
  await assert.rejects(currentPage({
    activeTab: async () => ({ id: 2, url: 'https://example.test/page' }),
    getState: () => ({ tabId: 1, origin: 'https://old.test' }),
    isSubmitting: () => true,
    switchPage: async () => { switched = true },
  }), { message: 'page-changed' })
  assert.equal(switched, false)
})

test('rejects restricted browser pages before switching', async () => {
  await assert.rejects(currentPage({
    activeTab: async () => ({ id: 2, url: 'chrome://settings' }),
    getState: () => undefined,
    isSubmitting: () => false,
    switchPage: async () => { throw new Error('must not switch') },
  }), { message: 'page-access' })
})

test('rejects stale evidence after navigation to another URL in the same tab', async () => {
  const tab = { id: 2, url: 'https://example.test/new' }
  const args = {
    activeTab: async () => tab,
    getState: () => ({ tabId: 2, origin: 'https://example.test' }),
    getPageUrl: () => 'https://example.test/old',
    isSubmitting: () => true,
    switchPage: async () => { throw new Error('must not switch while sending') },
  }
  await assert.rejects(currentPage(args), { message: 'page-changed' })
})

test('rejects the old document while a tab reloads the same URL', async () => {
  const tab = { id: 2, url: 'https://example.test/page', status: 'loading' }
  await assert.rejects(currentPage({
    activeTab: async () => tab,
    getState: () => ({ tabId: 2, origin: 'https://example.test' }),
    getPageUrl: () => tab.url,
    isSubmitting: () => false,
    switchPage: async () => { throw new Error('must not switch to an unfinished document') },
  }), { message: 'page-changed' })
})
