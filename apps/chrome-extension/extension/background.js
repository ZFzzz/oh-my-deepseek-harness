const menu = 'nousquest-selection'
const host = 'ai.nousquest.desktop'
const reloadAttemptKey = 'nqAutoReloadAttemptVersion'

function isNewerVersion(candidate, current) {
  if (typeof candidate !== 'string' || typeof current !== 'string') return false
  const left = candidate.trim().split('.').map(part => Number.parseInt(part, 10))
  const right = current.trim().split('.').map(part => Number.parseInt(part, 10))
  if (left.some(Number.isNaN) || right.some(Number.isNaN)) return false
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i += 1) {
    const a = left[i] ?? 0
    const b = right[i] ?? 0
    if (a !== b) return a > b
  }
  return false
}

async function checkManagedExtensionUpdate() {
  try {
    const response = await chrome.runtime.sendNativeMessage(host, { op: 'status' })
    const targetVersion = response?.ok === true ? response.value?.extensionVersion : undefined
    const currentVersion = chrome.runtime.getManifest().version
    if (!isNewerVersion(targetVersion, currentVersion)) return
    const stored = await chrome.storage.local.get(reloadAttemptKey).catch(() => ({}))
    if (stored?.[reloadAttemptKey] === targetVersion) return
    await chrome.storage.local.set({ [reloadAttemptKey]: targetVersion }).catch(() => {})
    chrome.runtime.reload()
  } catch {
    // Desktop app may not be running yet; ignore quietly.
  }
}

chrome.runtime.onInstalled.addListener(details => {
  chrome.contextMenus.create({ id: menu, title: chrome.i18n.getMessage('selection'), contexts: ['selection'] })
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false })
  if (details.previousVersion !== chrome.runtime.getManifest().version) {
    void chrome.storage.local.remove(reloadAttemptKey).catch(() => {})
  }
})

chrome.runtime.onStartup.addListener(() => {
  void checkManagedExtensionUpdate()
})

chrome.action.onClicked.addListener(tab => {
  if (tab.id === undefined) return
  void checkManagedExtensionUpdate()
  // Dispatching the action grants activeTab before opening the panel.
  void chrome.sidePanel.open({ windowId: tab.windowId }).then(async () => {
    try { await chrome.runtime.sendMessage({ type: 'toolbar-page', tabId: tab.id }) }
    catch (error) { console.debug('nousquest side panel did not receive page update', error.message) }
  }).catch(error => console.warn('nousquest side panel', error.message))
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== menu || tab?.id === undefined || typeof info.selectionText !== 'string') return
  const key = `selection:${tab.id}`
  void chrome.storage.session.set({ [key]: { id: crypto.randomUUID(), text: info.selectionText.slice(0, 8000), url: info.pageUrl } })
  void chrome.sidePanel.open({ tabId: tab.id }).catch(error => console.warn('nousquest side panel', error.message))
})
