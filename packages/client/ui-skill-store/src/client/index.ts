/**
 * Browser half of the skill store: the Store tab of the consolidated
 * Skills & Plugins page, over the Host `nqSkillStore` Remote. The Skills and
 * Store tabs mount together while the current Peer may browse the registry;
 * every download, vetting verdict, and write to the managed skill root stays
 * Host-side.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { createSkillStoreSource } from './skill-store-source.ts'
import { SkillStorePage } from './SkillStorePage.tsx'
import { SkillsTab } from './SkillsTab.tsx'
import { en, ja, es, fr, de, ru, pt, NS, zh, type SkillStoreKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Skill store tab copy. */
    'skill.store': SkillStoreKey
  }
}

/** Required services for the store source, Remote queries, and access. */
export const inject = ['slots', 'locale', 'remote', 'remote.nqSkillStore', 'remoteAccess']

/**
 * Register the Skills and Store tabs of the Plugins page while the current
 * Peer may browse the registry catalog.
 * @param ctx - browser services used by these contributions.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-skill-store: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.remoteAccess.whenAccess('nqSkillStore/list', function* () {
    const source = createSkillStoreSource({
      search: query => ctx.remote.nqSkillStore.search({ query, limit: 20 }),
      detail: slug => ctx.remote.nqSkillStore.detail({ slug }),
      prepare: (slug, version) => ctx.remote.nqSkillStore.prepare(version === null ? { slug } : { slug, version }),
      install: (slug, reportToken) => ctx.remote.nqSkillStore.place({ slug, reportToken }),
      list: () => ctx.remote.nqSkillStore.list(),
      uninstall: slug => ctx.remote.nqSkillStore.drop({ slug }),
      subscribeReset: listener => ctx.on('connection/reset', listener),
    })
    yield ctx.slots.inject('plugins.tab', () => ctx.slots.register({
      name: 'plugins.tab',
      id: 'skills',
      order: 5,
      locale: NS,
      label: () => t('tab.skills'),
      inject: () => ({ ...source, openStore: () => { ctx.get('pluginNavigation')?.openTab('store') } }),
    }, SkillsTab))
    yield ctx.slots.inject('plugins.tab', () => ctx.slots.register({
      name: 'plugins.tab',
      id: 'store',
      order: 6,
      locale: NS,
      label: () => t('tab.store'),
      inject: () => source,
    }, SkillStorePage))
  })
}
