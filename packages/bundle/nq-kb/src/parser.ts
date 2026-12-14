/**
 * Offline multi-format document parser and structure-preserving chunker.
 * Reuses `@deepseek-ai/dsh-nq-docs` for Word, Excel, PowerPoint, and PDF files
 * and native UTF-8 parsing for Markdown, plain text, SQL, configs, and source files.
 */

import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { readDocx, readPdf, readPptx, readWorkbook } from '@deepseek-ai/dsh-nq-docs'
import { scrubSensitiveLines } from './tokenizer.ts'

export interface ParsedChunk {
  readonly chunkIndex: number
  readonly heading: string
  readonly location: string
  readonly content: string
}

export const IGNORED_DIR_NAMES = new Set([
  '.git', '.svn', '.hg', 'node_modules', 'dist', 'build', 'out', 'target',
  '.next', '.nuxt', '.output', '.cache', '.turbo', '.vite', '.desktop-build',
  '__pycache__', '.venv', 'venv', '.idea', '.vscode', 'coverage',
])

export const TEXT_EXTENSIONS = new Set([
  '.md', '.mdx', '.txt', '.rst', '.adoc', '.org',
  '.sql', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.ini', '.conf', '.cfg', '.properties',
  '.csv', '.tsv', '.xml', '.html', '.htm', '.graphql', '.proto', '.prisma',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte',
  '.java', '.kt', '.py', '.go', '.rs', '.dart', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.sh', '.bash', '.zsh', '.ps1', '.css', '.scss', '.less',
])

export const OFFICE_EXTENSIONS = new Set(['.docx', '.xlsx', '.xls', '.pptx', '.pdf'])

export const MAX_FILE_BYTES = 20 * 1024 * 1024 // 20 MiB
const MAX_EXTRACTED_CHARS = 300_000
const TARGET_CHUNK_CHARS = 780
const MAX_CHUNK_CHARS = 1_050
const OVERLAP_CHARS = 110

export function isSupportedExtension(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase()
  return TEXT_EXTENSIONS.has(ext) || OFFICE_EXTENSIONS.has(ext)
}

/** Split a large text block cleanly on paragraph / newline / sentence boundaries with overlap. */
function splitWithOverlap(text: string, target = TARGET_CHUNK_CHARS, max = MAX_CHUNK_CHARS, overlap = OVERLAP_CHARS): string[] {
  const cleaned = text.replace(/\r\n/gu, '\n').trim()
  if (!cleaned) return []
  if (cleaned.length <= max) return [cleaned]

  const paragraphs = cleaned.split(/\n{2,}/u).map(p => p.trim()).filter(Boolean)
  const chunks: string[] = []
  let buffer = ''

  const flushBuffer = (): void => {
    const trimmed = buffer.trim()
    if (!trimmed) return
    chunks.push(trimmed)
    buffer = trimmed.length > overlap ? trimmed.slice(trimmed.length - overlap).trimStart() : ''
  }

  for (const para of paragraphs) {
    if (para.length > max) {
      if (buffer.trim()) flushBuffer()
      // Hard-split oversized paragraph on line or character boundaries.
      let pos = 0
      while (pos < para.length) {
        let end = Math.min(para.length, pos + target)
        if (end < para.length) {
          const nl = para.lastIndexOf('\n', end)
          const period = Math.max(para.lastIndexOf('。', end), para.lastIndexOf('. ', end))
          if (nl > pos + target * 0.5) end = nl + 1
          else if (period > pos + target * 0.5) end = period + 1
        }
        const piece = para.slice(pos, end).trim()
        if (piece) chunks.push(piece)
        if (end >= para.length) break
        pos = Math.max(pos + 1, end - overlap)
      }
      buffer = ''
      continue
    }

    const candidate = buffer ? `${buffer}\n\n${para}` : para
    if (candidate.length <= target) {
      buffer = candidate
    } else if (candidate.length <= max && buffer.length < target * 0.6) {
      buffer = candidate
      flushBuffer()
    } else {
      flushBuffer()
      buffer = buffer ? `${buffer}\n\n${para}` : para
      if (buffer.length > max) {
        chunks.push(para)
        buffer = para.length > overlap ? para.slice(para.length - overlap).trimStart() : ''
      }
    }
  }
  if (buffer.trim()) {
    const last = chunks.at(-1)
    if (last === undefined || !last.endsWith(buffer.trim())) {
      chunks.push(buffer.trim())
    }
  }
  return chunks
}

/** Parse Markdown preserving `#`..`####` heading breadcrumbs and line numbers. */
function chunkMarkdown(relPath: string, rawText: string): ParsedChunk[] {
  const lines = rawText.replace(/\r\n/gu, '\n').split('\n')
  const sections: Array<{ heading: string; startLine: number; endLine: number; body: string }> = []
  const stack: Array<{ level: number; text: string }> = []
  let currentStart = 1
  let currentLines: string[] = []
  let inFence = false

  const breadcrumb = (): string =>
    stack.length > 0 ? stack.map(item => item.text).join(' > ') : relPath

  const flushSection = (endLine: number): void => {
    const body = currentLines.join('\n').trim()
    if (body) {
      sections.push({ heading: breadcrumb(), startLine: currentStart, endLine: Math.max(currentStart, endLine), body })
    }
    currentLines = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const lineNo = i + 1
    if (/^\s*```/u.test(line)) inFence = !inFence
    const headingMatch = !inFence ? /^(#{1,4})\s+(.+?)\s*#*$/u.exec(line) : null
    if (headingMatch !== null) {
      flushSection(lineNo - 1)
      const level = headingMatch[1]!.length
      const title = headingMatch[2]!.trim()
      while (stack.length > 0 && stack.at(-1)!.level >= level) stack.pop()
      stack.push({ level, text: title })
      currentStart = lineNo
      currentLines.push(line)
    } else {
      currentLines.push(line)
    }
  }
  flushSection(lines.length)

  const result: ParsedChunk[] = []
  for (const sec of sections) {
    const scrubbed = scrubSensitiveLines(sec.body)
    if (!scrubbed.trim()) continue
    const parts = splitWithOverlap(scrubbed)
    for (const part of parts) {
      result.push({
        chunkIndex: result.length,
        heading: sec.heading,
        location: `L${sec.startLine}-L${sec.endLine}`,
        content: part,
      })
    }
  }
  return result
}

/** Parse plain text / code / SQL / JSON / YAML with line-range tracking. */
function chunkPlainText(relPath: string, rawText: string): ParsedChunk[] {
  const scrubbed = scrubSensitiveLines(rawText.replace(/\r\n/gu, '\n'))
  if (!scrubbed.trim()) return []
  const lines = scrubbed.split('\n')
  const result: ParsedChunk[] = []
  let startLine = 1
  let buf: string[] = []
  let bufLen = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const lineNo = i + 1
    if (bufLen + line.length + 1 > TARGET_CHUNK_CHARS && buf.length > 0) {
      const content = buf.join('\n').trim()
      if (content) {
        result.push({
          chunkIndex: result.length,
          heading: relPath,
          location: `L${startLine}-L${lineNo - 1}`,
          content,
        })
      }
      const keepLines = buf.slice(-2)
      buf = [...keepLines, line]
      startLine = Math.max(1, lineNo - keepLines.length)
      bufLen = buf.reduce((sum, l) => sum + l.length + 1, 0)
    } else {
      buf.push(line)
      bufLen += line.length + 1
    }
  }
  const tail = buf.join('\n').trim()
  if (tail) {
    result.push({
      chunkIndex: result.length,
      heading: relPath,
      location: `L${startLine}-L${lines.length}`,
      content: tail,
    })
  }
  return result
}

/** Parse Excel Markdown table output preserving each sheet name and header row on every chunk. */
function chunkSpreadsheetText(relPath: string, rendered: string): ParsedChunk[] {
  const normalized = scrubSensitiveLines(rendered.replace(/\r\n/gu, '\n'))
  if (!normalized.trim()) return []
  // Split sheets by `## Sheet` headings emitted by readWorkbook.
  const sections = normalized.split(/(?=^##\s+)/mu).map(s => s.trim()).filter(Boolean)
  const result: ParsedChunk[] = []

  for (const section of sections) {
    const lines = section.split('\n')
    const sheetMatch = /^##\s+(.+)$/u.exec(lines[0] ?? '')
    const sheetName = sheetMatch?.[1]?.trim() ?? relPath
    const bodyLines = sheetMatch ? lines.slice(1) : lines
    const tableStart = bodyLines.findIndex(l => l.trim().startsWith('|'))
    const headerLines = tableStart >= 0 && bodyLines[tableStart + 1]?.includes('---')
      ? [bodyLines[tableStart]!, bodyLines[tableStart + 1]!]
      : []
    const dataLines = headerLines.length > 0 ? bodyLines.slice(tableStart + 2) : bodyLines

    if (dataLines.length === 0) {
      const content = section.trim()
      if (content) {
        result.push({ chunkIndex: result.length, heading: `${relPath} > ${sheetName}`, location: sheetName, content })
      }
      continue
    }

    const headerPrefix = headerLines.length > 0 ? `${headerLines.join('\n')}\n` : ''
    let chunkLines: string[] = []
    let len = headerPrefix.length
    let rowStart = 1

    for (let i = 0; i < dataLines.length; i++) {
      const row = dataLines[i]!
      if (len + row.length + 1 > TARGET_CHUNK_CHARS && chunkLines.length > 0) {
        result.push({
          chunkIndex: result.length,
          heading: `${relPath} > ${sheetName}`,
          location: `${sheetName} · R${rowStart}-R${i}`,
          content: `${headerPrefix}${chunkLines.join('\n')}`.trim(),
        })
        chunkLines = [row]
        len = headerPrefix.length + row.length + 1
        rowStart = i + 1
      } else {
        chunkLines.push(row)
        len += row.length + 1
      }
    }
    if (chunkLines.length > 0) {
      result.push({
        chunkIndex: result.length,
        heading: `${relPath} > ${sheetName}`,
        location: `${sheetName} · R${rowStart}-R${dataLines.length}`,
        content: `${headerPrefix}${chunkLines.join('\n')}`.trim(),
      })
    }
  }
  return result
}

/** Parse PDF or PPTX text preserving page/slide boundaries (`--- Page N ---` / `## Slide N`). */
function chunkPagedOfficeText(relPath: string, rendered: string, kind: 'pdf' | 'pptx'): ParsedChunk[] {
  const normalized = scrubSensitiveLines(rendered.replace(/\r\n/gu, '\n'))
  if (!normalized.trim()) return []
  const splitter = kind === 'pdf'
    ? /(?=^---\s*Page\s+\d+|^##\s+Page\s+\d+)/imu
    : /(?=^##\s+Slide\s+\d+|^---\s*Slide\s+\d+)/imu
  const sections = normalized.split(splitter).map(s => s.trim()).filter(Boolean)
  const result: ParsedChunk[] = []
  for (let idx = 0; idx < sections.length; idx++) {
    const sec = sections[idx]!
    const firstLine = sec.split('\n')[0] ?? ''
    const numMatch = /(?:Page|Slide)\s+(\d+)/iu.exec(firstLine)
    const label = numMatch
      ? (kind === 'pdf' ? `第 ${numMatch[1]} 页` : `第 ${numMatch[1]} 张幻灯片`)
      : (kind === 'pdf' ? `第 ${idx + 1} 页` : `第 ${idx + 1} 张幻灯片`)
    const parts = splitWithOverlap(sec)
    for (const part of parts) {
      result.push({
        chunkIndex: result.length,
        heading: `${relPath} > ${label}`,
        location: label,
        content: part,
      })
    }
  }
  return result
}

/** Parse any supported local file into clean structure-preserving chunks. */
export async function parseDocumentFile(absPath: string, relPath: string): Promise<readonly ParsedChunk[]> {
  const ext = extname(absPath).toLowerCase()
  const bytes = await readFile(absPath)
  if (bytes.byteLength === 0) return []

  if (ext === '.docx') {
    const doc = readDocx(new Uint8Array(bytes), MAX_EXTRACTED_CHARS)
    return chunkMarkdown(relPath, doc.content)
  }
  if (ext === '.xlsx' || ext === '.xls') {
    const wb = readWorkbook(new Uint8Array(bytes), { maxChars: MAX_EXTRACTED_CHARS })
    return chunkSpreadsheetText(relPath, wb.content)
  }
  if (ext === '.pptx') {
    const ppt = readPptx(new Uint8Array(bytes), MAX_EXTRACTED_CHARS)
    return chunkPagedOfficeText(relPath, ppt.content, 'pptx')
  }
  if (ext === '.pdf') {
    const pdf = await readPdf(new Uint8Array(bytes), { maxChars: MAX_EXTRACTED_CHARS })
    return chunkPagedOfficeText(relPath, pdf.content, 'pdf')
  }

  // Reject binary files accidentally carrying a text extension (NUL byte in header).
  const probeLen = Math.min(bytes.byteLength, 2048)
  for (let i = 0; i < probeLen; i++) {
    if (bytes[i] === 0) return []
  }

  const text = bytes.toString('utf8').slice(0, MAX_EXTRACTED_CHARS)
  if (ext === '.md' || ext === '.mdx') {
    return chunkMarkdown(relPath, text)
  }
  return chunkPlainText(relPath, text)
}
