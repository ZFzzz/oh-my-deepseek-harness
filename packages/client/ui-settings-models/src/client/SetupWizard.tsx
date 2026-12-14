/**
 * Three-step first-launch wizard: model → key → workspace. Readiness comes
 * from the same provider/settings/credential join as the Models page: any
 * provider the user can already talk to ends the wizard, and only a user with
 * none is offered the guided route. Every step reuses an existing surface —
 * the provider directory, the Models credential editor, and the Workspace
 * controller — so nothing is configured twice. Skipping records the same
 * durable acknowledgement as completing, and an acknowledged user is never
 * prompted automatically again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import type { TrackProductEvent } from '@deepseek-ai/dsh-client-product-analytics/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
// Type-only: pulls the useWorkspaces GlobalStandardProps merge into this program.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ModelsSettingsState, ModelsSettingsStore, ProviderRow } from './store.ts'
import { onboardingReadiness, providerUsable } from './store.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import type { SetupWizardState, SetupWizardStore } from './setup-wizard-store.ts'
import { ProviderEditor } from './ProviderEditor.tsx'
import type {} from './slot-contract.ts'
import type { en } from './locales.ts'
import { OnboardingModal } from './OnboardingModal.tsx'
import styles from './SetupWizard.module.css'

/** Registration-side dependencies of {@link SetupWizard}. */
export interface SetupWizardInjected {
  /** Desktop-only event collection. */
  track?: TrackProductEvent
  /** Whether first-run setup should show automatically. Explicit requests remain available. */
  automatic: boolean
  hooks: {
    /** Shared Models-page join state, bound by the slot renderer. */
    models: SnapshotStore<ModelsSettingsState>
    /** Durable acknowledgement state, bound by the slot renderer. */
    wizard: SnapshotStore<SetupWizardState>
  }
  /** Shared Models-page join controller. */
  controller: ModelsSettingsStore
  /** Setup-wizard acknowledgement controller. */
  wizard: SetupWizardStore
  /** The Host operations the reused Models credential editor writes through. */
  operations: ModelsOperations
  /** Settings schema and immutable path callbacks. */
  schema: SettingsSchemaOperations
  /** Feature copy. */
  t: (key: keyof typeof en) => string
  /** Whether the Host offers a native directory picker (desktop shells only). */
  nativePicker: boolean
  /** Register an existing directory as a Workspace (idempotent). */
  createWorkspace: (path: string) => Promise<WorkspaceView>
  /** Connect a Workspace and open its Session. */
  openWorkspace: (workspaceId: WorkspaceId) => Promise<void>
  /** Open the Host-native directory picker; resolves null when cancelled. */
  pickDirectory: () => Promise<string | null>
}

/** Slot owner props plus the feature's injected dependencies. */
export type SetupWizardProps =
  PropsRuntime<'settings.onboarding'> & PropsRenderSlots<'settings.models.sign-in'> & InjectFace<SetupWizardInjected>

/** The wizard's three ordered steps. */
type WizardStep = 'model' | 'key' | 'workspace'

/* v8 ignore next 3 -- closed-union defaults only defend future source widening */
function assertNever(_value: never): never {
  throw new Error('unexpected setup wizard state')
}

/**
 * Badge copy for one provider option, from the page's own usability join.
 * @param row - the joined provider row.
 * @returns the locale key naming the row's readiness.
 */
function providerStatusKey(row: ProviderRow): 'wizardProviderReady' | 'wizardProviderMissingKey' | 'wizardProviderInactive' {
  if (!row.entry.active) return 'wizardProviderInactive'
  return providerUsable(row) ? 'wizardProviderReady' : 'wizardProviderMissingKey'
}

/**
 * Guide a first-run user through model, credential, and workspace setup while
 * no provider can serve requests. Each step reuses the existing settings
 * surfaces; the durable acknowledgement gates only automatic presentation.
 * @param props - settings-shell owner state and Models feature dependencies.
 * @returns the wizard modal or null when onboarding needs no intervention.
 */
export function SetupWizard(props: SetupWizardProps): ReactNode {
  const {
    complete, openSection, controller, wizard, useModels, useWizard, useWorkspaces,
    operations, schema, t, renderSlot, automatic, explicit = false,
    nativePicker, createWorkspace, openWorkspace, pickDirectory,
  } = props
  const [step, setStep] = useState<WizardStep>(explicit ? 'key' : 'model')
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const [keyEditorOpen, setKeyEditorOpen] = useState(explicit)
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [workspaceError, setWorkspaceError] = useState<string | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const state = useModels(snapshot => snapshot)
  const wizardState = useWizard(snapshot => snapshot)
  const workspaces = useWorkspaces(snapshot => snapshot)
  const readiness = onboardingReadiness(state)
  const finished = useRef(false)

  const finish = useCallback((): void => {
    if (finished.current) return
    finished.current = true
    // Best-effort acknowledgement: a refused write must never block the product.
    void wizard.acknowledge().catch(() => false)
    complete()
  }, [complete, wizard])

  useEffect(() => {
    if ((automatic || explicit) && state.status === 'idle') void controller.load()
  }, [controller, state.status, automatic, explicit])

  useEffect(() => {
    if ((automatic || explicit) && wizardState.status === 'idle') void wizard.load()
  }, [wizard, wizardState.status, automatic, explicit])

  useEffect(() => {
    if (
      (!automatic && !explicit)
      || readiness.kind === 'adapter-absent'
      || (!explicit && readiness.kind === 'provider-ready')
      || readiness.kind === 'unavailable'
    ) complete()
  }, [complete, readiness.kind, explicit, automatic])

  // A returning user who already acknowledged this wizard version is never
  // prompted again; explicit requests stay available regardless.
  useEffect(() => {
    if (!explicit && wizardState.status === 'ready' && wizardState.acknowledged) complete()
  }, [complete, explicit, wizardState.status, wizardState.acknowledged])

  if (!automatic && !explicit) return null

  switch (readiness.kind) {
    case 'loading':
    case 'adapter-absent':
    case 'unavailable':
      return null
    case 'provider-ready':
      if (!explicit) return null
      break
    case 'credential-missing':
      break
    /* v8 ignore next -- every current readiness variant is handled above */
    default:
      return assertNever(readiness)
  }

  // While the durable acknowledgement is still deciding, an automatic wizard
  // paints nothing rather than flashing before its gate resolves.
  if (automatic && (wizardState.status === 'idle' || wizardState.status === 'loading' || wizardState.acknowledged)) return null

  const options = state.rows.filter(candidate =>
    candidate.entry.settingsNs !== '' && state.namespaces.has(candidate.entry.settingsNs))
  const chosen = selected
    ?? (options.some(candidate => candidate.entry.provider === 'deepseek-official')
      ? 'deepseek-official'
      : options[0]?.entry.provider)
  const row = options.find(candidate => candidate.entry.provider === chosen)
  const namespace = row === undefined ? undefined : state.namespaces.get(row.entry.settingsNs)
  const stepIndex = step === 'model' ? 1 : step === 'key' ? 2 : 3

  const manage = (): void => {
    openSection('models')
    finish()
  }

  const finishCredential = (changed: boolean): void => {
    if (!changed) {
      setStep('model')
      return
    }
    void controller.load()
    setStep('workspace')
  }

  const openExisting = async (workspaceId: WorkspaceId): Promise<void> => {
    setBusy(true)
    setWorkspaceError(null)
    try {
      await openWorkspace(workspaceId)
      finish()
    } catch {
      setWorkspaceError(t('wizardWorkspaceError'))
    } finally {
      setBusy(false)
    }
  }

  const addAndOpen = async (): Promise<void> => {
    const trimmed = path.trim()
    if (trimmed === '') return
    setBusy(true)
    setWorkspaceError(null)
    try {
      const view = await createWorkspace(trimmed)
      await openWorkspace(view.workspaceId)
      finish()
    } catch {
      setWorkspaceError(t('wizardWorkspaceError'))
    } finally {
      setBusy(false)
    }
  }

  const browse = async (): Promise<void> => {
    setPickError(null)
    try {
      const picked = await pickDirectory()
      if (picked !== null) setPath(picked)
    } catch {
      setPickError(t('wizardPickError'))
    }
  }

  const emptyProviders = (
    <div className={styles.empty}>
      <p className={styles.hint}>{t('wizardNoProviders')}</p>
      <div className={styles.actions}>
        <Button variant="ghost" onClick={finish}>{t('wizardSkip')}</Button>
        <Button variant="primary" onClick={manage}>{t('wizardManage')}</Button>
      </div>
    </div>
  )

  const modelBody = (
    <div className={styles.stepBody}>
      <p className={styles.stepDescription}>{t('wizardModelDescription')}</p>
      {options.length === 0 ? emptyProviders : (
        <>
          <div className={styles.providers} role="radiogroup" aria-label={t('wizardStepModel')}>
            {options.map(candidate => (
              <button
                key={candidate.entry.provider}
                type="button"
                role="radio"
                aria-checked={candidate.entry.provider === chosen}
                className={clsx(styles.provider, candidate.entry.provider === chosen && styles.providerSelected)}
                onClick={() => { setSelected(candidate.entry.provider) }}
              >
                <span className={styles.providerName}>{candidate.entry.displayName}</span>
                <span className={styles.providerStatus}>{t(providerStatusKey(candidate))}</span>
              </button>
            ))}
          </div>
          <div className={styles.actions}>
            <Button variant="ghost" onClick={finish}>{t('wizardSkip')}</Button>
            <Button variant="ghost" onClick={manage}>{t('wizardManage')}</Button>
            <Button variant="primary" onClick={() => { setStep('key') }}>{t('wizardNext')}</Button>
          </div>
        </>
      )}
    </div>
  )

  let keyBody: ReactNode
  if (row === undefined || namespace === undefined) {
    keyBody = <div className={styles.stepBody}>{emptyProviders}</div>
  } else {
    const editor = (
      <ProviderEditor
        provider={row.entry.provider}
        displayName={row.entry.displayName}
        namespace={namespace}
        schema={schema}
        settingsPath={row.entry.settingsPath}
        operations={operations}
        {...row.credential === undefined ? {} : { credential: row.credential }}
        {...row.credentialChecks === undefined ? {} : { credentialChecks: row.credentialChecks }}
        t={t}
        readOnly={false}
        hideTitle
        credentialOnly
        credentialRequired={!(row.credential?.configured === true || row.derivedCredential?.configured === true)}
        autoFocusCredential
        cancelLabelKey="wizardBack"
        submitLabelKey="wizardNext"
        submitBusyLabelKey="wizardSaving"
        onSubmitCredential={() => { props.track?.('api_key_save_click', {}) }}
        onClose={finishCredential}
      />
    )
    keyBody = (
      <div className={styles.stepBody}>
        <div className={styles.keySkip}>
          <Button variant="ghost" size="sm" onClick={finish}>{t('wizardSkip')}</Button>
        </div>
        {row.entry.provider === 'deepseek-official' && !keyEditorOpen
          ? renderSlot('settings.models.sign-in', { complete: finish, useApiKey: () => { setKeyEditorOpen(true) } }, { fallback: editor })
          : editor}
      </div>
    )
  }

  const workspaceBody = (
    <div className={styles.stepBody}>
      <p className={styles.stepDescription}>{t('wizardWorkspaceDescription')}</p>
      {workspaces.items.length === 0
        ? <p className={styles.hint}>{t('wizardWorkspaceEmpty')}</p>
        : (
          <div className={styles.workspaces}>
            <p className={styles.groupLabel}>{t('wizardWorkspaceExisting')}</p>
            {workspaces.items.map(item => (
              <button
                key={item.workspaceId}
                type="button"
                className={styles.workspace}
                disabled={busy}
                onClick={() => { void openExisting(item.workspaceId) }}
              >
                <span className={styles.workspaceTitle}>{item.title}</span>
                <span className={styles.workspacePath}>{item.path}</span>
              </button>
            ))}
          </div>
        )}
      <div className={styles.pathRow}>
        <Input
          className={clsx(styles.pathInput)}
          value={path}
          placeholder={t('wizardWorkspacePathPlaceholder')}
          aria-label={t('wizardWorkspacePath')}
          disabled={busy}
          onChange={(event) => { setPath(event.target.value) }}
        />
        {nativePicker && (
          <Button variant="outline" disabled={busy} onClick={() => { void browse() }}>{t('wizardWorkspaceBrowse')}</Button>
        )}
        <Button variant="primary" disabled={busy || path.trim() === ''} onClick={() => { void addAndOpen() }}>
          {t('wizardWorkspaceAdd')}
        </Button>
      </div>
      {pickError !== null && <p className={styles.error} role="alert">{pickError}</p>}
      {workspaceError !== null && <p className={styles.error} role="alert">{workspaceError}</p>}
      {busy && <p className={styles.hint}>{t('wizardWorkspaceBusy')}</p>}
      <div className={styles.actions}>
        <Button variant="ghost" disabled={busy} onClick={finish}>{t('wizardSkip')}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => { setStep('key') }}>{t('wizardBack')}</Button>
      </div>
    </div>
  )

  return (
    <OnboardingModal title={t('wizardTitle')}>
      <p className={styles.description}>{t('wizardDescription')}</p>
      <ol className={styles.steps} aria-label={t('wizardProgress').replace('{step}', String(stepIndex))}>
        {(['model', 'key', 'workspace'] as const).map((candidate, index) => (
          <li
            key={candidate}
            className={clsx(styles.step, candidate === step && styles.stepCurrent)}
            aria-current={candidate === step ? 'step' : undefined}
          >
            <span className={styles.stepIndex} aria-hidden="true">{index + 1}</span>
            {t(candidate === 'model' ? 'wizardStepModel' : candidate === 'key' ? 'wizardStepKey' : 'wizardStepWorkspace')}
          </li>
        ))}
      </ol>
      {step === 'model' ? modelBody : step === 'key' ? keyBody : workspaceBody}
    </OnboardingModal>
  )
}
