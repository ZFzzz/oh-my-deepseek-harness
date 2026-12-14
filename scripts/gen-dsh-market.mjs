// Generates the bundled DSH Market official index from registry.npmjs.org metadata.
import { writeFileSync } from 'node:fs'
import semver from '/Users/zhangfeng/Desktop/nqagent/deepseek-harness-master/node_modules/.pnpm/semver@7.7.4/node_modules/semver/index.js'

const RUNTIME_SERIES = '0.2.2-rc.'
const CATEGORIES = {
  core: { en: 'Core Runtimes', zh: '核心运行时' },
  agent: { en: 'Agent Enhancements', zh: '智能体增强' },
  productivity: { en: 'Productivity', zh: '效率与记忆' },
  multimodal: { en: 'Multimodal', zh: '多模态交互' },
  devtools: { en: 'Dev & Debug', zh: '开发与调试' },
}
const ASSIGN = {
  '@deepseek-ai/dsh-base': 'core',
  '@deepseek-ai/dsh-web-app': 'core',
  '@deepseek-ai/dsh-headless': 'core',
  '@deepseek-ai/dsh-sdk-app': 'core',
  '@deepseek-ai/dsh-sdk-minimal': 'core',
  '@deepseek-ai/dsh-acp-app': 'core',
  '@deepseek-ai/dsh-subagent-claude-code': 'agent',
  '@deepseek-ai/dsh-subagent-codex': 'agent',
  '@deepseek-ai/dsh-experimental-ralph-bundle': 'agent',
  '@deepseek-ai/dsh-experimental-auto-review': 'agent',
  '@deepseek-ai/dsh-experimental-cot-translation-bundle': 'agent',
  '@deepseek-ai/dsh-personalized-recommendations': 'agent',
  '@deepseek-ai/dsh-experimental-session-titles-bundle': 'agent',
  '@deepseek-ai/dsh-experimental-session-search': 'productivity',
  '@deepseek-ai/dsh-experimental-badge-skill-bundle': 'productivity',
  '@deepseek-ai/dsh-experimental-forge-bundle': 'productivity',
  '@deepseek-ai/dsh-experimental-voice-input-bundle': 'multimodal',
  '@deepseek-ai/dsh-cua-bundle': 'multimodal',
  '@deepseek-ai/dsh-experimental-terminal-bundle': 'devtools',
  '@deepseek-ai/dsh-experimental-tool-worktree': 'devtools',
  '@deepseek-ai/dsh-experimental-inspector-profile': 'devtools',
  '@deepseek-ai/dsh-experimental-liveshare': 'devtools',
  '@deepseek-ai/dsh-experimental-plugin-market-bundle': 'devtools',
}
const ZH_TITLES = {
  '@deepseek-ai/dsh-base': '基础核心',
  '@deepseek-ai/dsh-web-app': 'Web 应用',
  '@deepseek-ai/dsh-headless': '无界面运行',
  '@deepseek-ai/dsh-sdk-app': 'SDK 应用',
  '@deepseek-ai/dsh-sdk-minimal': '极简 SDK',
  '@deepseek-ai/dsh-acp-app': 'ACP 应用',
  '@deepseek-ai/dsh-subagent-claude-code': 'Claude Code 子代理',
  '@deepseek-ai/dsh-subagent-codex': 'Codex 子代理',
  '@deepseek-ai/dsh-experimental-ralph-bundle': 'Ralph 自主循环',
  '@deepseek-ai/dsh-experimental-auto-review': '自动代码审阅',
  '@deepseek-ai/dsh-experimental-cot-translation-bundle': '思维链翻译',
  '@deepseek-ai/dsh-personalized-recommendations': '个性化推荐',
  '@deepseek-ai/dsh-experimental-session-titles-bundle': '会话标题生成',
  '@deepseek-ai/dsh-experimental-session-search': '会话全局搜索',
  '@deepseek-ai/dsh-experimental-badge-skill-bundle': '技能徽章',
  '@deepseek-ai/dsh-experimental-forge-bundle': 'Forge 工作流',
  '@deepseek-ai/dsh-experimental-voice-input-bundle': '语音输入',
  '@deepseek-ai/dsh-cua-bundle': '计算机操作代理',
  '@deepseek-ai/dsh-experimental-terminal-bundle': '持久终端',
  '@deepseek-ai/dsh-experimental-tool-worktree': 'Git 工作树工具',
  '@deepseek-ai/dsh-experimental-inspector-profile': '检查器配置',
  '@deepseek-ai/dsh-experimental-liveshare': '实时共享',
  '@deepseek-ai/dsh-experimental-plugin-market-bundle': '插件市场',
}
function pretty(name) {
  return name.replace(/^@deepseek-ai\/dsh-/, '').replace(/^experimental-/, '').split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}
function repoOf(manifest) {
  const r = manifest.repository
  const url = typeof r === 'string' ? r : r?.url
  if (typeof url !== 'string') return undefined
  const clean = url.replace(/^git\+/, '').replace(/\.git$/, '')
  if (!/^https:\/\//.test(clean)) return undefined
  const out = { url: clean }
  if (typeof r === 'object' && typeof r.directory === 'string' && r.directory !== '') out.directory = r.directory
  return out
}
const plugins = []
const skipped = []
for (const [name, category] of Object.entries(ASSIGN)) {
  let doc
  try {
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(20000) })
    if (!res.ok) { skipped.push(`${name}: HTTP ${res.status}`); continue }
    doc = await res.json()
  } catch (e) { skipped.push(`${name}: ${e.message}`); continue }
  const times = doc.time ?? {}
  const versions = Object.keys(doc.versions ?? {})
    .filter(v => v.startsWith(RUNTIME_SERIES) && times[v] !== undefined)
    .sort((a, b) => semver.rcompare(a, b))
    .slice(0, 3)
  if (versions.length === 0) { skipped.push(`${name}: no ${RUNTIME_SERIES}* version`); continue }
  const manifest = doc.versions[versions[0]]
  const repository = repoOf(manifest)
  plugins.push({
    name,
    title: ZH_TITLES[name] !== undefined ? { en: pretty(name), zh: ZH_TITLES[name] } : pretty(name),
    ...(typeof manifest.description === 'string' && manifest.description !== '' ? { description: manifest.description } : {}),
    author: 'DeepSeek AI',
    ...(repository !== undefined ? { repository } : {}),
    metadata: {
      category,
      keywords: Array.isArray(manifest.keywords) ? manifest.keywords.filter(k => typeof k === 'string') : [],
      labels: ['official'],
      sortKeys: {},
    },
    versions: versions.map(v => ({
      version: v,
      publishTimestamp: Math.floor(Date.parse(times[v]) / 1000),
      source: { type: 'npm', registry: 'https://registry.npmjs.org' },
      engines: {},
    })),
  })
}
const index = {
  format: 1,
  title: { en: 'DSH Market', zh: 'DSH 官方市场' },
  description: { en: 'Official DeepSeek Harness plugins published on npm.', zh: 'DeepSeek Harness 官方插件，发布于 npm。' },
  metadata: { categories: Object.fromEntries(Object.entries(CATEGORIES).map(([id, title]) => [id, { title }])), labels: { official: { title: { en: 'Official', zh: '官方' } } }, sortKeys: {} },
  plugins,
}
const body = `/**
 * The bundled DSH Market official index: DeepSeek Harness bundles published on
 * npm, generated from registry metadata by scripts/gen-dsh-market.mjs. Served
 * as the built-in \`${'dsh-market:official'}\` source; never fetched from the network.
 * @module @deepseek-ai/dsh-plugin-market/dsh-market-index
 */
import type { MarketIndex } from '@deepseek-ai/dsh-plugin-market-index'

/** The validated format-1 official index document. */
export const DSH_MARKET_INDEX: MarketIndex = ${JSON.stringify(index, null, 2)}
`
writeFileSync('/Users/zhangfeng/Desktop/nqagent/deepseek-harness-master/packages/boot/plugin-market/src/dsh-market-index.ts', body)
console.log('plugins:', plugins.length)
console.log('skipped:', skipped)
