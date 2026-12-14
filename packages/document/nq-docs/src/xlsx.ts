/** Excel reads through SheetJS and writes/edits through exceljs. @module @deepseek-ai/dsh-nq-docs/xlsx */
import * as XLSX from 'xlsx'
import ExcelJS from 'exceljs'
import { NqDocsError, type DocReadResult } from './types.ts'
import { assertNotOleContainer } from './ooxml.ts'

/** One cell value accepted by authoring and edit operations. */
export type CellValue = string | number | boolean | null

/** One authored worksheet. */
export interface SheetSpec { readonly name: string; readonly rows: readonly (readonly CellValue[])[] }

/** Render rows as a bounded markdown table. */
function renderTable(rows: readonly (readonly unknown[])[]): string {
  if (rows.length === 0) return '(empty sheet)'
  const lines = rows.map(row => `| ${row.map(cell => String(cell ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`)
  const header = lines[0] ?? ''
  const separator = `| ${(rows[0] ?? []).map(() => '---').join(' | ')} |`
  return [header, separator, ...lines.slice(1)].join('\n')
}

/**
 * Read one sheet (or a A1:C10 range) of a workbook into bounded markdown.
 * @param bytes - the workbook file bytes.
 * @param options - the optional sheet name and A1 range, and the text budget.
 * @returns the sheet's bounded markdown table and counts.
 */
export function readWorkbook(bytes: Uint8Array, options: { sheet?: string; range?: string; maxChars: number }): DocReadResult {
  let book: XLSX.WorkBook
  try {
    book = XLSX.read(bytes, { type: 'array', cellDates: true })
  } catch (cause) {
    throw new NqDocsError('invalid-document', 'The spreadsheet cannot be parsed.', { cause })
  }
  const names = book.SheetNames
  if (names.length === 0) throw new NqDocsError('invalid-document', 'The workbook has no sheets.')
  const name = options.sheet ?? names[0] ?? ''
  const sheet = book.Sheets[name]
  if (sheet === undefined) throw new NqDocsError('missing-sheet', `Sheet "${name}" does not exist; available: ${names.join(', ')}.`)
  let rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' })
  if (options.range !== undefined) {
    let decoded: XLSX.Range
    try {
      decoded = XLSX.utils.decode_range(options.range)
    } catch (cause) {
      throw new NqDocsError('invalid-input', 'The range must look like A1:C10.', { cause })
    }
    rows = rows.slice(decoded.s.r, decoded.e.r + 1).map(row => row.slice(decoded.s.c, decoded.e.c + 1))
  }
  const full = renderTable(rows)
  const truncated = full.length > options.maxChars
  return {
    format: 'xlsx',
    content: truncated ? full.slice(0, options.maxChars) : full,
    meta: { sheets: names, sheet: name, rows: rows.length, columns: rows[0]?.length ?? 0 },
    truncated,
  }
}

/** One tabular data source: a header row plus string-normalized data rows. */
export interface TableRows {
  /** Non-empty, unique column headers from the first row. */
  readonly headers: string[]
  /** Data rows normalized to the header count; fully empty rows are dropped. */
  readonly rows: string[][]
}

/**
 * Read one sheet as a batch data table: the first row supplies column headers
 * and every later row supplies string cell values formatted as displayed.
 * @param bytes - workbook bytes (.xlsx or legacy .xls).
 * @param options - optional sheet name; defaults to the first sheet.
 * @returns Headers and data rows; throws invalid-input for missing, empty, or duplicate headers.
 */
export function readRows(bytes: Uint8Array, options: { sheet?: string }): TableRows {
  let book: XLSX.WorkBook
  try {
    book = XLSX.read(bytes, { type: 'array', cellDates: true })
  } catch (cause) {
    throw new NqDocsError('invalid-document', 'The spreadsheet cannot be parsed.', { cause })
  }
  const names = book.SheetNames
  if (names.length === 0) throw new NqDocsError('invalid-document', 'The workbook has no sheets.')
  const name = options.sheet ?? names[0] ?? ''
  const sheet = book.Sheets[name]
  if (sheet === undefined) throw new NqDocsError('missing-sheet', `Sheet "${name}" does not exist; available: ${names.join(', ')}.`)
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' })
  const headers = (grid[0] ?? []).map(cell => String(cell ?? '').trim())
  if (headers.length === 0 || headers.some(header => header.length === 0)) {
    throw new NqDocsError('invalid-input', 'The data sheet needs a first row of non-empty column headers.')
  }
  const duplicate = headers.find((header, index) => headers.indexOf(header) !== index)
  if (duplicate !== undefined) throw new NqDocsError('invalid-input', `Duplicate column header "${duplicate}"; headers must be unique.`)
  const rows = grid.slice(1)
    .map(row => headers.map((_, index) => String(row[index] ?? '')))
    .filter(row => row.some(cell => cell.length > 0))
  return { headers, rows }
}

/** Map an authored cell value onto an exceljs cell value, treating `=` strings as formulas. */
function cellValue(value: CellValue): ExcelJS.CellValue {
  if (typeof value === 'string' && value.startsWith('=')) return { formula: value.slice(1) }
  return value
}

/**
 * Create a workbook from sheet specs.
 * @param sheets - the named worksheets and their rows, at least one sheet.
 * @returns the xlsx package bytes.
 */
export async function writeWorkbook(sheets: readonly SheetSpec[]): Promise<Uint8Array> {
  if (sheets.length === 0) throw new NqDocsError('invalid-input', 'At least one sheet is required.')
  const book = new ExcelJS.Workbook()
  for (const spec of sheets) {
    const sheet = book.addWorksheet(spec.name.slice(0, 31) || 'Sheet')
    for (const row of spec.rows) sheet.addRow(row.map(cellValue))
  }
  const buffer = await book.xlsx.writeBuffer()
  return new Uint8Array(buffer)
}

/** One targeted workbook edit. */
export type WorkbookEdit =
  | { readonly op: 'set-cell'; readonly sheet: string; readonly cell: string; readonly value: CellValue }
  | { readonly op: 'add-sheet'; readonly name: string; readonly rows?: readonly (readonly CellValue[])[] }
  | { readonly op: 'delete-sheet'; readonly name: string }

/**
 * Apply targeted edits to an existing workbook, preserving unrelated sheets and styles.
 * @param bytes - the workbook file bytes.
 * @param edits - the cell writes and sheet additions or removals.
 * @returns the rewritten bytes and the number of applied edits.
 */
export async function editWorkbook(bytes: Uint8Array, edits: readonly WorkbookEdit[]): Promise<{ bytes: Uint8Array; changed: number }> {
  assertNotOleContainer(bytes)
  const book = new ExcelJS.Workbook()
  try {
    await book.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  } catch (cause) {
    throw new NqDocsError('invalid-document', 'The workbook cannot be loaded for editing.', { cause })
  }
  let changed = 0
  for (const edit of edits) {
    if (edit.op === 'set-cell') {
      const sheet = book.getWorksheet(edit.sheet)
      if (sheet === undefined) throw new NqDocsError('missing-sheet', `Sheet "${edit.sheet}" does not exist.`)
      sheet.getCell(edit.cell).value = cellValue(edit.value)
      changed += 1
    } else if (edit.op === 'add-sheet') {
      if (book.getWorksheet(edit.name) !== undefined) throw new NqDocsError('invalid-input', `Sheet "${edit.name}" already exists.`)
      const sheet = book.addWorksheet(edit.name.slice(0, 31))
      for (const row of edit.rows ?? []) sheet.addRow(row.map(cellValue))
      changed += 1
    } else {
      const sheet = book.getWorksheet(edit.name)
      if (sheet === undefined) throw new NqDocsError('missing-sheet', `Sheet "${edit.name}" does not exist.`)
      book.removeWorksheet(sheet.id)
      changed += 1
    }
  }
  const buffer = await book.xlsx.writeBuffer()
  return { bytes: new Uint8Array(buffer), changed }
}
