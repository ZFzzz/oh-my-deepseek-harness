import { safeURL } from './evidence.js'

/** Resolve the active tab against the panel's conversation before page operations. */
export async function currentPage({ activeTab, getState, isSubmitting, isSwitching = () => false, getPageUrl = () => undefined, switchPage }) {
  const tab = await activeTab()
  const url = safeURL(tab.url)
  if (!url) throw new Error('page-access')
  if (tab.status === 'loading') throw new Error('page-changed')
  const origin = new URL(url).origin
  const matches = () => {
    const state = getState()
    const pageUrl = getPageUrl()
    return state?.tabId === tab.id && state.origin === origin && (pageUrl === undefined || pageUrl === tab.url)
  }
  if ((isSwitching() || !matches()) && !isSubmitting()) {
    await switchPage(tab)
    const latest = await activeTab()
    if (latest.id !== tab.id || latest.url !== tab.url || latest.status === 'loading') throw new Error('page-changed')
  }
  if (isSwitching() || !matches()) throw new Error('page-changed')
  return tab
}
