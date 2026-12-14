import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { verifyLocalFeatures } from '../scripts/verify-local-features.ts'

it.each([
  '@deepseek-ai/dsh-nq-startup', '@deepseek-ai/dsh-nq-startup-screen', '@deepseek-ai/dsh-nq-boot-animation',
  'dsh-startup-screen', 'dsh-boot-animation',
])('rejects a packaged runtime containing retired startup package %s', (name) => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-startup-retired-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'node_modules', name), { recursive: true })
  expect(() => verifyLocalFeatures(root)).toThrow(`desktop features: retired startup animation package present: ${name}`)
})
