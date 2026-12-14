/** Build an evidence URL without credentials, query parameters or fragment. */
export function safeURL(value) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? `${url.origin}${url.pathname}`.slice(0, 600) : ''
  } catch { return '' }
}

/** Remove common credential forms before evidence enters the preview. */
export function scrub(value) {
  return String(value ?? '')
    .replace(/https?:\/\/[^\s"'<>]+/g, url => safeURL(url) || '[URL]')
    .replace(/\b(?:bearer|basic)\s+[\w+./=-]+/gi, '[redacted]')
    .replace(/\b(authorization|cookie|password|api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|secret)\b(["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;&}]+)/gi, '$1$2[redacted]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[redacted]')
}

/** Run inside an explicitly granted top frame. Form values stay outside page evidence. */
export async function readPage(view) {
  const storage = (name) => {
    try {
      const store = window[name]
      const keys = Array.from({ length: Math.min(store.length, 30) }, (_, i) => store.key(i))
      return { count: store.length, keys }
    } catch { return null }
  }
  if (view === 'storage') {
    return {
      localStorage: storage('localStorage'),
      sessionStorage: storage('sessionStorage'),
      indexedDB: await indexedDB.databases().then(items => items.slice(0, 20).map(({ name, version }) => ({ name, version })), () => []),
      caches: await globalThis.caches?.keys().then(items => items.slice(0, 20), () => []),
      serviceWorker: !!navigator.serviceWorker?.controller,
    }
  }
  return { url: location.href, title: document.title, selection: getSelection()?.toString().slice(0, 8000), text: document.body?.innerText.slice(0, 8000) }
}

/** Select a text field through one trusted user click. Chrome injects this in its isolated world. */
export function selectField() {
  globalThis.nousquestField = undefined
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)
  return new Promise(resolve => {
    controller.signal.addEventListener('abort', () => { clearTimeout(timeout); resolve(null) }, { once: true })
    document.addEventListener('click', event => {
      if (!event.isTrusted) return
      const input = event.target
      if (!(input instanceof HTMLTextAreaElement) && !(input instanceof HTMLInputElement && ['text', 'search', 'email', 'tel', 'url'].includes(input.type))) return
      if (input.disabled || input.readOnly || /password|token|secret|(?:^|[-_])otp|credit|card/i.test(`${input.name} ${input.id} ${input.autocomplete}`)) return
      globalThis.nousquestField = input
      resolve((input.labels?.[0]?.innerText || input.placeholder || input.name || input.tagName).slice(0, 100))
      controller.abort()
    }, { signal: controller.signal, capture: true })
  })
}

/** Apply the user-reviewed value to the field selected in this document. */
export function fillField(value) {
  const field = globalThis.nousquestField
  globalThis.nousquestField = undefined
  if (!field?.isConnected || field.disabled || field.readOnly) return false
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}
