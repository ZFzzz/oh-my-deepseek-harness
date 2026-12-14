/** PowerPoint reads, authoring, and targeted edits over OOXML. @module @deepseek-ai/dsh-nq-docs/pptx */
import { NqDocsError, type DocReadResult } from './types.ts'
import { buildXml, collectText, entryText, parseXml, readZip, textEntry, walk, writeZip } from './ooxml.ts'

/** One authored slide. */
export interface SlideSpec { readonly title: string; readonly bullets?: readonly string[] }

/** Escape text for XML content. */
function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Slide part names in presentation order. */
function slideNames(entries: Map<string, Uint8Array>): string[] {
  return [...entries.keys()]
    .filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((a, b) => Number(/slide(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/slide(\d+)\.xml$/.exec(b)?.[1] ?? 0))
}

/**
 * Read slide text and notes as bounded markdown.
 * @param bytes - the pptx file bytes.
 * @param maxChars - the text budget for the returned markdown.
 * @returns the presentation's bounded markdown and counts.
 */
export function readPptx(bytes: Uint8Array, maxChars: number): DocReadResult {
  const entries = readZip(bytes)
  const names = slideNames(entries)
  if (names.length === 0) throw new NqDocsError('invalid-document', 'The presentation has no slides.')
  const sections: string[] = []
  names.forEach((path, index) => {
    const tree = parseXml(entryText(entries, path))
    const shapes: string[] = []
    walk(tree, (node, name) => {
      if (name !== 'p:sp') return
      const text = collectText([node], 'a:t')
      if (text.length > 0) shapes.push(text)
    })
    const notesPath = `ppt/notesSlides/notesSlide${index + 1}.xml`
    const notes = entries.has(notesPath) ? collectText(parseXml(entryText(entries, notesPath)), 'a:t') : ''
    sections.push(`## Slide ${index + 1}\n${shapes.map(text => `- ${text}`).join('\n')}${notes.length > 0 ? `\nNotes: ${notes}` : ''}`)
  })
  const full = sections.join('\n\n')
  const truncated = full.length > maxChars
  return { format: 'pptx', content: truncated ? full.slice(0, maxChars) : full, meta: { slides: names.length }, truncated }
}

/** One slide part with a title and bullet body. */
function slideXml(spec: SlideSpec): string {
  const bullets = (spec.bullets ?? []).map(text => `<a:p><a:r><a:t>${esc(text)}</a:t></a:r></a:p>`).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="274638"/><a:ext cx="11277600" cy="1143000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${esc(spec.title)}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="1600200"/><a:ext cx="11277600" cy="4525963"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${bullets || '<a:p/>'}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
}

const THEME = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="NQ"><a:themeElements><a:clrScheme name="NQ"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="7C3AED"/></a:accent2><a:accent3><a:srgbClr val="059669"/></a:accent3><a:accent4><a:srgbClr val="D97706"/></a:accent4><a:accent5><a:srgbClr val="DC2626"/></a:accent5><a:accent6><a:srgbClr val="0891B2"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme><a:fontScheme name="NQ"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="NQ"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'

const MASTER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'

const LAYOUT = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" type="blank"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'

/** Content types with one override per slide. */
function contentTypes(slideCount: number): string {
  const overrides = Array.from({ length: slideCount }, (_, index) => `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${overrides}</Types>`
}

/** Presentation part listing slides in order. */
function presentationXml(slideCount: number): string {
  const ids = Array.from({ length: slideCount }, (_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
}

/** Presentation relationships: master first, then slides. */
function presentationRels(slideCount: number): string {
  const slides = Array.from({ length: slideCount }, (_, index) => `<Relationship Id="rId${index + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index + 1}.xml"/>`).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slides}</Relationships>`
}

const SLIDE_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>'

/**
 * Create a minimal valid pptx package from slide specs.
 * @param slides - the titles and bullets to author, at least one.
 * @returns the pptx package bytes.
 */
export function writePptx(slides: readonly SlideSpec[]): Uint8Array {
  if (slides.length === 0) throw new NqDocsError('invalid-input', 'At least one slide is required.')
  const entries = new Map<string, Uint8Array>([
    ['[Content_Types].xml', textEntry(contentTypes(slides.length))],
    ['_rels/.rels', textEntry('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>')],
    ['ppt/presentation.xml', textEntry(presentationXml(slides.length))],
    ['ppt/_rels/presentation.xml.rels', textEntry(presentationRels(slides.length))],
    ['ppt/slideMasters/slideMaster1.xml', textEntry(MASTER)],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', textEntry('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>')],
    ['ppt/slideLayouts/slideLayout1.xml', textEntry(LAYOUT)],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', textEntry('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>')],
    ['ppt/theme/theme1.xml', textEntry(THEME)],
  ])
  slides.forEach((spec, index) => {
    entries.set(`ppt/slides/slide${index + 1}.xml`, textEntry(slideXml(spec)))
    entries.set(`ppt/slides/_rels/slide${index + 1}.xml.rels`, textEntry(SLIDE_RELS))
  })
  return writeZip(entries)
}

/** One targeted presentation edit. */
export type PptxEdit =
  | { readonly op: 'replace-text'; readonly find: string; readonly replace: string }
  | { readonly op: 'append-slide'; readonly title: string; readonly bullets?: readonly string[] }

/**
 * Apply targeted edits while preserving unrelated slides and parts.
 * @param bytes - the pptx file bytes.
 * @param edits - the text replacements and appended slides.
 * @returns the rewritten bytes and the number of applied edits.
 */
export function editPptx(bytes: Uint8Array, edits: readonly PptxEdit[]): { bytes: Uint8Array; changed: number } {
  const entries = readZip(bytes)
  let names = slideNames(entries)
  if (names.length === 0) throw new NqDocsError('invalid-document', 'The presentation has no slides.')
  let changed = 0
  for (const edit of edits) {
    if (edit.op === 'replace-text') {
      if (edit.find.length === 0) throw new NqDocsError('invalid-input', 'replace-text needs a non-empty find string.')
      for (const path of names) {
        const tree = parseXml(entryText(entries, path))
        let touched = false
        walk(tree, (node, name) => {
          if (name !== 'a:t') return
          const children = node[name]
          if (!Array.isArray(children)) return
          for (const child of children) {
            if (typeof child !== 'object' || child === null || !('#text' in child)) continue
            const record = child as Record<string, unknown>
            const text = String(record['#text'])
            if (text.includes(edit.find)) {
              record['#text'] = text.split(edit.find).join(edit.replace)
              touched = true
              changed += 1
            }
          }
        })
        if (touched) entries.set(path, textEntry(buildXml(tree)))
      }
    } else {
      const index = names.length + 1
      entries.set(`ppt/slides/slide${index}.xml`, textEntry(slideXml({ title: edit.title, ...(edit.bullets === undefined ? {} : { bullets: edit.bullets }) })))
      entries.set(`ppt/slides/_rels/slide${index}.xml.rels`, textEntry(SLIDE_RELS))
      entries.set('[Content_Types].xml', textEntry(contentTypes(index)))
      entries.set('ppt/presentation.xml', textEntry(presentationXml(index)))
      entries.set('ppt/_rels/presentation.xml.rels', textEntry(presentationRels(index)))
      names = slideNames(entries)
      changed += 1
    }
  }
  return { bytes: writeZip(entries), changed }
}
