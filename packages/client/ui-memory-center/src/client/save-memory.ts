/**
 * Per-session save-as-memory surface: the dialog draft behind the assistant
 * message's "Save as memory" action. A save is confirmed only after the Host
 * acknowledges the write; a rejection keeps the draft open with its typed
 * failure. The surface owns no Remote subscription beyond the in-flight call.
 */

import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  MemoryProjectInfo, MemoryProjectListResult, MemoryRecallScope, MemorySaveRequest, MemorySaveResult,
} from '@deepseek-ai/dsh-nq-memory'

/** Draft and feedback state of one session's save-as-memory dialog. */
export interface SaveMemoryDraft {
  readonly open: boolean
  readonly title: string
  readonly content: string
  readonly recallScope: MemoryRecallScope
  readonly projectKey: string
  readonly projects: readonly MemoryProjectInfo[]
  readonly saving: boolean
  readonly failure: 'sensitive-content' | 'invalid-input' | 'owner-mismatch' | 'transport' | null
  /** Sequence of the last acknowledged save; 0 shows no toast. */
  readonly toast: number
}

/** Remote operations the surface calls. */
export interface SaveMemoryDependencies {
  readonly save: (request: MemorySaveRequest) => Promise<RemoteResult<MemorySaveResult>>
  readonly projects: () => Promise<RemoteResult<MemoryProjectListResult>>
}

/** Editable draft fields the dialog may patch. */
export type SaveMemoryPatch = Partial<Pick<SaveMemoryDraft, 'title' | 'content' | 'recallScope' | 'projectKey'>>

/** Props injected through the save-as-memory entries. */
export interface SaveMemoryInjected {
  readonly hooks: { readonly dialog: HostObservable<SaveMemoryDraft> }
  /**
   * Open the dialog prefilled with one message's text and load the assignable
   * projects; the draft starts in the manual recall scope.
   * @param text - the message text offered as the record content.
   */
  readonly open: (text: string) => void
  /** Patch the draft and clear its visible failure. */
  readonly edit: (patch: SaveMemoryPatch) => void
  /**
   * Submit the draft as one long-term record.
   * @returns resolution after the Host acknowledged the write (dialog closes,
   * success toast shows) or rejected it (draft stays open with the failure).
   */
  readonly submit: () => Promise<void>
  /** Close the dialog without saving; the draft is discarded. */
  readonly dismiss: () => void
  /** Retire the success toast after its fade. */
  readonly dismissToast: () => void
}

const CLOSED: SaveMemoryDraft = {
  open: false, title: '', content: '', recallScope: 'manual', projectKey: '', projects: [], saving: false, failure: null, toast: 0,
}

/** Whether the draft satisfies the Host's save preconditions. */
export function saveDraftValid(draft: SaveMemoryDraft): boolean {
  return draft.title.trim() !== '' && draft.content.trim() !== ''
    && (draft.recallScope !== 'project' || draft.projectKey !== '')
}

/**
 * Create one session's save-as-memory surface.
 * @param deps - the Host save and project-list Remotes.
 * @returns the observable draft and the dialog's action callbacks.
 */
export function createSaveMemorySurface(deps: SaveMemoryDependencies): SaveMemoryInjected {
  let snapshot: SaveMemoryDraft = CLOSED
  const listeners = new Set<() => void>()
  const publish = (next: SaveMemoryDraft): void => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const open = (text: string): void => {
    publish({ ...CLOSED, open: true, content: text.trim().slice(0, 4_000), projects: snapshot.projects, toast: snapshot.toast })
    void deps.projects().then((result) => {
      if (result.ok && snapshot.open) publish({ ...snapshot, projects: result.value.projects })
    }, () => {
      // A failed project read leaves the picker empty; the manual and
      // cross-project scopes stay usable without it.
    })
  }
  const submit = async (): Promise<void> => {
    if (!snapshot.open || snapshot.saving || !saveDraftValid(snapshot)) return
    const draft = snapshot
    publish({ ...draft, saving: true, failure: null })
    let result: RemoteResult<MemorySaveResult>
    try {
      result = await deps.save({
        layer: 'long',
        title: draft.title,
        content: draft.content,
        recallScope: draft.recallScope,
        ...(draft.recallScope === 'project' ? { projectKey: draft.projectKey } : {}),
      })
    } catch (_error: unknown) {
      publish({ ...snapshot, saving: false, failure: 'transport' })
      return
    }
    if (!result.ok) {
      publish({ ...snapshot, saving: false, failure: 'transport' })
      return
    }
    if (!result.value.ok) {
      publish({ ...snapshot, saving: false, failure: result.value.code })
      return
    }
    // Confirmation only after the acknowledged write: close the draft and
    // show the success toast keyed by a fresh sequence.
    publish({ ...CLOSED, projects: snapshot.projects, toast: snapshot.toast + 1 })
  }
  return {
    hooks: {
      dialog: {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      },
    },
    open,
    edit: (patch) => { publish({ ...snapshot, ...patch, failure: null }) },
    submit,
    dismiss: () => { publish({ ...snapshot, open: false, saving: false, failure: null }) },
    dismissToast: () => { publish({ ...snapshot, toast: 0 }) },
  }
}
