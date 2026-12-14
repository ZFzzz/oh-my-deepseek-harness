/** Draft validation and storage for the Models editor. */
import { apiKeyFailure } from './apiKey.ts'
import type { en } from './locales.ts'
import type { ModelsOperations } from './operations.ts'
import type { CredentialInfo } from '@deepseek-ai/dsh-api-remotes/client'

/** A configured reference or a new key waiting to be stored under a unique reference. */
export interface BackupApiKeyDraft {
  readonly ref: string
  readonly value: string
  readonly existing: boolean
  readonly removed?: boolean
}

/**
 * Read public reference names from a provider profile.
 * @param profile - the merged profile as exposed by settings.
 * @returns the ordered backup references.
 */
export function backupKeyRefs(profile: unknown): string[] {
  if (profile === null || typeof profile !== 'object' || !('apiKeyFallbackEnvs' in profile)) return []
  const refs = profile.apiKeyFallbackEnvs
  return Array.isArray(refs) ? refs.filter((entry): entry is string => typeof entry === 'string') : []
}

/**
 * Recognize references allocated specifically for this UI's backup keys.
 * @param ref - a configured credential reference.
 * @returns whether the UI owns its storage.
 */
export function isManagedBackupKey(ref: string): boolean {
  return /^NQ_MODEL_KEY_[0-9a-f]{32}$/.test(ref)
}

/**
 * Validate backup-key drafts.
 * @param keys - the ordered draft rows.
 * @returns a localized error label, or undefined while valid.
 */
export function backupKeyFailure(keys: readonly BackupApiKeyDraft[]): keyof typeof en | undefined {
  for (const key of keys) {
    if (key.removed === true) continue
    if (!key.existing && key.value.length === 0) return 'keyRequired'
    const failure = apiKeyFailure(key.value)
    if (failure !== undefined) return failure
  }
  return undefined
}

/**
 * Apply confirmed key edits after the provider profile has been written.
 * @param operations - credential operations for the model settings surface.
 * @param keys - ordered rows including removed refs to clean up.
 * @param checks - redacted sources for existing credentials.
 * @returns the first refusal, or undefined after saving all edits.
 */
export async function storeBackupKeys(
  operations: ModelsOperations,
  keys: readonly BackupApiKeyDraft[],
  checks?: Readonly<Record<string, CredentialInfo>>,
): Promise<string | undefined> {
  for (const key of keys) {
    if (key.removed === true || key.value.length === 0) continue
    const failure = await operations.storeCredential(key.ref, key.value.trim())
    if (failure !== undefined) return failure
  }
  for (const key of keys) {
    if (key.removed !== true || (!isManagedBackupKey(key.ref) && checks?.[key.ref]?.source !== 'file')) continue
    const failure = await operations.removeCredential(key.ref)
    if (failure !== undefined) return failure
  }
  return undefined
}
