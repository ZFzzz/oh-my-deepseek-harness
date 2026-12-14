/**
 * Template placeholder scanning and batch filling for docx, xlsx, and pptx.
 * Placeholders use the fixed `{{field}}` syntax; a placeholder may span
 * multiple OOXML runs or rich-text segments and is still replaced as one unit.
 * @module @deepseek-ai/dsh-nq-docs/templates
 */
import { extname } from 'node:path'
import ExcelJS from 'exceljs'
import { NqDocsError } from './types.ts'
import { assertNotOleContainer, buildXml, entryText, parseXml, readZip, textEntry, walk, writeZip } from './ooxml.ts'

/** Document families usable as fill templates. */
export type TemplateFormat = 'docx' | 'xlsx' | 'pptx'

const TEMPLATE_FORMATS: Readonly<Record<string, TemplateFormat>> = { docx: 'docx', xlsx: 'xlsx', pptx: 'pptx' }

/** Fixed placeholder syntax: `{{field name}}` with optional inner padding. */
const PLACEHOLDER_RE = /\{\{\s*([^{}]+?)\s*\}\}/g

/**
 * Resolve the template family from a path extension.
 * @param path - candidate template path.
 * @returns The template format; throws unsupported-format for other extensions.
 */
export function templateFormatOf(path: string): TemplateFormat {
  const format = TEMPLATE_FORMATS[extname(path).slice(1).toLowerCase()]
  if (format === undefined) {
    throw new NqDocsError('unsupported-format', `Templates must be docx, xlsx, or pptx; "${path}" is not a fillable template.`)
  }
  return format
}

/**
 * List the distinct placeholder field names in one text, in first-seen order.
 * @param text - text possibly containing `{{field}}` placeholders.
 * @returns Unique trimmed field names.
 */
export function extractPlaceholders(text: string): string[] {
  const fields: string[] = []
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const name = (match[1] ?? '').trim()
    if (name.length > 0 && !fields.includes(name)) fields.push(name)
  }
  return fields
}

/**
 * Replace provided placeholders across an ordered run list, mutating runs in
 * place. A placeholder spanning several runs is written into the run holding
 * its start and deleted from the rest; unfilled placeholders stay untouched.
 * @param runs - ordered text segments (OOXML runs or rich-text parts).
 * @param values - field names mapped to replacement text.
 * @returns Number of runs whose text changed.
 */
export function fillRuns(runs: { text: string }[], values: ReadonlyMap<string, string>): number {
  const joined = runs.map(run => run.text).join('')
  const spans: { start: number; end: number; value: string }[] = []
  for (const match of joined.matchAll(PLACEHOLDER_RE)) {
    const value = values.get((match[1] ?? '').trim())
    if (value === undefined) continue
    spans.push({ start: match.index, end: match.index + match[0].length, value })
  }
  if (spans.length === 0) return 0
  const offsets: number[] = []
  let total = 0
  for (const run of runs) {
    offsets.push(total)
    total += run.text.length
  }
  let changed = 0
  // Right-to-left so earlier span offsets stay valid while runs shrink or grow.
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- The loop index refers to an existing run or span.
    const span = spans[index]!
    for (let runIndex = runs.length - 1; runIndex >= 0; runIndex -= 1) {
      // oxlint-disable-next-line typescript/no-non-null-assertion -- The loop index refers to an existing run or span.
      const runStart = offsets[runIndex]!
      // oxlint-disable-next-line typescript/no-non-null-assertion -- The loop index refers to an existing run or span.
      const run = runs[runIndex]!
      const runEnd = runStart + run.text.length
      if (runEnd <= span.start || runStart >= span.end) continue
      const from = Math.max(0, span.start - runStart)
      const to = Math.min(run.text.length, span.end - runStart)
      const replacement = runStart <= span.start ? span.value : ''
      run.text = run.text.slice(0, from) + replacement + run.text.slice(to)
      changed += 1
    }
  }
  return changed
}

/** One OOXML text record (`#text` holder) paired with its mutable text. */
interface TextRecord { readonly record: Record<string, unknown>; text: string }

/** Collect the `#text` records of every text-tag descendant of one paragraph node. */
function paragraphRecords(node: Record<string, unknown>, textTag: string): TextRecord[] {
  const records: TextRecord[] = []
  walk([node], (inner, name) => {
    if (name !== textTag) return
    const children = inner[name]
    if (!Array.isArray(children)) return
    for (const child of children) {
      if (typeof child === 'object' && child !== null && '#text' in (child as Record<string, unknown>)) {
        const record = child as Record<string, unknown>
        records.push({ record, text: String(record['#text']) })
      }
    }
  })
  return records
}

/** Write mutated run text back into the parsed XML records. */
function writeBack(records: TextRecord[]): void {
  for (const item of records) item.record['#text'] = item.text
}

/** Docx parts carrying fillable text: the body plus every header and footer. */
function docxParts(entries: Map<string, Uint8Array>): string[] {
  const parts = ['word/document.xml']
  for (const path of entries.keys()) {
    if (/^word\/(header|footer)\d*\.xml$/.test(path)) parts.push(path)
  }
  return parts
}

/** Pptx parts carrying fillable text: every slide (notes pages are not covered). */
function pptxParts(entries: Map<string, Uint8Array>): string[] {
  return [...entries.keys()].filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path)).sort()
}

/** Scan or fill one OOXML part; returns the per-paragraph run groups it touched. */
function scanPart(entries: Map<string, Uint8Array>, path: string, paragraphTag: string, textTag: string): TextRecord[][] {
  const tree = parseXml(entryText(entries, path))
  const groups: TextRecord[][] = []
  walk(tree, (node, name) => {
    if (name !== paragraphTag) return
    const records = paragraphRecords(node, textTag)
    if (records.length > 0) groups.push(records)
  })
  return groups
}

/** Load an xlsx template workbook with the typed encrypted/invalid reasons. */
async function loadTemplateWorkbook(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  assertNotOleContainer(bytes)
  const book = new ExcelJS.Workbook()
  try {
    await book.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  } catch (cause) {
    throw new NqDocsError('invalid-document', 'The workbook cannot be loaded as a template.', { cause })
  }
  return book
}

/** Collect the mutable text runs of one template cell, skipping formula cells. */
function cellRuns(cell: ExcelJS.Cell): { text: string }[] | undefined {
  const value = cell.value
  if (typeof value === 'string') return [{ text: value }]
  if (value !== null && typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText as { text: string }[]
  }
  return undefined
}

/**
 * List the distinct placeholder fields of one template, in first-seen order.
 * @param bytes - template file bytes.
 * @param format - template family resolved from the extension.
 * @returns Unique field names across paragraphs, slides, or cells.
 */
export async function templateFields(bytes: Uint8Array, format: TemplateFormat): Promise<string[]> {
  const fields: string[] = []
  const add = (text: string): void => {
    for (const field of extractPlaceholders(text)) if (!fields.includes(field)) fields.push(field)
  }
  if (format === 'xlsx') {
    const book = await loadTemplateWorkbook(bytes)
    for (const sheet of book.worksheets) {
      sheet.eachRow(row => row.eachCell((cell) => {
        const runs = cellRuns(cell)
        if (runs !== undefined) add(runs.map(run => run.text).join(''))
      }))
    }
    return fields
  }
  const entries = readZip(bytes)
  const parts = format === 'docx' ? docxParts(entries) : pptxParts(entries)
  const paragraphTag = format === 'docx' ? 'w:p' : 'a:p'
  const textTag = format === 'docx' ? 'w:t' : 'a:t'
  for (const path of parts) {
    if (!entries.has(path)) continue
    for (const records of scanPart(entries, path, paragraphTag, textTag)) add(records.map(item => item.text).join(''))
  }
  return fields
}

/**
 * Fill one template with a field-value map, leaving unfilled placeholders intact.
 * @param bytes - template file bytes.
 * @param format - template family resolved from the extension.
 * @param values - field names mapped to replacement text.
 * @returns The rewritten file bytes and the number of text segments changed.
 */
export async function fillTemplate(
  bytes: Uint8Array, format: TemplateFormat, values: ReadonlyMap<string, string>,
): Promise<{ bytes: Uint8Array; changed: number }> {
  if (format === 'xlsx') {
    const book = await loadTemplateWorkbook(bytes)
    let changed = 0
    for (const sheet of book.worksheets) {
      sheet.eachRow(row => row.eachCell((cell) => {
        const runs = cellRuns(cell)
        if (runs === undefined) return
        const edits = fillRuns(runs, values)
        if (edits === 0) return
        // oxlint-disable-next-line typescript/no-non-null-assertion -- The loop index refers to an existing run or span.
        if (runs.length === 1 && typeof cell.value === 'string') cell.value = runs[0]!.text
        changed += edits
      }))
    }
    const buffer = await book.xlsx.writeBuffer()
    return { bytes: new Uint8Array(buffer), changed }
  }
  const entries = readZip(bytes)
  const parts = format === 'docx' ? docxParts(entries) : pptxParts(entries)
  const paragraphTag = format === 'docx' ? 'w:p' : 'a:p'
  const textTag = format === 'docx' ? 'w:t' : 'a:t'
  let changed = 0
  for (const path of parts) {
    if (!entries.has(path)) continue
    const tree = parseXml(entryText(entries, path))
    let touched = false
    walk(tree, (node, name) => {
      if (name !== paragraphTag) return
      const records = paragraphRecords(node, textTag)
      if (records.length === 0) return
      const edits = fillRuns(records, values)
      if (edits === 0) return
      writeBack(records)
      changed += edits
      touched = true
    })
    if (touched) entries.set(path, textEntry(buildXml(tree)))
  }
  return { bytes: writeZip(entries), changed }
}
