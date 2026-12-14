/**
 * Catalog filtering for the Plugins list: the category a bundle belongs to and
 * the word match a search query applies to its names and display text. Matching
 * is substring-based per whitespace-separated word, so Chinese text matches
 * without segmentation.
 */

import type { OfficialItem } from './config-ledger.ts'
import type { PackageView } from './manager-store.ts'
import { packageText, rowText, shortName } from './presentation.ts'
import type { PluginManagerFace } from './manager-store.ts'

/** The category chips the list offers: every group, or one of the three groups on their own. */
export type CatalogCategory = 'all' | 'basic' | 'official' | 'community'

/**
 * The group a bundle's card belongs to: the official catalog's bundles, or the community packages beside them.
 * @param pkg - the bundle as the Host reports it.
 * @returns the bundle's category.
 */
export function packageCategory(pkg: PackageView): 'official' | 'community' {
  return pkg.official ? 'official' : 'community'
}

/**
 * Whether every word of a query occurs in at least one of the texts, compared case-insensitively.
 * @param query - the raw search text; an empty or whitespace-only query matches everything.
 * @param texts - the searchable texts; undefined entries are skipped.
 * @returns whether the texts match the query.
 */
export function catalogMatches(query: string, texts: readonly (string | undefined)[]): boolean {
  const words = query.trim().toLowerCase().split(/\s+/u).filter(word => word !== '')
  if (words.length === 0) return true
  const lowered = texts.filter((text): text is string => text !== undefined).map(text => text.toLowerCase())
  return words.every(word => lowered.some(text => text.includes(word)))
}

/**
 * Whether a bundle matches the search query across its package name, short name, localized title and description,
 * manifest description, and every row's id, module, and localized text.
 * @param pkg - the bundle as the Host reports it.
 * @param query - the raw search text.
 * @param resolveText - render-time resolution of local package text.
 * @returns whether the bundle matches.
 */
export function packageMatchesQuery(pkg: PackageView, query: string, resolveText: PluginManagerFace['resolveText']): boolean {
  const { title, description } = packageText(pkg, resolveText)
  const texts: (string | undefined)[] = [pkg.name, shortName(pkg.name), title, description, pkg.description]
  for (const row of pkg.rows) {
    const rowDisplay = rowText(row, resolveText)
    texts.push(row.rowId, row.moduleName, rowDisplay.title, rowDisplay.description)
  }
  return catalogMatches(query, texts)
}

/**
 * Whether an official configuration entry matches the search query across its label and registration id.
 * @param item - the registered official plugin.
 * @param query - the raw search text.
 * @returns whether the entry matches.
 */
export function itemMatchesQuery(item: OfficialItem, query: string): boolean {
  return catalogMatches(query, [item.label, item.id])
}

/**
 * Whether the list is narrowed by a search query or a category other than `all`.
 * @param query - the raw search text.
 * @param category - the selected category chip.
 * @returns whether any filter is active.
 */
export function catalogFiltering(query: string, category: CatalogCategory): boolean {
  return query.trim() !== '' || category !== 'all'
}
