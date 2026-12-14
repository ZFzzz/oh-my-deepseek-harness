/**
 * nq-docs end-to-end tests over the real local backend: round-trips per format,
 * typed negative cases, the guarded observation deployment, and the confining
 * sandbox deployment. Assertions read files back rather than trusting messages.
 */
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import * as FsPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import { outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'
import * as NqDocs from '../src/index.ts'
import { writeDocx } from '../src/docx.ts'
import { writePptx } from '../src/pptx.ts'
import { writeWorkbook } from '../src/xlsx.ts'

const signal = new AbortController().signal

let dir: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
const sessionId = SessionId('sess-nq-docs')
const sessionEvents: Array<{ type: string; seq: ReturnType<typeof SessionSeq>; time: number; data: Record<string, unknown> }> = [
  { type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } },
]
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
    callId: ToolCallId(`call-${++callCounter}`),
    name,
    arguments: args,
    agent: { session } as never,
  })
}

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

interface MountOptions {
  policy?: boolean
  sandbox?: 'workspace-write' | 'read-only'
  config?: NqDocs.Config
  /** Parent for the workspace; sandbox tests need one outside the temp write grants. */
  root?: string
}

async function mount(options: MountOptions = {}): Promise<void> {
  dir = await mkdtemp(join(options.root ?? tmpdir(), 'nq-docs-'))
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
  if (options.policy === true) await ctx.plugin(FsPolicy)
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

describe('bare deployment: round-trips', () => {
  beforeEach(() => mount())

  it('writes, reads, and edits an xlsx workbook', async () => {
    const created = await call('docs_write', {
      path: 'book.xlsx', format: 'xlsx',
      spec: { sheets: [{ name: '数据', rows: [['名称', '数量'], ['苹果', 3], ['香蕉', 5]] }] },
    })
    expect(created.isError).toBe(false)
    expect(created.value).toMatchObject({ format: 'xlsx', operation: 'create' })

    const read = await call('docs_read', { path: 'book.xlsx' })
    expect(read.isError).toBe(false)
    expect(read.value).toMatchObject({ format: 'xlsx', truncated: false })
    expect(text(read)).toContain('苹果')
    expect(text(read)).toContain('数据')

    const edited = await call('docs_edit', {
      path: 'book.xlsx',
      operations: [
        { op: 'set-cell', sheet: '数据', cell: 'B2', value: 42 },
        { op: 'add-sheet', name: '汇总', rows: [['合计', 42]] },
      ],
    })
    expect(edited.isError).toBe(false)
    expect(edited.value).toMatchObject({ changed: 2 })

    const reread = await call('docs_read', { path: 'book.xlsx', sheet: '数据' })
    expect(text(reread)).toContain('42')
    const summary = await call('docs_read', { path: 'book.xlsx', sheet: '汇总' })
    expect(text(summary)).toContain('合计')

    const removed = await call('docs_edit', { path: 'book.xlsx', operations: [{ op: 'delete-sheet', name: '汇总' }] })
    expect(removed.isError).toBe(false)
    const missing = await call('docs_read', { path: 'book.xlsx', sheet: '汇总' })
    expect(missing.isError).toBe(true)
    expect(missing.error?.info?.code).toBe('missing-sheet')
  })

  it('reads a selected A1 range and keeps formulas as authored', async () => {
    await call('docs_write', {
      path: 'range.xlsx', format: 'xlsx',
      spec: { sheets: [{ name: 'S', rows: [['a', 'b', 'c'], [1, 2, '=A2+B2'], [9, 9, 9]] }] },
    })
    const read = await call('docs_read', { path: 'range.xlsx', range: 'A1:B2' })
    expect(read.isError).toBe(false)
    expect(text(read)).toContain('| a | b |')
    expect(text(read)).not.toContain('9')
  })

  it('writes, reads, and edits a docx document', async () => {
    const created = await call('docs_write', {
      path: 'doc.docx', format: 'docx',
      spec: {
        blocks: [
          { type: 'heading', text: '季度报告', level: 1 },
          { type: 'paragraph', text: '收入增长稳定。' },
          { type: 'table', rows: [['指标', '值'], ['收入', '100']] },
        ],
      },
    })
    expect(created.isError).toBe(false)
    const read = await call('docs_read', { path: 'doc.docx' })
    expect(text(read)).toContain('# 季度报告')
    expect(text(read)).toContain('收入增长稳定。')
    expect(text(read)).toContain('| 指标 | 值 |')

    const edited = await call('docs_edit', {
      path: 'doc.docx',
      operations: [
        { op: 'replace-text', find: '收入增长稳定', replace: '收入快速增长' },
        { op: 'append-paragraph', text: '附录', heading: 2 },
      ],
    })
    expect(edited.isError).toBe(false)
    expect(edited.value).toMatchObject({ changed: 2 })
    const reread = await call('docs_read', { path: 'doc.docx' })
    expect(text(reread)).toContain('收入快速增长')
    expect(text(reread)).toContain('## 附录')
    expect(text(reread)).toContain('季度报告')
  })

  it('writes, reads, and edits a pptx presentation', async () => {
    await call('docs_write', {
      path: 'deck.pptx', format: 'pptx',
      spec: { slides: [{ title: '开场', bullets: ['背景', '目标'] }, { title: '方案' }] },
    })
    const read = await call('docs_read', { path: 'deck.pptx' })
    expect(text(read)).toContain('开场')
    expect(text(read)).toContain('背景')

    const edited = await call('docs_edit', {
      path: 'deck.pptx',
      operations: [
        { op: 'replace-text', find: '方案', replace: '实施方案' },
        { op: 'append-slide', title: '总结', bullets: ['下一步'] },
      ],
    })
    expect(edited.isError).toBe(false)
    const reread = await call('docs_read', { path: 'deck.pptx' })
    expect(text(reread)).toContain('实施方案')
    expect(text(reread)).toContain('总结')
    expect(text(reread)).toContain('下一步')
  })

  it('reads pdf text with page selection', async () => {
    await writeFile(join(dir, 'sample.pdf'), minimalPdf('Hello Nous Quest'))
    const read = await call('docs_read', { path: 'sample.pdf' })
    expect(read.isError).toBe(false)
    expect(read.value).toMatchObject({ format: 'pdf', truncated: false })
    expect(text(read)).toContain('Hello Nous Quest')
    expect(text(read)).toContain('## Page 1')
    const ranged = await call('docs_read', { path: 'sample.pdf', pages: '1' })
    expect(ranged.isError).toBe(false)
    const bad = await call('docs_read', { path: 'sample.pdf', pages: '2-5' })
    expect(bad.isError).toBe(true)
    expect(bad.error?.info?.code).toBe('invalid-input')
  })

  it('reports conversion-unavailable without the office-to-pdf provider', async () => {
    await call('docs_write', { path: 'c.docx', format: 'docx', spec: { blocks: [{ type: 'paragraph', text: 'x' }] } })
    const result = await call('docs_convert', { path: 'c.docx' })
    expect(result.isError).toBe(true)
    expect(result.error?.info?.code).toBe('conversion-unavailable')
  })

  it('bounds rendered output with maxChars', async () => {
    await call('docs_write', {
      path: 'big.xlsx', format: 'xlsx',
      spec: { sheets: [{ name: 'S', rows: Array.from({ length: 40 }, (_, i) => [`行${i}`, 'x'.repeat(40)]) }] },
    })
    const read = await call('docs_read', { path: 'big.xlsx', maxChars: 300 })
    expect(read.isError).toBe(false)
    expect(read.value).toMatchObject({ truncated: true })
    expect((read.value as { content: string }).content.length).toBeLessThanOrEqual(300)
  })
})

describe('bare deployment: typed negative cases', () => {
  beforeEach(() => mount())

  it('rejects unsupported extensions and missing files', async () => {
    const unsupported = await call('docs_read', { path: 'notes.txt' })
    expect(unsupported.error?.info?.code).toBe('unsupported-format')
    const missing = await call('docs_read', { path: 'absent.xlsx' })
    expect(missing.error?.info?.code).toBe('missing-file')
  })

  it('rejects malformed containers and oversized inputs', async () => {
    await writeFile(join(dir, 'broken.docx'), new Uint8Array([1, 2, 3, 4, 5]))
    const broken = await call('docs_read', { path: 'broken.docx' })
    expect(broken.error?.info?.code).toBe('invalid-document')
    await fiber.dispose()
    fiber = await ctx.plugin(NqDocs, { maxInputBytes: 1024 })
    await writeFile(join(dir, 'big.pdf'), new Uint8Array(4096))
    const big = await call('docs_read', { path: 'big.pdf' })
    expect(big.error?.info?.code).toBe('input-too-large')
  })

  it('refuses to replace an existing document unless overwrite is set', async () => {
    const spec = { blocks: [{ type: 'paragraph', text: 'one' }] }
    await call('docs_write', { path: 'd.docx', format: 'docx', spec })
    const again = await call('docs_write', { path: 'd.docx', format: 'docx', spec })
    expect(again.error?.info?.code).toBe('output-exists')
    const replaced = await call('docs_write', { path: 'd.docx', format: 'docx', spec: { blocks: [{ type: 'paragraph', text: 'two' }] }, overwrite: true })
    expect(replaced.isError).toBe(false)
    expect(replaced.value).toMatchObject({ operation: 'replace' })
    expect(text(await call('docs_read', { path: 'd.docx' }))).toContain('two')
  })

  it('validates format/extension agreement and spec shapes', async () => {
    const mismatch = await call('docs_write', { path: 'a.docx', format: 'xlsx', spec: { sheets: [{ name: 'S', rows: [] }] } })
    expect(mismatch.error?.info?.code).toBe('invalid-input')
    const badSpec = await call('docs_write', { path: 'b.xlsx', format: 'xlsx', spec: { sheets: [] } })
    expect(badSpec.error?.info?.code).toBe('invalid-input')
    const badCell = await call('docs_write', { path: 'c.xlsx', format: 'xlsx', spec: { sheets: [{ name: 'S', rows: [[{ nested: true }]] }] } })
    expect(badCell.error?.info?.code).toBe('invalid-input')
    const badLevel = await call('docs_write', { path: 'd.docx', format: 'docx', spec: { blocks: [{ type: 'heading', text: 'x', level: 5 }] } })
    expect(badLevel.error?.info?.code).toBe('invalid-input')
  })

  it('validates edit operations and refuses uneditable formats', async () => {
    await call('docs_write', { path: 'e.xlsx', format: 'xlsx', spec: { sheets: [{ name: 'S', rows: [['a']] }] } })
    const empty = await call('docs_edit', { path: 'e.xlsx', operations: [] })
    expect(empty.error?.info?.code).toBe('invalid-input')
    const unknown = await call('docs_edit', { path: 'e.xlsx', operations: [{ op: 'explode' }] })
    expect(unknown.error?.info?.code).toBe('invalid-input')
    const missingSheet = await call('docs_edit', { path: 'e.xlsx', operations: [{ op: 'set-cell', sheet: '无', cell: 'A1', value: 1 }] })
    expect(missingSheet.error?.info?.code).toBe('missing-sheet')
    await writeFile(join(dir, 'f.pdf'), minimalPdf('x'))
    const pdfEdit = await call('docs_edit', { path: 'f.pdf', operations: [{ op: 'replace-text', find: 'x', replace: 'y' }] })
    expect(pdfEdit.error?.info?.code).toBe('unsupported-format')
  })

  it('leaves the file untouched when no operation matches', async () => {
    await call('docs_write', { path: 'g.docx', format: 'docx', spec: { blocks: [{ type: 'paragraph', text: 'original' }] } })
    const before = await readFile(join(dir, 'g.docx'))
    const result = await call('docs_edit', { path: 'g.docx', operations: [{ op: 'replace-text', find: '不存在', replace: 'x' }] })
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ changed: 0 })
    expect(await readFile(join(dir, 'g.docx'))).toEqual(before)
  })
})

describe('guarded deployment (observation policy)', () => {
  beforeEach(() => mount({ policy: true }))

  it('protects unobserved existing files from blind overwrite', async () => {
    await writeFile(join(dir, 'existing.docx'), writeDocx([{ type: 'paragraph', text: 'original' }]))
    const blind = await call('docs_write', {
      path: 'existing.docx', format: 'docx', spec: { blocks: [{ type: 'paragraph', text: 'new' }] }, overwrite: true,
    })
    expect(blind.isError).toBe(true)
    expect(blind.error?.info?.code).toBe('FS_NOT_OBSERVED')
    expect(text(await call('docs_read', { path: 'existing.docx' }))).toContain('original')
    const observed = await call('docs_write', {
      path: 'existing.docx', format: 'docx', spec: { blocks: [{ type: 'paragraph', text: 'new' }] }, overwrite: true,
    })
    expect(observed.isError).toBe(false)
  })

  it('edits after a read and refuses a stale write-back', async () => {
    await call('docs_write', { path: 's.xlsx', format: 'xlsx', spec: { sheets: [{ name: 'S', rows: [['a', 1]] }] } })
    await call('docs_read', { path: 's.xlsx' })
    const ok = await call('docs_edit', { path: 's.xlsx', operations: [{ op: 'set-cell', sheet: 'S', cell: 'B1', value: 2 }] })
    expect(ok.isError).toBe(false)

    await call('docs_read', { path: 's.xlsx' })
    // An external writer changes the file after the read: the version guard fires.
    const bytes = await writeWorkbook([{ name: 'S', rows: [['a', 99]] }])
    await writeFile(join(dir, 's.xlsx'), bytes)
    const stale = await call('docs_edit', { path: 's.xlsx', operations: [{ op: 'set-cell', sheet: 'S', cell: 'B1', value: 3 }] })
    expect(stale.isError).toBe(true)
    expect(stale.error?.info?.code).toBe('FS_STALE_VERSION')
  })
})

describe('sandboxed deployment', () => {
  it('advertises escalation fields and confines writes to the workspace', async () => {
    await mount({ sandbox: 'workspace-write', root: outsideTempWorkspaceParent() })
    const tool = ctx.tools.get('docs_write')
    expect(tool?.parameters).toHaveProperty('properties.sandbox_permissions')
    const inside = await call('docs_write', { path: 'ok.xlsx', format: 'xlsx', spec: { sheets: [{ name: 'S', rows: [['a']] }] } })
    expect(inside.isError).toBe(false)
    const outside = await call('docs_write', { path: join(dir, '..', 'outside.xlsx'), format: 'xlsx', spec: { sheets: [{ name: 'S', rows: [['a']] }] } })
    expect(outside.isError).toBe(true)
    expect(outside.error?.info?.code).toBe('FS_SANDBOX_DENIED')
    expect(text(outside)).toContain('[sandbox:')
  })

  it('refuses every write under read-only mode', async () => {
    await mount({ sandbox: 'read-only', root: outsideTempWorkspaceParent() })
    const result = await call('docs_write', { path: 'no.xlsx', format: 'xlsx', spec: { sheets: [{ name: 'S', rows: [['a']] }] } })
    expect(result.isError).toBe(true)
    expect(result.error?.info?.code).toBe('FS_SANDBOX_DENIED')
  })

  it('reads documents under the sandbox without escalation', async () => {
    await mount({ sandbox: 'workspace-write', root: outsideTempWorkspaceParent() })
    await writeFile(join(dir, 'r.pptx'), writePptx([{ title: '标题' }]))
    const read = await call('docs_read', { path: 'r.pptx' })
    expect(read.isError).toBe(false)
    expect(text(read)).toContain('标题')
  })
})
