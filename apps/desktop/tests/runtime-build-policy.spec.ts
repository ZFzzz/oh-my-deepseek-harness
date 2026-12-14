import { expect, it } from 'vitest'
import { verifyIgnoredRuntimeBuilds } from '../scripts/runtime-build-policy.ts'

it('accepts only the two explicitly denied Desktop CLI lifecycle scripts', () => {
  expect(verifyIgnoredRuntimeBuilds({
    ignoredBuilds: ['agent-browser@0.45.0', 'agent-desktop@1.4.0'],
  })).toEqual(['agent-browser', 'agent-desktop'])
  // Explicit `allowBuilds: false` entries are omitted from pnpm's unapproved-build evidence.
  expect(verifyIgnoredRuntimeBuilds({})).toEqual([])
})

it('rejects any skipped build script outside the explicit runtime deny list', () => {
  expect(() => verifyIgnoredRuntimeBuilds({
    ignoredBuilds: ['agent-browser@0.45.0', 'agent-desktop@1.4.0', 'unreviewed-addon@1.0.0'],
  })).toThrow(/unreviewed-addon/u)
})

it('rejects missing or malformed ignored-build evidence', () => {
  expect(() => verifyIgnoredRuntimeBuilds({ ignoredBuilds: ['unversioned'] })).toThrow(/invalid ignored build identity/u)
  expect(() => verifyIgnoredRuntimeBuilds(null)).toThrow(/invalid pnpm modules metadata/u)
})
