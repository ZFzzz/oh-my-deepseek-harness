/** Extension position below the root conversation's subagent catalog. */

/** Owner props the hosting catalog passes to its footer contributions. */
export type SubagentCatalogFooterOwnerProps = {
  /**
   * Close the hosting catalog. A footer action that navigates away (for example
   * into a Sidebar page) calls it so the pinned menu does not stay above its target.
   */
  dismissCatalog: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Content below the root Session's subagent tree. */
    'conversation.session.header.actions.subagent.footer': {
      kind: 'list'
      scope: 'session'
      owner: SubagentCatalogFooterOwnerProps
    }
  }
}

export {}
