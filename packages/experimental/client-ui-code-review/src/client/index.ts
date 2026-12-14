/**
 * Browser half of the code review panel: one global main panel over the Host
 * `nqCodeReview` Remote. The panel list entry and the page mount together
 * while the current Peer may read the registered workspace catalog; the Host
 * validates every requested workspace path against its own registry.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
// The page mounts its own generated Remote contribution; the value import
// also lands the namespace merge in this package's compilation face.
import remote from '@deepseek-ai/dsh-nq-code-review/remote'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { createCodeReviewSource } from './code-review-source.ts'
import { CodeReviewPage } from './CodeReviewPage.tsx'
import { CodeReviewIcon } from './CodeReviewIcon.tsx'
import { en, ja, es, fr, de, ru, pt, NS, zh, type CodeReviewKey } from './locales.ts'

const PANEL_ID = 'code-review' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Global code review page copy. */
    'code.review': CodeReviewKey
  }
}

/** Required services for the review source and access; apply mounts the Remote namespace itself. */
export const inject = ['slots', 'locale', 'remote', 'remoteAccess']

/**
 * Mount the code review Remote, then the page that calls it; the page is
 * withdrawn before the Remote.
 * @param ctx - browser plugin context.
 * @returns the disposer that removes the page, then the Remote.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.nqCodeReview', ...inject], registerUi)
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
 * Register the code review page and its sidebar entry while the current Peer
 * may read the deployment's registered workspaces.
 * @param ctx - browser services used by these contributions.
 */
function registerUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-code-review: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.remoteAccess.whenAccess('nqCodeReview/workspaces', function* () {
    const source = createCodeReviewSource({
      workspaces: () => ctx.remote.nqCodeReview.workspaces(),
      start: request => ctx.remote.nqCodeReview.start(request),
      status: runId => ctx.remote.nqCodeReview.status({ runId }),
      cancel: runId => ctx.remote.nqCodeReview.cancel({ runId }),
      runs: () => ctx.remote.nqCodeReview.runs(),
      report: (runId, format) => ctx.remote.nqCodeReview.report({ runId, format }),
      subscribeReset: listener => ctx.on('connection/reset', listener),
    })
    yield ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      inject: () => source,
    }, CodeReviewPage))
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 16,
      locale: NS,
      label: () => t('panel'),
    }, CodeReviewIcon))
  })
}
