/**
 * Format rich code context, diagnostics, and review prompts from VS Code editors.
 */

const path = require('node:path')

/**
 * Format a file path relative to the workspace when possible.
 * @param {string} filePath
 * @param {string | undefined} workspacePath
 * @returns {string}
 */
function formatDisplayPath(filePath, workspacePath) {
  if (workspacePath && filePath.startsWith(workspacePath)) {
    const rel = path.relative(workspacePath, filePath)
    if (rel && !rel.startsWith('..')) return rel.split(path.sep).join('/')
  }
  return filePath
}

/**
 * Build a markdown prompt snippet for selected code (or whole active file).
 * @param {{
 *   filePath: string,
 *   workspacePath?: string,
 *   languageId?: string,
 *   code: string,
 *   startLine: number,
 *   endLine: number,
 *   instruction?: string,
 * }} input
 * @returns {string}
 */
function buildCodeContextPrompt(input) {
  const displayPath = formatDisplayPath(input.filePath, input.workspacePath)
  const lang = (input.languageId || '').replace(/[^a-z0-9_+-]/gi, '')
  const rangeLabel = input.startLine === input.endLine
    ? `L${input.startLine}`
    : `L${input.startLine}-L${input.endLine}`
  const header = input.instruction ? `${input.instruction}\n\n` : ''
  const workspaceLine = input.workspacePath ? `工作区: \`${input.workspacePath}\`\n` : ''
  return `${header}${workspaceLine}文件: \`${displayPath}:${rangeLabel}\`\n\`\`\`${lang}\n${input.code}\n\`\`\``
}

/**
 * Build a prompt asking Nous·Quest to diagnose and fix active editor errors/warnings.
 * @param {{
 *   filePath: string,
 *   workspacePath?: string,
 *   languageId?: string,
 *   diagnostics: Array<{ line: number, severity: string, message: string, source?: string, code?: string }>,
 *   excerpt?: string,
 * }} input
 * @returns {string}
 */
function buildDiagnosticsPrompt(input) {
  const displayPath = formatDisplayPath(input.filePath, input.workspacePath)
  const lines = input.diagnostics.map((d, index) => {
    const src = d.source ? `[${d.source}${d.code ? ` ${d.code}` : ''}] ` : ''
    return `${index + 1}. 第 ${d.line} 行 (${d.severity}): ${src}${d.message}`
  })
  const workspaceLine = input.workspacePath ? `工作区: \`${input.workspacePath}\`\n` : ''
  const codeBlock = input.excerpt
    ? `\n\n相关代码：\n\`\`\`${(input.languageId || '').replace(/[^a-z0-9_+-]/gi, '')}\n${input.excerpt}\n\`\`\``
    : ''
  return `请帮我分析并修复以下编译/静态检查报错：\n\n${workspaceLine}文件: \`${displayPath}\`\n\n报错列表：\n${lines.join('\n')}${codeBlock}`
}

/**
 * Build a prompt asking Nous·Quest to review current workspace Git changes.
 * @param {string} workspacePath
 * @returns {string}
 */
function buildGitReviewPrompt(workspacePath) {
  return `请对当前工作区 \`${workspacePath}\` 的未提交 Git 变更进行全面代码评审，指出潜在 Bug、边界条件、安全隐患和可优化点，并给出具体修改建议。`
}

module.exports = {
  formatDisplayPath,
  buildCodeContextPrompt,
  buildDiagnosticsPrompt,
  buildGitReviewPrompt,
}
