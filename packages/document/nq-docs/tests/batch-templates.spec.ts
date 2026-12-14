/**
 * Batch and template coverage: docs_templates listing/detail, docs_batch_fill
 * happy paths and typed negatives (missing fields, bad tables, encrypted
 * files), deliverables publication, and the docs_convert quality summary.
 * Assertions read files back rather than trusting messages.
 */
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import { strFromU8, strToU8 } from 'fflate'
import { outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'
import * as NqDocs from '../src/index.ts'
import { writeDocx, readDocx } from '../src/docx.ts'
import { writePptx, readPptx } from '../src/pptx.ts'
import { writeWorkbook, readWorkbook } from '../src/xlsx.ts'
import { readZip, writeZip } from '../src/ooxml.ts'
import { extractPlaceholders } from '../src/templates.ts'

const signal = new AbortController().signal

let dir: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
const sessionId = SessionId('sess-nq-batch')
let sessionEvents: Array<{ type: string; seq: ReturnType<typeof SessionSeq>; time: number; data: Record<string, unknown> }> = []
/** Minimal Session surface: the sandbox-policy projection folds the event log. */
const session = {
  id: sessionId,
  header: { version: 0, id: sessionId, createdAt: 0, get cwd() { return dir }, isSeeded: false },
  inheritedEventCount: SessionLogOffset(0),
  firstLiveSeq: SessionLogOffset(0),
  get seq() { return SessionLogOffset(sessionEvents.length) },
  eventAt: (seq: ReturnType<typeof SessionSeq>) => sessionEvents[seq],
  snapshotEvents: (
    fromSeq = SessionLogOffset(0),
    toSeqExclusive = SessionLogOffset(sessionEvents.length),
  ) => sessionEvents.slice(fromSeq, toSeqExclusive),
  append: (type: string, data: Record<string, unknown>) => {
    const event = { type, seq: SessionSeq(sessionEvents.length), time: sessionEvents.length, data }
    sessionEvents.push(event)
    return event
  },
}

let callCounter = 0
function call(name: string, args: unknown) {
  return executeToolFixture(ctx, {
    signal,
    callId: ToolCallId(`batch-call-${++callCounter}`),
    name,
    arguments: args,
    agent: { session } as never,
  })
}

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

interface MountOptions {
  sandbox?: 'workspace-write' | 'read-only'
  config?: NqDocs.Config
  root?: string
}

async function mount(options: MountOptions = {}): Promise<void> {
  dir = await mkdtemp(join(options.root ?? tmpdir(), 'nq-batch-'))
  sessionEvents = [{ type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } }]
  ctx = new Context()
  provideWorkingDirectoryFixture(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  if (options.sandbox !== undefined) {
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SandboxPolicyService, { mode: options.sandbox, workspaceRoot: dir })
    await ctx.plugin(SandboxedFileSystem, { cwd: dir })
  } else {
    await ctx.plugin(LocalFileSystem, { cwd: dir })
  }
  fiber = await ctx.plugin(NqDocs, options.config ?? {})
}

afterEach(async () => {
  await fiber.dispose()
  await rm(dir, { recursive: true, force: true })
})

/** One minimal but structurally valid PDF carrying a single text line. */
function minimalPdf(line: string): Uint8Array {
  const stream = `BT /F1 24 Tf 72 720 Td (${line}) Tj ET`
  const bodies = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  bodies.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(pdf)
}

/** OLE/CFB magic: encrypted modern Office files and legacy binaries share it. */
function cfbBytes(): Uint8Array {
  return Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0)
}

/** One docx template whose first placeholder spans two OOXML runs. */
function splitRunTemplate(): Uint8Array {
  const bytes = writeDocx([{ type: 'paragraph', text: '产品：{{产品名称}} 机构：{{机构名称}}' }])
  const entries = readZip(bytes)
  const xml = strFromU8(entries.get('word/document.xml')!)
  const split = xml.replace(
    '<w:t xml:space="preserve">产品：{{产品名称}} 机构：{{机构名称}}</w:t>',
    '<w:t xml:space="preserve">产品：{{产品</w:t></w:r><w:r><w:t xml:space="preserve">名称}} 机构：{{机构名称}}</w:t>',
  )
  expect(split).not.toBe(xml)
  entries.set('word/document.xml', strToU8(split))
  return writeZip(entries)
}

/** Write the standard two-field docx template under templates/. */
async function seedTemplate(): Promise<void> {
  await mkdir(join(dir, 'templates'), { recursive: true })
  await writeFile(join(dir, 'templates', '授权书.docx'), writeDocx([
    { type: 'heading', text: '授权书' },
    { type: 'paragraph', text: '产品名称：{{产品名称}}' },
    { type: 'paragraph', text: '机构名称：{{机构名称}}' },
  ]))
}

/** Write one data workbook with the given rows under the workspace root. */
async function seedData(name: string, rows: (string | number)[][]): Promise<void> {
  await writeFile(join(dir, name), await writeWorkbook([{ name: '数据', rows }]))
}

interface BatchValue {
  template: string
  data: string
  outputDir: string
  rows: number
  fields: string[]
  files: { path: string; bytes: number }[]
}

describe('docs_templates', () => {
  beforeEach(() => mount())

  it('lists templates recursively with fields, ignores non-templates, and reports corrupt files', async () => {
    await seedTemplate()
    await mkdir(join(dir, 'templates', 'sub'), { recursive: true })
    await writeFile(join(dir, 'templates', 'sub', '表.xlsx'), await writeWorkbook([{ name: 'S', rows: [['客户名称', '{{客户名称}}']] }]))
    await writeFile(join(dir, 'templates', '幻灯.pptx'), writePptx([{ title: '{{标题}}', bullets: ['{{备注}}'] }]))
    await writeFile(join(dir, 'templates', 'readme.txt'), 'not a template')
    await writeFile(join(dir, 'templates', 'bad.docx'), Uint8Array.of(1, 2, 3))
    await writeFile(join(dir, 'templates', 'enc.docx'), cfbBytes())
    const result = await call('docs_templates', {})
    expect(result.isError).toBe(false)
    const value = result.value as unknown as {
      directory: string
      templates: { path: string; format: string; fields: string[]; error?: string }[]
      truncated: boolean
    }
    expect(value.directory).toBe(join(dir, 'templates'))
    expect(value.truncated).toBe(false)
    expect(value.templates).toHaveLength(5)
    const byPath = new Map(value.templates.map(entry => [entry.path, entry]))
    expect(byPath.get(join(dir, 'templates', '授权书.docx'))?.fields).toEqual(['产品名称', '机构名称'])
    expect(byPath.get(join(dir, 'templates', 'sub', '表.xlsx'))?.fields).toEqual(['客户名称'])
    expect(byPath.get(join(dir, 'templates', '幻灯.pptx'))?.fields).toEqual(['标题', '备注'])
    expect(byPath.get(join(dir, 'templates', 'bad.docx'))?.error).toBe('invalid-document')
    expect(byPath.get(join(dir, 'templates', 'enc.docx'))?.error).toBe('encrypted')
    expect(text(result)).toContain('产品名称')
  })

  it('returns an empty list when the templates directory is absent', async () => {
    const result = await call('docs_templates', {})
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ templates: [], truncated: false })
  })

  it('reads one template with bounded content in detail mode', async () => {
    await seedTemplate()
    const result = await call('docs_templates', { path: 'templates/授权书.docx' })
    expect(result.isError).toBe(false)
    const value = result.value as unknown as { templates: { fields: string[]; content?: string; truncated?: boolean }[] }
    expect(value.templates).toHaveLength(1)
    expect(value.templates[0]?.fields).toEqual(['产品名称', '机构名称'])
    expect(value.templates[0]?.content).toContain('{{产品名称}}')
    expect(value.templates[0]?.truncated).toBe(false)
  })

  it('rejects missing and unsupported detail targets', async () => {
    const missing = await call('docs_templates', { path: 'templates/无.docx' })
    expect(missing.error?.info?.code).toBe('missing-file')
    await writeFile(join(dir, 'a.pdf'), minimalPdf('x'))
    const unsupported = await call('docs_templates', { path: 'a.pdf' })
    expect(unsupported.error?.info?.code).toBe('unsupported-format')
  })

  it('caps the listing at maxTemplates and flags truncation', async () => {
    await fiber.dispose()
    await mount({ config: { maxTemplates: 2 } })
    await seedTemplate()
    await writeFile(join(dir, 'templates', 'b.docx'), writeDocx([{ type: 'paragraph', text: '{{x}}' }]))
    await writeFile(join(dir, 'templates', 'c.docx'), writeDocx([{ type: 'paragraph', text: '{{y}}' }]))
    const result = await call('docs_templates', {})
    expect(result.isError).toBe(false)
    const value = result.value as unknown as { templates: unknown[]; truncated: boolean }
    expect(value.templates).toHaveLength(2)
    expect(value.truncated).toBe(true)
  })
})

describe('docs_batch_fill', () => {
  beforeEach(() => mount())

  it('fills one numbered docx per row into deliverables and never touches inputs', async () => {
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', '机构A'], ['香蕉', '机构B'], ['橙子', '机构C']])
    const templateBefore = await readFile(join(dir, 'templates', '授权书.docx'))
    const dataBefore = await readFile(join(dir, 'data.xlsx'))
    const result = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(result.isError).toBe(false)
    const value = result.value as unknown as BatchValue
    expect(value.rows).toBe(3)
    expect(value.fields).toEqual(['产品名称', '机构名称'])
    expect(value.outputDir).toBe(join(dir, 'deliverables'))
    expect(value.files.map(file => file.path)).toEqual([
      join(dir, 'deliverables', '01-授权书.docx'), join(dir, 'deliverables', '02-授权书.docx'), join(dir, 'deliverables', '03-授权书.docx'),
    ])
    const second = readDocx(await readFile(join(dir, 'deliverables', '02-授权书.docx')), 10_000)
    expect(second.content).toContain('香蕉')
    expect(second.content).toContain('机构B')
    expect(second.content).not.toContain('{{')
    expect(await readFile(join(dir, 'templates', '授权书.docx'))).toEqual(templateBefore)
    expect(await readFile(join(dir, 'data.xlsx'))).toEqual(dataBefore)
    expect(text(result)).toContain('Filled 3 row(s)')
  })

  it('fills placeholders split across OOXML runs', async () => {
    await mkdir(join(dir, 'templates'), { recursive: true })
    await writeFile(join(dir, 'templates', 'split.docx'), splitRunTemplate())
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', '机构A']])
    const result = await call('docs_batch_fill', { template: 'templates/split.docx', data: 'data.xlsx' })
    expect(result.isError).toBe(false)
    const filled = readDocx(await readFile(join(dir, 'deliverables', '01-split.docx')), 10_000)
    expect(filled.content).toContain('产品：苹果')
    expect(filled.content).toContain('机构：机构A')
    expect(filled.content).not.toContain('{{')
  })

  it('labels outputs from nameField and sanitizes unsafe characters', async () => {
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称', '编号'], ['苹果', '机构A', 'A/B'], ['香蕉', '机构B', 'C:D']])
    const result = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx', nameField: '编号' })
    expect(result.isError).toBe(false)
    const value = result.value as unknown as BatchValue
    expect(value.files.map(file => file.path)).toEqual([join(dir, 'deliverables', '01-AB.docx'), join(dir, 'deliverables', '02-CD.docx')])
    expect((await readFile(join(dir, 'deliverables', '01-AB.docx'))).length).toBeGreaterThan(0)
  })

  it('fills xlsx and pptx templates', async () => {
    await mkdir(join(dir, 'templates'), { recursive: true })
    await writeFile(join(dir, 'templates', '表.xlsx'), await writeWorkbook([{ name: 'S', rows: [['客户', '{{客户名称}}'], ['产品', '{{产品名称}}']] }]))
    await writeFile(join(dir, 'templates', '幻灯.pptx'), writePptx([{ title: '{{标题}}', bullets: ['{{备注}}'] }]))
    await seedData('data.xlsx', [['客户名称', '产品名称', '标题', '备注'], ['张三', '苹果', '汇报', '无']])
    const xlsx = await call('docs_batch_fill', { template: 'templates/表.xlsx', data: 'data.xlsx' })
    expect(xlsx.isError).toBe(false)
    const book = readWorkbook(await readFile(join(dir, 'deliverables', '01-表.xlsx')), { maxChars: 10_000 })
    expect(book.content).toContain('张三')
    expect(book.content).toContain('苹果')
    expect(book.content).not.toContain('{{')
    const pptx = await call('docs_batch_fill', { template: 'templates/幻灯.pptx', data: 'data.xlsx' })
    expect(pptx.isError).toBe(false)
    const deck = readPptx(await readFile(join(dir, 'deliverables', '01-幻灯.pptx')), 10_000)
    expect(deck.content).toContain('汇报')
    expect(deck.content).not.toContain('{{')
  })

  it('fails with missing-fields before writing any output', async () => {
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', '机构A'], ['香蕉', '']])
    const result = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(result.isError).toBe(true)
    expect(result.error?.info?.code).toBe('missing-fields')
    expect(text(result)).toContain('row 3')
    expect(text(result)).toContain('机构名称')
    await expect(readFile(join(dir, 'deliverables', '01-授权书.docx'))).rejects.toThrow()
  })

  it('rejects empty data, duplicate headers, corrupt workbooks, and missing files', async () => {
    await seedTemplate()
    await seedData('empty.xlsx', [['产品名称', '机构名称']])
    const empty = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'empty.xlsx' })
    expect(empty.error?.info?.code).toBe('invalid-input')
    await seedData('dup.xlsx', [['产品名称', '产品名称'], ['苹果', '机构A']])
    const dup = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'dup.xlsx' })
    expect(dup.error?.info?.code).toBe('invalid-input')
    await writeFile(join(dir, 'bad.xlsx'), Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0xff, 0xff, 0xff, 0xff))
    const bad = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'bad.xlsx' })
    expect(bad.error?.info?.code).toBe('invalid-document')
    const missing = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: '无.xlsx' })
    expect(missing.error?.info?.code).toBe('missing-file')
    const missingTemplate = await call('docs_batch_fill', { template: 'templates/无.docx', data: 'empty.xlsx' })
    expect(missingTemplate.error?.info?.code).toBe('missing-file')
  })

  it('rejects encrypted templates with the typed reason', async () => {
    await mkdir(join(dir, 'templates'), { recursive: true })
    await writeFile(join(dir, 'templates', 'enc.docx'), cfbBytes())
    await writeFile(join(dir, 'templates', 'enc.xlsx'), cfbBytes())
    await seedData('data.xlsx', [['产品名称'], ['苹果']])
    const docx = await call('docs_batch_fill', { template: 'templates/enc.docx', data: 'data.xlsx' })
    expect(docx.error?.info?.code).toBe('encrypted')
    const xlsx = await call('docs_batch_fill', { template: 'templates/enc.xlsx', data: 'data.xlsx' })
    expect(xlsx.error?.info?.code).toBe('encrypted')
  })

  it('refuses existing outputs unless overwrite is set', async () => {
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', '机构A']])
    const first = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(first.isError).toBe(false)
    const again = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(again.error?.info?.code).toBe('output-exists')
    const replaced = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx', overwrite: true })
    expect(replaced.isError).toBe(false)
  })

  it('never overwrites an input file even when the output name collides', async () => {
    await writeFile(join(dir, '01-苹果.docx'), writeDocx([{ type: 'paragraph', text: '{{产品名称}}' }]))
    await seedData('data.xlsx', [['产品名称', '编号'], ['苹果', '苹果']])
    const before = await readFile(join(dir, '01-苹果.docx'))
    const result = await call('docs_batch_fill', { template: '01-苹果.docx', data: 'data.xlsx', outputDir: '.', nameField: '编号' })
    expect(result.isError).toBe(true)
    expect(result.error?.info?.code).toBe('invalid-input')
    expect(await readFile(join(dir, '01-苹果.docx'))).toEqual(before)
    await writeFile(join(dir, 'tpl.xlsx'), await writeWorkbook([{ name: 'S', rows: [['{{产品名称}}']] }]))
    await seedData('01-tpl.xlsx', [['产品名称'], ['苹果']])
    const dataBefore = await readFile(join(dir, '01-tpl.xlsx'))
    const dataCollision = await call('docs_batch_fill', { template: 'tpl.xlsx', data: '01-tpl.xlsx', outputDir: '.' })
    expect(dataCollision.error?.info?.code).toBe('invalid-input')
    expect(await readFile(join(dir, '01-tpl.xlsx'))).toEqual(dataBefore)
  })

  it('enforces maxBatchRows', async () => {
    await fiber.dispose()
    await mount({ config: { maxBatchRows: 2 } })
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', 'A'], ['香蕉', 'B'], ['橙子', 'C']])
    const tooMany = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(tooMany.error?.info?.code).toBe('invalid-input')
  })

  it('rejects a template without placeholders and a non-Excel data source', async () => {
    await mkdir(join(dir, 'templates'), { recursive: true })
    await writeFile(join(dir, 'templates', 'plain.docx'), writeDocx([{ type: 'paragraph', text: '没有占位符' }]))
    await seedData('data.xlsx', [['产品名称'], ['苹果']])
    const plain = await call('docs_batch_fill', { template: 'templates/plain.docx', data: 'data.xlsx' })
    expect(plain.error?.info?.code).toBe('invalid-input')
    await writeFile(join(dir, 'data.docx'), writeDocx([{ type: 'paragraph', text: 'x' }]))
    const wrongData = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.docx' })
    expect(wrongData.error?.info?.code).toBe('unsupported-format')
  })

  it('publishes deliverables/presented on success and stays silent on failure', async () => {
    ctx.provide('agents', { turnBoundaryOf: () => ({ lastTurn: 1, openTurnStartSeq: 0 }) } as never)
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', '机构A']])
    const ok = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(ok.isError).toBe(false)
    const events = sessionEvents.filter(event => event.type === 'deliverables/presented')
    expect(events).toHaveLength(1)
    const files = events[0]?.data['files'] as { path: string }[]
    expect(files).toHaveLength(1)
    expect(files[0]?.path.endsWith(join('deliverables', '01-授权书.docx'))).toBe(true)
    await seedData('bad.xlsx', [['产品名称', '机构名称'], ['苹果', '']])
    const failed = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'bad.xlsx' })
    expect(failed.isError).toBe(true)
    expect(sessionEvents.filter(event => event.type === 'deliverables/presented')).toHaveLength(1)
  })
})

describe('docs_batch_fill sandboxed deployment', () => {
  it('confines outputs to the workspace and refuses read-only mode', async () => {
    await mount({ sandbox: 'workspace-write', root: outsideTempWorkspaceParent() })
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', '机构A']])
    const outside = await call('docs_batch_fill', {
      template: 'templates/授权书.docx', data: 'data.xlsx', outputDir: join(dir, '..', 'outside-batch'),
    })
    expect(outside.isError).toBe(true)
    expect(outside.error?.info?.code).toBe('FS_SANDBOX_DENIED')
    expect(text(outside)).toContain('[sandbox:')
    const inside = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(inside.isError).toBe(false)
    await fiber.dispose()
    await mount({ sandbox: 'read-only', root: outsideTempWorkspaceParent() })
    await seedTemplate()
    await seedData('data.xlsx', [['产品名称', '机构名称'], ['苹果', '机构A']])
    const readOnly = await call('docs_batch_fill', { template: 'templates/授权书.docx', data: 'data.xlsx' })
    expect(readOnly.isError).toBe(true)
    expect(readOnly.error?.info?.code).toBe('FS_SANDBOX_DENIED')
  })
})

describe('docs_convert quality summary', () => {
  beforeEach(() => mount())

  it('reports pages and unfilled placeholders from the converted PDF', async () => {
    await writeFile(join(dir, 'a.docx'), writeDocx([{ type: 'paragraph', text: 'x' }]))
    ctx.provide('officeToPdf', { convert: async () => ({ pdf: minimalPdf('Hello {{x}}'), missingFonts: [] }) } as never)
    const result = await call('docs_convert', { path: 'a.docx' })
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ quality: { pages: 1, emptyPages: [], overflowPages: [], placeholders: ['x'] } })
    expect(text(result)).toContain('Quality: 1 pages')
  })

  it('flags empty pages', async () => {
    await writeFile(join(dir, 'a.docx'), writeDocx([{ type: 'paragraph', text: 'x' }]))
    ctx.provide('officeToPdf', { convert: async () => ({ pdf: minimalPdf(''), missingFonts: ['Foo'] }) } as never)
    const result = await call('docs_convert', { path: 'a.docx' })
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ quality: { pages: 1, emptyPages: [1], placeholders: [] } })
    expect(text(result)).toContain('Missing fonts: Foo')
  })

  it('omits quality when the converted PDF cannot be inspected', async () => {
    await writeFile(join(dir, 'a.docx'), writeDocx([{ type: 'paragraph', text: 'x' }]))
    ctx.provide('officeToPdf', { convert: async () => ({ pdf: Uint8Array.of(1, 2, 3), missingFonts: [] }) } as never)
    const result = await call('docs_convert', { path: 'a.docx' })
    expect(result.isError).toBe(false)
    expect((result.value as { quality?: unknown }).quality).toBeUndefined()
  })
})

describe('placeholder helpers', () => {
  it('extracts unique trimmed field names in first-seen order', () => {
    expect(extractPlaceholders('{{ 产品名称 }} 和 {{机构名称}} 与 {{产品名称}}')).toEqual(['产品名称', '机构名称'])
    expect(extractPlaceholders('no placeholders')).toEqual([])
  })
})
