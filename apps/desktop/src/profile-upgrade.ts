/** Versioned Desktop configuration migration: preserves all user settings while pruning only retired upstream rows. */
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

const STATE_FILE = 'desktop-configuration-version.json'
const RETIRED_ACCOUNT_ROWS = new Set(['deepseek-account', 'llm-deepseek-account', 'llm-deepseek', 'account-controller', 'ui-settings-account'])
const RETIRED_ACCOUNT_PACKAGES = new Set([
  '@deepseek-ai/dsh-deepseek-account-platform', '@deepseek-ai/dsh-llm-deepseek-account',
  '@deepseek-ai/dsh-llm-deepseek-api-key',
  '@deepseek-ai/dsh-api-account-controller', '@deepseek-ai/dsh-client-ui-settings-account',
])
type Patch = NonNullable<ReturnType<typeof loadOptionalPatches>>[number]
type Entry = NonNullable<Patch['insert']>[number]

function isRetiredDefaultModel(row: { id?: string; config?: unknown }): boolean {
  if (row.id !== 'agent-default-model') return false
  const cfg = row.config as { provider?: unknown } | undefined
  return cfg?.provider === 'deepseek-official' || cfg?.provider === 'deepseek-account'
}

function isRetiredRow(row: { id?: string; name?: string; config?: unknown }): boolean {
  return RETIRED_ACCOUNT_ROWS.has(row.id ?? '')
    || RETIRED_ACCOUNT_PACKAGES.has(row.name ?? '')
    || isRetiredDefaultModel(row)
}

/**
 * Keep every user-configured patch row intact and drop only obsolete rows
 * belonging to removed upstream account/default-model plugins.
 */
function pruneRetiredPatches(rows: Patch[]): { readonly patches: Patch[]; readonly changed: boolean } {
  let changed = false
  const keep = <T extends Patch>(row: T): T[] => {
    if (isRetiredRow(row)) {
      changed = true
      return []
    }
    if ((row.group || row.name === 'cordis:group') && Array.isArray(row.config)) {
      const children = row.config as Entry[]
      const next = children.flatMap(keep)
      if (next.length !== children.length) changed = true
      return next.length === 0 ? [] : [{ ...row, config: next }]
    }
    if (row.insert !== undefined) {
      const next = row.insert.flatMap(keep)
      if (next.length !== row.insert.length) changed = true
      return next.length === 0 ? [] : [{ ...row, insert: next }]
    }
    return [row]
  }
  const patches = rows.flatMap(keep)
  return { patches, changed }
}

/**
 * Migrate Desktop profile configuration once per release without resetting user
 * settings. Theme, general settings, permission presets, plugins, models,
 * credentials, sessions, and external bundles are all preserved across updates;
 * only retired upstream rows (e.g. removed DeepSeek account entries) are pruned
 * after creating a recoverable backup.
 * @param profile - Desktop-owned profile directory under the Harness home.
 * @param version - Validated release version from the bundled runtime.
 * @returns Whether retired rows were pruned and written back.
 */
export async function upgradeDesktopConfiguration(profile: string, version: string): Promise<boolean> {
  const stateFile = join(profile, STATE_FILE)
  if (existsSync(stateFile)) {
    const state: unknown = JSON.parse(readFileSync(stateFile, 'utf8'))
    if (typeof state !== 'object' || state === null || !('version' in state) || typeof state.version !== 'string') {
      throw new Error('desktop configuration: invalid upgrade record; restore its backup before retrying')
    }
    if (state.version === version) return false
  }
  const patch = join(profile, 'cordis.patch.yml')
  const rows = loadOptionalPatches('desktop configuration', patch) ?? []
  const { patches, changed } = pruneRetiredPatches(rows)
  if (!changed) {
    await writeFileAtomic(stateFile, `${JSON.stringify({ version })}\n`, { mode: 0o600 })
    return false
  }
  const backup = join(profile, 'upgrade-backups', `${version}-${randomUUID()}`)
  mkdirSync(backup, { recursive: true, mode: 0o700 })
  const files: [string, string][] = [
    [join(profile, 'package.json'), 'profile/package.json'],
    [patch, 'profile/cordis.patch.yml'],
  ]
  for (const [source, relative] of files) {
    if (!existsSync(source)) continue
    const destination = join(backup, relative)
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
    copyFileSync(source, destination)
  }
  await writeFileAtomic(patch, `${JSON.stringify(patches, null, 2)}\n`, { mode: 0o600 })
  await writeFileAtomic(stateFile, `${JSON.stringify({ version, backup })}\n`, { mode: 0o600 })
  return true
}

/**
 * Remove stale indirect `@deepseek-ai/*` packages hoisted into `<profile>/node_modules`
 * by older optional plugins. Keeping those hoisted copies causes Node to shadow the
 * bundled runtime packages of the same name (for example `@deepseek-ai/dsh-tool-subagent`),
 * which then fail version compatibility and silently disable built-in settings pages.
 * Direct dependencies declared in `<profile>/package.json` are always preserved.
 * @param profile - Desktop-owned profile directory under the Harness home.
 * @param version - Current Desktop runtime release version.
 * @returns Package names pruned from `<profile>/node_modules/@deepseek-ai`.
 */
export function pruneHoistedRuntimeShadows(profile: string, version: string): string[] {
  const scopeDir = join(profile, 'node_modules', '@deepseek-ai')
  if (!existsSync(scopeDir)) return []
  const directDeps = new Set<string>()
  const manifestPath = join(profile, 'package.json')
  if (existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        dependencies?: Record<string, unknown>
        optionalDependencies?: Record<string, unknown>
      }
      for (const name of Object.keys(parsed.dependencies ?? {})) directDeps.add(name)
      for (const name of Object.keys(parsed.optionalDependencies ?? {})) directDeps.add(name)
    } catch {
      return []
    }
  }
  const pruned: string[] = []
  for (const entry of readdirSync(scopeDir, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const pkgName = `@deepseek-ai/${entry.name}`
    if (directDeps.has(pkgName)) continue
    const pkgDir = join(scopeDir, entry.name)
    const pkgManifest = join(pkgDir, 'package.json')
    if (!existsSync(pkgManifest)) continue
    try {
      const parsed = JSON.parse(readFileSync(pkgManifest, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version === version) continue
    } catch {
      // Unreadable hoisted manifest should not shadow the bundled runtime either.
    }
    rmSync(pkgDir, { recursive: true, force: true })
    pruned.push(pkgName)
  }
  return pruned
}
