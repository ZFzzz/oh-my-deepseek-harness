/**
 * Browser half of the picture rope: one global main panel over the Host
 * `nqPicRope` Remote. The panel and its sidebar entry mount together while the
 * current Peer may read the picture rope catalog; the Host owns durable
 * storage, so the browser only captures, previews, copies, and drags bytes.
 * @module @deepseek-ai/dsh-client-ui-pic-rope/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import remote from '@deepseek-ai/dsh-nq-pic-rope/remote'
import type { PicRopeClearResult } from '@deepseek-ai/dsh-nq-pic-rope'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-file-drag/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { createPicRopeSource } from './pic-rope-source.ts'
import { PicRopePage } from './PicRopePage.tsx'
import { PicRopeIcon } from './PicRopeIcon.tsx'
import { en, ja, es, fr, de, ru, pt, NS, zh, type PicRopeKey } from './locales.ts'

const PANEL_ID = 'pic-rope' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Global picture rope page copy. */
    'pic.rope': PicRopeKey
  }
}

/** The clear endpoint this generated Remote contribution exposes. */
interface PicRopeClearRemote {
  /** Remove every retained image. */
  clear(): Promise<RemoteResult<PicRopeClearResult>>
}

/** Required services for the catalog source, access, and file drag-out; apply mounts the Remote namespace itself. */
export const inject = ['slots', 'locale', 'remote', 'remoteAccess', 'fileDrag']

/**
 * Mount the picture rope Remote, then the page that calls it; the page is
 * withdrawn before the Remote.
 * @param ctx - browser plugin context.
 * @returns the disposer that removes the page, then the Remote.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.nqPicRope', ...inject], registerUi)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await unmountRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await unmountRemote()
  }
}

/**
 * Register the picture rope page and its sidebar entry while the current
 * Peer may read the deployment's durable picture rope.
 * @param ctx - browser services used by these contributions.
 */
function registerUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-pic-rope: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.remoteAccess.whenAccess('nqPicRope/list', function* () {
    const face = ctx.remote.nqPicRope as typeof ctx.remote.nqPicRope & PicRopeClearRemote
    const source = createPicRopeSource({
      list: () => ctx.remote.nqPicRope.list(),
      addImage: request => ctx.remote.nqPicRope.addImage(request),
      image: request => ctx.remote.nqPicRope.image(request),
      drop: request => ctx.remote.nqPicRope.drop(request),
      batch: request => ctx.remote.nqPicRope.batch(request),
      clear: () => face.clear(),
      subscribeReset: listener => ctx.on('connection/reset', listener),
    })
    yield ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      inject: () => ({ ...source, fileDrag: ctx.fileDrag.actions }),
    }, PicRopePage))
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 17,
      locale: NS,
      label: () => t('panel'),
    }, PicRopeIcon))
  })
}
