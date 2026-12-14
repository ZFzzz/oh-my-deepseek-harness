/**
 * Destructive-command detection for the approval double confirmation. The
 * detector only hardens the presentation: it never answers, blocks, or
 * rewrites a request, and a missed pattern degrades to the ordinary card.
 */

/** Flag runs accepted before the decisive flags of one `rm` invocation. */
const RM_FLAGS = String.raw`(?:-[a-z]+\s+)*`

/**
 * Command shapes whose execution is typically irreversible. Patterns run
 * case-insensitively against the asker's reason text; a false positive only
 * adds one confirmation, while a false negative keeps the ordinary card.
 */
const DESTRUCTIVE_PATTERNS: readonly RegExp[] = [
  // rm with recursive+force in one cluster (-rf, -fr, -rfv, …) or split flags.
  new RegExp(String.raw`\brm\s+${RM_FLAGS}-[a-z]*r[a-z]*f[a-z]*\b`, 'i'),
  new RegExp(String.raw`\brm\s+${RM_FLAGS}-[a-z]*f[a-z]*r[a-z]*\b`, 'i'),
  new RegExp(String.raw`\brm\s+${RM_FLAGS}-r\s+${RM_FLAGS}-f\b`, 'i'),
  new RegExp(String.raw`\brm\s+${RM_FLAGS}-f\s+${RM_FLAGS}-r\b`, 'i'),
  /\brm\b.*--recursive.*--force/i,
  /\brm\b.*--force.*--recursive/i,
  // Filesystem and disk destruction.
  /\bmkfs(?:\.[a-z0-9]+)?\b/i,
  /\bdd\b.*\bof=\/dev\//i,
  />\s*\/dev\/(?:sd|nvme|disk)/i,
  /\b(?:shred|wipefs)\b/i,
  /\bdiskutil\s+eraseDisk\b/i,
  /\bformat\s+[a-z]:/i,
  // Host lifecycle and process kills.
  /\b(?:shutdown|reboot|halt|poweroff)\b/i,
  /\bkill\s+-9\b/i,
  // Irreversible repository history changes.
  /\bgit\s+push\b.*(?:--force\b|-f\b)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\b.*-[a-z]*f/i,
  // Database destruction.
  /\bdrop\s+(?:table|database)\b/i,
  /\btruncate\s+table\b/i,
  /\bdelete\s+from\b/i,
  // Permission blowouts and Windows destructive forms.
  /\bchmod\s+(?:-[a-z]+\s+)*-R\s+0?777\b/i,
  /\bRemove-Item\b.*-Recurse.*-Force/i,
  /\bRemove-Item\b.*-Force.*-Recurse/i,
  /\bdel\s+\/[fsq]/i,
  /\brmdir\s+\/s\b/i,
]

/**
 * Decide whether one approval request describes a destructive operation and
 * therefore deserves the strengthened danger-full-access confirmation.
 * @param toolName - tool the request is about; reserved for future per-tool rules.
 * @param reason - asker-supplied reason text, usually the exact command line.
 * @returns whether the reason matches a known irreversible command shape.
 */
export function isDestructiveApproval(toolName: string, reason: string | undefined): boolean {
  void toolName
  if (reason === undefined || reason.length === 0) return false
  return DESTRUCTIVE_PATTERNS.some(pattern => pattern.test(reason))
}
