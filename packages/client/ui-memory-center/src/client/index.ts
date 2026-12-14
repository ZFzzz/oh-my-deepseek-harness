/**
 * Browser half of the memory center: one global main panel over the Host
 * `nqMemory` Remote. The panel list entry and the page mount together while
 * the current Peer may read the memory catalog; the Host stamps the owner
 * partition on every call, so the browser never supplies an identity.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pull the ui-chat/ui-conversation SlotMap merges for the
// assistant-actions strip and the composer overlay this package contributes to.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createMemorySource } from './memory-source.ts'
import { createSaveMemorySurface, type SaveMemoryInjected } from './save-memory.ts'
import { mountMemoryTransfer } from './transfer.ts'
import { MemoryCenterPage } from './MemoryCenterPage.tsx'
import { MemoryCenterIcon } from './MemoryCenterIcon.tsx'
import { SaveMemoryActions } from './SaveMemoryActions.tsx'
import { SaveMemoryDialog } from './SaveMemoryDialog.tsx'
import { en, ja, es, fr, de, ru, pt, NS, zh, type MemoryCenterKey } from './locales.ts'

const PANEL_ID = 'memory' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Global memory center page copy. */
    'memory.center': MemoryCenterKey
  }
}

/** Required services for the catalog source, Remote queries, and access. */
export const inject = ['slots', 'locale', 'remote', 'remote.nqMemory', 'remoteAccess', 'uiWorkspace']

/**
 * Register the memory center page and its sidebar entry while the current
 * Peer may read the deployment's durable memory.
 * @param ctx - browser services used by these contributions.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-memory-center: dictionaries')
  // The Host discovers export/import from source; mount their consumer
  // descriptors here until the generated nq-memory artifact carries them.
  ctx.effect(async () => {
    const dispose = await mountMemoryTransfer(ctx.remote)
    return async () => { await dispose?.() }
  }, 'ui-memory-center: memory transfer remotes')
  const t = ctx.locale.bind(NS)
  ctx.remoteAccess.whenAccess('nqMemory/list', function* () {
    const source = createMemorySource({
      list: request => ctx.remote.nqMemory.list(request),
      candidates: () => ctx.remote.nqMemory.candidates(),
      decideCandidate: request => ctx.remote.nqMemory.decideCandidate(request),
      automationStatus: () => ctx.remote.nqMemory.automationStatus(),
      setAutomationPaused: request => ctx.remote.nqMemory.setAutomationPaused(request),
      setAutomationModel: request => ctx.remote.nqMemory.setAutomationModel(request),
      setLifecyclePolicy: request => ctx.remote.nqMemory.setLifecyclePolicy(request),
      projectSummary: request => ctx.remote.nqMemory.projectSummary(request),
      consolidateNow: request => ctx.remote.nqMemory.consolidateNow(request),
      listModels: async () => {
        const sessionRemote = (ctx.remote as unknown as {
          session?: { modelCatalog?: () => Promise<{ ok: boolean; value?: { groups: readonly { id?: string; provider?: string; name?: string; models: readonly { id: string; name?: string }[] }[] } }> }
        }).session
        if (typeof sessionRemote?.modelCatalog !== 'function') return []
        try {
          const res = await sessionRemote.modelCatalog()
          if (!res.ok || res.value === undefined) return []
          const options: { provider: string; model: string; label: string }[] = []
          for (const group of res.value.groups) {
            const providerId = group.id ?? group.provider
            if (!providerId) continue
            const providerLabel = group.name ?? providerId
            for (const model of group.models) {
              options.push({
                provider: providerId,
                model: model.id,
                label: `${providerLabel} · ${model.name ?? model.id}`,
              })
            }
          }
          return options
        } catch {
          return []
        }
      },
      openSourceSession: sessionId => ctx.uiWorkspace.openSession(sessionId as import('@deepseek-ai/dsh-session').SessionId),
      projects: () => ctx.remote.nqMemory.projects(),
      setProjectPaused: request => ctx.remote.nqMemory.setProjectPaused(request),
      save: request => ctx.remote.nqMemory.save(request),
      verifyRecall: request => ctx.remote.nqMemory.verifyRecall(request),
      forget: id => ctx.remote.nqMemory.forget({ id }),
      restore: request => ctx.remote.nqMemory.restore(request),
      emptyTrash: () => ctx.remote.nqMemory.emptyTrash(),
      export: () => ctx.remote.nqMemory.export({}),
      import: request => ctx.remote.nqMemory.import(request),
      subscribeReset: listener => ctx.on('connection/reset', listener),
    })
    yield ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      inject: () => source,
    }, MemoryCenterPage))
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 15,
      locale: NS,
      label: () => t('panel'),
    }, MemoryCenterIcon))
    // Chat entry: one save-as-memory surface per session backs the assistant
    // action button and the composer-overlay dialog. The button itself checks
    // nqMemory/save access before rendering.
    const surfaces = new Map<string, SaveMemoryInjected>()
    const surfaceFor = (sessionId: string): SaveMemoryInjected => {
      let surface = surfaces.get(sessionId)
      if (surface === undefined) {
        surface = createSaveMemorySurface({
          save: request => ctx.remote.nqMemory.save(request),
          projects: () => ctx.remote.nqMemory.projects(),
        })
        surfaces.set(sessionId, surface)
      }
      return surface
    }
    yield ctx.on('connection/reset', () => {
      for (const surface of surfaces.values()) surface.dismiss()
    })
    yield ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
      name: 'conversation.chat.assistant-actions',
      id: 'save-memory',
      order: 20,
      locale: NS,
      inject: (sessionId: string) => ({ open: surfaceFor(sessionId).open }),
    }, SaveMemoryActions))
    yield ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
      name: 'conversation.input.overlay',
      id: 'save-memory-dialog',
      order: 3,
      locale: NS,
      inject: (sessionId: string) => surfaceFor(sessionId),
    }, SaveMemoryDialog))
  })
}
