import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { PeerChatIcon, PeerChatPage } from './PeerChatPage.tsx'
import { createChatController } from './controller.ts'
import { readHostChatPolicy, type ChatPolicy } from './host-policy.ts'
import { NS, en, zh, ja, es, fr, de, ru, pt, type PeerChatLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'peer-chat': PeerChatLocaleKey }
}
export const inject = ['slots', 'locale', 'layout']
export function apply(ctx: ClientContext): void {
  ctx.effect(() => {
    const abort = new AbortController()
    void readHostChatPolicy(abort.signal).then((policy) => {
      if (policy && !abort.signal.aborted) mount(ctx, policy)
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) ctx.logger('peer-chat').warn('could not load deployment policy: %s', error)
    })
    return () => { abort.abort() }
  }, 'peer-chat: load policy')
}

function mount(ctx: ClientContext, policy: ChatPolicy): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'peer-chat: dictionaries')
  const t = ctx.locale.bind(NS)
  const controller = createChatController(policy)
  ctx.effect(() => () => { controller.dispose() }, 'peer-chat: controller')
  const panelId = 'peer-chat' as MainPanelId
  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: panelId, locale: NS,
    inject: () => ({
      hooks: { chat: controller.source },
      save: controller.save,
      createInvitation: controller.createInvitation,
      acceptInvitation: controller.acceptInvitation,
      connectLanPeer: controller.connectLanPeer,
      connectByCode: controller.connectByCode,
      createDirectOffer: controller.createDirectOffer,
      acceptDirectOffer: controller.acceptDirectOffer,
      acceptDirectAnswer: controller.acceptDirectAnswer,
      approve: controller.approve,
      connect: controller.connect,
      send: controller.send,
      retry: controller.retry,
      draft: controller.draft,
      remove: controller.remove,
      sendAttachment: controller.sendAttachment,
      acceptAttachment: controller.acceptAttachment,
      declineAttachment: controller.declineAttachment,
      cancelAttachment: controller.cancelAttachment,
      getAttachment: controller.getAttachment,
      getAttachmentUrl: controller.getAttachmentUrl,
      createGroup: controller.createGroup,
      inviteToGroup: controller.inviteToGroup,
      leaveGroup: controller.leaveGroup,
      sendGroupText: controller.sendGroupText,
      sendGroupAttachment: controller.sendGroupAttachment,
      requestGroupAttachment: controller.requestGroupAttachment,
      getGroupAttachment: controller.getGroupAttachment,
      getGroupAttachmentUrl: controller.getGroupAttachmentUrl,
      askModelsInChat: controller.askModelsInChat,
      runRemoteAgent: controller.runRemoteAgent,
      approveAiRequest: controller.approveAiRequest,
      declineAiRequest: controller.declineAiRequest,
      cancelAiRequest: controller.cancelAiRequest,
      updateAiPermissions: controller.updateAiPermissions,
      toggleTrustPeer: controller.toggleTrustPeer,
      requestModel: controller.requestModel,
      acceptModel: controller.acceptModel,
      declineModel: controller.declineModel,
      cancelModel: controller.cancelModel,
    }),
  }, PeerChatPage)), 'peer-chat: main panel')
  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: panelId, order: 17, locale: NS, label: () => t('title'),
  }, PeerChatIcon)), 'peer-chat: sidebar')
}
