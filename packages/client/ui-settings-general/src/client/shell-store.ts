/** Shared settings viewing state for its mouse and command entry points. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

type State = { open: boolean; activeId: string | undefined; editorTarget?: string | null }
type Actions = {
  open(draft: State): void
  close(draft: State): void
  select(draft: State, id: string): void
  openSection(draft: State, id: string, target?: string | null): void
}

/**
 * Declare the settings dialog state and its complete mutation API.
 * @returns one root-scoped store handle for the settings shell.
 */
export function createSettingsShellStore(): EngineStoreHandle<State, Actions> {
  return defineStore({
    init: (): State => ({ open: false, activeId: undefined as string | undefined }),
    actions: {
      open: (d) => { d.open = true },
      close: (d) => { d.open = false; d.activeId = undefined; delete d.editorTarget },
      select: (d, id: string) => { d.activeId = id; delete d.editorTarget },
      openSection: (d, id: string, target?: string | null) => {
        d.activeId = id
        d.open = true
        if (target === undefined) delete d.editorTarget
        else d.editorTarget = target
      },
    },
  })
}
