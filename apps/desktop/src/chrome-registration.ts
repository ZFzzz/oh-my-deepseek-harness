/** Register the bundled Native Messaging host and sync the extension into a stable user directory for auto-updates. */
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const hostName = 'ai.nousquest.desktop'
const origin = 'chrome-extension://cjfldfdnnbiegdoecpknfjjeaclbcemh/'
const registryKey = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${hostName}`
const run = promisify(execFile)
const connectorStartupTimeoutMs = 20_000

interface SyncReceipt {
  readonly version?: string
  readonly digest: string
}

/** Stable user-owned directory where the unpacked extension is synced across desktop updates. */
export function managedExtensionDirectory(appData: string): string {
  return join(appData, 'nousquest-chrome', 'extension')
}

async function readManifestVersion(extensionDir: string): Promise<string | undefined> {
  try {
    const raw = JSON.parse(await readFile(join(extensionDir, 'manifest.json'), 'utf8')) as { version?: unknown }
    return typeof raw.version === 'string' && raw.version.trim().length > 0 ? raw.version.trim() : undefined
  } catch {
    return undefined
  }
}

async function hashDirectory(root: string): Promise<string> {
  const hash = createHash('sha256')
  const walk = async (relativeDir: string): Promise<void> => {
    const dir = relativeDir === '' ? root : join(root, relativeDir)
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const rel = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`
      if (entry.isDirectory()) {
        hash.update(`D:${rel}\n`)
        await walk(rel)
      } else if (entry.isFile()) {
        hash.update(`F:${rel}\n`)
        hash.update(await readFile(join(root, rel)))
        hash.update('\n')
      }
    }
  }
  await walk('')
  return hash.digest('hex')
}

/**
 * Sync the bundled unpacked Chrome extension into a fixed per-user directory so
 * Chrome keeps one stable path while desktop updates refresh its files automatically.
 */
export async function syncBundledExtension(
  appData: string,
  sourceExtension: string,
): Promise<{ readonly directory: string; readonly version: string | undefined; readonly updated: boolean }> {
  await access(join(sourceExtension, 'manifest.json'))
  const root = join(appData, 'nousquest-chrome')
  const target = managedExtensionDirectory(appData)
  const receiptPath = join(root, 'extension-sync.json')
  const [version, digest] = await Promise.all([
    readManifestVersion(sourceExtension),
    hashDirectory(sourceExtension),
  ])
  if (await exists(join(target, 'manifest.json')) && await exists(receiptPath)) {
    try {
      const prior = JSON.parse(await readFile(receiptPath, 'utf8')) as Partial<SyncReceipt>
      if (prior.digest === digest) {
        return { directory: target, version: prior.version ?? version, updated: false }
      }
    } catch {
      // Corrupt receipt: fall through to a fresh sync.
    }
  }
  await mkdir(root, { recursive: true, mode: 0o700 })
  const staging = join(root, `.extension-${randomUUID()}`)
  const backup = join(root, `.extension-backup-${randomUUID()}`)
  await cp(sourceExtension, staging, { recursive: true })
  try {
    const hadTarget = await exists(target)
    if (hadTarget) {
      try {
        await rename(target, backup)
        try {
          await rename(staging, target)
        } catch (error) {
          await rename(backup, target).catch(() => undefined)
          throw error
        }
        await rm(backup, { recursive: true, force: true }).catch(() => undefined)
      } catch {
        // Windows may hold open file handles inside the loaded extension directory;
        // overwrite in place as a safe fallback.
        await cp(staging, target, { recursive: true, force: true })
      }
    } else {
      await rename(staging, target)
    }
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
  const receipt: SyncReceipt = {
    ...(version === undefined ? {} : { version }),
    digest,
  }
  await writeFile(receiptPath, JSON.stringify(receipt), { mode: 0o600 })
  return { directory: target, version, updated: true }
}

/** Read the currently synced managed extension version if present. */
export async function readSyncedExtensionVersion(appData: string): Promise<string | undefined> {
  return readManifestVersion(managedExtensionDirectory(appData))
}

/**
 * Verify that the bundled executable can complete a native-messaging exchange, including the OS's first-launch checks.
 * @param host - absolute path of the host executable for the running platform.
 */
export function checkChromeConnector(host: string): Promise<void> {
  const message = Buffer.from(JSON.stringify({ op: 'connector-capabilities' }))
  const header = Buffer.alloc(4)
  header.writeUInt32LE(message.length)
  return new Promise((resolve, reject) => {
    const child = execFile(host, [origin], { encoding: 'buffer', windowsHide: true, timeout: connectorStartupTimeoutMs, maxBuffer: 8_192 }, (error, stdout) => {
      if (error !== null) {
        reject(new Error('Chrome connector executable could not complete its startup check', { cause: error }))
        return
      }
      try {
        if (stdout.length < 4 || stdout.readUInt32LE() !== stdout.length - 4
          || JSON.parse(stdout.toString('utf8', 4))?.ok !== true) throw new Error('Unexpected connector response')
        resolve()
      } catch (cause) {
        reject(new Error('Chrome connector did not answer its startup check', { cause }))
      }
    })
    child.stdin?.on('error', cause => reject(new Error('Chrome connector closed its startup input', { cause })))
    child.stdin?.end(Buffer.concat([header, message]))
  })
}

/**
 * Register Chrome against the host inside the installed app, sync the extension into the stable managed folder, and enable the bridge.
 * @param appData - Current user's application data directory.
 * @param connector - Packaged connector directory containing the host and extension.
 * @returns The stable extension directory to select in Chrome (auto-updated on future app upgrades).
 */
export async function registerChromeConnector(appData: string, connector: string): Promise<string> {
  const extension = await writeConnectorRegistration(appData, connector)
  const root = join(appData, 'nousquest-chrome')
  await writeFile(join(root, 'desktop-managed'), '', { mode: 0o600 })
  await writeFile(join(root, 'enabled'), '', { mode: 0o600 })
  return extension
}

/**
 * Refresh registration and sync the bundled extension for a previously enabled desktop connector.
 * @param appData - the current user's application data directory.
 * @param connector - the running app's bundled connector directory.
 * @returns the synced extension version if synced or already present.
 */
export async function repairChromeConnector(appData: string, connector: string): Promise<string | undefined> {
  const root = join(appData, 'nousquest-chrome')
  const sourceExtension = join(connector, 'extension')
  const hasEnabled = await exists(join(root, 'enabled'))
  const hasManagedDir = await exists(join(managedExtensionDirectory(appData), 'manifest.json'))
  if (hasEnabled && (await exists(join(root, 'desktop-managed')) || await usesBundledHost(appData))) {
    await registerChromeConnector(appData, connector)
    return readSyncedExtensionVersion(appData)
  }
  if (hasManagedDir && await exists(join(sourceExtension, 'manifest.json'))) {
    const synced = await syncBundledExtension(appData, sourceExtension)
    return synced.version
  }
  return undefined
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

function manifestDirectory(appData: string): string {
  return process.platform === 'win32' ? join(appData, 'nousquest-chrome') : join(appData, 'Google', 'Chrome', 'NativeMessagingHosts')
}

async function usesBundledHost(appData: string): Promise<boolean> {
  const manifest = join(manifestDirectory(appData), hostName + '.json')
  if (!await exists(manifest)) return false
  const data: unknown = JSON.parse(await readFile(manifest, 'utf8'))
  if (typeof data !== 'object' || data === null || !('path' in data) || typeof data.path !== 'string' || !isAbsolute(data.path)) return false
  const directory = dirname(data.path)
  return basename(directory) === 'chrome-connector' && basename(dirname(directory)) === 'runtime'
    && basename(data.path) === (process.platform === 'win32' ? 'nousquest-chrome-host.exe' : 'nousquest-chrome-host')
}

async function writeConnectorRegistration(appData: string, connector: string): Promise<string> {
  const windows = process.platform === 'win32'
  if (!windows && process.platform !== 'darwin') throw new Error('Unsupported Chrome connector platform')
  const root = join(appData, 'nousquest-chrome')
  const host = join(connector, windows ? 'nousquest-chrome-host.exe' : 'nousquest-chrome-host')
  const sourceExtension = join(connector, 'extension')
  const directory = manifestDirectory(appData)
  const manifest = join(directory, `${hostName}.json`)
  await access(host, windows ? constants.F_OK : constants.X_OK)
  await access(join(sourceExtension, 'manifest.json'))
  await checkChromeConnector(host)
  const synced = await syncBundledExtension(appData, sourceExtension)
  await mkdir(root, { recursive: true, mode: 0o700 })
  await mkdir(directory, { recursive: true })
  const temporary = join(dirname(manifest), `.${hostName}.${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify({
      name: hostName,
      description: 'nousquest Chrome connector',
      path: host,
      type: 'stdio',
      allowed_origins: [origin],
    }), { flag: 'wx', mode: 0o600 })
    await rename(temporary, manifest)
  } finally {
    await rm(temporary, { force: true })
  }
  if (windows) {
    const systemRoot = process.env.SystemRoot
    if (!systemRoot) throw new Error('Windows SystemRoot is missing')
    for (const view of ['/reg:32', '/reg:64']) {
      await run(join(systemRoot, 'System32', 'reg.exe'), ['add', registryKey, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f', view], {
        windowsHide: true, timeout: 10_000,
      })
    }
  }
  return synced.directory
}
