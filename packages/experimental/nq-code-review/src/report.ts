/**
 * Render the one-paragraph report summary and the human-facing Markdown form.
 * The JSON form is the report object itself; this module adds no fields to it.
 * @module @deepseek-ai/dsh-nq-code-review/report
 */

import type { ReviewCheck, ReviewFinding, ReviewGap, ReviewProvenance, ReviewReport, ReviewVerdict } from './types.ts'

/** Counts used by the summary line. */
export interface FindingCounts {
  /** Blocker findings. */
  readonly blocker: number
  /** High findings. */
  readonly high: number
  /** Medium findings. */
  readonly medium: number
  /** Low findings. */
  readonly low: number
}

/**
 * Count findings by severity.
 * @param findings - retained findings.
 * @returns one count per severity.
 */
export function countFindings(findings: readonly ReviewFinding[]): FindingCounts {
  return {
    blocker: findings.filter(finding => finding.severity === 'blocker').length,
    high: findings.filter(finding => finding.severity === 'high').length,
    medium: findings.filter(finding => finding.severity === 'medium').length,
    low: findings.filter(finding => finding.severity === 'low').length,
  }
}

/**
 * Build the report summary paragraph.
 * @param verdict - overall verdict.
 * @param findings - retained findings.
 * @param checks - executed checks.
 * @param gaps - coverage gaps.
 * @returns one paragraph suitable for readers and model tools.
 */
export function summaryOf(verdict: ReviewVerdict, findings: readonly ReviewFinding[], checks: readonly ReviewCheck[],
  gaps: readonly ReviewGap[]): string {
  const counts = countFindings(findings)
  const findingText = findings.length === 0
    ? 'no retained findings'
    : `${String(findings.length)} finding(s): ${String(counts.blocker)} blocker, ${String(counts.high)} high, ${String(counts.medium)} medium, ${String(counts.low)} low`
  const failed = checks.filter(check => check.status === 'failed' || check.status === 'error').length
  const checkText = checks.length === 0
    ? 'no checks executed'
    : `${String(checks.length)} check(s): ${String(failed)} failed or errored`
  const gapText = gaps.length === 0 ? 'no coverage gaps' : `${String(gaps.length)} gap(s)`
  return `Verdict: ${verdict}. ${findingText}; ${checkText}; ${gapText}.`
}

/** Choose a fence longer than any backtick run in the content. */
function fenceFor(text: string): string {
  return text.includes('```') ? '````' : '```'
}

/** Escape one Markdown table cell. */
function cell(value: string): string {
  return value.replace(/\r?\n/gu, ' ').replace(/\|/gu, '\\|')
}

/** Render one provenance line. */
function provenanceLine(provenance: ReviewProvenance): string {
  const model = provenance.model === undefined ? 'unknown model' : provenance.model
  const provider = provenance.provider === undefined ? 'unknown provider' : provenance.provider
  return `${provenance.backend} (${provider}/${model}), ${String(provenance.durationMs)} ms, ${String(provenance.filesReviewed)} file(s)`
}

/**
 * Render the Markdown report.
 * @param report - complete review report.
 * @returns a Markdown document ending with one newline.
 */
export function renderMarkdown(report: ReviewReport): string {
  const lines: string[] = [
    '# Code review report',
    '',
    `- Verdict: **${report.verdict}**`,
    `- Source: ${report.target.source}`,
    `- Repository: \`${report.target.repository}\``,
    `- Base: \`${report.target.baseCommit}\``,
    `- Head: \`${report.target.headCommit}\``,
    `- Diff SHA-256: \`${report.target.diffSha256}\``,
    `- Backend: ${provenanceLine(report.provenance)}`,
    `- Generated: ${new Date(report.generatedAt).toISOString()}`,
    '',
    '## Summary',
    '',
    report.summary,
    '',
    '## Findings',
    '',
  ]
  if (report.findings.length === 0) lines.push('No retained findings.', '')
  for (const finding of report.findings) {
    lines.push(
      `### [${finding.severity.toUpperCase()}] ${finding.title}`,
      '',
      `- Location: \`${finding.path}:${String(finding.startLine)}-${String(finding.endLine)}\``,
      `- Category: ${finding.category}`,
      `- Verification: ${finding.verification}`,
      `- Confidence: ${String(finding.confidence)}`,
      `- Fingerprint: \`${finding.fingerprint}\``,
      '',
      `**Problem:** ${finding.problem}`,
      '',
      `**Impact:** ${finding.impact}`,
      '',
      `**Trigger:** ${finding.trigger}`,
      '',
      '**Evidence:**',
      '',
      `${fenceFor(finding.evidence)}text`,
      finding.evidence,
      fenceFor(finding.evidence),
      '',
    )
    if (finding.suggestion !== undefined) {
      const fence = fenceFor(finding.suggestion)
      lines.push('**Suggestion:**', '', `${fence}text`, finding.suggestion, fence, '')
    }
  }
  lines.push('## Checks', '')
  if (report.checks.length === 0) lines.push('No checks were executed.', '')
  else {
    lines.push('| Name | Status | Exit | Duration |', '| --- | --- | --- | --- |')
    for (const check of report.checks) {
      lines.push(`| ${cell(check.name)} | ${check.status} | ${check.exitCode === null ? 'none' : String(check.exitCode)} | ${String(check.durationMs)} ms |`)
    }
    lines.push('')
    for (const check of report.checks) {
      if (check.outputSummary === '') continue
      const fence = fenceFor(check.outputSummary)
      lines.push(`### Check: ${check.name}`, '', `${fence}text`, check.outputSummary, fence, '')
    }
  }
  lines.push('## Gaps', '')
  if (report.gaps.length === 0) lines.push('No coverage gaps.', '')
  else for (const gap of report.gaps) lines.push(`- \`${gap.code}\`${gap.path === undefined ? '' : ` \`${gap.path}\``}: ${gap.message}`)
  lines.push('', '## Changed files', '')
  if (report.target.files.length === 0) lines.push('The frozen target has no changed files.')
  else {
    lines.push('| Path | Status | Additions | Deletions |', '| --- | --- | --- | --- |')
    for (const file of report.target.files) {
      lines.push(`| \`${cell(file.path)}\` | ${file.status} | ${String(file.additions)} | ${String(file.deletions)} |`)
    }
  }
  return `${lines.join('\n').replace(/\n+$/u, '')}\n`
}
