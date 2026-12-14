/**
 * Wire-safe data-safety vocabulary shared by the Host capability, its Remote
 * face, and the browser panel. Free of cordis/service imports so browser type
 * chains can consume it without loading this package's Context augmentation.
 * @module @deepseek-ai/dsh-data-safety/types
 */

/** Backup retention layers aligned with docs/user/guide/nous-quest.zh.md. */
export type BackupLayer = 'sessions' | 'memory' | 'ledger' | 'profiles' | 'skills'

/** Independently confirmed clear layers; cache covers regenerable logs only. */
export type ClearLayer = 'sessions' | 'memory' | 'cache'

/** Every backup layer in stable display order. */
export const BACKUP_LAYERS: readonly BackupLayer[] = ['sessions', 'memory', 'ledger', 'profiles', 'skills']

/** Every clear layer in stable display order. */
export const CLEAR_LAYERS: readonly ClearLayer[] = ['sessions', 'memory', 'cache']

/** One archived file: home-relative POSIX path, byte length, and content hash. */
export interface BackupManifestFile {
  /** Path relative to the harness home, always POSIX separators. */
  readonly path: string
  /** Exact byte length of the archived content. */
  readonly bytes: number
  /** Lowercase hex SHA-256 of the archived content. */
  readonly sha256: string
}

/** Manifest stored as `manifest.json` at the archive root. */
export interface BackupManifest {
  /** Format discriminator; readers reject anything else. */
  readonly format: 'nq-data-safety-backup'
  /** Manifest layout version. */
  readonly version: 1
  /** Unix epoch milliseconds when the archive was produced. */
  readonly createdAt: number
  /** Layers the archive covers. */
  readonly layers: readonly BackupLayer[]
  /** Every archived file except the manifest itself. */
  readonly files: readonly BackupManifestFile[]
  /** Home-relative paths skipped during collection (symlinks, unreadable). */
  readonly skipped: readonly string[]
}

/** Warning codes surfaced by backup; the browser localizes them. */
export type BackupWarning = 'live-sessions'

/** One produced archive, addressed by id through the download route. */
export interface BackupArchiveSummary {
  /** Opaque staging id; never a filesystem path. */
  readonly archiveId: string
  /** Suggested download filename. */
  readonly filename: string
  /** Archive byte length. */
  readonly bytes: number
  /** Lowercase hex SHA-256 of the whole archive. */
  readonly sha256: string
  /** Unix epoch milliseconds when the archive was produced. */
  readonly createdAt: number
  /** Layers the archive covers. */
  readonly layers: readonly BackupLayer[]
  /** Number of archived files, excluding the manifest. */
  readonly fileCount: number
  /** Non-fatal conditions the user should know about. */
  readonly warnings: readonly BackupWarning[]
}

/** Backup request; omission selects every layer. */
export interface BackupRequest {
  /** Layers to archive; omission means all of {@link BACKUP_LAYERS}. */
  readonly layers?: readonly BackupLayer[]
}

/** Backup outcome; a rejection produced no archive. */
export type BackupResult =
  | { readonly ok: true; readonly archive: BackupArchiveSummary }
  | { readonly ok: false; readonly code: 'invalid-layers' | 'nothing-to-back-up' | 'backup-failed' }

/** One inspected upload ready for a confirmed restore. */
export interface RestoreUploadSummary {
  /** Opaque staging id; never a filesystem path. */
  readonly uploadId: string
  /** Unix epoch milliseconds when the upload was inspected. */
  readonly createdAt: number
  /** Layers the archive covers. */
  readonly layers: readonly BackupLayer[]
  /** Number of archived files, excluding the manifest. */
  readonly fileCount: number
  /** Total archived content bytes, excluding the manifest. */
  readonly bytes: number
  /** Home-relative roots that a restore would move aside and replace. */
  readonly overwrite: readonly string[]
  /** Non-fatal conditions; `live-sessions` also blocks prepare/execute. */
  readonly warnings: readonly BackupWarning[]
}

/** Upload inspection outcome returned by the upload route. */
export type InspectUploadResult =
  | { readonly ok: true; readonly summary: RestoreUploadSummary }
  | { readonly ok: false; readonly code: 'too-large' | 'invalid-archive' | 'upload-failed' }

/** One-time confirmation token bound to a kind, target, and expiry. */
export interface ConfirmationToken {
  /** Operation family this token authorizes. */
  readonly kind: 'restore' | 'clear'
  /** Upload id for restore, layer name for clear. */
  readonly target: string
  /** Opaque random token; consumed by exactly one execute call. */
  readonly token: string
  /** Unix epoch milliseconds after which the token is refused. */
  readonly expiresAt: number
}

/** Restore confirmation request. */
export interface PrepareRestoreRequest {
  /** Upload id returned by the upload route. */
  readonly uploadId: string
}

/** Restore preparation outcome; a rejection authorizes nothing. */
export type PrepareRestoreResult =
  | { readonly ok: true; readonly token: ConfirmationToken; readonly summary: RestoreUploadSummary }
  | { readonly ok: false; readonly code: 'unknown-upload' | 'live-sessions' }

/** Confirmed restore execution request. */
export interface ExecuteRestoreRequest {
  /** Upload id the token was issued for. */
  readonly uploadId: string
  /** One-time token from {@link PrepareRestoreResult}. */
  readonly token: ConfirmationToken
}

/** Restore execution outcome; failures report whether changes were rolled back. */
export type ExecuteRestoreResult =
  | {
    readonly ok: true
    readonly restoredLayers: readonly BackupLayer[]
    /** Display paths of the move-aside copies kept for manual rollback. */
    readonly keptBackups: readonly string[]
  }
  | {
    readonly ok: false
    readonly code: 'unknown-upload' | 'token-invalid' | 'token-expired' | 'live-sessions' | 'restore-failed'
    /** True when every completed move was reversed; false when nothing was touched. */
    readonly rolledBack: boolean
  }

/** Clear confirmation request. */
export interface PrepareClearRequest {
  /** Layer to clear after confirmation. */
  readonly layer: ClearLayer
}

/** What one confirmed clear would remove. */
export interface ClearImpact {
  /** Layer the impact describes. */
  readonly layer: ClearLayer
  /** Top-level entries (sessions/cache) or records (memory) to remove. */
  readonly entries: number
  /** Approximate content bytes; zero when not cheaply measurable. */
  readonly bytes: number
  /** Display paths the clear touches. */
  readonly displayPaths: readonly string[]
}

/** Clear preparation outcome; a rejection authorizes nothing. */
export type PrepareClearResult =
  | { readonly ok: true; readonly token: ConfirmationToken; readonly impact: ClearImpact }
  | { readonly ok: false; readonly code: 'invalid-layer' | 'live-sessions' | 'memory-unavailable' }

/** Confirmed clear execution request. */
export interface ExecuteClearRequest {
  /** Layer the token was issued for. */
  readonly layer: ClearLayer
  /** One-time token from {@link PrepareClearResult}. */
  readonly token: ConfirmationToken
}

/** Clear execution outcome; a clear is irreversible once it succeeds. */
export type ExecuteClearResult =
  | { readonly ok: true; readonly layer: ClearLayer; readonly removed: number }
  | { readonly ok: false; readonly code: 'invalid-layer' | 'token-invalid' | 'token-expired' | 'live-sessions' | 'memory-unavailable' | 'clear-failed' }

/** Privacy mode state; memory-write suppression is a reported gap, not a claim. */
export interface PrivacyState {
  /** Whether privacy mode is on. */
  readonly enabled: boolean
  /** Unix epoch milliseconds of the last change; zero before the first write. */
  readonly updatedAt: number
  /** Runtime memory-write suppression is not yet supported by nq-memory. */
  readonly memoryWriteSuppression: 'unsupported'
}

/** Privacy toggle request. */
export interface SetPrivacyRequest {
  /** Target privacy mode state. */
  readonly enabled: boolean
}

/** Privacy toggle outcome. */
export type SetPrivacyResult =
  | { readonly ok: true; readonly privacy: PrivacyState }
  | { readonly ok: false; readonly code: 'persist-failed' }

/** Presence and size of one backup layer under the harness home. */
export interface DataSafetyLayerStatus {
  /** Layer the row describes. */
  readonly layer: BackupLayer
  /** Whether any of the layer's roots exists. */
  readonly present: boolean
  /** Regular files counted under the layer's roots. */
  readonly files: number
  /** Total regular-file bytes under the layer's roots. */
  readonly bytes: number
}

/** Credential-storage facts; contents are never read by this report. */
export interface CredentialsReport {
  /** Current at-rest storage form. */
  readonly storage: 'plaintext-yaml'
  /** Display location, never an absolute path. */
  readonly location: string
  /** Expected POSIX permission bits of the credential file. */
  readonly fileMode: '0600'
  /** Whether the credential file exists (existence check only). */
  readonly exists: boolean
  /** Whether credential content is encrypted at rest. */
  readonly encryptedAtRest: false
  /** Whether an OS keychain backs credential storage. */
  readonly osKeychain: false
  /** Known encryption gaps, stable codes for localization. */
  readonly gaps: readonly ('encryption-at-rest' | 'os-keychain-integration')[]
}

/** Whole-panel status snapshot. */
export interface DataSafetyStatus {
  /** Harness home display form (`~/.dsh` or `$DSH_HOME`). */
  readonly home: string
  /** One row per backup layer. */
  readonly layers: readonly DataSafetyLayerStatus[]
  /** Current privacy mode state. */
  readonly privacy: PrivacyState
  /** Credential-storage facts and encryption gaps. */
  readonly credentials: CredentialsReport
  /** Staged archive/upload counts kept by this service. */
  readonly staging: { readonly archives: number; readonly uploads: number }
}

/** Status read outcome. */
export type StatusResult =
  | { readonly ok: true; readonly status: DataSafetyStatus }
  | { readonly ok: false; readonly code: 'status-failed' }
