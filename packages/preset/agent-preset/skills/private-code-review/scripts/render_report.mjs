/**
 * Node.js twin of render_report.py — zero external dependencies.
 * Renders a local review report JSON as a self-contained HTML document using report.html.
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verify } from './verify_coverage.mjs'

const STATUSES = { reviewed: '已审', read_only: '仅读', unreviewed: '未审' }
const STATES = { complete: '覆盖完整', partial: '覆盖未完成', stale: '快照已变化', unavailable: '无可审目标' }
const MODES = { workspace: '工作区', staged: '暂存区', commit: '提交', range: '分支差异', patch: '补丁', module: '模块全文' }
const FENCE_RE = /^(?:```|~~~)([^\n]*)\n([\s\S]*?)^(?:```|~~~)[ \t]*(?:\n|$)/gm

function escapeHtml(value, quote = false) {
  let s = String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
  if (quote) s = s.replaceAll('"', '&quot;').replaceAll("'", '&#x27;')
  return s
}

function validateReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    throw new Error('report root must be a JSON object')
  }
  for (const key of ['findings', 'questions', 'conventions', 'gaps']) {
    if (!Array.isArray(report[key])) throw new Error(`missing or invalid \`${key}\` array`)
  }
  const coverage = report.coverage
  if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage)) {
    throw new Error('missing or invalid `coverage` object')
  }
  if (!(coverage.mode in MODES)) throw new Error(`invalid coverage.mode: ${JSON.stringify(coverage.mode)}`)
  if (typeof coverage.target !== 'string' || !coverage.target.trim()) {
    throw new Error('missing or invalid coverage.target')
  }
  for (const key of ['reviewed', 'skipped', 'lines']) {
    if (!Array.isArray(coverage[key])) throw new Error(`missing or invalid coverage.${key} array`)
  }
  report.findings.forEach((finding, idx) => {
    if (!finding || typeof finding !== 'object') throw new Error(`findings[${idx}] must be an object`)
    if (typeof finding.path !== 'string' || !finding.path.trim()) throw new Error(`findings[${idx}]: missing path`)
    if (!Number.isInteger(finding.line) || finding.line < 1) throw new Error(`findings[${idx}]: line must be an integer >= 1`)
    if (finding.side !== 'old' && finding.side !== 'new') throw new Error(`findings[${idx}]: invalid side ${JSON.stringify(finding.side)}`)
    if (!['P0', 'P1', 'P2', 'P3'].includes(finding.severity)) throw new Error(`findings[${idx}]: invalid severity ${JSON.stringify(finding.severity)}`)
    if (finding.verification !== 'source' && finding.verification !== 'observed') throw new Error(`findings[${idx}]: invalid verification ${JSON.stringify(finding.verification)}`)
    for (const req of ['title', 'trigger', 'impact', 'evidence']) {
      if (typeof finding[req] !== 'string' || !finding[req].trim()) throw new Error(`findings[${idx}]: missing non-empty \`${req}\``)
    }
    for (const opt of ['change', 'fix']) {
      if (opt in finding && typeof finding[opt] !== 'string') throw new Error(`findings[${idx}]: \`${opt}\` must be a string`)
    }
  })
  report.conventions.forEach((item, idx) => {
    if (!item || typeof item !== 'object') throw new Error(`conventions[${idx}] must be an object`)
    if (typeof item.path !== 'string' || !item.path.trim()) throw new Error(`conventions[${idx}]: missing path`)
    if (!Number.isInteger(item.line) || item.line < 1) throw new Error(`conventions[${idx}]: line must be an integer >= 1`)
    for (const req of ['rule', 'deviation', 'source']) {
      if (typeof item[req] !== 'string' || !item[req].trim()) throw new Error(`conventions[${idx}]: missing non-empty \`${req}\``)
    }
    for (const opt of ['change', 'fix']) {
      if (opt in item && typeof item[opt] !== 'string') throw new Error(`conventions[${idx}]: \`${opt}\` must be a string`)
    }
  })
  report.questions.forEach((item, idx) => {
    if (!item || typeof item !== 'object') throw new Error(`questions[${idx}] must be an object`)
    if (typeof item.path !== 'string' || !item.path.trim()) throw new Error(`questions[${idx}]: missing path`)
    if (typeof item.question !== 'string' || !item.question.trim()) throw new Error(`questions[${idx}]: missing non-empty \`question\``)
    for (const opt of ['change', 'fix']) {
      if (opt in item && typeof item[opt] !== 'string') throw new Error(`questions[${idx}]: \`${opt}\` must be a string`)
    }
  })
  report.gaps.forEach((gap, idx) => {
    if (typeof gap !== 'string') throw new Error(`gaps[${idx}] must be a string`)
  })
}

function extractCopyableFix(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const blocks = []
  for (const m of value.matchAll(FENCE_RE)) {
    const inner = m[2].replace(/^\n+|\n+$/gu, '')
    if (inner.trim()) blocks.push(inner)
  }
  return blocks.length > 0 ? blocks.join('\n\n') : value.trim()
}

function richText(value) {
  const text = String(value ?? '')
  const output = []
  let lastIndex = 0
  for (const m of text.matchAll(FENCE_RE)) {
    const before = text.slice(lastIndex, m.index).trim()
    if (before) output.push(`<div class="prose">${escapeHtml(before)}</div>`)
    const language = (m[1] ?? '').trim()
    const code = m[2] ?? ''
    const codeLines = code.replace(/\r\n/gu, '\n').replace(/\n$/u, '').split('\n')
    const rendered = codeLines.map((line) => {
      let kind = ''
      if (language === 'diff') {
        if (line.startsWith('+') && !line.startsWith('+++')) kind = 'added'
        else if (line.startsWith('-') && !line.startsWith('---')) kind = 'removed'
        else if (line.startsWith('@@')) kind = 'hunk'
      }
      return `<span class="${kind}">${escapeHtml(line) || ' '}</span>`
    })
    output.push(`<pre tabindex="0"><code>${rendered.join('\n')}</code></pre>`)
    lastIndex = (m.index ?? 0) + m[0].length
  }
  const tail = text.slice(lastIndex).trim()
  if (tail) output.push(`<div class="prose">${escapeHtml(tail)}</div>`)
  return output.join('')
}

function field(label, value, copyText = null) {
  if (copyText) {
    const btn = `<button type="button" class="copy-btn" data-copy="${escapeHtml(copyText, true)}">复制建议补丁</button>`
    return `<section class="field"><div class="field-head"><h4>${label}</h4>${btn}</div>${richText(value)}</section>`
  }
  return `<section class="field"><h4>${label}</h4>${richText(value)}</section>`
}

function card(number, kind, title, location, body, badge = '') {
  const numStr = String(number).padStart(2, '0')
  return `<details class="issue" data-kind="${kind}"><summary>`
    + `<span class="tag ${kind}">${badge || kind}</span><span class="issue-head">`
    + `<span class="issue-title">${escapeHtml(title)}</span>`
    + `<span class="location">${escapeHtml(location)}</span></span>`
    + `<span class="number">#${numStr}</span></summary>`
    + `<div class="issue-body">${body}</div></details>`
}

function issueCards(report) {
  const cards = []
  const snapshotNote = report.coverage.mode === 'module'
    ? '模块单快照：未提供新旧代码对照。'
    : '增量评审：未提供已知的新旧代码对照。'
  const sortedFindings = [...report.findings].sort((a, b) => a.severity.localeCompare(b.severity))
  for (const finding of sortedFindings) {
    const location = `${finding.path}:${finding.line} · ${finding.side === 'old' ? '旧侧' : '新侧'}`
    const rawFix = finding.fix
    const body = field('本次实际变更（旧版 → 新版）', finding.change ?? snapshotNote)
      + field('建议修改（当前 → 建议）', rawFix || '未提供单独修改建议或待补充验证依据。', extractCopyableFix(rawFix))
      + field('问题代码与证据', finding.evidence)
      + field('触发条件与原因', finding.trigger)
      + field('实际影响与预期', finding.impact)
      + field('验证依据', finding.verification === 'observed' ? '宿主提供的实测' : '源码推导')
    cards.push(card(cards.length + 1, finding.severity, finding.title, location, body))
  }
  for (const item of report.conventions) {
    const rawFix = item.fix
    const suggestion = rawFix || item.deviation
    const body = field('本次实际变更（旧版 → 新版）', item.change ?? snapshotNote)
      + field('建议修改（当前 → 建议）', suggestion || '未提供单独修改建议或待补充验证依据。', extractCopyableFix(rawFix))
      + field('偏离情况、原因与成本', item.deviation)
      + field('规则依据', item.source)
    cards.push(card(cards.length + 1, 'quality', item.rule, `${item.path}:${item.line}`, body, '工程质量'))
  }
  for (const item of report.questions) {
    let title = item.question.split('\n')[0] ?? ''
    if (title.length > 90) title = `${title.slice(0, 90)}…`
    const rawFix = item.fix
    const body = field('本次实际变更（旧版 → 新版）', item.change ?? snapshotNote)
      + field('建议修改（当前 → 建议）', rawFix || '未提供单独修改建议或待补充验证依据。', extractCopyableFix(rawFix))
      + field('待核对事实与问题', item.question)
    cards.push(card(cards.length + 1, 'question', title, item.path, body, '待确认'))
  }
  return cards.join('') || '<p class="empty">在已审范围未发现可证实的问题。</p>'
}

function buildMarkdownSummary(report, state, ratio) {
  const coverage = report.coverage
  const sev = { P0: 0, P1: 0, P2: 0, P3: 0 }
  for (const item of report.findings) sev[item.severity] = (sev[item.severity] ?? 0) + 1
  const ratioText = ratio !== null ? `${ratio.toFixed(1)}%` : '—'
  const lines = [
    `## 代码评审摘要（\`${coverage.target}\`）`,
    `- **模式**：${MODES[coverage.mode]} · **覆盖**：${state}（${ratioText}）`,
    `- **统计**：P0 ${sev.P0} / P1 ${sev.P1} / P2 ${sev.P2} / P3 ${sev.P3} · 工程质量 ${report.conventions.length} · 待确认 ${report.questions.length}`,
  ]
  if (report.findings.length > 0) {
    lines.push('', '### 缺陷清单')
    for (const item of [...report.findings].sort((a, b) => a.severity.localeCompare(b.severity))) {
      const impactLine = (item.impact.trim().split(/\r?\n/u)[0] ?? '')
      lines.push(`- **${item.severity}** \`${item.path}:${item.line}\` ${item.title} — ${impactLine}`)
    }
  }
  if (report.conventions.length > 0) {
    lines.push('', '### 工程质量')
    for (const item of report.conventions) lines.push(`- \`${item.path}:${item.line}\` ${item.rule}`)
  }
  if (report.questions.length > 0) {
    lines.push('', '### 待确认')
    for (const item of report.questions) lines.push(`- \`${item.path}\` ${item.question.trim().split(/\r?\n/u)[0] ?? ''}`)
  }
  if (!report.findings.length && !report.conventions.length && !report.questions.length) {
    lines.push('- 在已审范围未发现可证实的问题。')
  }
  return lines.join('\n')
}

function coverageFiles(lines) {
  const groups = new Map()
  for (const entry of lines) {
    if (!groups.has(entry.path)) groups.set(entry.path, [])
    groups.get(entry.path).push(entry)
  }
  const sections = []
  for (const path of [...groups.keys()].sort()) {
    const entries = [...groups.get(path)].sort((a, b) => (a.side !== b.side ? a.side.localeCompare(b.side) : a.from - b.from))
    const counts = { reviewed: 0, read_only: 0, unreviewed: 0 }
    const rows = []
    for (const entry of entries) {
      counts[entry.status] = (counts[entry.status] ?? 0) + (entry.to - entry.from + 1)
      const span = entry.from === entry.to ? String(entry.from) : `${entry.from}–${entry.to}`
      const side = entry.side === 'old' ? '旧' : '新'
      rows.push(`<tr><td>${side}</td><td>${span}</td><td><span class="status ${entry.status}">${STATUSES[entry.status]}</span></td><td>${escapeHtml(entry.note)}</td></tr>`)
    }
    const totals = Object.keys(STATUSES).map(key => `${STATUSES[key]} ${counts[key].toLocaleString('en-US')}`).join(' · ')
    sections.push(`<details class="file"><summary><span>${escapeHtml(path)}</span><small>${totals}</small></summary>`
      + '<div class="table-scroll"><table><thead><tr><th>侧</th><th>行号</th><th>状态</th><th>实际检查 / 缺口</th></tr></thead>'
      + `<tbody>${rows.join('')}</tbody></table></div></details>`)
  }
  return sections.join('') || '<p class="empty">未提供逐行明细。</p>'
}

export function render(report, manifest = null) {
  validateReport(report)
  const coverage = report.coverage
  const lines = coverage.lines ?? []
  let counts
  let total
  let state
  let ratio
  let coverageNote
  if (manifest !== null) {
    counts = verify(manifest, report)
    total = counts.known_target_lines
    const verified = manifest.exhaustive && total > 0 && counts.state !== 'stale'
    state = STATES[counts.state]
    ratio = verified ? (counts.reviewed / total) * 100 : null
    coverageNote = manifest.exhaustive ? '目标清单已核对 · 无漏行或重复登记' : '目标清单范围不完整 · 仅统计已知行'
  } else {
    counts = { reviewed: 0, read_only: 0, unreviewed: 0 }
    for (const entry of lines) counts[entry.status] = (counts[entry.status] ?? 0) + (entry.to - entry.from + 1)
    total = counts.reviewed + counts.read_only + counts.unreviewed
    state = '覆盖未经独立校验'
    ratio = null
    coverageNote = '未提供独立目标清单 · 以下为报告登记行数'
  }
  const sev = { P0: 0, P1: 0, P2: 0, P3: 0 }
  for (const item of report.findings) sev[item.severity] = (sev[item.severity] ?? 0) + 1
  const metrics = [
    ...['P0', 'P1', 'P2', 'P3'].map(k => [k, k, sev[k]]),
    ['quality', '工程质量', report.conventions.length],
    ['question', '待确认', report.questions.length],
  ].map(([k, label, val]) => `<button class="metric ${k}" data-filter="${k}" aria-pressed="false"><span>${label}</span><strong>${val}</strong></button>`).join('')

  const stats = [
    [manifest && manifest.exhaustive ? '目标行' : '已登记行', total],
    ...Object.keys(STATUSES).map(k => [STATUSES[k], counts[k]]),
  ].map(([label, val]) => `<div><span>${label}</span><b>${Number(val).toLocaleString('en-US')}</b></div>`).join('')

  const bar = manifest !== null && total > 0
    ? `<div class="bar" aria-hidden="true">${Object.keys(STATUSES).filter(k => counts[k] > 0).map(k => `<span class="${k}" style="flex:${counts[k]}"></span>`).join('')}</div>`
    : ''
  const gaps = report.gaps.map(g => `<li>${richText(g)}</li>`).join('') || '<li>未登记额外限制。</li>'
  const fileLists = [['reviewed', '已读取文件'], ['skipped', '跳过文件']]
    .map(([key, label]) => `<details class="scope-list"><summary>${label}（${coverage[key].length}）</summary><ul>${coverage[key].map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul></details>`)
    .join('')

  const templatePath = join(dirname(fileURLToPath(import.meta.url)), 'report.html')
  const template = readFileSync(templatePath, 'utf8')
  const vars = {
    mode: MODES[coverage.mode],
    target: escapeHtml(coverage.target),
    state,
    ratio: ratio !== null ? `${ratio.toFixed(1)}%` : '—',
    coverage_note: coverageNote,
    metrics,
    stats,
    bar,
    issues: issueCards(report),
    issue_count: String(report.findings.length + report.conventions.length + report.questions.length),
    files: coverageFiles(lines),
    gaps,
    file_lists: fileLists,
    markdown_summary: escapeHtml(buildMarkdownSummary(report, state, ratio)),
  }
  return template.replace(/\$\{([a-z_]+)\}|\$([a-z_]+)/gu, (match, braced, plain) => {
    const key = braced ?? plain
    return key in vars ? vars[key] : match
  })
}

function openReport(filePath) {
  try {
    if (process.platform === 'win32') {
      const res = spawnSync('cmd.exe', ['/d', '/s', '/c', 'start', '""', filePath], { timeout: 10_000, stdio: 'ignore', windowsHide: true })
      return res.status === 0 ? 'requested' : 'failed'
    }
    if (process.platform === 'darwin') {
      const res = spawnSync('open', [filePath], { timeout: 10_000, stdio: 'ignore' })
      return res.status === 0 ? 'requested' : 'failed'
    }
    if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
      const res = spawnSync('xdg-open', [filePath], { timeout: 10_000, stdio: 'ignore' })
      return res.status === 0 ? 'requested' : 'failed'
    }
    return 'unavailable'
  } catch {
    return 'failed'
  }
}

function parseArgs(argv) {
  const parsed = { report: null, manifest: null, outputDir: null, noOpen: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--manifest' && argv[i + 1]) parsed.manifest = argv[++i]
    else if (arg === '--output-dir' && argv[i + 1]) parsed.outputDir = argv[++i]
    else if (arg === '--no-open') parsed.noOpen = true
    else if (!arg.startsWith('-') && !parsed.report) parsed.report = arg
  }
  return parsed
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  if (!args.report) {
    process.stderr.write('Usage: node render_report.mjs <report.json> [--manifest <targets.json>] [--output-dir <dir>] [--no-open]\n')
    process.exit(1)
  }
  try {
    const reportPath = resolve(args.report)
    const report = JSON.parse(readFileSync(reportPath, 'utf8'))
    const manifest = args.manifest ? JSON.parse(readFileSync(resolve(args.manifest), 'utf8')) : null
    const html = render(report, manifest)
    const outputDir = args.outputDir ? resolve(args.outputDir) : join(dirname(reportPath), 'review-reports')
    mkdirSync(outputDir, { recursive: true })
    const now = new Date()
    const pad = n => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
    const dir = mkdtempSync(join(outputDir, `review-${stamp}-`))
    const outPath = join(dir, 'report.html')
    writeFileSync(outPath, html, 'utf8')
    process.stdout.write(`${JSON.stringify({ html: outPath, open: args.noOpen ? 'disabled' : openReport(outPath) })}\n`)
  } catch (error) {
    process.stderr.write(`Cannot generate report: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
