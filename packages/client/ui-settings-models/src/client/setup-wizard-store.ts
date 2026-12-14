/**
 * Setup-wizard acknowledgement derived from this plugin's own settings
 * scope: the wizard follows the Host section and records its acknowledgement
 * through it, exactly like the welcome notice follows the general section.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { SETUP_WIZARD_ACK_FIELD, SETUP_WIZARD_VERSION } from '../onboarding-copy.ts'

/** State rendered by the setup wizard's acknowledgement gate. */
export interface SetupWizardState {
  status: 'idle' | 'loading' | 'ready' | 'saving' | 'error'
  acknowledged: boolean
  error: string | null
}

/** The wizard section as the store reads it. */
export type SetupWizardSection = Record<string, unknown>

/**
 * Accept any object section verbatim; a malformed durable value reads as an
 * empty section, so the wizard treats it as unacknowledged instead of leaving
 * the scope stuck on its previous value.
 * @param section - the wire section value.
 * @returns the section object, or an empty one for non-object values.
 */
export function decodeSetupWizardSection(section: unknown): SetupWizardSection {
  return typeof section === 'object' && section !== null && !Array.isArray(section)
    ? section as SetupWizardSection
    : {}
}

/* v8 ignore next 3 -- closed-union default only defends future source widening */
function assertNever(_value: never): never {
  throw new Error('unexpected setup wizard settings status')
}

/** Coordinates the durable setup-wizard acknowledgement. */
export class SetupWizardStore {
  /** uSES-safe state source shared by the registered wizard step. */
  readonly store: SnapshotStore<SetupWizardState> = createSnapshotStore<SetupWizardState>({
    status: 'idle', acknowledged: false, error: null,
  })

  private saving = false
  private following: (() => void) | undefined

  constructor(private readonly scope: ConfigForm<SetupWizardSection>) {}

  /**
   * Begin following the bound scope (idempotent) and publish its current answer.
   * @returns settlement after the current answer is published.
   */
  load(): Promise<void> {
    this.following ??= this.scope.subscribe(() => { this.derive() })
    this.derive()
    return Promise.resolve()
  }

  /**
   * Persist this wizard version through the scope. Success is judged against
   * the state the write left behind, so a refused or failed write reports
   * false after its recovery read settles.
   * @returns true when the Host holds the acknowledgement.
   */
  async acknowledge(): Promise<boolean> {
    this.saving = true
    this.store.update((state) => { state.status = 'saving'; state.error = null })
    try {
      await this.scope.set(SETUP_WIZARD_ACK_FIELD, SETUP_WIZARD_VERSION)
    } finally {
      this.saving = false
    }
    this.derive()
    const { acknowledged } = this.store.getSnapshot()
    if (!acknowledged) {
      this.store.update((state) => {
        state.status = 'error'
        state.error = 'the setup wizard acknowledgement did not persist'
      })
    }
    return acknowledged
  }

  /** Stop following the scope. */
  dispose(): void {
    this.following?.()
    this.following = undefined
  }

  private derive(): void {
    if (this.saving) return
    const scope = this.scope.getSnapshot()
    switch (scope.status) {
      case 'loading':
        this.store.update((state) => { state.status = 'loading'; state.error = null })
        return
      case 'unavailable':
        this.store.update((state) => {
          state.status = 'error'
          state.acknowledged = false
          state.error = 'setup wizard acknowledgement settings are unavailable'
        })
        return
      case 'ready': {
        const acknowledged = scope.value?.[SETUP_WIZARD_ACK_FIELD] === SETUP_WIZARD_VERSION
        this.store.update((state) => {
          state.status = 'ready'
          state.acknowledged = acknowledged
          state.error = null
        })
        return
      }
      /* v8 ignore next -- every current settings scope status is handled above */
      default: return assertNever(scope.status)
    }
  }
}
