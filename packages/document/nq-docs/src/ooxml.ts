/** Zip and OOXML helpers shared by the docx and pptx paths. @module @deepseek-ai/dsh-nq-docs/ooxml */
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate'
import { XMLParser, XMLBuilder } from 'fast-xml-parser'
import { NqDocsError } from './types.ts'

/** One zip entry with owned bytes. */
export interface ZipEntry { readonly path: string; readonly data: Uint8Array }

/**
 * Reject OLE/CFB containers up front: encrypted modern Office files and legacy
 * binary formats share this magic, and zip readers report them as generic
 * corruption instead of the typed encrypted reason.
 * @param bytes - candidate container bytes.
 */
export function assertNotOleContainer(bytes: Uint8Array): void {
  const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
  if (bytes.length >= 8 && magic.every((byte, index) => bytes[index] === byte)) {
    throw new NqDocsError('encrypted', 'The file is an OLE container: an encrypted Office file or a legacy binary format that cannot be processed.')
  }
}

const MAX_OOXML_ENTRIES = 10_000
const MAX_OOXML_ENTRY_BYTES = 64 * 1024 * 1024
const MAX_OOXML_TOTAL_BYTES = 128 * 1024 * 1024

/**
 * Read every entry of an OOXML container, rejecting encrypted, oversized, or malformed archives.
 * @param bytes - the container bytes.
 * @returns entry paths mapped to their owned bytes.
 */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  assertNotOleContainer(bytes)
  let entries: Record<string, Uint8Array>
  let rejected: NqDocsError | undefined
  let entryCount = 0
  let declaredTotal = 0
  try {
    entries = unzipSync(bytes, {
      filter(file) {
        entryCount += 1
        if (entryCount > MAX_OOXML_ENTRIES) {
          rejected ??= new NqDocsError('input-too-large', `Office container exceeds the ${String(MAX_OOXML_ENTRIES)} entry cap.`)
          return false
        }
        if (file.originalSize > MAX_OOXML_ENTRY_BYTES) {
          rejected ??= new NqDocsError('input-too-large', `Office container entry ${file.name} exceeds the ${String(MAX_OOXML_ENTRY_BYTES)} byte cap.`)
          return false
        }
        declaredTotal += file.originalSize
        if (declaredTotal > MAX_OOXML_TOTAL_BYTES) {
          rejected ??= new NqDocsError('input-too-large', `Office container expands past the ${String(MAX_OOXML_TOTAL_BYTES)} byte cap.`)
          return false
        }
        return true
      },
    })
  } catch (cause) {
    throw new NqDocsError('invalid-document', 'The file is not a readable Office (zip) container.', { cause })
  }
  if (rejected !== undefined) throw rejected
  const out = new Map<string, Uint8Array>()
  let actualTotal = 0
  for (const [path, data] of Object.entries(entries)) {
    if (data.byteLength > MAX_OOXML_ENTRY_BYTES) {
      throw new NqDocsError('input-too-large', `Office container entry ${path} exceeds the ${String(MAX_OOXML_ENTRY_BYTES)} byte cap.`)
    }
    actualTotal += data.byteLength
    if (actualTotal > MAX_OOXML_TOTAL_BYTES) {
      throw new NqDocsError('input-too-large', `Office container expands past the ${String(MAX_OOXML_TOTAL_BYTES)} byte cap.`)
    }
    out.set(path, data)
  }
  if (out.has('EncryptedPackage')) throw new NqDocsError('encrypted', 'The Office file is encrypted and cannot be processed.')
  return out
}

/**
 * Serialize entries back into a zip container.
 * @param entries - entry paths mapped to their bytes.
 * @returns the zip container bytes.
 */
export function writeZip(entries: Map<string, Uint8Array>): Uint8Array {
  const record: Record<string, Uint8Array> = {}
  for (const [path, data] of entries) record[path] = data
  return zipSync(record, { level: 6 })
}

/**
 * Parse XML preserving child order so rewrites keep unrelated markup intact.
 * @param text - the XML source.
 * @returns the ordered parse tree.
 */
export function parseXml(text: string): unknown[] {
  const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, trimValues: false })
  try {
    return parser.parse(text) as unknown[]
  } catch (cause) {
    throw new NqDocsError('invalid-document', 'The document contains malformed XML.', { cause })
  }
}

/**
 * Build XML from the ordered parse tree.
 * @param tree - the ordered parse tree from {@link parseXml}.
 * @returns the serialized XML.
 */
export function buildXml(tree: unknown[]): string {
  const builder = new XMLBuilder({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '@_', format: false, suppressEmptyNode: false })
  return builder.build(tree) as string
}

/**
 * Decode one zip entry as text, failing with a typed reason when absent.
 * @param entries - the container's entries.
 * @param path - the entry path to decode.
 * @returns the entry's text.
 */
export function entryText(entries: Map<string, Uint8Array>, path: string): string {
  const data = entries.get(path)
  if (data === undefined) throw new NqDocsError('invalid-document', `The container is missing ${path}.`)
  return strFromU8(data)
}

/**
 * Encode text into a zip entry.
 * @param text - the entry text.
 * @returns the UTF-8 entry bytes.
 */
export function textEntry(text: string): Uint8Array { return strToU8(text) }

/**
 * Walk ordered nodes depth-first, invoking the visitor on each element node.
 * @param tree - the ordered parse tree.
 * @param visit - called with each element node and its tag name.
 */
export function walk(tree: unknown[], visit: (node: Record<string, unknown>, name: string) => void): void {
  for (const item of tree) {
    if (typeof item !== 'object' || item === null) continue
    const node = item as Record<string, unknown>
    for (const name of Object.keys(node)) {
      if (name === ':@') continue
      visit(node, name)
      const children = node[name]
      if (Array.isArray(children)) walk(children, visit)
    }
  }
}

/**
 * Collect the text of every `w:t` / `a:t` descendant in document order.
 * @param tree - the ordered parse tree.
 * @param tag - the text element's tag name, such as `w:t` or `a:t`.
 * @returns the concatenated text in document order.
 */
export function collectText(tree: unknown[], tag: string): string {
  const parts: string[] = []
  walk(tree, (node, name) => {
    if (name !== tag) return
    const children = node[name]
    if (Array.isArray(children)) {
      for (const child of children) {
        if (typeof child === 'object' && child !== null && '#text' in (child as Record<string, unknown>)) {
          parts.push(String((child as Record<string, unknown>)['#text']))
        }
      }
    }
  })
  return parts.join('')
}
