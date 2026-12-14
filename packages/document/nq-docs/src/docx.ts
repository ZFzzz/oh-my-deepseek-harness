/** Word reads, authoring, and targeted edits over OOXML. @module @deepseek-ai/dsh-nq-docs/docx */
import { NqDocsError, type DocReadResult } from './types.ts'
import { buildXml, collectText, entryText, parseXml, readZip, textEntry, walk, writeZip } from './ooxml.ts'

/** One authored Word block. */
export type DocxBlock =
  | { readonly type: 'heading'; readonly text: string; readonly level?: 1 | 2 | 3 }
  | { readonly type: 'paragraph'; readonly text: string }
  | { readonly type: 'table'; readonly rows: readonly (readonly string[])[] }

/** Escape text for XML content. */
function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * Read paragraphs and tables as bounded markdown.
 * @param bytes - the docx file bytes.
 * @param maxChars - the text budget for the returned markdown.
 * @returns the document's bounded markdown and counts.
 */
export function readDocx(bytes: Uint8Array, maxChars: number): DocReadResult {
  const entries = readZip(bytes)
  const tree = parseXml(entryText(entries, 'word/document.xml'))
  const lines: string[] = []
  let paragraphs = 0
  let tables = 0
  walk(tree, (node, name) => {
    if (name === 'w:p') {
      paragraphs += 1
      const text = collectText([node], 'w:t')
      let style = ''
      walk([node], (inner, innerName) => {
        if (innerName !== 'w:pStyle') return
        const attrs = inner[':@'] as Record<string, unknown> | undefined
        style = String(attrs?.['@_w:val'] ?? '')
      })
      const heading = /^Heading([1-3])$/i.exec(style)
      lines.push(heading ? `${'#'.repeat(Number(heading[1]))} ${text}` : text)
    } else if (name === 'w:tbl') {
      tables += 1
      const rows: string[][] = []
      walk([node], (inner, innerName) => {
        if (innerName !== 'w:tr') return
        const cells: string[] = []
        walk([inner], (cellNode, cellName) => {
          if (cellName === 'w:tc') cells.push(collectText([cellNode], 'w:t'))
        })
        rows.push(cells)
      })
      if (rows.length > 0) {
        lines.push(`| ${(rows[0] ?? []).map(esc).join(' | ')} |`)
        lines.push(`| ${(rows[0] ?? []).map(() => '---').join(' | ')} |`)
        for (const row of rows.slice(1)) lines.push(`| ${row.map(esc).join(' | ')} |`)
      }
    }
  })
  const full = lines.join('\n\n')
  const truncated = full.length > maxChars
  return { format: 'docx', content: truncated ? full.slice(0, maxChars) : full, meta: { paragraphs, tables }, truncated }
}

/** One paragraph XML fragment. */
function paragraphXml(text: string, style?: string): string {
  const props = style === undefined ? '' : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`
  return `<w:p>${props}<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
}

/**
 * Create a minimal valid docx package from blocks.
 * @param blocks - the headings, paragraphs, and tables to author.
 * @returns the docx package bytes.
 */
export function writeDocx(blocks: readonly DocxBlock[]): Uint8Array {
  const body: string[] = []
  for (const block of blocks) {
    if (block.type === 'heading') body.push(paragraphXml(block.text, `Heading${block.level ?? 1}`))
    else if (block.type === 'paragraph') body.push(paragraphXml(block.text))
    else {
      const rows = block.rows.map(row => `<w:tr>${row.map(cell => `<w:tc><w:p><w:r><w:t xml:space="preserve">${esc(cell)}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`).join('')
      body.push(`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>${rows}</w:tbl>`)
    }
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[1, 2, 3].map(level => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${32 - level * 4}"/></w:rPr></w:style>`).join('')}</w:styles>`
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  const documentRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
  const entries = new Map<string, Uint8Array>([
    ['[Content_Types].xml', textEntry(contentTypes)],
    ['_rels/.rels', textEntry(rels)],
    ['word/document.xml', textEntry(document)],
    ['word/styles.xml', textEntry(styles)],
    ['word/_rels/document.xml.rels', textEntry(documentRels)],
  ])
  return writeZip(entries)
}

/** One targeted Word edit. */
export type DocxEdit =
  | { readonly op: 'replace-text'; readonly find: string; readonly replace: string }
  | { readonly op: 'append-paragraph'; readonly text: string; readonly heading?: 1 | 2 | 3 }

/**
 * Apply targeted edits while preserving unrelated markup.
 * @param bytes - the docx file bytes.
 * @param edits - the text replacements and appended paragraphs.
 * @returns the rewritten bytes and the number of applied edits.
 */
export function editDocx(bytes: Uint8Array, edits: readonly DocxEdit[]): { bytes: Uint8Array; changed: number } {
  const entries = readZip(bytes)
  const tree = parseXml(entryText(entries, 'word/document.xml'))
  let changed = 0
  for (const edit of edits) {
    if (edit.op === 'replace-text') {
      if (edit.find.length === 0) throw new NqDocsError('invalid-input', 'replace-text needs a non-empty find string.')
      walk(tree, (node, name) => {
        if (name !== 'w:p') return
        const text = collectText([node], 'w:t')
        if (!text.includes(edit.find)) return
        const replaced = text.split(edit.find).join(edit.replace)
        let first = true
        walk([node], (inner, innerName) => {
          if (innerName !== 'w:t') return
          const children = inner[innerName]
          if (!Array.isArray(children)) return
          if (first) {
            inner[innerName] = [{ '#text': replaced }]
            first = false
          } else {
            inner[innerName] = []
          }
          changed += 1
        })
      })
    } else {
      const fragment = parseXml(paragraphXml(edit.text, edit.heading === undefined ? undefined : `Heading${edit.heading}`))
      walk(tree, (node, name) => {
        if (name !== 'w:body') return
        const children = node[name]
        if (!Array.isArray(children)) return
        const index = children.findIndex(child => typeof child === 'object' && child !== null && 'w:sectPr' in (child as Record<string, unknown>))
        const at = index === -1 ? children.length : index
        children.splice(at, 0, ...fragment)
        changed += 1
      })
    }
  }
  entries.set('word/document.xml', textEntry(buildXml(tree)))
  return { bytes: writeZip(entries), changed }
}
