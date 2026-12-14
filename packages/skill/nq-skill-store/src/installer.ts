/**
 * Managed skill-root installer: bounded unzip, zip-slip containment, staged
 * writes, and a manifest that scopes every later list/uninstall to skills the
 * store itself installed.
 * @module @deepseek-ai/dsh-nq-skill-store/installer
 */

import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { unzipSync } from 'fflate'
import type { ArchiveEntry } from './vetting.ts'
import type { InstalledSkill } from './types.ts'

/** Typed installer failure. */
export class InstallError extends Error {
  /** Stable failure code. */
  readonly code: 'too-large' | 'invalid-archive' | 'io-error' | 'conflict'

  /**
   * @param code - stable failure code.
   * @param message - human-readable detail.
   */
  constructor(code: 'too-large' | 'invalid-archive' | 'io-error' | 'conflict', message: string) {
    super(message)
    this.name = 'InstallError'
    this.code = code
  }
}

/** Decompression limits enforced before any byte reaches disk. */
export interface UnzipLimits {
  /** Maximum entry count. */
  readonly maxFiles: number
  /** Maximum uncompressed bytes per entry. */
  readonly maxFileBytes: number
  /** Maximum total uncompressed bytes. */
  readonly maxTotalBytes: number
}

/** On-disk manifest shape under `<dshHome>/skill-store/installed.json`. */
interface StoreManifest {
  readonly version: 1
  readonly skills: Record<string, InstalledSkill>
}

/**
 * Decompress a zip archive under strict limits and normalize its root.
 * Archives that wrap everything in one top-level directory are unwrapped so
 * SKILL.md lands at the entry root.
 * @param bytes - compressed archive.
 * @param limits - entry count and size caps.
 * @returns normalized entries ready for vetting.
 */
export function unzipArchive(bytes: Uint8Array, limits: UnzipLimits): ArchiveEntry[] {
  let raw: Record<string, Uint8Array>
  let rejection: InstallError | undefined
  let declaredFiles = 0
  let declaredTotal = 0
  try {
    raw = unzipSync(bytes, {
      filter(file) {
        if (file.name.endsWith('/')) return false
        declaredFiles += 1
        if (declaredFiles > limits.maxFiles) {
          rejection ??= new InstallError('too-large', `Archive exceeds the ${String(limits.maxFiles)} file cap`)
          return false
        }
        if (file.originalSize > limits.maxFileBytes) {
          rejection ??= new InstallError('too-large', `Archive file ${file.name} declares ${String(file.originalSize)} bytes, above the ${String(limits.maxFileBytes)} byte per-file cap`)
          return false
        }
        declaredTotal += file.originalSize
        if (declaredTotal > limits.maxTotalBytes) {
          rejection ??= new InstallError('too-large', `Archive declares more than the ${String(limits.maxTotalBytes)} byte total cap`)
          return false
        }
        return true
      },
    })
  } catch (error: unknown) {
    throw new InstallError('invalid-archive', `Archive is not a readable zip: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (rejection !== undefined) throw rejection
  const paths = Object.keys(raw).filter(path => !path.endsWith('/'))
  if (paths.length === 0) throw new InstallError('invalid-archive', 'Archive contains no files')
  if (paths.length > limits.maxFiles) {
    throw new InstallError('too-large', `Archive has ${String(paths.length)} files, above the ${String(limits.maxFiles)} file cap`)
  }
  let total = 0
  const entries: ArchiveEntry[] = []
  for (const path of paths) {
    const data = raw[path]
    if (data === undefined) continue
    if (data.length > limits.maxFileBytes) {
      throw new InstallError('too-large', `Archive file ${path} is ${String(data.length)} bytes, above the ${String(limits.maxFileBytes)} byte per-file cap`)
    }
    total += data.length
    if (total > limits.maxTotalBytes) {
      throw new InstallError('too-large', `Archive expands past the ${String(limits.maxTotalBytes)} byte total cap`)
    }
    entries.push({ path, data })
  }
  const tops = new Set(entries.map(entry => entry.path.split('/')[0]))
  if (tops.size === 1 && entries.every(entry => entry.path.includes('/'))) {
    const prefix = `${[...tops][0] ?? ''}/`
    return entries.map(entry => ({ path: entry.path.slice(prefix.length), data: entry.data }))
  }
  return entries
}

/** SHA-256 hex digest of one entry list, binding a report to exact content. */
export function contentDigest(entries: readonly ArchiveEntry[]): string {
  const hash = createHash('sha256')
  for (const entry of [...entries].sort((a, b) => a.path < b.path ? -1 : 1)) {
    hash.update(entry.path)
    hash.update('\0')
    hash.update(entry.data)
  }
  return hash.digest('hex')
}

/** Managed installer over one skill root and one manifest path. */
export class SkillInstaller {
  private readonly root: string
  private readonly manifestPath: string
  private opTail: Promise<void> = Promise.resolve()

  /**
   * @param root - managed skill root, e.g. `<dshHome>/skills`.
   * @param manifestPath - store manifest path, e.g. `<dshHome>/skill-store/installed.json`.
   */
  constructor(root: string, manifestPath: string) {
    this.root = resolve(root)
    this.manifestPath = resolve(manifestPath)
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opTail.then(fn, fn)
    this.opTail = next.then(() => undefined, () => undefined)
    return next
  }

  /** Managed skill root for provenance. */
  get installRoot(): string {
    return this.root
  }

  private async readManifest(): Promise<StoreManifest> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.manifestPath, 'utf8'))
      if (typeof parsed === 'object' && parsed !== null && (parsed as { version?: unknown }).version === 1) {
        const skills = (parsed as { skills?: unknown }).skills
        if (typeof skills === 'object' && skills !== null) return { version: 1, skills: skills as Record<string, InstalledSkill> }
      }
    } catch {
      // A missing or unreadable manifest means the store manages nothing yet.
    }
    return { version: 1, skills: {} }
  }

  private async writeManifest(manifest: StoreManifest): Promise<void> {
    await mkdir(dirname(this.manifestPath), { recursive: true })
    const temporary = `${this.manifestPath}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    await rename(temporary, this.manifestPath)
  }

  /**
   * Write vetted entries into `<root>/<slug>` through a staging directory.
   * @param slug - validated skill directory name.
   * @param entries - normalized archive entries.
   * @param record - manifest record stamped after the write succeeds.
   * @returns the installed record.
   */
  install(slug: string, entries: readonly ArchiveEntry[], record: InstalledSkill): Promise<InstalledSkill> {
    return this.serialize(async () => {
      const target = join(this.root, slug)
      if (!target.startsWith(this.root + sep)) throw new InstallError('invalid-archive', `Slug ${slug} escapes the managed root`)
      const manifest = await this.readManifest()
      if (manifest.skills[slug] === undefined) {
        const existing = await lstat(target).catch(() => undefined)
        if (existing !== undefined) {
          throw new InstallError('conflict', `Refusing to overwrite unmanaged skill directory "${slug}"`)
        }
      }
      const staging = join(this.root, `.staging-${slug}-${randomUUID()}`)
      try {
        for (const entry of entries) {
          const destination = resolve(staging, entry.path)
          if (!destination.startsWith(staging + sep)) {
            throw new InstallError('invalid-archive', `Archive path ${entry.path} escapes the install directory`)
          }
          await mkdir(dirname(destination), { recursive: true })
          await writeFile(destination, entry.data)
        }
        await mkdir(this.root, { recursive: true })
        await rm(target, { recursive: true, force: true })
        await rename(staging, target)
      } catch (error: unknown) {
        await rm(staging, { recursive: true, force: true }).catch(() => undefined)
        if (error instanceof InstallError) throw error
        throw new InstallError('io-error', `Skill write failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      manifest.skills[slug] = record
      await this.writeManifest(manifest)
      return record
    })
  }

  /**
   * List store-managed skills whose directories still exist.
   * @returns installed records, newest first.
   */
  async list(): Promise<InstalledSkill[]> {
    const manifest = await this.readManifest()
    const present: InstalledSkill[] = []
    for (const record of Object.values(manifest.skills)) {
      try {
        const stats = await readdir(join(this.root, record.slug))
        if (stats.length > 0) present.push(record)
      } catch {
        // A manually removed directory drops out of the listing.
      }
    }
    return present.sort((a, b) => b.installedAt - a.installedAt)
  }

  /**
   * Remove one store-managed skill and its manifest record.
   * @param slug - registry slug recorded in the manifest.
   * @returns whether a managed skill was removed.
   */
  uninstall(slug: string): Promise<boolean> {
    return this.serialize(async () => {
      const manifest = await this.readManifest()
      const record = manifest.skills[slug]
      if (record === undefined) return false
      await rm(join(this.root, slug), { recursive: true, force: true })
      Reflect.deleteProperty(manifest.skills, slug)
      await this.writeManifest(manifest)
      return true
    })
  }
}
