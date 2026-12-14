/**
 * Wire and tool contracts for the NQ skill store. Every result carries the
 * registry source and fetch time so external data stays attributable.
 * @module @deepseek-ai/dsh-nq-skill-store/types
 */

/** One ClawHub search hit, reduced to the fields the store surfaces. */
export interface SkillStoreSummary {
  /** Registry slug; also the install directory name. */
  readonly slug: string
  /** Human-facing skill name. */
  readonly displayName: string
  /** One-line registry summary. */
  readonly summary: string
  /** Publisher handle. */
  readonly ownerHandle: string
  /** Latest published version, when the registry reports one. */
  readonly latestVersion: string | null
  /** Registry download counter. */
  readonly downloads: number
  /** Registry install counter. */
  readonly installs: number
  /** Registry star counter. */
  readonly stars: number
  /** Registry update timestamp in ISO 8601, when present. */
  readonly updatedAt: string | null
  /** Registry topic labels. */
  readonly topics: readonly string[]
}

/** Search request accepted by the tool and the Remote. */
export interface SkillStoreSearchRequest {
  /** Free-text registry query; empty lists popular skills. */
  readonly query?: string
  /** Maximum hits, 1 through 20. */
  readonly limit?: number
}

/** Search result with provenance. */
export interface SkillStoreSearchResult {
  /** Registry hits, best match first. */
  readonly items: readonly SkillStoreSummary[]
  /** Registry base URL the hits came from. */
  readonly source: string
  /** Host clock at fetch, Unix milliseconds. */
  readonly fetchedAt: number
}

/** Detail request for one registry slug. */
export interface SkillStoreDetailRequest {
  /** Registry slug. */
  readonly slug: string
}

/** Full registry detail, including the SKILL.md body. */
export interface SkillStoreDetail {
  /** Registry slug. */
  readonly slug: string
  /** Human-facing skill name. */
  readonly displayName: string
  /** One-line registry summary. */
  readonly summary: string
  /** Full SKILL.md markdown as published. */
  readonly description: string
  /** Publisher handle. */
  readonly ownerHandle: string
  /** Latest published version, when present. */
  readonly latestVersion: string | null
  /** Latest version changelog, when present. */
  readonly changelog: string | null
  /** Declared license, when present. */
  readonly license: string | null
  /** Registry download counter. */
  readonly downloads: number
  /** Registry install counter. */
  readonly installs: number
  /** Registry star counter. */
  readonly stars: number
  /** Registry update timestamp in ISO 8601, when present. */
  readonly updatedAt: string | null
  /** Registry topic labels. */
  readonly topics: readonly string[]
}

/** Detail result with provenance. */
export interface SkillStoreDetailResult {
  /** The registry detail. */
  readonly skill: SkillStoreDetail
  /** Registry base URL the detail came from. */
  readonly source: string
  /** Host clock at fetch, Unix milliseconds. */
  readonly fetchedAt: number
}

/** One static vetting observation. */
export interface VettingFinding {
  /** How strongly the finding weighs against installation. */
  readonly severity: 'info' | 'caution' | 'danger'
  /** Stable machine code, e.g. `pipe-to-shell`. */
  readonly code: string
  /** Archive path the finding belongs to, when file-scoped. */
  readonly path?: string
  /** Human-readable explanation. */
  readonly detail: string
}

/** One archived file in the vetting inventory. */
export interface VettingFile {
  /** Normalized archive path. */
  readonly path: string
  /** Uncompressed size in bytes. */
  readonly bytes: number
}

/** Static vetting report produced before any install. */
export interface VettingReport {
  /** Worst severity across all findings. */
  readonly verdict: 'clean' | 'caution' | 'danger'
  /** Every observation, dangers first. */
  readonly findings: readonly VettingFinding[]
  /** Complete file inventory. */
  readonly files: readonly VettingFile[]
  /** Total uncompressed bytes. */
  readonly totalBytes: number
  /** Compressed archive size. */
  readonly archiveBytes: number
  /** Skill name declared in SKILL.md frontmatter, when valid. */
  readonly skillName: string | null
}

/** Prepare request: download and vet without installing. */
export interface SkillStorePrepareRequest {
  /** Registry slug. */
  readonly slug: string
  /** Optional version label recorded for pinning; the registry serves latest. */
  readonly version?: string
}

/** Typed prepare failure codes. */
export type SkillStorePrepareFailure =
  | 'disabled' | 'not-found' | 'network' | 'too-large' | 'invalid-archive' | 'bad-response'

/** Prepare result: a vetting report plus the token that authorizes install. */
export interface SkillStorePrepareResult {
  /** Whether a report was produced. */
  readonly ok: boolean
  /** Failure code when no report was produced. */
  readonly code?: SkillStorePrepareFailure
  /** Static vetting report. */
  readonly report?: VettingReport
  /** Content-bound token required by the confirming install call. */
  readonly reportToken?: string
  /** Registry slug. */
  readonly slug: string
  /** Version label recorded for the pending install. */
  readonly version: string | null
  /** Registry base URL. */
  readonly source: string
  /** Host clock at fetch, Unix milliseconds. */
  readonly fetchedAt: number
}

/** Confirming install request; the token must match a pending report. */
export interface SkillStoreInstallRequest {
  /** Registry slug. */
  readonly slug: string
  /** Token returned by the matching prepare call. */
  readonly reportToken: string
}

/** Typed install failure codes. */
export type SkillStoreInstallFailure =
  | 'disabled' | 'token-mismatch' | 'vetting-danger' | 'io-error' | 'invalid-archive' | 'conflict'

/** One skill installed through the store. */
export interface InstalledSkill {
  /** Registry slug and directory name. */
  readonly slug: string
  /** Version label recorded at install time. */
  readonly version: string | null
  /** Install instant, Unix milliseconds. */
  readonly installedAt: number
  /** Number of files written. */
  readonly files: number
  /** Total uncompressed bytes written. */
  readonly totalBytes: number
  /** Vetting verdict accepted at install time. */
  readonly verdict: 'clean' | 'caution'
}

/** Install result. */
export interface SkillStoreInstallResult {
  /** Whether the skill was written to the managed root. */
  readonly ok: boolean
  /** Failure code when nothing was written. */
  readonly code?: SkillStoreInstallFailure
  /** The installed record after a successful write. */
  readonly skill?: InstalledSkill
}

/** Installed-skill listing. */
export interface SkillStoreListResult {
  /** Store-managed skills, newest first. */
  readonly skills: readonly InstalledSkill[]
  /** Managed skill root the store writes into. */
  readonly root: string
}

/** Uninstall request. */
export interface SkillStoreUninstallRequest {
  /** Registry slug of a store-managed skill. */
  readonly slug: string
}

/** Uninstall result. */
export interface SkillStoreUninstallResult {
  /** Whether a store-managed skill was removed. */
  readonly removed: boolean
}
