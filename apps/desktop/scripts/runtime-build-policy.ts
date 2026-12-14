/** Runtime package lifecycle scripts that are intentionally skipped during Desktop assembly. */

export const IGNORED_RUNTIME_BUILD_PACKAGES = ['agent-browser', 'agent-desktop'] as const

/**
 * Verify pnpm's recorded skipped build scripts against the narrowly reviewed runtime policy.
 * pnpm 11's strictDepBuilds treats even explicit `allowBuilds: false` decisions as install errors,
 * so the disposable build workspace disables that throw and enforces this explicit deny list itself.
 * @param value Parsed `.modules.yaml` document.
 * @returns The approved ignored package names.
 */
export function verifyIgnoredRuntimeBuilds(value: unknown): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('desktop runtime: invalid pnpm modules metadata')
  }
  const ignored = (value as { ignoredBuilds?: unknown }).ignoredBuilds ?? []
  if (!Array.isArray(ignored) || !ignored.every((entry): entry is string => typeof entry === 'string')) {
    throw new Error('desktop runtime: pnpm recorded invalid ignored build scripts')
  }

  const names = [...new Set(ignored.map((entry) => {
    const separator = entry.lastIndexOf('@')
    if (separator <= 0) throw new Error(`desktop runtime: invalid ignored build identity ${entry}`)
    return entry.slice(0, separator)
  }))].sort()
  const expected = [...IGNORED_RUNTIME_BUILD_PACKAGES].sort()
  const unexpected = names.filter(name => !expected.includes(name as typeof expected[number]))
  if (unexpected.length > 0) {
    throw new Error(`desktop runtime: ignored build scripts differ from policy (unexpected: ${unexpected.join(', ')})`)
  }
  return names
}
