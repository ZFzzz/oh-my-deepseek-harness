/** Read a bounded semantic outline in the extension's isolated world. */
export function collectPageStructure() {
  const lines = []
  const semantic = new Set('article aside button caption details dialog fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header img input label legend li main nav ol option section select summary table tbody td textarea th thead tr ul a'.split(' '))
  const labelTags = new Set('a button caption figcaption h1 h2 h3 h4 h5 h6 label legend summary th'.split(' '))
  const omitted = new Set(['iframe', 'script', 'style', 'template', 'noscript'])
  let scanned = 0
  let truncated = false
  function visit(node, depth, level) {
    if (depth > 64 || scanned >= 1800 || lines.length >= 100) {
      truncated = true
      return
    }
    scanned++
    const tag = node.localName
    if (omitted.has(tag) || node.hidden || node.inert || node.isContentEditable || node.getAttribute('aria-hidden') === 'true') return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.contentVisibility === 'hidden') return
    const role = node.getAttribute('role')?.trim().match(/^[a-z-]{1,30}$/)?.[0]
    if ((role || semantic.has(tag)) && style.visibility === 'visible') {
      let label = node.getAttribute('aria-label') || (tag === 'img' ? node.getAttribute('alt') : '')
      if (!label && labelTags.has(tag)) {
        label = ''
        // Only direct text. Descendants can include controls and their initial values.
        for (let child = node.firstChild, index = 0; child && index < 16 && label.length < 80; child = child.nextSibling, index++) {
          if (child.nodeType === Node.TEXT_NODE) label += child.substringData(0, 80 - label.length)
        }
      }
      const name = label?.slice(0, 80).replace(/\s+/g, ' ').trim()
      const type = tag === 'input' ? ` type=${node.type}` : ''
      lines.push(`${'  '.repeat(Math.min(level, 12))}<${tag}${type}${role ? ` role=${role}` : ''}>${name ? ` ${name}` : ''}`)
      level++
    }
    for (let child = node.firstElementChild; child; child = child.nextElementSibling) {
      visit(child, depth + 1, level)
      if (scanned >= 1800 || lines.length >= 100) {
        if (child.nextElementSibling) truncated = true
        break
      }
    }
  }
  if (document.body) visit(document.body, 0, 0)
  return { lines, truncated }
}

/** Read Vue runtime metadata in the page world without accessing component state. */
export function collectVueTree(anonymous) {
  const lines = []
  const instances = new WeakSet()
  const vnodes = new WeakSet()
  let scanned = 0
  let truncated = false
  const field = (value, key) => value == null ? undefined : Object.getOwnPropertyDescriptor(value, key)?.value
  const record = value => value !== null && typeof value === 'object'
  const available = (depth, level) => {
    if (scanned >= 2500 || lines.length >= 100 || depth > 64 || level > 16) {
      truncated = true
      return false
    }
    scanned++
    return true
  }
  function component(instance, options, version, level) {
    instances.add(instance)
    // Vue 2 internal components inherit their constructor's options.
    const base = version === 2 ? Object.getPrototypeOf(options) : undefined
    const source = field(options, '__file') || field(base, '__file')
    const file = typeof source === 'string' && source.length <= 1000
      ? source.match(/(?:^|[/\\])([\p{L}\p{N}_.-]{1,90}\.vue)$/u)?.[1]
      : undefined
    const raw = field(options, 'name') || field(options, '__name') || field(base, 'name') || field(options, '_componentTag')
    const name = typeof raw === 'string' ? raw.slice(0, 80).match(/^[\p{L}\p{N}_.-]+$/u)?.[0] : undefined
    lines.push(`${'  '.repeat(level)}${name || file || anonymous}${name && file ? ` — ${file}` : ''}${level === 0 ? ` [Vue ${version}]` : ''}`)
  }
  function eachChild(children, depth, level, visit) {
    if (!Array.isArray(children)) return
    const length = field(children, 'length')
    for (let index = 0; index < length; index++) {
      if (!available(depth, level)) return
      visit(field(children, index), depth, level)
    }
  }
  function vue3(instance, depth, level) {
    if (!record(instance) || instances.has(instance) || !available(depth, level)) return
    component(instance, field(instance, 'type'), 3, level)
    vnode(field(instance, 'subTree'), depth + 1, level + 1)
  }
  function vnode(node, depth, level) {
    if (!record(node) || vnodes.has(node) || !available(depth, level)) return
    vnodes.add(node)
    const instance = field(node, 'component')
    if (instance) { vue3(instance, depth + 1, level); return }
    const branch = field(field(node, 'suspense'), 'activeBranch')
    if (branch) { vnode(branch, depth + 1, level); return }
    eachChild(field(node, 'children'), depth + 1, level, vnode)
  }
  function vue2(instance, depth, level) {
    if (!record(instance) || instances.has(instance) || !available(depth, level)) return
    const options = field(instance, '$options')
    if (!record(options)) return
    component(instance, options, 2, level)
    eachChild(field(instance, '$children'), depth + 1, level + 1, vue2)
  }
  const roots = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT)
  let node = roots.currentNode
  for (let index = 0; node; node = roots.nextNode(), index++) {
    if (index >= 3000 || lines.length >= 100 || scanned >= 2500) { truncated = true; break }
    const app = field(node, '__vue_app__')
    if (record(app)) {
      // Production builds can omit app._instance while leaving the mounted root vnode.
      vue3(field(app, '_instance') || field(field(node, '_vnode'), 'component'), 0, 0)
    }
    const instance = field(node, '__vue__')
    if (record(instance)) vue2(field(instance, '$root') || instance, 0, 0)
  }
  return { lines, truncated }
}
