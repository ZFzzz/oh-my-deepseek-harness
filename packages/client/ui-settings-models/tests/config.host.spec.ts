/** Setup-wizard state uses live Config fields. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'

it('validates and updates wizard preferences without remounting', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const configuration = await liveConfig(ctx, HostPlugin)
  await configuration.update({ setupWizardVersion: 'v1' })
  expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({ setupWizardVersion: 'v1' })
  expect(configuration.entry.fiber).toBe(configuration.fiber)
})

it('applies the documented defaults and accepts a whole-table price override', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const configuration = await liveConfig(ctx, HostPlugin, {
    modelPrices: { 'my-model': { input: 2, cacheHit: 0.2, output: 8 } },
  })
  expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({
    welcomeNotice: true,
    credentialOnboarding: true,
    setupWizard: true,
    modelPrices: { 'my-model': { input: 2, cacheHit: 0.2, output: 8 } },
  })
  expect(configuration.entry.fiber).toBe(configuration.fiber)
})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(ctx => ctx.plugin(HostPlugin)))
