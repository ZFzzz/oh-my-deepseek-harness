/** Shared editor and save helpers for a provider's ordered backup keys. */
import type { ReactNode } from 'react'
import type { CredentialInfo } from '@deepseek-ai/dsh-api-remotes/client'
import { Button, IconPlusOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { ApiKeyInput, SavedApiKey } from './ApiKeyInput.tsx'
import { apiKeyFailure } from './apiKey.ts'
import { backupKeyFailure } from './backup-api-key-drafts.ts'
import type { BackupApiKeyDraft } from './backup-api-key-drafts.ts'
import type { en } from './locales.ts'
import type { ModelsOperations } from './operations.ts'
import styles from './ModelsSection.module.css'

interface Props {
  readonly keys: readonly BackupApiKeyDraft[]
  readonly onChange: (keys: readonly BackupApiKeyDraft[]) => void
  readonly operations: ModelsOperations
  readonly checks?: Readonly<Record<string, CredentialInfo>>
  readonly sharedRefs?: readonly string[]
  readonly disabled: boolean
  readonly structureLocked?: boolean
  readonly t: (key: keyof typeof en) => string
}

/**
 * Edit the credentials that follow the provider's primary key.
 * @param props - current rows and settings operations.
 * @returns ordered key fields and add/remove actions.
 */
export function BackupApiKeys({ keys, onChange, operations, checks, sharedRefs, disabled, structureLocked, t }: Props): ReactNode {
  const active = keys.filter(key => key.removed !== true)
  const reveal = operations.revealCredential?.bind(operations)
  const failure = backupKeyFailure(keys)
  const append = (): void => {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    const id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
    onChange([...keys, { ref: `NQ_MODEL_KEY_${id}`, value: '', existing: false }])
  }
  const update = (ref: string, patch: Partial<BackupApiKeyDraft>): void => {
    onChange(keys.map(key => key.ref === ref ? { ...key, ...patch } : key))
  }

  return (
    <div className={styles['backupKeys']}>
      {active.map((key, index) => {
        const label = t('keyBackup').replace('{index}', String(index + 1))
        const edit = apiKeyFailure(key.value)
        const stored = key.existing && checks?.[key.ref]?.source === 'file'
        const shared = sharedRefs?.includes(key.ref) === true
        return (
          <div className={styles['field']} key={key.ref}>
            <div className={styles['backupKeyHeading']}>
              <span className={styles['fieldLabel']}>{label}</span>
              <Button size="sm" variant="ghost" type="button" disabled={disabled || structureLocked === true || shared}
                aria-label={t('keyBackupRemove').replace('{index}', String(index + 1))}
                onClick={() => { update(key.ref, { removed: true, value: '' }) }}>
                <IconTrashOutlineRegular size={14} />
                {t('keyBackupRemove').replace('{index}', String(index + 1))}
              </Button>
            </div>
            {shared ? <p className={styles['advancedHint']}>{t('keyShared')}</p> : null}
            {key.existing && !stored ? <p className={styles['advancedHint']}>{t('keyReferenceFallback').replace('{ref}', key.ref)}</p> : null}
            {stored && reveal !== undefined ? <SavedApiKey credentialRef={key.ref} reveal={reveal} t={t} /> : null}
            {stored ? <span className={styles['fieldLabel']}>{t('keyReplaceLabel')}</span> : null}
            <ApiKeyInput
              t={t}
              value={key.value}
              placeholder={stored ? t('keyReplace') : t('keyPlaceholder')}
              aria-label={label}
              aria-invalid={edit !== undefined}
              disabled={disabled}
              onChange={(event) => { update(key.ref, { value: event.target.value }) }}
            />
          </div>
        )
      })}
      <Button size="sm" variant="outline" type="button" disabled={disabled || structureLocked === true} onClick={append}>
        <IconPlusOutlineRegular size={14} />
        {t('keyBackupAdd')}
      </Button>
      {active.length > 0 ? <p className={styles['advancedHint']}>{t('keyBackupHint')}</p> : null}
      {failure === undefined || failure === 'keyRequired' ? null : <p className={styles['error']}>{t(failure)}</p>}
    </div>
  )
}
