/** Host configuration and page bootstrap for Models credential onboarding. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
// Type-only: pulls the settings service merge (ctx.settings) for the page policy.
import type {} from '@deepseek-ai/dsh-settings'
import { type Config, ONBOARDING_CONFIG_GLOBAL } from './onboarding-config.ts'

export { Config } from './onboarding-config.ts'

/**
 * Publish the onboarding choices and the cost price table before browser
 * plugins activate, and keep the wizard acknowledgement live-updatable
 * through the settings document.
 * @param ctx - Host context collecting the page's initialization data.
 * @param config - plugin options with schema defaults applied by the Loader.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('webserver/index-inject', (table) => {
    table.push({
      kind: 'global',
      name: ONBOARDING_CONFIG_GLOBAL,
      value: {
        welcomeNotice: config.welcomeNotice,
        credentialOnboarding: config.credentialOnboarding,
        setupWizard: config.setupWizard,
        modelPrices: config.modelPrices,
      },
    })
  })
  // The acknowledgement is a volatile Config field: expose it through the
  // settings document without generating a page for this plugin instance.
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
