/**
 * Dependency health of one bundle, read from the runtime inventory the Host
 * projects into its rows: whether each declared component runs, failed to
 * start, or never loaded. The Host does not expose a manifest's
 * `dependencies`/`peerDependencies`, so the report covers the declared rows
 * only and the page says so beside it.
 */

import type { PackageRow, PackageView } from './manager-store.ts'

/** What one declared row's live entry reports: running, off, failed, absent, or still starting. */
export type RowHealth = 'running' | 'off' | 'failed' | 'missing' | 'starting'

/** One row and the health its live entry reports. */
export interface RowHealthReport {
  readonly row: PackageRow
  readonly health: RowHealth
}

/** A bundle's per-row health, the count of each state, and whether no row failed or went missing. */
export interface DependencyReport {
  readonly rows: readonly RowHealthReport[]
  readonly counts: Readonly<Record<RowHealth, number>>
  /** Whether no enabled row failed to start or lacks a live entry; an off bundle is trivially healthy. */
  readonly healthy: boolean
}

/**
 * The health one declared row reports from its live entry.
 * @param row - the row as the Host's bundle and inventory join it.
 * @returns off for a disabled row, missing without a live entry, failed for a failed fiber, running for an active
 *   one, and starting for every other live phase.
 */
export function rowHealth(row: PackageRow): RowHealth {
  if (!row.enabled) return 'off'
  if (row.entryId === undefined) return 'missing'
  if (row.phase === 'failed') return 'failed'
  if (row.phase === 'active') return 'running'
  return 'starting'
}

/**
 * The dependency report of one bundle over the rows it declares, in declaration order.
 * @param pkg - the bundle as the Host reports it.
 * @returns the per-row health, the state counts, and whether no row failed or went missing.
 */
export function dependencyHealth(pkg: PackageView): DependencyReport {
  const rows = pkg.rows.map((row): RowHealthReport => ({ row, health: rowHealth(row) }))
  const counts: Record<RowHealth, number> = { running: 0, off: 0, failed: 0, missing: 0, starting: 0 }
  for (const { health } of rows) counts[health] += 1
  return { rows, counts, healthy: counts.failed === 0 && counts.missing === 0 }
}

/**
 * The distinct component modules a bundle's rows name, in first-declaration order.
 * @param pkg - the bundle as the Host reports it.
 * @returns the unique module specifiers.
 */
export function capabilityModules(pkg: PackageView): readonly string[] {
  const modules: string[] = []
  for (const row of pkg.rows) {
    if (!modules.includes(row.moduleName)) modules.push(row.moduleName)
  }
  return modules
}
