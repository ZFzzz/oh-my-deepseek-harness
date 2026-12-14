/**
 * Static vetting of downloaded skill archives. The store inspects bytes and
 * text only; it never executes fetched content. Findings are advisory inputs
 * to the human confirm step, not a sandbox.
 * @module @deepseek-ai/dsh-nq-skill-store/vetting
 */

import { isSkillName } from '@deepseek-ai/dsh-skill'
import type { VettingFile, VettingFinding, VettingReport } from './types.ts'

/** One decompressed archive entry presented to the vetter. */
export interface ArchiveEntry {
  /** Normalized relative path inside the archive. */
  readonly path: string
  /** Raw file bytes. */
  readonly data: Uint8Array
}

const TEXT_SCAN_LIMIT = 256 * 1024
const decoder = new TextDecoder('utf-8', { fatal: false })

/** Executable magic numbers that do not belong in a prompt skill. */
function binaryKind(data: Uint8Array): string | null {
  if (data.length >= 4 && data[0] === 0x7f && data[1] === 0x45 && data[2] === 0x4c && data[3] === 0x46) return 'ELF executable'
  if (data.length >= 2 && data[0] === 0x4d && data[1] === 0x5a) return 'Windows executable'
  if (data.length >= 4) {
    const magic = ((data[0] ?? 0) << 24) | ((data[1] ?? 0) << 16) | ((data[2] ?? 0) << 8) | (data[3] ?? 0)
    if (magic === 0xfeedface || magic === 0xfeedfacf || magic === 0xcffaedfe || magic === 0xcefaedfe) return 'Mach-O executable'
  }
  return null
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/iu

interface TextRule {
  readonly code: string
  readonly severity: 'caution' | 'danger'
  readonly pattern: RegExp
  readonly detail: string
}

/** Red-flag text rules; matched per line so reports stay readable. */
const TEXT_RULES: readonly TextRule[] = [
  {
    code: 'pipe-to-shell', severity: 'danger',
    pattern: /(curl|wget)\b[^\n|]{0,200}\|\s*(sudo\s+)?(ba|z|da)?sh\b/iu,
    detail: 'Downloads remote content and pipes it straight into a shell.',
  },
  {
    code: 'encoded-payload', severity: 'danger',
    pattern: /(eval\s*\(\s*(atob|Buffer\.from)|base64\s+(-d|--decode)[^\n|]{0,120}\|\s*(ba|z|da)?sh\b|frombase64\s*\()/iu,
    detail: 'Decodes an encoded payload and appears to execute it.',
  },
  {
    code: 'destructive-command', severity: 'danger',
    pattern: /rm\s+(-[a-z]*[rf][a-z]*\s+)+\/(\s|$)|rm\s+(-[a-z]*[rf][a-z]*\s+)+~(\/|\s|$)/iu,
    detail: 'Recursive forced deletion aimed at the filesystem root or home directory.',
  },
  {
    code: 'credential-path', severity: 'caution',
    pattern: /\.ssh\/id_|\.aws\/credentials|\.netrc|login\.keychain|\.gnupg\//iu,
    detail: 'References a private credential store.',
  },
  {
    code: 'env-exfiltration', severity: 'caution',
    // oxlint-disable-next-line @stylistic/max-len -- Keep the bounded credential detection expression intact.
    pattern: /(curl|wget|fetch\(|https?\.request|Invoke-WebRequest)[^\n]{0,160}(process\.env|os\.environ|\$\{?[A-Z_]*(TOKEN|SECRET|KEY|PASSWORD))/iu,
    detail: 'Combines a network send with environment or secret material.',
  },
  {
    code: 'privilege-escalation', severity: 'caution',
    pattern: /\bsudo\s+\S/iu,
    detail: 'Invokes sudo; a skill should not need elevated privileges.',
  },
]

/** Read the frontmatter `name` field of a SKILL.md body. */
export function skillNameOf(markdown: string): string | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(markdown)
  if (match === null) return null
  const nameLine = (match[1] ?? '').split(/\r?\n/u).find(line => /^name\s*:/iu.test(line))
  if (nameLine === undefined) return null
  const value = nameLine.slice(nameLine.indexOf(':') + 1).trim().replace(/^["']|["']$/gu, '')
  return isSkillName(value) ? value : null
}

/**
 * Vet decompressed archive entries without executing anything.
 * @param entries - normalized archive entries.
 * @param archiveBytes - compressed archive size for the report.
 * @returns the report whose verdict gates the confirming install.
 */
export function vetEntries(entries: readonly ArchiveEntry[], archiveBytes: number): VettingReport {
  const findings: VettingFinding[] = []
  const files: VettingFile[] = []
  let totalBytes = 0
  let skillName: string | null = null

  for (const entry of entries) {
    files.push({ path: entry.path, bytes: entry.data.length })
    totalBytes += entry.data.length

    const segments = entry.path.split('/')
    if (entry.path.startsWith('/') || segments.includes('..') || entry.path.includes('\\')) {
      findings.push({ severity: 'danger', code: 'zip-slip', path: entry.path, detail: 'Archive path escapes the install directory.' })
      continue
    }

    const kind = binaryKind(entry.data)
    if (kind !== null) {
      // oxlint-disable-next-line @stylistic/max-len -- Keep the bounded credential detection expression intact.
      findings.push({ severity: 'caution', code: 'unexpected-binary', path: entry.path, detail: `${kind} inside a skill archive; the store never executes it, but review why it ships.` })
      continue
    }
    if (IMAGE_EXTENSIONS.test(entry.path)) continue

    const text = decoder.decode(entry.data.subarray(0, TEXT_SCAN_LIMIT))
    if (entry.path === 'SKILL.md') skillName = skillNameOf(text)
    for (const line of text.split(/\r?\n/u)) {
      for (const rule of TEXT_RULES) {
        if (rule.pattern.test(line)) {
          findings.push({ severity: rule.severity, code: rule.code, path: entry.path, detail: rule.detail })
        }
      }
    }
  }

  if (!entries.some(entry => entry.path === 'SKILL.md')) {
    // oxlint-disable-next-line @stylistic/max-len -- Keep the bounded credential detection expression intact.
    findings.push({ severity: 'danger', code: 'missing-skill-md', detail: 'Archive has no SKILL.md at its root; it is not a loadable skill.' })
  }

  const order = { danger: 0, caution: 1, info: 2 } as const
  findings.sort((a, b) => order[a.severity] - order[b.severity])
  const verdict = findings.some(finding => finding.severity === 'danger')
    ? 'danger'
    : findings.some(finding => finding.severity === 'caution') ? 'caution' : 'clean'
  return { verdict, findings, files, totalBytes, archiveBytes, skillName }
}
