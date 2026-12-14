/**
 * NQ built-in document processing: read, create, edit, template-fill, and
 * convert Excel, Word, PowerPoint, and PDF files over the shared filesystem
 * seam, plus optional Office-to-PDF conversion when the deployment mounts the
 * LibreOffice kit. Binary writes replicate the confining filesystem's sandbox
 * fence so the document tools honor the same policy as write/edit.
 * @module @deepseek-ai/dsh-nq-docs
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { FsError, type FsTarget, type FsWriteIntent } from '@deepseek-ai/dsh-fs'
import { FsSandboxController, type FsEscalationArgs } from '@deepseek-ai/dsh-tool-fs'
import { escalationHintMarker, sandboxDenialMarker, writableRoots, type SandboxExecutionPolicy, type SandboxMode } from '@deepseek-ai/dsh-sandbox'
import { isPathUnder } from '@deepseek-ai/dsh-fs-sandbox'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { PresentedFile } from '@deepseek-ai/dsh-tool-present/types'
import type { OfficeExtension } from '@deepseek-ai/dsh-office-to-pdf'
import { readWorkbook, writeWorkbook, editWorkbook, readRows, type SheetSpec, type WorkbookEdit, type CellValue } from './xlsx.ts'
import { readDocx, writeDocx, editDocx, type DocxBlock, type DocxEdit } from './docx.ts'
import { readPptx, writePptx, editPptx, type SlideSpec, type PptxEdit } from './pptx.ts'
import { readPdf, pdfQuality } from './pdf.ts'
import { templateFields, fillTemplate, templateFormatOf, type TemplateFormat } from './templates.ts'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { NqDocsError, type DocFormat, type DocReadResult } from './types.ts'

export type * from './types.ts'
export { readWorkbook, writeWorkbook, editWorkbook, readRows, type SheetSpec, type WorkbookEdit, type CellValue, type TableRows } from './xlsx.ts'
export { readDocx, writeDocx, editDocx, type DocxBlock, type DocxEdit } from './docx.ts'
export { readPptx, writePptx, editPptx, type SlideSpec, type PptxEdit } from './pptx.ts'
export { readPdf, pdfQuality, type PdfQuality } from './pdf.ts'
export { templateFields, fillTemplate, extractPlaceholders, fillRuns, templateFormatOf, type TemplateFormat } from './templates.ts'

/** Validated plugin configuration. */
export interface Config {
  /** Largest document the tools read into memory, in bytes. */
  maxInputBytes?: number
  /** Default character budget for one rendered read. */
  maxChars?: number
  /** Workspace-relative directory scanned by docs_templates. */
  templatesDir?: string
  /** Workspace-relative default output directory for docs_batch_fill. */
  deliverablesDir?: string
  /** Maximum data rows accepted by one docs_batch_fill call. */
  maxBatchRows?: number
  /** Maximum template files listed by one docs_templates call. */
  maxTemplates?: number
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  maxInputBytes: z.number().step(1).min(1_024).max(104_857_600).default(20_971_520),
  maxChars: z.number().step(1).min(200).max(200_000).default(20_000),
  templatesDir: z.string().default('templates'),
  deliverablesDir: z.string().default('deliverables'),
  maxBatchRows: z.number().step(1).min(1).max(10_000).default(500),
  maxTemplates: z.number().step(1).min(1).max(1_000).default(50),
}).default({})

/** Required services (cordis fiber inject). */
export const inject = ['fs', 'tools', 'workingDirectory']

const FORMAT_BY_EXTENSION: Readonly<Record<string, DocFormat>> = {
  xlsx: 'xlsx', xls: 'xls', docx: 'docx', pptx: 'pptx', pdf: 'pdf',
}

const OFFICE_EXTENSIONS: readonly OfficeExtension[] = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']

/** Mutating tool arguments: the shared escalation fields plus the tool payload. */
interface DocsWriteArgs extends FsEscalationArgs {
  path: string
  format: 'xlsx' | 'docx' | 'pptx'
  spec: JsonValue
  overwrite?: boolean
}

/** Edit tool arguments. */
interface DocsEditArgs extends FsEscalationArgs {
  path: string
  operations: JsonValue
}

/** Convert tool arguments. */
interface DocsConvertArgs extends FsEscalationArgs {
  path: string
  output?: string
}

/** Template listing arguments. */
interface DocsTemplatesArgs {
  path?: string
}

/** Batch fill arguments. */
interface DocsBatchFillArgs extends FsEscalationArgs {
  template: string
  data: string
  sheet?: string
  outputDir?: string
  nameField?: string
  overwrite?: boolean
}

/** One listed template entry; `error` carries the typed reason when scanning failed. */
interface TemplateEntry {
  path: string
  format: TemplateFormat
  fields: string[]
  content?: string
  truncated?: boolean
  error?: string
}

/** Resolve the document family from the path extension. */
function formatOf(path: string): DocFormat {
  const format = FORMAT_BY_EXTENSION[extname(path).slice(1).toLowerCase()]
  if (format === undefined) {
    throw new NqDocsError('unsupported-format', `Unsupported document extension for "${path}"; use xlsx, xls, docx, pptx, or pdf.`)
  }
  return format
}

/** Require the owning agent session (working-directory and identity seam). */
function requireAgent(exec: ToolExecution) {
  if (exec.agent === undefined) throw new NqDocsError('invalid-input', 'The document tools require an owning agent session.')
  return exec.agent
}

/** Resolve one tool path against the session working directory. */
async function resolveTarget(ctx: Context, path: string, exec: ToolExecution): Promise<FsTarget> {
  const agent = requireAgent(exec)
  const cwd = await ctx.workingDirectory.ensure(agent, exec.signal)
  return ctx.fs.resolve(path, { cwd, signal: exec.signal })
}

/** Read one bounded input file, rejecting absent targets and oversized inputs. */
async function readInput(ctx: Context, target: FsTarget, exec: ToolExecution, maxBytes: number): Promise<Uint8Array> {
  const info = await ctx.fs.stat(target, exec.signal)
  if (info === undefined) {
    ctx.emit('fs/observed', target, { kind: 'absent' }, exec)
    throw new NqDocsError('missing-file', `File not found: ${target.displayPath}`)
  }
  if (info.type !== 'file') throw new NqDocsError('invalid-input', `Not a regular file: ${target.displayPath}`)
  if (info.size !== undefined && info.size > maxBytes) {
    throw new NqDocsError('input-too-large', `The document is ${info.size} bytes; the configured limit is ${maxBytes} bytes.`)
  }
  const bytes = await ctx.fs.readBytes(target, exec.signal, maxBytes)
  // The observation gate learns file versions from tool-layer events, not from
  // the backend read; publish the observed version so a later edit/write of the
  // same file resolves a replaceIfVersion intent instead of a blind overwrite.
  ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
  return bytes
}

/** The shared denial vocabulary: marker plus same-turn escalation hint, exactly as tool-fs maps backend denials. */
function sandboxDenial(mode: SandboxMode): FsError {
  return new FsError(`${sandboxDenialMarker(mode)}\n${escalationHintMarker('operation')}`, 'FS_SANDBOX_DENIED')
}

/**
 * Replicate the confining filesystem's write fence for a binary write: the
 * per-call policy, the read-only refusal, and workspace-write containment on
 * a FRESH canonical resolve. Unfenced backends pass through untouched.
 */
async function fenceWrite(
  ctx: Context, sandbox: FsSandboxController, toolName: string, args: FsEscalationArgs, exec: ToolExecution, target: FsTarget,
  preReadIntent?: FsWriteIntent,
): Promise<{ policy: SandboxExecutionPolicy | undefined; target: FsTarget }> {
  const policy = await sandbox.resolvePolicy(toolName, args, exec)
  let final = target
  if (policy !== undefined && policy.mode !== 'danger-full-access') {
    if (policy.mode === 'read-only') {
      throw sandboxDenial(policy.mode)
    }
    const agent = requireAgent(exec)
    const cwd = await ctx.workingDirectory.ensure(agent, exec.signal)
    final = await ctx.fs.resolve(target.displayPath, { cwd, signal: exec.signal })
    let contained = false
    for (const root of writableRoots(policy)) {
      if (await isPathUnder(final.targetKey, root)) { contained = true; break }
    }
    if (!contained) {
      throw sandboxDenial(policy.mode)
    }
  }
  await guardWriteIntent(ctx, final, exec, preReadIntent)
  return { policy, target: final }
}

/**
 * Occupy the same single-slot write decision the text write tool uses: the
 * observation policy produces createIfAbsent/replaceIfVersion, and the
 * workspace-changes recorder captures prior content through the waterfall.
 * Binary writes bypass `fs.writeText`, so enforce the intent here with the
 * backend's own refusal vocabulary.
 */
async function guardWriteIntent(ctx: Context, target: FsTarget, exec: ToolExecution, preReadIntent?: FsWriteIntent): Promise<void> {
  // docs_edit captures the intent BEFORE its own read refreshes the observation
  // slot, so an external change since the model's last read still fires here.
  const intent = preReadIntent ?? await ctx.waterfall('fs/write-intent', target, exec, () => undefined)
  if (intent === undefined) return
  const current = await ctx.fs.stat(target, exec.signal)
  if (intent.kind === 'createIfAbsent') {
    if (current !== undefined) {
      throw new FsError(`cannot overwrite existing "${target.displayPath}" without reading it first`, 'FS_NOT_OBSERVED')
    }
    return
  }
  if (current === undefined) {
    throw new FsError(`cannot write "${target.displayPath}": file no longer exists`, 'FS_STALE_VERSION')
  }
  if (current.version !== intent.version) {
    throw new FsError(`cannot write "${target.displayPath}": file changed since it was read`, 'FS_STALE_VERSION')
  }
}

/** Write binary output through the host path after the fence authorized it, then publish the new version. */
async function writeBinary(ctx: Context, target: FsTarget, bytes: Uint8Array, exec: ToolExecution): Promise<void> {
  await writeFile(ctx.fs.processPath(target), bytes)
  const info = await ctx.fs.stat(target, exec.signal)
  if (info !== undefined && info.type === 'file') {
    ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
  }
}

/** Validate one authored cell value. */
function cellValue(value: unknown, where: string): CellValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  throw new NqDocsError('invalid-input', `${where} must be a string, finite number, boolean, or null.`)
}

/** Validate the docs_write spec for one format. */
function parseWriteSpec(format: string, spec: unknown): { kind: 'xlsx'; sheets: SheetSpec[] } | { kind: 'docx'; blocks: DocxBlock[] } | { kind: 'pptx'; slides: SlideSpec[] } {
  if (typeof spec !== 'object' || spec === null) throw new NqDocsError('invalid-input', 'spec must be an object.')
  const record = spec as Record<string, unknown>
  if (format === 'xlsx') {
    const sheets = record.sheets
    if (!Array.isArray(sheets) || sheets.length === 0) throw new NqDocsError('invalid-input', 'xlsx spec requires a non-empty sheets array.')
    return {
      kind: 'xlsx',
      sheets: sheets.map((sheet, index) => {
        if (typeof sheet !== 'object' || sheet === null) throw new NqDocsError('invalid-input', `sheets[${index}] must be an object.`)
        const { name, rows } = sheet as Record<string, unknown>
        if (typeof name !== 'string' || name.length === 0) throw new NqDocsError('invalid-input', `sheets[${index}].name must be a non-empty string.`)
        if (!Array.isArray(rows)) throw new NqDocsError('invalid-input', `sheets[${index}].rows must be an array of row arrays.`)
        return {
          name,
          rows: rows.map((row, rowIndex) => {
            if (!Array.isArray(row)) throw new NqDocsError('invalid-input', `sheets[${index}].rows[${rowIndex}] must be an array.`)
            return row.map((cell, cellIndex) => cellValue(cell, `sheets[${index}].rows[${rowIndex}][${cellIndex}]`))
          }),
        }
      }),
    }
  }
  if (format === 'docx') {
    const blocks = record.blocks
    if (!Array.isArray(blocks) || blocks.length === 0) throw new NqDocsError('invalid-input', 'docx spec requires a non-empty blocks array.')
    return {
      kind: 'docx',
      blocks: blocks.map((block, index) => {
        if (typeof block !== 'object' || block === null) throw new NqDocsError('invalid-input', `blocks[${index}] must be an object.`)
        const entry = block as Record<string, unknown>
        if (entry.type === 'heading' || entry.type === 'paragraph') {
          if (typeof entry.text !== 'string') throw new NqDocsError('invalid-input', `blocks[${index}].text must be a string.`)
          if (entry.type === 'heading') {
            const level = entry.level ?? 1
            if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > 3) {
              throw new NqDocsError('invalid-input', `blocks[${index}].level must be an integer from 1 to 3.`)
            }
            return { type: 'heading', text: entry.text, level: level as 1 | 2 | 3 }
          }
          return { type: 'paragraph', text: entry.text }
        }
        if (entry.type === 'table') {
          if (!Array.isArray(entry.rows)) throw new NqDocsError('invalid-input', `blocks[${index}].rows must be an array of string arrays.`)
          return {
            type: 'table',
            rows: entry.rows.map((row, rowIndex) => {
              if (!Array.isArray(row)) throw new NqDocsError('invalid-input', `blocks[${index}].rows[${rowIndex}] must be an array.`)
              return row.map((cell, cellIndex) => {
                if (typeof cell !== 'string') throw new NqDocsError('invalid-input', `blocks[${index}].rows[${rowIndex}][${cellIndex}] must be a string.`)
                return cell
              })
            }),
          }
        }
        throw new NqDocsError('invalid-input', `blocks[${index}].type must be heading, paragraph, or table.`)
      }),
    }
  }
  if (format === 'pptx') {
    const slides = record.slides
    if (!Array.isArray(slides) || slides.length === 0) throw new NqDocsError('invalid-input', 'pptx spec requires a non-empty slides array.')
    return {
      kind: 'pptx',
      slides: slides.map((slide, index) => {
        if (typeof slide !== 'object' || slide === null) throw new NqDocsError('invalid-input', `slides[${index}] must be an object.`)
        const { title, bullets } = slide as Record<string, unknown>
        if (typeof title !== 'string') throw new NqDocsError('invalid-input', `slides[${index}].title must be a string.`)
        if (bullets !== undefined && (!Array.isArray(bullets) || bullets.some(bullet => typeof bullet !== 'string'))) {
          throw new NqDocsError('invalid-input', `slides[${index}].bullets must be an array of strings.`)
        }
        return { title, ...(bullets === undefined ? {} : { bullets: bullets as string[] }) }
      }),
    }
  }
  throw new NqDocsError('unsupported-format', `docs_write creates xlsx, docx, or pptx; "${format}" is not authorable.`)
}

/** Validate one edit operation list against the target format. */
function parseEditOperations(format: DocFormat, operations: unknown): WorkbookEdit[] | DocxEdit[] | PptxEdit[] {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new NqDocsError('invalid-input', 'operations must be a non-empty array.')
  }
  const entries = operations.map((operation, index) => {
    if (typeof operation !== 'object' || operation === null) throw new NqDocsError('invalid-input', `operations[${index}] must be an object.`)
    return operation as Record<string, unknown>
  })
  if (format === 'xlsx') {
    return entries.map((entry, index) => {
      if (entry.op === 'set-cell') {
        if (typeof entry.sheet !== 'string' || typeof entry.cell !== 'string') {
          throw new NqDocsError('invalid-input', `operations[${index}] set-cell requires string sheet and cell.`)
        }
        return { op: 'set-cell', sheet: entry.sheet, cell: entry.cell, value: cellValue(entry.value, `operations[${index}].value`) }
      }
      if (entry.op === 'add-sheet') {
        if (typeof entry.name !== 'string' || entry.name.length === 0) throw new NqDocsError('invalid-input', `operations[${index}] add-sheet requires a name.`)
        const rows = entry.rows
        if (rows !== undefined && !Array.isArray(rows)) throw new NqDocsError('invalid-input', `operations[${index}].rows must be an array of row arrays.`)
        return {
          op: 'add-sheet', name: entry.name,
          ...(rows === undefined ? {} : {
            rows: rows.map((row, rowIndex) => {
              if (!Array.isArray(row)) throw new NqDocsError('invalid-input', `operations[${index}].rows[${rowIndex}] must be an array.`)
              return row.map((cell, cellIndex) => cellValue(cell, `operations[${index}].rows[${rowIndex}][${cellIndex}]`))
            }),
          }),
        }
      }
      if (entry.op === 'delete-sheet') {
        if (typeof entry.name !== 'string') throw new NqDocsError('invalid-input', `operations[${index}] delete-sheet requires a name.`)
        return { op: 'delete-sheet', name: entry.name }
      }
      throw new NqDocsError('invalid-input', `operations[${index}].op must be set-cell, add-sheet, or delete-sheet for xlsx.`)
    })
  }
  if (format === 'docx') {
    return entries.map((entry, index) => {
      if (entry.op === 'replace-text') {
        if (typeof entry.find !== 'string' || typeof entry.replace !== 'string') {
          throw new NqDocsError('invalid-input', `operations[${index}] replace-text requires string find and replace.`)
        }
        return { op: 'replace-text', find: entry.find, replace: entry.replace }
      }
      if (entry.op === 'append-paragraph') {
        if (typeof entry.text !== 'string') throw new NqDocsError('invalid-input', `operations[${index}] append-paragraph requires text.`)
        const heading = entry.heading
        if (heading !== undefined && (typeof heading !== 'number' || !Number.isInteger(heading) || heading < 1 || heading > 3)) {
          throw new NqDocsError('invalid-input', `operations[${index}].heading must be an integer from 1 to 3.`)
        }
        return { op: 'append-paragraph', text: entry.text, ...(heading === undefined ? {} : { heading: heading as 1 | 2 | 3 }) }
      }
      throw new NqDocsError('invalid-input', `operations[${index}].op must be replace-text or append-paragraph for docx.`)
    })
  }
  if (format === 'pptx') {
    return entries.map((entry, index) => {
      if (entry.op === 'replace-text') {
        if (typeof entry.find !== 'string' || typeof entry.replace !== 'string') {
          throw new NqDocsError('invalid-input', `operations[${index}] replace-text requires string find and replace.`)
        }
        return { op: 'replace-text', find: entry.find, replace: entry.replace }
      }
      if (entry.op === 'append-slide') {
        if (typeof entry.title !== 'string') throw new NqDocsError('invalid-input', `operations[${index}] append-slide requires a title.`)
        const bullets = entry.bullets
        if (bullets !== undefined && (!Array.isArray(bullets) || bullets.some(bullet => typeof bullet !== 'string'))) {
          throw new NqDocsError('invalid-input', `operations[${index}].bullets must be an array of strings.`)
        }
        return { op: 'append-slide', title: entry.title, ...(bullets === undefined ? {} : { bullets: bullets as string[] }) }
      }
      throw new NqDocsError('invalid-input', `operations[${index}].op must be replace-text or append-slide for pptx.`)
    })
  }
  throw new NqDocsError('unsupported-format', `docs_edit supports xlsx, docx, and pptx; "${format}" cannot be edited.`)
}

/** Render one read result for the model: bounded content plus meta facts. */
function renderRead(value: DocReadResult): string {
  const facts = Object.entries(value.meta).map(([key, item]) => `${key}: ${JSON.stringify(item)}`).join('; ')
  const header = `[${value.format}]${facts.length > 0 ? ` ${facts}` : ''}${value.truncated ? ' (truncated)' : ''}`
  return `${header}\n${value.content}`
}

/** Extensions accepted as fill templates, mirroring templateFormatOf. */
const TEMPLATE_EXTENSIONS: readonly string[] = ['docx', 'xlsx', 'pptx']

/** Sanitize one data value into a safe output file label (no separators, no leading dots). */
function fileLabel(value: string): string {
  return value.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/^\.+/, '').trim().slice(0, 80)
}

/** Recursively collect template files under one directory, skipping dot entries, up to the cap. */
async function listTemplateFiles(
  ctx: Context, dir: FsTarget, signal: AbortSignal, cap: number,
): Promise<{ targets: FsTarget[]; truncated: boolean }> {
  const targets: FsTarget[] = []
  let truncated = false
  const visit = async (current: FsTarget): Promise<void> => {
    for (const entry of await ctx.fs.listDir(current, signal)) {
      if (entry.name.startsWith('.')) continue
      if (entry.type === 'directory') {
        await visit(entry.target)
        if (truncated) return
        continue
      }
      if (entry.type !== 'file' || !TEMPLATE_EXTENSIONS.includes(extname(entry.name).slice(1).toLowerCase())) continue
      if (targets.length >= cap) { truncated = true; return }
      targets.push(entry.target)
    }
  }
  await visit(dir)
  return { targets, truncated }
}

/** Render one template listing for the model. */
function renderTemplates(value: { directory: string; templates: TemplateEntry[]; truncated: boolean }): string {
  if (value.templates.length === 0) return `No templates found in ${value.directory}.`
  const lines = value.templates.map((entry) => {
    if (entry.error !== undefined) return `${entry.path} (${entry.format}) - scan failed: ${entry.error}`
    const head = `${entry.path} (${entry.format}) fields: ${entry.fields.length > 0 ? entry.fields.join(', ') : '(none)'}`
    return entry.content === undefined ? head : `${head}${entry.truncated === true ? ' (truncated)' : ''}\n${entry.content}`
  })
  return `Templates in ${value.directory}${value.truncated ? ' (list truncated)' : ''}:\n${lines.join('\n')}`
}

/** Plugin body: register the six document tools over the shared fs seam. */
export function apply(ctx: Context, config: Config): void {
  const maxInputBytes = config.maxInputBytes ?? 20_971_520
  const defaultMaxChars = config.maxChars ?? 20_000
  const templatesDir = config.templatesDir ?? 'templates'
  const deliverablesDir = config.deliverablesDir ?? 'deliverables'
  const maxBatchRows = config.maxBatchRows ?? 500
  const maxTemplates = config.maxTemplates ?? 50
  if (templatesDir.trim().length === 0) throw new Error('nq-docs requires a non-empty templatesDir')
  if (deliverablesDir.trim().length === 0) throw new Error('nq-docs requires a non-empty deliverablesDir')
  const sandbox = new FsSandboxController(ctx)
  const escalation = sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {}
  const pending = new WeakMap<ToolExecution, { session: Session; turn: number; files: PresentedFile[] }>()
  ctx.on('tools/result', (exec, result) => {
    const delivery = pending.get(exec)
    pending.delete(exec)
    if (delivery === undefined || result.isError) return
    delivery.session.append('deliverables/presented', { turn: delivery.turn, callId: exec.callId, files: delivery.files })
  })

  ctx.tools.register(defineTool({
    name: 'docs_read',
    description:
      'Read an Excel (.xlsx/.xls), Word (.docx), PowerPoint (.pptx), or PDF document into bounded text. '
      + 'Sheets render as markdown tables (use sheet/range to focus), Word as paragraphs, PowerPoint as slide text, PDF as page text. '
      + 'For PDF use pages like "1-3" or "2,5".',
    parameters: {
      path: { type: 'string', required: true, description: 'Document path, resolved by the filesystem backend.' },
      sheet: { type: 'string', description: 'Spreadsheet only: sheet name; defaults to the first sheet.' },
      range: { type: 'string', description: 'Spreadsheet only: A1 range such as A1:C10; defaults to the used range.' },
      pages: { type: 'string', description: 'PDF only: page selection such as "1-3" or "2,5"; defaults to all pages.' },
      maxChars: { type: 'integer', description: `Character budget for the rendered text; defaults to ${defaultMaxChars}.` },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          format: { type: 'string', enum: ['xlsx', 'xls', 'docx', 'pptx', 'pdf'], required: true },
          content: { type: 'string', required: true },
          meta: { type: 'object', additionalProperties: true, required: true },
          truncated: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderRead(value) }],
    },
    async execute(args, exec) {
      const format = formatOf(args.path)
      const target = await resolveTarget(ctx, args.path, exec)
      const bytes = await readInput(ctx, target, exec, maxInputBytes)
      const maxChars = args.maxChars ?? defaultMaxChars
      if (format === 'xlsx' || format === 'xls') {
        return readWorkbook(bytes, {
          ...(args.sheet === undefined ? {} : { sheet: args.sheet }),
          ...(args.range === undefined ? {} : { range: args.range }),
          maxChars,
        })
      }
      if (format === 'docx') return readDocx(bytes, maxChars)
      if (format === 'pptx') return readPptx(bytes, maxChars)
      return readPdf(bytes, { ...(args.pages === undefined ? {} : { pages: args.pages }), maxChars })
    },
    presentCall: args => ({
      card: 'generic', title: `Read ${args.path}`, kind: 'other',
      rawInput: {
        path: args.path, ...(args.sheet === undefined ? {} : { sheet: args.sheet }),
        ...(args.pages === undefined ? {} : { pages: args.pages }),
      },
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'docs_write',
    description:
      'Create a new Excel (.xlsx), Word (.docx), or PowerPoint (.pptx) document. '
      + 'spec shapes: xlsx {sheets:[{name,rows:[[cell,...],...]}]} with cells string|number|boolean|null; '
      + 'docx {blocks:[{type:"heading",text,level?:1|2|3}|{type:"paragraph",text}|{type:"table",rows:[[string,...],...]}]}; '
      + 'pptx {slides:[{title,bullets?:[string,...]}]}. Refuses to replace an existing file unless overwrite is true.',
    parameters: {
      path: { type: 'string', required: true, description: 'Output document path; the extension must match format.' },
      format: { type: 'string', required: true, enum: ['xlsx', 'docx', 'pptx'], description: 'Document family to author.' },
      spec: { type: 'json', required: true, description: 'Format-specific authoring spec (see the tool description).' },
      overwrite: { type: 'boolean', description: 'Replace an existing file; default false.' },
      ...escalation,
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          format: { type: 'string', enum: ['xlsx', 'docx', 'pptx'], required: true },
          operation: { type: 'string', enum: ['create', 'replace'], required: true },
          bytes: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `${value.operation === 'create' ? 'Created' : 'Replaced'} ${value.path} (${value.format}, ${value.bytes} bytes).` }],
    },
    async execute(args: DocsWriteArgs, exec) {
      const format = formatOf(args.path)
      if (format !== args.format) {
        throw new NqDocsError('invalid-input', `The path extension (.${extname(args.path).slice(1)}) does not match format "${args.format}".`)
      }
      const parsed = parseWriteSpec(args.format, args.spec)
      const target = await resolveTarget(ctx, args.path, exec)
      const existing = await ctx.fs.stat(target, exec.signal)
      if (existing !== undefined && args.overwrite !== true) {
        throw new NqDocsError('output-exists', `File already exists: ${target.displayPath}. Pass overwrite: true to replace it.`)
      }
      const bytes = parsed.kind === 'xlsx' ? await writeWorkbook(parsed.sheets)
        : parsed.kind === 'docx' ? writeDocx(parsed.blocks)
          : writePptx(parsed.slides)
      const fenced = await fenceWrite(ctx, sandbox, 'docs_write', args, exec, target)
      try {
        await writeBinary(ctx, fenced.target, bytes, exec)
      } catch (error: unknown) {
        throw sandbox.mapError(error, fenced.policy)
      }
      return { path: target.displayPath, format: args.format, operation: existing === undefined ? 'create' as const : 'replace' as const, bytes: bytes.length }
    },
    presentCall: args => ({
      card: 'generic', title: `Create ${args.path}`, kind: 'other',
      rawInput: { path: args.path, format: args.format, overwrite: args.overwrite ?? false },
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'docs_edit',
    description:
      'Edit an existing Excel (.xlsx), Word (.docx), or PowerPoint (.pptx) document in place. '
      + 'operations: xlsx [{op:"set-cell",sheet,cell,value}|{op:"add-sheet",name,rows?}|{op:"delete-sheet",name}]; '
      + 'docx [{op:"replace-text",find,replace}|{op:"append-paragraph",text,heading?:1|2|3}]; '
      + 'pptx [{op:"replace-text",find,replace}|{op:"append-slide",title,bullets?}]. '
      + 'Read the document first; .xls and PDF cannot be edited.',
    parameters: {
      path: { type: 'string', required: true, description: 'Existing document path.' },
      operations: { type: 'json', required: true, description: 'Non-empty array of format-specific edit operations (see the tool description).' },
      ...escalation,
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          changed: { type: 'integer', required: true },
          bytes: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.changed === 0
          ? `No changes applied to ${value.path}.`
          : `Applied ${value.changed} change(s) to ${value.path} (${value.bytes} bytes).`,
      }],
    },
    async execute(args: DocsEditArgs, exec) {
      const format = formatOf(args.path)
      const operations = parseEditOperations(format, args.operations)
      const target = await resolveTarget(ctx, args.path, exec)
      const intent = await ctx.waterfall('fs/write-intent', target, exec, () => undefined)
      const bytes = await readInput(ctx, target, exec, maxInputBytes)
      const edited = format === 'xlsx' ? await editWorkbook(bytes, operations as WorkbookEdit[])
        : format === 'docx' ? editDocx(bytes, operations as DocxEdit[])
          : editPptx(bytes, operations as PptxEdit[])
      if (edited.changed > 0) {
        const fenced = await fenceWrite(ctx, sandbox, 'docs_edit', args, exec, target, intent)
        try {
          await writeBinary(ctx, fenced.target, edited.bytes, exec)
        } catch (error: unknown) {
          throw sandbox.mapError(error, fenced.policy)
        }
      }
      return { path: target.displayPath, changed: edited.changed, bytes: edited.bytes.length }
    },
    presentCall: args => ({
      card: 'generic', title: `Edit ${args.path}`, kind: 'other',
      rawInput: { path: args.path, operations: Array.isArray(args.operations) ? args.operations.length : 0 },
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'docs_templates',
    description:
      'List the fill templates in the workspace templates directory (docx/xlsx/pptx, scanned recursively) with their {{field}} placeholder names. '
      + 'Pass path to read one template: its fields plus bounded content. Unreadable templates are listed with a typed error instead of failing the call.',
    parameters: {
      path: { type: 'string', description: 'Optional template path for detail mode; omit to list the templates directory.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          directory: { type: 'string', required: true },
          templates: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                format: { type: 'string', enum: ['docx', 'xlsx', 'pptx'], required: true },
                fields: { type: 'array', required: true, items: { type: 'string' } },
                content: { type: 'string' },
                truncated: { type: 'boolean' },
                error: { type: 'string' },
              },
            },
          },
          truncated: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderTemplates(value) }],
    },
    async execute(args: DocsTemplatesArgs, exec) {
      const agent = requireAgent(exec)
      const cwd = await ctx.workingDirectory.ensure(agent, exec.signal)
      if (args.path !== undefined) {
        const target = await ctx.fs.resolve(args.path, { cwd, signal: exec.signal })
        const format = templateFormatOf(args.path)
        const bytes = await readInput(ctx, target, exec, maxInputBytes)
        const fields = await templateFields(bytes, format)
        const read = format === 'docx' ? readDocx(bytes, defaultMaxChars)
          : format === 'pptx' ? readPptx(bytes, defaultMaxChars)
            : readWorkbook(bytes, { maxChars: defaultMaxChars })
        const directory = await ctx.fs.resolve(dirname(args.path), { cwd, signal: exec.signal })
        return {
          directory: directory.displayPath,
          templates: [{ path: target.displayPath, format, fields, content: read.content, truncated: read.truncated }],
          truncated: false,
        }
      }
      const dirTarget = await ctx.fs.resolve(templatesDir, { cwd, signal: exec.signal })
      const info = await ctx.fs.stat(dirTarget, exec.signal)
      if (info === undefined) return { directory: dirTarget.displayPath, templates: [], truncated: false }
      if (info.type !== 'directory') throw new NqDocsError('invalid-input', `The templates path is not a directory: ${dirTarget.displayPath}`)
      const listed = await listTemplateFiles(ctx, dirTarget, exec.signal, maxTemplates)
      const templates: TemplateEntry[] = []
      for (const target of listed.targets) {
        const format = templateFormatOf(target.displayPath)
        try {
          const bytes = await readInput(ctx, target, exec, maxInputBytes)
          templates.push({ path: target.displayPath, format, fields: await templateFields(bytes, format) })
        } catch (error: unknown) {
          if (!(error instanceof NqDocsError)) throw error
          templates.push({ path: target.displayPath, format, fields: [], error: error.code })
        }
      }
      return { directory: dirTarget.displayPath, templates, truncated: listed.truncated }
    },
    presentCall: args => ({
      card: 'generic', title: args.path === undefined ? 'List document templates' : `Read template ${args.path}`, kind: 'other',
      rawInput: { ...(args.path === undefined ? {} : { path: args.path }) },
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'docs_batch_fill',
    description:
      'Fill one docx/xlsx/pptx template per data row of an Excel sheet (.xlsx/.xls) and write numbered files to the deliverables directory. '
      + 'The first data row supplies column headers; every template {{field}} must have a non-empty value in every row or the call fails before writing. '
      + 'Output names are NN-label.ext (label from nameField when given, else the template name); inputs are never overwritten.',
    parameters: {
      template: { type: 'string', required: true, description: 'Template document path (docx, xlsx, or pptx).' },
      data: { type: 'string', required: true, description: 'Excel data source path (.xlsx or .xls) with a header row.' },
      sheet: { type: 'string', description: 'Data sheet name; defaults to the first sheet.' },
      outputDir: { type: 'string', description: `Output directory; defaults to ${deliverablesDir}.` },
      nameField: { type: 'string', description: 'Data column whose value labels each output file; defaults to the template name.' },
      overwrite: { type: 'boolean', description: 'Replace existing output files; default false.' },
      ...escalation,
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          template: { type: 'string', required: true },
          data: { type: 'string', required: true },
          outputDir: { type: 'string', required: true },
          rows: { type: 'integer', required: true },
          fields: { type: 'array', required: true, items: { type: 'string' } },
          files: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                bytes: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Filled ${value.rows} row(s) from ${value.data} into ${value.outputDir} using ${value.template} (${value.fields.length} fields).\n`
          + value.files.slice(0, 10).map(file => `${file.path} (${file.bytes} bytes)`).join('\n')
          + (value.files.length > 10 ? `\n... and ${value.files.length - 10} more` : ''),
      }],
    },
    async execute(args: DocsBatchFillArgs, exec) {
      const agent = requireAgent(exec)
      const format = templateFormatOf(args.template)
      const dataFormat = formatOf(args.data)
      if (dataFormat !== 'xlsx' && dataFormat !== 'xls') {
        throw new NqDocsError('unsupported-format', `docs_batch_fill data must be .xlsx or .xls; got "${args.data}".`)
      }
      const cwd = await ctx.workingDirectory.ensure(agent, exec.signal)
      const templateTarget = await ctx.fs.resolve(args.template, { cwd, signal: exec.signal })
      const templateBytes = await readInput(ctx, templateTarget, exec, maxInputBytes)
      const fields = await templateFields(templateBytes, format)
      if (fields.length === 0) {
        throw new NqDocsError('invalid-input', `The template has no {{field}} placeholders: ${templateTarget.displayPath}`)
      }
      const dataTarget = await ctx.fs.resolve(args.data, { cwd, signal: exec.signal })
      const dataBytes = await readInput(ctx, dataTarget, exec, maxInputBytes)
      const table = readRows(dataBytes, { ...(args.sheet === undefined ? {} : { sheet: args.sheet }) })
      if (table.rows.length === 0) throw new NqDocsError('invalid-input', 'The data sheet has no data rows below the header.')
      if (table.rows.length > maxBatchRows) {
        throw new NqDocsError('invalid-input', `Too many data rows (${table.rows.length}); the limit is ${maxBatchRows}.`)
      }
      const nameField = args.nameField
      if (nameField !== undefined && !table.headers.includes(nameField)) {
        throw new NqDocsError('invalid-input', `nameField "${nameField}" is not a data column; available: ${table.headers.join(', ')}.`)
      }
      const values: ReadonlyMap<string, string>[] = []
      const problems: string[] = []
      table.rows.forEach((row, index) => {
        const map = new Map<string, string>()
        table.headers.forEach((header, column) => {
          const value = row[column] ?? ''
          if (value.length > 0) map.set(header, value)
        })
        const missing = fields.filter(field => !map.has(field))
        if (missing.length > 0) problems.push(`row ${index + 2}: ${missing.join(', ')}`)
        values.push(map)
      })
      if (problems.length > 0) {
        throw new NqDocsError('missing-fields', `Data rows are missing template fields: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? ` (+${problems.length - 5} more)` : ''}.`)
      }
      const extension = extname(args.template)
      const stem = basename(args.template, extension)
      const width = Math.max(2, String(table.rows.length).length)
      const names = table.rows.map((row, index) => {
        const label = nameField === undefined ? stem : fileLabel(row[table.headers.indexOf(nameField)] ?? '')
        return `${String(index + 1).padStart(width, '0')}-${label.length > 0 ? label : stem}${extension}`
      })
      const outputDir = args.outputDir ?? deliverablesDir
      const dirTarget = await ctx.fs.resolve(outputDir, { cwd, signal: exec.signal })
      const targets: FsTarget[] = []
      for (const name of names) {
        const target = await ctx.fs.resolve(join(outputDir, name), { cwd, signal: exec.signal })
        if (target.targetKey === templateTarget.targetKey || target.targetKey === dataTarget.targetKey) {
          throw new NqDocsError('invalid-input', `Output would overwrite an input file: ${target.displayPath}. Choose a different outputDir.`)
        }
        targets.push(target)
      }
      if (args.overwrite !== true) {
        for (const target of targets) {
          if (await ctx.fs.stat(target, exec.signal) !== undefined) {
            throw new NqDocsError('output-exists', `Output already exists: ${target.displayPath}. Pass overwrite: true to replace outputs.`)
          }
        }
      }
      const fenced: { policy: SandboxExecutionPolicy | undefined; target: FsTarget }[] = []
      for (const target of targets) {
        fenced.push(await fenceWrite(ctx, sandbox, 'docs_batch_fill', args, exec, target))
      }
      await mkdir(ctx.fs.processPath(dirTarget), { recursive: true })
      const files: { path: string; bytes: number }[] = []
      const presented: PresentedFile[] = []
      for (let index = 0; index < values.length; index += 1) {
        // oxlint-disable-next-line typescript/no-non-null-assertion -- The row and fenced output arrays are created with matching lengths.
        const filled = await fillTemplate(templateBytes, format, values[index]!)
        // oxlint-disable-next-line typescript/no-non-null-assertion -- The row and fenced output arrays are created with matching lengths.
        const slot = fenced[index]!
        try {
          await writeBinary(ctx, slot.target, filled.bytes, exec)
        } catch (error: unknown) {
          throw sandbox.mapError(error, slot.policy)
        }
        files.push({ path: slot.target.displayPath, bytes: filled.bytes.length })
        presented.push({ path: ctx.fs.processPath(slot.target) })
      }
      const agents = ctx.get('agents')
      if (agents !== undefined) {
        const boundary = agents.turnBoundaryOf(agent.session)
        if (boundary.openTurnStartSeq !== null) {
          pending.set(exec, { session: agent.session, turn: boundary.lastTurn, files: presented })
        }
      }
      return {
        template: templateTarget.displayPath, data: dataTarget.displayPath, outputDir: dirTarget.displayPath,
        rows: table.rows.length, fields, files,
      }
    },
    presentCall: args => ({
      card: 'generic', title: `Batch fill ${args.template}`, kind: 'other',
      rawInput: { template: args.template, data: args.data, ...(args.outputDir === undefined ? {} : { outputDir: args.outputDir }) },
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'docs_convert',
    description:
      'Convert an Office document (.doc/.docx/.xls/.xlsx/.ppt/.pptx) to PDF using the deployment LibreOffice kit. '
      + 'Requires the office-to-pdf service; fails with conversion-unavailable when it is not mounted. '
      + 'The output path defaults to the source path with a .pdf extension and must not already exist.',
    parameters: {
      path: { type: 'string', required: true, description: 'Source Office document path.' },
      output: { type: 'string', description: 'Output PDF path; defaults to the source path with .pdf.' },
      ...escalation,
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          output: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
          missingFonts: { type: 'array', required: true, items: { type: 'string' } },
          quality: {
            type: 'object', additionalProperties: false,
            properties: {
              pages: { type: 'integer', required: true },
              emptyPages: { type: 'array', required: true, items: { type: 'integer' } },
              overflowPages: { type: 'array', required: true, items: { type: 'integer' } },
              placeholders: { type: 'array', required: true, items: { type: 'string' } },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Converted ${value.path} to ${value.output} (${value.bytes} bytes).`
          + (value.missingFonts.length > 0 ? ` Missing fonts: ${value.missingFonts.join(', ')}.` : '')
          + (value.quality === undefined ? '' : ` Quality: ${value.quality.pages} pages, ${value.quality.emptyPages.length} empty, ${value.quality.overflowPages.length} overflow-risk, ${value.quality.placeholders.length} unfilled placeholders.`),
      }],
    },
    async execute(args: DocsConvertArgs, exec) {
      const agent = requireAgent(exec)
      const extension = extname(args.path).slice(1).toLowerCase()
      if (!OFFICE_EXTENSIONS.includes(extension as OfficeExtension)) {
        throw new NqDocsError('unsupported-format', `docs_convert accepts doc, docx, xls, xlsx, ppt, pptx; got "${extension || args.path}".`)
      }
      const officeToPdf = ctx.get('officeToPdf')
      if (officeToPdf === undefined) {
        throw new NqDocsError('conversion-unavailable', 'Office-to-PDF conversion is not mounted in this deployment (office-to-pdf service absent).')
      }
      const cwd = await ctx.workingDirectory.ensure(agent, exec.signal)
      const target = await ctx.fs.resolve(args.path, { cwd, signal: exec.signal })
      const info = await ctx.fs.stat(target, exec.signal)
      if (info === undefined) throw new NqDocsError('missing-file', `File not found: ${target.displayPath}`)
      if (info.type !== 'file') throw new NqDocsError('invalid-input', `Not a regular file: ${target.displayPath}`)
      const outputPath = args.output ?? args.path.slice(0, args.path.length - extname(args.path).length) + '.pdf'
      const outputTarget = await ctx.fs.resolve(outputPath, { cwd, signal: exec.signal })
      if (await ctx.fs.stat(outputTarget, exec.signal) !== undefined) {
        throw new NqDocsError('output-exists', `Output already exists: ${outputTarget.displayPath}. Choose a different output path.`)
      }
      const { OfficeSourceKey } = await import('@deepseek-ai/dsh-office-to-pdf')
      const absolutePath = ctx.fs.processPath(target)
      let result
      try {
        result = await officeToPdf.convert({
          extension: extension as OfficeExtension,
          priority: 'foreground',
          source: {
            key: OfficeSourceKey(JSON.stringify([agent.session, cwd, absolutePath])),
            version: info.version,
            ...(info.size === undefined ? {} : { bytes: info.size }),
            read: async (signal, maxBytes) => {
              const bytes = await ctx.fs.readBytes(target, signal, maxBytes)
              const fresh = await ctx.fs.stat(target, signal)
              const version = fresh?.version ?? info.version
              ctx.emit('fs/observed', target, { kind: 'present', version }, exec)
              return { bytes, version }
            },
          },
        }, exec.signal)
      } catch (error: unknown) {
        const code = (error as { code?: string } | null)?.code
        if (code === 'unavailable') {
          throw new NqDocsError('conversion-unavailable', 'The LibreOffice conversion engine is unavailable on this host.', { cause: error })
        }
        throw new NqDocsError('invalid-document', `Conversion failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
      const fenced = await fenceWrite(ctx, sandbox, 'docs_convert', args, exec, outputTarget)
      try {
        await writeBinary(ctx, fenced.target, result.pdf, exec)
      } catch (error: unknown) {
        throw sandbox.mapError(error, fenced.policy)
      }
      // Quality inspection is best-effort: an unreadable PDF still converts.
      const quality = await pdfQuality(result.pdf).catch(() => undefined)
      return {
        path: target.displayPath, output: outputTarget.displayPath, bytes: result.pdf.length, missingFonts: [...result.missingFonts],
        ...(quality === undefined ? {} : { quality }),
      }
    },
    presentCall: args => ({
      card: 'generic', title: `Convert ${args.path} to PDF`, kind: 'other',
      rawInput: { path: args.path, ...(args.output === undefined ? {} : { output: args.output }) },
    }),
  }))
}
