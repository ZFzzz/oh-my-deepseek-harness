import { safeURL, scrub } from './evidence.js'
import { zipSync } from './third-party/fflate.js'

/** Read a bounded DOM outline and buffered Fetch/XHR entries from the current document. */
export function collectReplica(authorized) {
  const tags = new Set('article aside b blockquote button caption code dd details div dl dt em figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr img input label legend li main nav ol option p pre section select small span strong summary table tbody td textarea th thead tr ul'.split(' '))
  const omitted = new Set('canvas iframe script style link noscript template svg video audio object embed'.split(' '))
  const styles = 'display flex-direction align-items justify-content gap flex-wrap grid-template-columns grid-template-rows grid-column padding margin border border-radius background-color color text-align white-space font-family font-size font-weight line-height letter-spacing min-height min-width max-width box-shadow opacity'.split(' ')
  let count = 0
  let assetBudget = 350_000
  let truncated = false
  function visit(node, depth) {
    if (++count > 500 || depth > 28) { truncated = true; return undefined }
    if (node.nodeType === Node.TEXT_NODE) return node.data.slice(0, 300)
    if (node.nodeType !== Node.ELEMENT_NODE) return undefined
    const tag = node.localName
    if (omitted.has(tag) || node.hidden || node.inert || node.isContentEditable || node.getAttribute('aria-hidden') === 'true') return undefined
    if (tag === 'input' && !['text', 'search', 'number', 'checkbox', 'radio', 'date'].includes(node.type)) return undefined
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility !== 'visible') return undefined
    const result = { tag: tags.has(tag) ? tag : tag === 'a' ? 'span' : 'div', children: [] }
    if (tag === 'input') result.type = node.type
    if (tag === 'details') result.open = node.open
    if (tag === 'img') {
      result.alt = node.alt.slice(0, 100)
      const width = node.naturalWidth
      const height = node.naturalHeight
      if (authorized && assetBudget > 0 && width && height && width * height <= 250000) {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (ctx) try {
          ctx.drawImage(node, 0, 0)
          const image = canvas.toDataURL('image/png')
          if (image.length <= assetBudget) {
            result.image = image
            assetBudget -= image.length
          }
        } catch (error) {
          if (error.name !== 'SecurityError') throw error
        }
      }
    }
    if (authorized) {
      result.style = Object.fromEntries(styles.map(name => [name, style.getPropertyValue(name)]))
    }
    // Option labels can be visible through an open native select. Never read a control's value.
    if (tag !== 'input' && tag !== 'textarea') {
      for (const child of node.childNodes) {
        const value = visit(child, depth + 1)
        if (value !== undefined) result.children.push(value)
        if (count > 500) break
      }
    }
    return result
  }
  const root = document.body && visit(document.body, 0)
  const requests = performance.getEntriesByType('resource')
    .filter(row => ['fetch', 'xmlhttprequest'].includes(row.initiatorType))
    .slice(-80).map(row => ({ url: row.name, status: row.responseStatus, ms: Math.round(row.duration) }))
  return { root, requests, truncated, lang: document.documentElement.lang.slice(0, 16) }
}

const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const styleValue = value => value.length <= 200 && !/url\s*\(|image-set|[\x00-\x1f;<>\\]/i.test(value)
const projectJSON = data => JSON.stringify(data, null, 2)

function cleanTree(node) {
  if (typeof node === 'string') return scrub(node)
  const { tag, type, alt, open, image, children, style } = node
  return { tag, type, alt: alt && scrub(alt), open, image, children: children.map(cleanTree),
    style: style && Object.fromEntries(Object.entries(style).filter(([, value]) => value && styleValue(value))) }
}

function apiRows(buffered, observed) {
  const routes = new Map()
  const seen = new Set()
  for (const raw of observed) {
    const url = scrub(safeURL(raw.url))
    if (url && methods.has(raw.method)) {
      routes.set(`${raw.method} ${url}`, { url, method: raw.method, status: raw.status || null, ms: raw.ms ?? null })
      seen.add(url)
    }
  }
  for (const raw of buffered) {
    const url = scrub(safeURL(raw.url))
    if (url && !seen.has(url)) routes.set(url, { url, method: null, status: raw.status || null, ms: raw.ms })
  }
  return Array.from(routes.values()).map((row, index) => ({ ...row, mockPath: `/__mock/${index + 1}`, mockMethod: row.method || 'GET' }))
}

const app = `import { createApp, h, ref } from 'vue'
import snapshot from './snapshot.json'
import routes from './api-routes.json'
import './style.css'

function render(node) {
  if (typeof node === 'string') return node
  const { tag, type, alt, open, style, image, children } = node
  if (tag === 'img') return image ? h('img', { src: image, alt, style }) : h('span', { style }, alt)
  const props = { style }
  if (tag === 'button') props.type = 'button'
  if (tag === 'input') props.type = type
  if (tag === 'details') props.open = open
  if (tag === 'form') props.onSubmit = event => event.preventDefault()
  return h(tag, props, tag === 'input' || tag === 'hr' ? undefined : children.map(render))
}

createApp({
  setup() {
    const result = ref('')
    const invoke = async route => {
      try {
        const res = await fetch(route.mockPath, { method: route.mockMethod })
        result.value = res.status + ' ' + await res.text()
      } catch (error) { result.value = error.message }
    }
    return () => [
      snapshot.root && render(snapshot.root),
      h('section', { class: 'nq-api' }, [
        h('h2', '本地模拟接口'),
        ...routes.map(route => h('div', { class: 'nq-route' }, [
          h('button', { type: 'button', onClick: () => invoke(route) }, '运行 Mock'),
          h('code', {}, (route.method ?? '方法未记录') + ' ' + route.url),
        ])),
        h('pre', { 'aria-live': 'polite' }, result.value),
      ]),
    ]
  },
}).mount('#app')
`

const vite = `import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const routes = JSON.parse(readFileSync(new URL('./src/api-routes.json', import.meta.url), 'utf8'))
function mock(server) {
  server.middlewares.use((req, res, next) => {
    const path = req.url?.split('?')[0]
    if (!path?.startsWith('/__mock/')) return next()
    const route = routes.find(item => item.mockPath === path && item.mockMethod === req.method)
    if (!route) {
      res.statusCode = 404
      return res.end()
    }
    const status = route.status
    res.statusCode = status >= 400 && status <= 599 ? status : status === 204 ? 204 : 200
    if (req.method === 'HEAD' || res.statusCode === 204) return res.end()
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ mock: true, observedStatus: route.status, data: {} }))
  })
}

export default defineConfig({
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  plugins: [{ name: 'nousquest-local-mock', configureServer: mock, configurePreviewServer: mock }],
})
`

/** Package Vue 3 source and editable, loopback-only synthetic API fixtures. */
export function buildReplica(snapshot, observed) {
  const enc = new TextEncoder()
  const routes = apiRows(snapshot.requests, observed)
  const metadata = { root: snapshot.root && cleanTree(snapshot.root), truncated: snapshot.truncated }
  const lang = /^[A-Za-z0-9-]+$/.test(snapshot.lang) ? snapshot.lang : 'en'
  const entries = {
    'package.json': projectJSON({
      name: 'nousquest-page-replica', private: true, type: 'module',
      scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
      dependencies: { vue: '3.5.42' }, devDependencies: { vite: '8.2.2' },
    }),
    'index.html': `<!doctype html><html lang="${lang}"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page replica</title><div id="app"></div><script type="module" src="/src/main.js"></script></html>`,
    'src/main.js': app,
    'src/snapshot.json': projectJSON(metadata),
    'src/api-routes.json': projectJSON(routes),
    'vite.config.mjs': vite,
    'src/style.css': `body{margin:0;font:15px/1.65 system-ui,sans-serif;color:#193346;background:#f5f8fa} main,article,section,form,header,footer{padding:1rem} a,button{color:#145c68} button,input,select,textarea{font:inherit;border:1px solid #a7bcc4;border-radius:7px;padding:.35rem .65rem;background:white} .nq-api{margin:1rem;border:1px solid #a7bcc4;border-radius:12px;overflow-wrap:anywhere} .nq-route{display:flex;gap:.7rem;align-items:center;margin:.4rem 0}`,
    'README.md': `# Vue 3 网页复刻\n\n运行 npm install 和 npm run dev。离线环境可使用 npm 缓存安装 Vue 和 Vite。\n\nsrc/snapshot.json 保存采集到的当前页面。src/api-routes.json 列出 Chrome 已观察到的请求。某些过去请求的 HTTP 方法无法从 Resource Timing 恢复，这类接口的 Mock 使用 GET。修改 vite.config.mjs 中的样例返回，并在 src/main.js 中按业务接入交互。原网页脚本、原站请求正文和登录态未采集。这里只会调用本地 Mock。\n\n${snapshot.truncated ? '当前文档过大，页面结构达到采集上限。\\n' : ''}`,
  }
  return { archive: zipSync(Object.fromEntries(Object.entries(entries).map(([name, content]) => [name, enc.encode(content)])), { level: 3 }), count: routes.length }
}
