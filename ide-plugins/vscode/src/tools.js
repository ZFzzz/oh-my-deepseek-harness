/**
 * Lean workspace coding tools for the standalone Nous·Quest VS Code extension.
 * Pure Node.js + optional VS Code diagnostics callback — zero native C++ addon dependencies,
 * cross-platform (macOS / Linux / Windows Git Bash + cmd fallback).
 */

const cp = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  'coverage',
  '.venv',
  '__pycache__',
  'target',
])

const MAX_READ_LINES = 500
const MAX_OUTPUT_CHARS = 24000

const MUTATING_FILE_TOOLS = new Set(['edit_file', 'write_file'])
const SHELL_TOOLS = new Set(['run_command'])

const TOOL_DEFINITIONS = [
  {
    name: 'read_file',
    description: 'Read a text file in the workspace with 1-based line numbers. Use start_line and end_line for large files.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path from workspace root or absolute file path.' },
        start_line: { type: 'integer', description: 'Optional 1-based start line (inclusive).' },
        end_line: { type: 'integer', description: 'Optional 1-based end line (inclusive).' },
      },
      required: ['path'],
    },
  },
  {
    name: 'edit_file',
    description: 'Replace an exact target text block inside an existing file. Include enough surrounding lines so target is unique.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative or absolute path to the file.' },
        target: { type: 'string', description: 'Exact existing text to replace (must match whitespace).' },
        replacement: { type: 'string', description: 'Replacement text.' },
        replace_all: { type: 'boolean', description: 'Replace every occurrence if true (default false).' },
      },
      required: ['path', 'target', 'replacement'],
    },
  },
  {
    name: 'write_file',
    description: 'Create a new file or overwrite an existing file with the provided full content.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative or absolute file path.' },
        content: { type: 'string', description: 'Full file content.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'list_files',
    description: 'List files and directories inside the workspace (skips node_modules, .git, dist, etc.).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Optional relative subdirectory (default workspace root).' },
        max_depth: { type: 'integer', description: 'Maximum recursion depth (default 3, max 6).' },
      },
    },
  },
  {
    name: 'search_code',
    description: 'Search text or regex across workspace files and return file:line:content matches.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Literal text or regex pattern to search for.' },
        path: { type: 'string', description: 'Optional subdirectory or file to scope the search.' },
        is_regex: { type: 'boolean', description: 'Treat pattern as regex (default false).' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'run_command',
    description: 'Run a non-interactive shell command in the workspace (tests, builds, git, linters).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to run.' },
        cwd: { type: 'string', description: 'Optional working directory relative to workspace root.' },
        timeout_sec: { type: 'integer', description: 'Optional timeout in seconds (default 60, max 300).' },
      },
      required: ['command'],
    },
  },
  {
    name: 'get_diagnostics',
    description: 'Read live VS Code compiler, TypeScript, and linter diagnostics (errors/warnings) for a file or workspace.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Optional file path; omit to inspect workspace-wide errors.' },
      },
    },
  },
  {
    name: 'git_diff',
    description: 'Inspect git status, working-tree diff, staged diff, or recent commits for code review.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['working', 'staged', 'status', 'log'],
          description: 'working (unstaged+staged diff), staged, status, or log (recent commits).',
        },
      },
    },
  },
]

function truncateText(text, maxChars = MAX_OUTPUT_CHARS) {
  if (typeof text !== 'string') return ''
  if (text.length <= maxChars) return text
  const head = text.slice(0, Math.floor(maxChars * 0.75))
  const tail = text.slice(-Math.floor(maxChars * 0.2))
  return `${head}\n\n... [已截断 ${text.length - maxChars} 字符] ...\n\n${tail}`
}

function resolveWorkspacePath(workspaceRoot, rawPath) {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new Error('缺少文件路径参数')
  }
  const trimmed = rawPath.trim()
  if (path.isAbsolute(trimmed)) return path.normalize(trimmed)
  if (!workspaceRoot) throw new Error('当前未打开工作区目录，请提供绝对路径')
  return path.resolve(workspaceRoot, trimmed)
}

function findWindowsShell() {
  const gitBashCandidates = [
    process.env.GIT_BASH,
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  ].filter(Boolean)
  for (const candidate of gitBashCandidates) {
    if (fs.existsSync(candidate)) return { file: candidate, argsPrefix: ['-lc'] }
  }
  const comspec = process.env.ComSpec || 'cmd.exe'
  return { file: comspec, argsPrefix: ['/d', '/s', '/c'] }
}

/**
 * Execute a shell command with abort & timeout support.
 */
function execShell(command, cwd, timeoutSec = 60, signal) {
  return new Promise((resolve) => {
    const clampedSec = Math.min(Math.max(5, Number(timeoutSec) || 60), 300)
    let file
    let args
    if (process.platform === 'win32') {
      const sh = findWindowsShell()
      file = sh.file
      args = [...sh.argsPrefix, command]
    } else {
      file = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh'
      args = ['-c', command]
    }

    const child = cp.spawn(file, args, {
      cwd: cwd || process.cwd(),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false

    const killChild = () => {
      try { child.kill('SIGTERM') } catch {}
      setTimeout(() => {
        try { if (!child.killed) child.kill('SIGKILL') } catch {}
      }, 1500).unref()
    }

    const timer = setTimeout(() => {
      timedOut = true
      killChild()
    }, clampedSec * 1000)

    const onAbort = () => {
      aborted = true
      killChild()
    }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT_CHARS * 2) stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve({ code: -1, output: `执行失败: ${err.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      const parts = []
      if (stdout.trim()) parts.push(stdout.trimEnd())
      if (stderr.trim()) parts.push(`[stderr]\n${stderr.trimEnd()}`)
      if (timedOut) parts.push(`[timeout after ${clampedSec}s]`)
      if (aborted) parts.push('[aborted by user]')
      const combined = parts.join('\n\n') || '(无输出)'
      resolve({
        code: typeof code === 'number' ? code : (aborted ? 130 : 1),
        output: truncateText(`Exit code: ${code ?? -1}\n${combined}`),
      })
    })
  })
}

function listFilesSync(rootDir, maxDepth = 3, maxEntries = 200) {
  const results = []
  const depthLimit = Math.min(Math.max(1, Number(maxDepth) || 3), 6)

  function walk(dir, depth, relPrefix) {
    if (results.length >= maxEntries || depth > depthLimit) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (results.length >= maxEntries) break
      if (IGNORED_DIRS.has(entry.name)) continue
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        results.push(`${rel}/`)
        walk(path.join(dir, entry.name), depth + 1, rel)
      } else {
        results.push(rel)
      }
    }
  }

  walk(rootDir, 1, '')
  return results
}

function fallbackSearchSync(searchRoot, pattern, isRegex, maxMatches = 80) {
  const matcher = isRegex ? new RegExp(pattern, 'u') : null
  const matches = []

  function walk(dir) {
    if (matches.length >= maxMatches) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (matches.length >= maxMatches) break
      if (IGNORED_DIRS.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else {
        try {
          const stat = fs.statSync(full)
          if (stat.size > 512 * 1024) continue
          const content = fs.readFileSync(full, 'utf8')
          if (content.includes('\u0000')) continue
          const lines = content.split(/\r?\n/u)
          for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i]
            const hit = matcher ? matcher.test(line) : line.includes(pattern)
            if (hit) {
              matches.push(`${path.relative(searchRoot, full)}:${i + 1}:${line.slice(0, 220)}`)
              if (matches.length >= maxMatches) break
            }
          }
        } catch {}
      }
    }
  }

  const stat = fs.statSync(searchRoot)
  if (stat.isFile()) {
    const lines = fs.readFileSync(searchRoot, 'utf8').split(/\r?\n/u)
    for (let i = 0; i < lines.length; i += 1) {
      const hit = matcher ? matcher.test(lines[i]) : lines[i].includes(pattern)
      if (hit) matches.push(`${path.basename(searchRoot)}:${i + 1}:${lines[i].slice(0, 220)}`)
    }
  } else {
    walk(searchRoot)
  }
  return matches
}

function runQuickCommand(file, args, cwd, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const child = cp.spawn(file, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, timeoutMs)
    child.stdout.on('data', c => { if (out.length < MAX_OUTPUT_CHARS * 2) out += c.toString('utf8') })
    child.stderr.on('data', c => { if (err.length < 4000) err += c.toString('utf8') })
    child.on('error', () => { clearTimeout(timer); resolve(null) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout: out, stderr: err }) })
  })
}

/**
 * Determine whether a tool call requires user confirmation under the active permission mode.
 * @param {string} toolName
 * @param {'ask' | 'auto-edit' | 'full-auto'} permissionMode
 */
function needsApproval(toolName, permissionMode) {
  if (permissionMode === 'full-auto') return false
  if (SHELL_TOOLS.has(toolName)) return true
  if (MUTATING_FILE_TOOLS.has(toolName)) return permissionMode === 'ask'
  return false
}

/**
 * Build a short human-readable summary for a tool call card / approval prompt.
 */
function summarizeToolCall(toolName, args) {
  if (toolName === 'read_file') {
    const range = args.start_line ? `:${args.start_line}-${args.end_line || ''}` : ''
    return `读取 ${args.path || ''}${range}`
  }
  if (toolName === 'edit_file') return `修改 ${args.path || ''}`
  if (toolName === 'write_file') return `写入 ${args.path || ''}`
  if (toolName === 'list_files') return `浏览目录 ${args.path || '.'}`
  if (toolName === 'search_code') return `搜索 "${args.pattern || ''}"`
  if (toolName === 'run_command') return `执行命令: ${String(args.command || '').slice(0, 100)}`
  if (toolName === 'get_diagnostics') return `检查报错 ${args.path || '(工作区)'}`
  if (toolName === 'git_diff') return `Git 变更 (${args.mode || 'working'})`
  return toolName
}

/**
 * Execute one workspace tool call.
 * @param {string} name
 * @param {Record<string, any>} args
 * @param {{
 *   workspaceRoot?: string,
 *   signal?: AbortSignal,
 *   getDiagnostics?: (filePath?: string) => string,
 *   onFileChanged?: (filePath: string) => void
 * }} ctx
 */
async function executeTool(name, args, ctx) {
  const workspaceRoot = ctx.workspaceRoot || process.cwd()

  if (name === 'read_file') {
    const targetPath = resolveWorkspacePath(workspaceRoot, args.path)
    if (!fs.existsSync(targetPath)) return { ok: false, output: `文件不存在: ${targetPath}` }
    const content = fs.readFileSync(targetPath, 'utf8')
    const lines = content.split(/\r?\n/u)
    const start = Math.max(1, Number(args.start_line) || 1)
    const end = Math.min(lines.length, Number(args.end_line) || Math.min(lines.length, start + MAX_READ_LINES - 1))
    const slice = lines.slice(start - 1, end).map((line, idx) => `${start + idx}: ${line}`).join('\n')
    const header = `File: ${targetPath} (lines ${start}-${end} of ${lines.length})`
    return { ok: true, output: truncateText(`${header}\n${slice}`) }
  }

  if (name === 'edit_file') {
    const targetPath = resolveWorkspacePath(workspaceRoot, args.path)
    if (!fs.existsSync(targetPath)) return { ok: false, output: `文件不存在: ${targetPath}` }
    const target = String(args.target ?? '')
    const replacement = String(args.replacement ?? '')
    if (!target) return { ok: false, output: 'target 不能为空' }
    const original = fs.readFileSync(targetPath, 'utf8')
    if (!original.includes(target)) {
      return { ok: false, output: `未在 ${targetPath} 中找到完全匹配的 target 文本，请先 read_file 确认上下文后重试。` }
    }
    const occurrences = original.split(target).length - 1
    if (occurrences > 1 && !args.replace_all) {
      return { ok: false, output: `target 在文件中出现 ${occurrences} 次，请补充更多上下文使其唯一，或设置 replace_all: true。` }
    }
    const updated = args.replace_all ? original.split(target).join(replacement) : original.replace(target, replacement)
    fs.writeFileSync(targetPath, updated, 'utf8')
    ctx.onFileChanged?.(targetPath)
    const oldLines = target.split(/\r?\n/u).length
    const newLines = replacement.split(/\r?\n/u).length
    const count = args.replace_all ? occurrences : 1
    const diffPreview = [
      `--- ${path.relative(workspaceRoot, targetPath) || targetPath}`,
      ...target.split(/\r?\n/u).slice(0, 12).map(l => `- ${l}`),
      ...replacement.split(/\r?\n/u).slice(0, 12).map(l => `+ ${l}`),
    ].join('\n')
    return {
      ok: true,
      output: `已修改 ${targetPath}（替换 ${count} 处，-${oldLines * count}/+${newLines * count} 行）\n${diffPreview}`,
      diffPreview,
      filePath: targetPath,
    }
  }

  if (name === 'write_file') {
    const targetPath = resolveWorkspacePath(workspaceRoot, args.path)
    const content = String(args.content ?? '')
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    fs.writeFileSync(targetPath, content, 'utf8')
    ctx.onFileChanged?.(targetPath)
    const lineCount = content.split(/\r?\n/u).length
    return { ok: true, output: `已写入 ${targetPath}（共 ${lineCount} 行）`, filePath: targetPath }
  }

  if (name === 'list_files') {
    const dir = args.path ? resolveWorkspacePath(workspaceRoot, args.path) : workspaceRoot
    if (!fs.existsSync(dir)) return { ok: false, output: `目录不存在: ${dir}` }
    const entries = listFilesSync(dir, args.max_depth || 3, 200)
    return {
      ok: true,
      output: entries.length > 0 ? entries.join('\n') : '(空目录)',
    }
  }

  if (name === 'search_code') {
    const pattern = String(args.pattern || '')
    if (!pattern) return { ok: false, output: 'pattern 不能为空' }
    const searchRoot = args.path ? resolveWorkspacePath(workspaceRoot, args.path) : workspaceRoot
    if (!fs.existsSync(searchRoot)) return { ok: false, output: `路径不存在: ${searchRoot}` }

    const rgArgs = ['--no-heading', '--line-number', '--max-count', '80', '--color', 'never']
    if (!args.is_regex) rgArgs.push('--fixed-strings')
    rgArgs.push('--', pattern, searchRoot)
    const rgRes = await runQuickCommand('rg', rgArgs, workspaceRoot)
    if (rgRes !== null && (rgRes.code === 0 || rgRes.code === 1)) {
      const out = rgRes.stdout.trim()
      return { ok: true, output: out ? truncateText(out) : '未找到匹配内容' }
    }

    const matches = fallbackSearchSync(searchRoot, pattern, Boolean(args.is_regex), 80)
    return { ok: true, output: matches.length > 0 ? truncateText(matches.join('\n')) : '未找到匹配内容' }
  }

  if (name === 'run_command') {
    const command = String(args.command || '').trim()
    if (!command) return { ok: false, output: 'command 不能为空' }
    const cwd = args.cwd ? resolveWorkspacePath(workspaceRoot, args.cwd) : workspaceRoot
    const res = await execShell(command, cwd, args.timeout_sec || 60, ctx.signal)
    return { ok: res.code === 0, output: res.output }
  }

  if (name === 'get_diagnostics') {
    if (typeof ctx.getDiagnostics !== 'function') {
      return { ok: true, output: '当前环境暂不支持实时诊断读取。' }
    }
    const target = args.path ? resolveWorkspacePath(workspaceRoot, args.path) : undefined
    return { ok: true, output: truncateText(ctx.getDiagnostics(target)) }
  }

  if (name === 'git_diff') {
    const mode = args.mode || 'working'
    if (mode === 'status') {
      const res = await execShell('git status -sb', workspaceRoot, 20, ctx.signal)
      return { ok: res.code === 0, output: res.output }
    }
    if (mode === 'log') {
      const res = await execShell('git log -n 15 --oneline --stat', workspaceRoot, 20, ctx.signal)
      return { ok: res.code === 0, output: res.output }
    }
    if (mode === 'staged') {
      const res = await execShell('git diff --cached', workspaceRoot, 20, ctx.signal)
      return { ok: res.code === 0, output: res.output }
    }
    const status = await execShell('git status -sb', workspaceRoot, 15, ctx.signal)
    const diff = await execShell('git diff HEAD', workspaceRoot, 20, ctx.signal)
    return {
      ok: diff.code === 0 || status.code === 0,
      output: truncateText(`=== git status ===\n${status.output}\n\n=== git diff HEAD ===\n${diff.output}`),
    }
  }

  return { ok: false, output: `未知工具: ${name}` }
}

module.exports = {
  TOOL_DEFINITIONS,
  needsApproval,
  summarizeToolCall,
  executeTool,
  resolveWorkspacePath,
}
