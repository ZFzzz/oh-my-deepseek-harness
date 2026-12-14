/** Summarize the prepared dsh payload without rereading the inventoried files. */
import { lstat, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { DesktopRuntimeDescriptor } from '../src/runtime-tree.ts'

/**
 * Group uncompressed file bytes by installed package directory, including nested copies.
 * @param descriptor - Verified preparation inventory, which excludes its own descriptor file.
 * @returns Size totals and package rows ordered by descending bytes, then path.
 */
export function desktopRuntimeSizeReport(descriptor: DesktopRuntimeDescriptor) {
  const packages = new Map<string, { name: string; path: string; bytes: number; files: number }>()
  let bytes = 0
  let otherBytes = 0
  for (const file of descriptor.files) {
    bytes += file.bytes
    const parts = file.path.split('/')
    const modules = parts.lastIndexOf('node_modules')
    const end = modules + (parts[modules + 1]?.startsWith('@') ? 3 : 2)
    if (parts[0] !== 'node_modules' || end >= parts.length) {
      otherBytes += file.bytes
      continue
    }
    const path = parts.slice(0, end).join('/')
    const row = packages.get(path) ?? { name: parts.slice(modules + 1, end).join('/'), path, bytes: 0, files: 0 }
    row.bytes += file.bytes
    row.files++
    packages.set(path, row)
  }
  return {
    version: descriptor.release.version,
    platform: descriptor.platform,
    arch: descriptor.arch,
    bytes,
    files: descriptor.files.length,
    otherBytes,
    packages: [...packages.values()].sort((left, right) => right.bytes - left.bytes
      || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)),
  }
}

/**
 * Count logical file bytes in the assembled application without following links.
 * @param application - Application contents on macOS or unpacked application root on Windows.
 * @param resources - Platform-specific resources directory inside the application.
 * @returns Physical packaging areas and their total file bytes.
 */
export async function desktopApplicationSizeReport(application: string, resources: string) {
  const entries = await readdir(application, { recursive: true, withFileTypes: true })
  const areas = new Map<string, { area: string; bytes: number; files: number }>()
  const resourcesPath = relative(application, resources)
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const parts = relative(application, path).split(/[\\/]/u)
    let area = 'application and Electron'
    if (parts[0] === resourcesPath) {
      if (parts[1] === 'app.asar' || parts[1] === 'app.asar.unpacked') area = parts[1]
      else if (parts[1] === 'runtime') {
        const [group, , dependency] = parts.slice(2)
        area = group === 'primary-runtime' && parts[3] === 'dependencies' && dependency
          ? `runtime/${dependency}` : `runtime/${group ?? 'other'}`
      } else area = 'other resources'
    }
    const row = areas.get(area) ?? { area, bytes: 0, files: 0 }
    row.bytes += (await lstat(path)).size
    row.files++
    areas.set(area, row)
  }
  const rows = [...areas.values()].sort((left, right) => right.bytes - left.bytes || left.area.localeCompare(right.area))
  return { bytes: rows.reduce((total, row) => total + row.bytes, 0), areas: rows }
}
