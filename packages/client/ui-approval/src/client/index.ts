/** Browser approval consumer over the existing scoped Remote Event waterfall. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PendingInteractionPublisher } from '@deepseek-ai/dsh-client-ui-session/client'
import type { TypertClientEventListener } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { ApprovalCard } from './ApprovalCard.tsx'
import { ApprovalPanel } from './ApprovalPanel.tsx'
import { PendingApproval } from './contract/slots.ts'
import { createNetworkSource } from './diagnostics/network.ts'
import { NetworkDiagnosticsPanel } from './diagnostics/NetworkDiagnosticsPanel.tsx'
import { NetworkDiagnosticsIcon } from './diagnostics/NetworkDiagnosticsIcon.tsx'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'

export type {
  ApprovalCardInput,
  ApprovalComposerProps,
  ApprovalDecision,
  ApprovalDetailOwnerProps,
  ApprovalPresentationRequest,
  PendingApproval,
} from './contract/slots.ts'
export type { ApprovalKey } from './locales.ts'

/** Required services: Agent scopes, Remote Events, Session UI, Slot registry, and copy. */
export const inject = ['sessions', 'remote', 'uiSession', 'slots', 'locale']

const NS = 'approval'

/** Sidebar identity of the global network-diagnostics page. */
const NETWORK_PANEL_ID = 'network-diagnostics' as MainPanelId

type ApprovalListener = TypertClientEventListener<'approval/request'>
type ClientApprovalRequest = Parameters<ApprovalListener>[0]
type ClientApprovalNext = Parameters<ApprovalListener>[1]
type ClientApprovalOutcome = Awaited<ReturnType<ApprovalListener>>

/* jscpd:ignore-start -- Approval and Question intentionally mirror one Remote waterfall lifecycle. */
/** Present one request until the user answers or its lifetime ends. */
async function answerApproval(
  ctx: ClientContext,
  owner: ClientContext,
  request: ClientApprovalRequest,
  next: ClientApprovalNext,
  registerPendingInteraction: PendingInteractionPublisher<PendingApproval>,
): Promise<ClientApprovalOutcome> {
  const sessionId = ctx.sessions.scopeOf(owner)
  if (sessionId === undefined) return next()
  const pending = new PendingApproval(sessionId, {
    toolName: request.toolName,
    ...(request.callId === undefined
      ? {}
      : { callId: request.callId }),
    ...(request.reason === undefined ? {} : { reason: request.reason }),
    ...(request.displayReason === undefined ? {} : { displayReason: request.displayReason }),
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  })
  const completed = Promise.withResolvers<void>()
  const remove = registerPendingInteraction(pending, async () => {
    pending.delegate()
    await completed.promise
  })
  try {
    try {
      return await pending.result
    } catch (error) {
      if (pending.isDelegation(error)) return await next()
      throw error
    }
  } finally {
    remove()
    completed.resolve()
  }
}
/* jscpd:ignore-end */

/**
 * Install approval copy and the scoped waterfall consumer.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-approval: dictionaries')
  ctx.inject(['shortcuts'], (scope) => {
    const t = ctx.locale.bind(NS)
    scope.effect(() => scope.shortcuts.registerFixed({
      id: 'approval.allow' as ShortcutCommandId, label: () => t('allow'), keys: ['Enter'], bindings: [{ code: 'Enter', modifiers: [] }], group: 'approval',
    }), 'ui-approval: fixed allow reference')
    scope.effect(() => scope.shortcuts.registerFixed({
      id: 'approval.reject' as ShortcutCommandId, label: () => t('reject'), keys: ['Esc'], bindings: [{ code: 'Escape', modifiers: [] }], group: 'approval',
    }), 'ui-approval: fixed reject reference')
  })
  const registerPendingInteraction = ctx.uiSession.registerPendingInteraction<PendingApproval>(
    () => 0,
  )
  ctx.slots.registerFactory({
    name: 'conversation.approval.card', scope: 'session', locale: NS,
    children: { 'conversation.approval.detail': { kind: 'single', scope: 'session' } },
  }, ApprovalCard)
  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    name: 'conversation.composer',
    priority: 1,
    select: ({ pendingInteraction }: ComposerChainProps): PendingApproval | null =>
      pendingInteraction instanceof PendingApproval ? pendingInteraction : null,
    locale: NS,
    inject: () => ({
      resolveReason: (reason: NonNullable<PendingApproval['displayReason']>) => ctx.locale.resolveText(reason),
    }),
  }, ApprovalPanel))
  ctx.remote.$on('approval/request', function (request, next) {
    return answerApproval(ctx, this, request, next, registerPendingInteraction)
  })
  // The diagnostics page is additive: it mounts only when the access and
  // connection services exist, and never gates the composer path.
  ctx.inject(['remoteAccess', 'connection', 'remote.llm', 'remote.session', 'remote.settings', 'remote.credentials'], (scope) => {
    const t = ctx.locale.bind(NS)
    const connection = scope.get('connection') as ConnectionHandle
    scope.remoteAccess.whenAccess('llm/listConfigurableProviders', function* () {
      const source = createNetworkSource({
        connectionState: connection.state,
        listProviders: () => scope.remote.llm.listConfigurableProviders(),
        modelCatalog: () => scope.remote.session.modelCatalog(),
        openEditor: target => scope.emit('settings/open-editor', 'models', target),
        probe: (provider, model) => scope.remote.llm.probeModel(provider, model),
        reconnect: () => { connection.reconnect() },
        describeSettings: () => scope.remote.settings.describe(),
        mutateSettings: (ns, ops) => scope.remote.settings.mutate(ns, ops, undefined),
        removeCredential: ref => scope.remote.credentials.unset(ref),
        subscribeReset: listener => ctx.on('connection/reset', listener),
        // Providers added or edited in Settings must appear here without a
        // manual reload: adapter, model, and settings-document changes all
        // re-read the configured-only directory. Credential writes join them
        // because a route saved before its key is not routable yet: the first
        // reload after the adapter swap still filters it out, and only the
        // key landing makes its models listable.
        subscribeCatalog: (listener) => {
          const disposers = [
            ctx.remote.$on('llm/adapters-updated', listener),
            ctx.remote.$on('llm/models-updated', listener),
            ctx.remote.$on('settings/document-updated', listener),
            ctx.remote.$on('credentials/reference-updated', listener),
            ctx.remote.$on('credentials/record-updated', listener),
          ]
          return () => { for (const dispose of disposers) dispose() }
        },
      })
      yield scope.slots.inject('main', () => scope.slots.register({
        name: 'main',
        key: NETWORK_PANEL_ID,
        locale: NS,
        inject: () => source,
      }, NetworkDiagnosticsPanel))
      yield scope.slots.inject('sidebar.panellist', () => scope.slots.register({
        name: 'sidebar.panellist',
        id: NETWORK_PANEL_ID,
        order: 18,
        locale: NS,
        label: () => t('net.panel'),
      }, NetworkDiagnosticsIcon))
    })
  })
}
