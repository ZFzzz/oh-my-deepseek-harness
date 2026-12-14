/** Knowledge Base browser plugin entry: mounts main panel and sidebar navigation item ("知识库"). */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { KbIcon, KbPage } from './KbPage.tsx'
import { NS, en, zh, type KbLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'nq-kb': KbLocaleKey }
}

export const inject = ['slots', 'locale', 'layout']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'nq-kb: dictionaries')
  const t = ctx.locale.bind(NS)
  const panelId = 'knowledge-base' as MainPanelId

  const resolveDirectoryPicker = (): (() => Promise<string | null>) | undefined => {
    const desktop = (globalThis as typeof globalThis & {
      __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> }
    }).__DSH_DIRECTORY_PICKER__
    if (desktop && typeof desktop.pick === 'function') {
      return () => desktop.pick()
    }
    const uiWorkspace = ctx.get('uiWorkspace' as never) as { pickDirectory?: () => Promise<string | null> } | undefined
    if (uiWorkspace && typeof uiWorkspace.pickDirectory === 'function') {
      return () => uiWorkspace.pickDirectory!()
    }
    const remote = ctx.get('remote' as never) as {
      directoryPicker?: {
        pick?: () => Promise<{ ok: true; value: string | null } | { ok: false; error: { message: string } }>
      }
    } | undefined
    if (remote?.directoryPicker && typeof remote.directoryPicker.pick === 'function') {
      return async () => {
        const res = await remote.directoryPicker!.pick!()
        if (!res.ok) throw new Error(res.error.message)
        return res.value
      }
    }
    return undefined
  }

  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: panelId,
    locale: NS,
    inject: () => ({ t, resolveDirectoryPicker }),
  }, KbPage)), 'nq-kb: main panel')

  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: panelId,
    order: 18,
    locale: NS,
    label: () => t('title'),
  }, KbIcon)), 'nq-kb: sidebar')
}
