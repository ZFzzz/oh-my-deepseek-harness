/** PDF text and metadata extraction through the pdfjs Node legacy build. @module @deepseek-ai/dsh-nq-docs/pdf */
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { NqDocsError, type DocReadResult } from './types.ts'
import { extractPlaceholders } from './templates.ts'

/**
 * Read page text and metadata with an optional 1-based page selection (range or comma list).
 * @param bytes - the PDF file bytes.
 * @param options - the optional page selection and the text budget.
 * @returns the selected pages' text and the document's metadata.
 */
export async function readPdf(bytes: Uint8Array, options: { pages?: string; maxChars: number }): Promise<DocReadResult> {
  // pdfjs v6 rejects Buffer instances; copy into a plain Uint8Array.
  const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: true, verbosity: 0 })
  let document: PDFDocumentProxy
  try {
    document = await task.promise
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    if (/password/i.test(message)) throw new NqDocsError('encrypted', 'The PDF is password-protected.', { cause })
    throw new NqDocsError('invalid-document', 'The PDF cannot be parsed.', { cause })
  }
  try {
    const total = document.numPages
    let selected: number[] = []
    for (let page = 1; page <= total; page += 1) selected.push(page)
    if (options.pages !== undefined) {
      // Accept one range ("2-5"), one page ("3"), or a comma list ("2,5", "1-3,7").
      const picked = new Set<number>()
      for (const part of options.pages.split(',')) {
        const match = /^(\d+)(?:-(\d+))?$/.exec(part.trim())
        if (match === null) throw new NqDocsError('invalid-input', 'pages must look like 3, 2-5, or 2,5.')
        const from = Number(match[1])
        const to = match[2] === undefined ? from : Number(match[2])
        if (from < 1 || to < from || to > total) throw new NqDocsError('invalid-input', `pages must stay within 1-${total}.`)
        for (let page = from; page <= to; page += 1) picked.add(page)
      }
      selected = [...picked].sort((a, b) => a - b)
    }
    const from = selected[0] ?? 1
    const to = selected[selected.length - 1] ?? total
    const sections: string[] = []
    for (const page of selected) {
      const target = await document.getPage(page)
      const content = await target.getTextContent()
      const text = content.items.map(item => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('')
      sections.push(`## Page ${page}\n${text.trim()}`)
    }
    const metadata = await document.getMetadata().catch(() => undefined)
    const info = (metadata?.info ?? {}) as Record<string, unknown>
    const full = sections.join('\n\n')
    const truncated = full.length > options.maxChars
    return {
      format: 'pdf',
      content: truncated ? full.slice(0, options.maxChars) : full,
      meta: { pages: total, readFrom: from, readTo: to, title: typeof info['Title'] === 'string' ? info['Title'] : null, author: typeof info['Author'] === 'string' ? info['Author'] : null },
      truncated,
    }
  } finally {
    await task.destroy()
  }
}
/** Structured quality facts for one converted or authored PDF. */
export interface PdfQuality {
  /** Total page count. */
  readonly pages: number
  /** 1-based pages whose extracted text is empty (possible render failure). */
  readonly emptyPages: number[]
  /** 1-based pages with text items crossing the page box (heuristic overflow risk). */
  readonly overflowPages: number[]
  /** Unfilled `{{field}}` placeholders found in the text, in first-seen order. */
  readonly placeholders: string[]
}

/**
 * Inspect a PDF for conversion quality: page count, empty pages, text items
 * crossing the page box (a heuristic, not a layout engine), and leftover
 * template placeholders.
 * @param bytes - PDF file bytes.
 * @returns The quality facts; throws encrypted or invalid-document when unreadable.
 */
export async function pdfQuality(bytes: Uint8Array): Promise<PdfQuality> {
  // pdfjs v6 rejects Buffer instances; copy into a plain Uint8Array.
  const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: true, verbosity: 0 })
  let document: PDFDocumentProxy
  try {
    document = await task.promise
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    if (/password/i.test(message)) throw new NqDocsError('encrypted', 'The PDF is password-protected.', { cause })
    throw new NqDocsError('invalid-document', 'The PDF cannot be parsed.', { cause })
  }
  try {
    const emptyPages: number[] = []
    const overflowPages: number[] = []
    const placeholders: string[] = []
    for (let page = 1; page <= document.numPages; page += 1) {
      const target = await document.getPage(page)
      const content = await target.getTextContent()
      const viewport = target.getViewport({ scale: 1 })
      let text = ''
      let overflow = false
      for (const item of content.items) {
        if (!('str' in item)) continue
        text += item.str + (item.hasEOL ? '\n' : '')
        const x = item.transform[4] ?? 0
        const y = item.transform[5] ?? 0
        // 1pt tolerance absorbs font-metric rounding at the page edges.
        if (x < -1 || y < -1 || x + item.width > viewport.width + 1 || y + item.height > viewport.height + 1) overflow = true
      }
      if (text.trim().length === 0) emptyPages.push(page)
      if (overflow) overflowPages.push(page)
      for (const field of extractPlaceholders(text)) if (!placeholders.includes(field)) placeholders.push(field)
    }
    return { pages: document.numPages, emptyPages, overflowPages, placeholders }
  } finally {
    await task.destroy()
  }
}
