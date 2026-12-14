/**
 * Filesystem mechanics for layered backup, inspected restore with move-aside
 * rollback, and layered clear. Every path is derived from the configured
 * harness home; archive members are validated against the known layer roots
 * before anything touches the live home.
 * @module @deepseek-ai/dsh-data-safety/backup
 */

import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, posix, sep } from 'node:path'
import { gunzip, gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { z } from 'zod'
import { createTar, readTar, TarFormatError, type TarEntry } from './tar.ts'
import type { BackupLayer, BackupManifest, BackupWarning, ClearLayer } from './types.ts'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

/** Home-relative roots owned by each backup layer, aligned with the user guide. */
export const LAYER_ROOTS: Record<BackupLayer, readonly string[]> = {
  sessions: ['sessions'],
  memory: ['storages/nq_memory'],
  ledger: ['storages/schedule.json', 'storages/cost-meter'],
  profiles: ['profiles'],
  skills: ['skills', 'skill-store'],
}

/** Home-relative roots removed by each clear layer; cache is regenerable logs only. */
export const CLEAR_ROOTS: Record<ClearLayer, readonly string[]> = {
  sessions: ['sessions'],
  memory: [],
  cache: ['logs'],
}

/** Manifest schema enforced at the archive boundary. */
export const backupManifestSchema = z.object({
  format: z.literal('nq-data-safety-backup'),
  version: z.literal(1),
  createdAt: z.number().int().nonnegative(),
  layers: z.array(z.union([
    z.literal('sessions'), z.literal('memory'), z.literal('ledger'), z.literal('profiles'), z.literal('skills'),
  ])).min(1),
  files: z.array(z.object({
    path: z.string().min(1),
    bytes: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  })),
  skipped: z.array(z.string()),
})

/** One regular file collected under a layer root. */
export interface CollectedFile {
  /** Home-relative POSIX path. */
  readonly path: string
  /** File content. */
  readonly bytes: Uint8Array
}

/** A restore that failed after touching the home; reports rollback state. */
export class RestoreFailure extends Error {
  /**
   * @param message - human-readable failure reason.
   * @param rolledBack - whether every completed move was reversed.
   */
  constructor(message: string, readonly rolledBack: boolean) {
    super(message)
    this.name = 'RestoreFailure'
  }
}

/** Lowercase hex SHA-256 of one buffer. */
function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Convert a home-relative POSIX path to a platform path under home. */
function under(home: string, relative: string): string {
  return join(home, ...relative.split('/'))
}

/** The longest known layer root containing one home-relative path, if any. */
export function rootOf(path: string): string | undefined {
  let best: string | undefined
  for (const roots of Object.values(LAYER_ROOTS)) {
    for (const root of roots) {
      if ((path === root || path.startsWith(`${root}/`)) && (best === undefined || root.length > best.length)) {
        best = root
      }
    }
  }
  return best
}

/**
 * Walk one root collecting regular files; symlinks and unreadable entries are
 * skipped and reported instead of followed.
 * @param home - absolute harness home.
 * @param root - home-relative POSIX root to walk.
 * @param skipped - accumulator for skipped home-relative paths.
 * @returns collected files sorted by path for reproducible archives.
 */
export async function collectRoot(home: string, root: string, skipped: string[]): Promise<CollectedFile[]> {
  const files: CollectedFile[] = []
  const walk = async (relative: string): Promise<void> => {
    const absolute = under(home, relative)
    let info
    try {
      // lstat never follows links, so a symlink is skipped instead of walked.
      info = await lstat(absolute)
    } catch {
      return
    }
    if (info.isSymbolicLink()) {
      skipped.push(relative)
      return
    }
    if (info.isFile()) {
      try {
        files.push({ path: relative, bytes: new Uint8Array(await readFile(absolute)) })
      } catch {
        skipped.push(relative)
      }
      return
    }
    if (!info.isDirectory()) return
    let names: string[]
    try {
      names = (await readdir(absolute)).sort()
    } catch {
      skipped.push(relative)
      return
    }
    for (const name of names) await walk(`${relative}/${name}`)
  }
  await walk(root)
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
}

/** Options for {@link createBackupArchive}. */
export interface CreateBackupOptions {
  /** Absolute harness home being archived. */
  readonly home: string
  /** Absolute staging directory receiving the archive. */
  readonly stagingDir: string
  /** Layers to archive. */
  readonly layers: readonly BackupLayer[]
  /** Whether live sessions exist; adds a warning without blocking. */
  readonly liveSessions: boolean
  /** Clock override for deterministic tests. */
  readonly now?: number
}

/**
 * Collect the selected layers and write one validated `.tar.gz` into staging.
 * @param options - home, staging directory, layers, and live-session flag.
 * @returns the archive summary and its manifest, or undefined when no files exist.
 * @throws when staging cannot be written.
 */
export async function createBackupArchive(options: CreateBackupOptions): Promise<{
  archive: {
    archiveId: string
    filename: string
    bytes: number
    sha256: string
    createdAt: number
    layers: readonly BackupLayer[]
    fileCount: number
    warnings: readonly BackupWarning[]
  }
  manifest: BackupManifest
} | undefined> {
  const now = options.now ?? Date.now()
  const skipped: string[] = []
  const collected: CollectedFile[] = []
  for (const layer of options.layers) {
    for (const root of LAYER_ROOTS[layer]) {
      collected.push(...await collectRoot(options.home, root, skipped))
    }
  }
  if (collected.length === 0) return undefined
  const manifest: BackupManifest = {
    format: 'nq-data-safety-backup',
    version: 1,
    createdAt: now,
    layers: [...options.layers],
    files: collected.map(file => ({ path: file.path, bytes: file.bytes.length, sha256: sha256(file.bytes) })),
    skipped,
  }
  const entries: TarEntry[] = [
    { path: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) },
    ...collected.map(file => ({ path: file.path, bytes: file.bytes })),
  ]
  const compressed = new Uint8Array(await gzipAsync(createTar(entries)))
  const archiveId = `backup-${String(now)}-${randomBytes(4).toString('hex')}`
  const filename = `nous-quest-backup-${new Date(now).toISOString().replace(/[:.]/gu, '-')}.tar.gz`
  await mkdir(options.stagingDir, { recursive: true })
  await writeFile(join(options.stagingDir, `${archiveId}.tar.gz`), compressed)
  return {
    archive: {
      archiveId,
      filename,
      bytes: compressed.length,
      sha256: sha256(compressed),
      createdAt: now,
      layers: manifest.layers,
      fileCount: collected.length,
      warnings: options.liveSessions ? ['live-sessions'] : [],
    },
    manifest,
  }
}

/**
 * Decompress and fully validate one uploaded archive: manifest schema, safe
 * layer-rooted paths, duplicate rejection, and per-file size/hash verification.
 * @param bytes - complete uploaded `.tar.gz` content.
 * @returns the validated manifest and its members.
 * @throws TarFormatError or zod validation error when anything is inconsistent.
 */
export async function inspectBackupArchive(bytes: Uint8Array): Promise<{ manifest: BackupManifest; files: CollectedFile[] }> {
  let tar: Uint8Array
  try {
    tar = new Uint8Array(await gunzipAsync(bytes))
  } catch (error) {
    throw new TarFormatError(`not a gzip archive: ${String(error)}`)
  }
  const members = readTar(tar)
  const manifestMember = members.find(member => member.path === 'manifest.json' && !member.directory)
  if (manifestMember === undefined) throw new TarFormatError('archive has no manifest.json')
  const manifest = backupManifestSchema.parse(JSON.parse(new TextDecoder().decode(manifestMember.bytes)))
  const seen = new Set<string>()
  const files: CollectedFile[] = []
  for (const member of members) {
    if (member.path === 'manifest.json' || member.directory) continue
    if (seen.has(member.path)) throw new TarFormatError(`duplicate archive member: ${member.path}`)
    seen.add(member.path)
    if (rootOf(member.path) === undefined) throw new TarFormatError(`archive member outside known layers: ${member.path}`)
    const declared = manifest.files.find(file => file.path === member.path)
    if (declared === undefined) throw new TarFormatError(`archive member missing from manifest: ${member.path}`)
    if (declared.bytes !== member.bytes.length) throw new TarFormatError(`size mismatch for ${member.path}`)
    if (declared.sha256 !== sha256(member.bytes)) throw new TarFormatError(`hash mismatch for ${member.path}`)
    files.push({ path: member.path, bytes: member.bytes })
  }
  if (files.length !== manifest.files.length) throw new TarFormatError('manifest lists files absent from the archive')
  return { manifest, files }
}

/**
 * Extract one validated archive into a fresh staging directory.
 * @param bytes - complete uploaded `.tar.gz` content, re-inspected here.
 * @param stagingDir - absolute staging root.
 * @param now - clock override for deterministic tests.
 * @returns the extraction directory and validated manifest.
 * @throws when the archive is invalid or extraction fails.
 */
export async function extractBackup(
  bytes: Uint8Array, stagingDir: string, now = Date.now(),
): Promise<{ extractDir: string; manifest: BackupManifest }> {
  const { manifest, files } = await inspectBackupArchive(bytes)
  const extractDir = join(stagingDir, `restore-${String(now)}-${randomBytes(4).toString('hex')}`)
  await mkdir(extractDir, { recursive: true })
  for (const file of files) {
    const target = under(extractDir, file.path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, file.bytes)
  }
  return { extractDir, manifest }
}

/**
 * Move each restored root into the live home, keeping move-aside copies.
 * Completed moves are reversed on any failure; kept copies are reported on
 * success so the user can roll back manually.
 * @param options - live home, extraction directory, manifest, and display home.
 * @returns restored layers and display paths of kept move-aside copies.
 * @throws RestoreFailure with rollback state when any move fails.
 */
export async function applyRestore(options: {
  home: string
  homeDisplay: string
  extractDir: string
  manifest: BackupManifest
  now?: number
}): Promise<{ restoredLayers: BackupLayer[]; keptBackups: string[] }> {
  const now = options.now ?? Date.now()
  const roots = [...new Set(options.manifest.files.map(file => rootOf(file.path))
    .filter((root): root is string => root !== undefined))].sort()
  const completed: { root: string; aside: string }[] = []
  const keptBackups: string[] = []
  try {
    for (const root of roots) {
      const live = under(options.home, root)
      const staged = under(options.extractDir, root)
      const asideRelative = `${root}.pre-restore-${String(now)}-${randomBytes(3).toString('hex')}`
      const aside = under(options.home, asideRelative)
      let exists = true
      try {
        await stat(live)
      } catch {
        exists = false
      }
      if (exists) {
        await mkdir(dirname(aside), { recursive: true })
        await rename(live, aside)
        completed.push({ root, aside })
        keptBackups.push(`${options.homeDisplay}/${asideRelative.split(sep).join('/')}`)
      }
      await mkdir(dirname(live), { recursive: true })
      await rename(staged, live)
    }
  } catch (error) {
    let rolledBack = true
    for (const move of [...completed].reverse()) {
      try {
        await rm(under(options.home, move.root), { recursive: true, force: true })
        await rename(move.aside, under(options.home, move.root))
      } catch {
        rolledBack = false
      }
    }
    throw new RestoreFailure(`restore failed: ${String(error)}`, rolledBack)
  }
  const restoredLayers = options.manifest.layers.filter(layer =>
    LAYER_ROOTS[layer].some(root => roots.includes(root)))
  return { restoredLayers, keptBackups }
}

/**
 * Remove every entry inside one directory, keeping the directory itself.
 * @param dir - absolute directory whose contents are removed.
 * @returns the number of top-level entries removed; zero when absent.
 */
export async function clearDirectoryContents(dir: string): Promise<number> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return 0
  }
  for (const name of names) await rm(join(dir, name), { recursive: true, force: true })
  return names.length
}

/**
 * Count regular files and bytes under one layer's roots for the status panel.
 * @param home - absolute harness home.
 * @param layer - layer to measure.
 * @returns presence, file count, and total bytes.
 */
export async function measureLayer(home: string, layer: BackupLayer): Promise<{ present: boolean; files: number; bytes: number }> {
  let present = false
  let files = 0
  let bytes = 0
  for (const root of LAYER_ROOTS[layer]) {
    const skipped: string[] = []
    const collected = await collectRoot(home, root, skipped)
    if (collected.length > 0 || skipped.length > 0) present = true
    try {
      await stat(under(home, root))
      present = true
    } catch {
      // absence keeps the current presence flag
    }
    files += collected.length
    for (const file of collected) bytes += file.bytes.length
  }
  return { present, files, bytes }
}

/** Join staging-relative ids safely; ids are validated before reaching here. */
export function stagingPath(stagingDir: string, id: string): string {
  return posix.join(stagingDir, `${id}.tar.gz`)
}
