/**
 * Runtime loader for the optional Rust N-API accelerator (`nq-native`).
 *
 * When the platform `.node` addon is built and loadable (including inside
 * Electron `.asar.unpacked`), callers get multi-threaded `ignore` + `nucleo`
 * workspace search and off-main-thread Zstd session frame indexing. When absent
 * on an unsupported platform or dev machine without Rust, every helper returns
 * `undefined` so callers seamlessly fall back to pure TypeScript.
 *
 * @module @deepseek-ai/dsh-nq-native
 */

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface NativeScanStats {
  readonly count: number
  readonly elapsedMs: number
}

export interface NativeSearchHit {
  readonly path: string
  readonly kind: 'file' | 'directory'
  readonly score: number
}

export interface NativeWorkspaceIndex {
  count(): number
  scan(): Promise<NativeScanStats>
  search(query: string, limit: number): NativeSearchHit[]
}

export interface NativeZstdFrameEntry {
  readonly byteOffset: number
  readonly byteLen: number
  readonly firstSeq: number
  readonly eventCount: number
  readonly appendMessageCount: number
  readonly turnStartCount: number
  readonly lastTurnStartSeq: number
}

export interface NativeZstdSessionScan {
  readonly headerJson: string
  readonly totalEvents: number
  readonly hasOpenTurn: boolean
  readonly frames: NativeZstdFrameEntry[]
}

interface NativeBinding {
  WorkspaceIndex: new (root: string, excludedDirs: string[], maxEntries: number) => NativeWorkspaceIndex
  scanZstdSessionFrames(filePath: string): Promise<NativeZstdSessionScan | null>
}

let cachedBinding: NativeBinding | null | undefined

function candidateAddonPaths(): string[] {
  const pkgRoot = dirname(dirname(fileURLToPath(import.meta.url)))
  const filename = `nq-native.${process.platform}-${process.arch}.node`
  const direct = join(pkgRoot, 'native', filename)
  const unpacked = direct.replace(/\.asar(?=[\\/])/u, '.asar.unpacked')
  return unpacked === direct ? [direct] : [unpacked, direct]
}

/** Attempt to load the prebuilt native `.node` addon once per process; fail-soft on absence. */
export function loadNqNative(): NativeBinding | undefined {
  if (cachedBinding !== undefined) return cachedBinding ?? undefined
  if (process.env.NQ_DISABLE_NATIVE === '1') {
    cachedBinding = null
    return undefined
  }
  const require = createRequire(import.meta.url)
  for (const addonPath of candidateAddonPaths()) {
    if (!existsSync(addonPath)) continue
    try {
      cachedBinding = require(addonPath) as NativeBinding
      return cachedBinding
    } catch {
      // Incompatible ABI or corrupt binary: fall through to pure TS fallback.
    }
  }
  cachedBinding = null
  return undefined
}

/** Whether the compiled Rust native addon is loaded in this process. */
export function isNqNativeAvailable(): boolean {
  return loadNqNative() !== undefined
}

/** Create a Rust-backed parallel workspace index when the native addon is available. */
export function createNativeWorkspaceIndex(
  root: string,
  excludedDirs: readonly string[],
  maxEntries: number,
): NativeWorkspaceIndex | undefined {
  const binding = loadNqNative()
  if (binding === undefined) return undefined
  return new binding.WorkspaceIndex(root, [...excludedDirs], maxEntries)
}

/** Scan a concatenated `.jsonl.zstd` session log off the main thread in Rust when available. */
export async function scanZstdSessionFramesNative(filePath: string): Promise<NativeZstdSessionScan | undefined> {
  const binding = loadNqNative()
  if (binding === undefined) return undefined
  const scanned = await binding.scanZstdSessionFrames(filePath)
  return scanned ?? undefined
}
