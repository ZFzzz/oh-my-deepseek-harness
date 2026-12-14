/** Shared shapes for the NQ document tools. @module @deepseek-ai/dsh-nq-docs/types */
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'


/** Document families the built-in tools understand. */
export type DocFormat = 'xlsx' | 'xls' | 'docx' | 'pptx' | 'pdf'

/** Typed failure reasons surfaced to the model without engine diagnostics. */
export type NqDocsErrorCode =
  | 'unsupported-format' | 'missing-file' | 'invalid-document' | 'encrypted'
  | 'missing-sheet' | 'missing-slide' | 'input-too-large' | 'output-exists'
  | 'conversion-unavailable' | 'invalid-input' | 'missing-fields'

/** One bounded document read result. */
export interface DocReadResult {
  readonly format: DocFormat
  /** Rendered, bounded text: markdown tables for sheets, paragraphs for docx, slide text for pptx, page text for pdf. */
  readonly content: string
  /** Format-specific facts: sheet names, page count, slide count, titles. */
  readonly meta: Record<string, JsonValue>
  /** True when the rendered text hit the character budget. */
  readonly truncated: boolean
}

/** Failure carrying a typed reason code the tool pipeline preserves for the model. */
export class NqDocsError extends HarnessError {
  declare readonly code: NqDocsErrorCode
  constructor(code: NqDocsErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, code, options)
    this.name = 'NqDocsError'
  }
}
