/**
 * Host data-safety capability: layered backup of the harness home, inspected
 * restore with move-aside rollback, independently confirmed layered clear,
 * a durable privacy toggle that withholds telemetry fail-closed, and a
 * read-only credential-storage report. All browser access goes through the
 * owner-only `nqDataSafety` Remote and exact Fetch routes.
 * @module @deepseek-ai/dsh-data-safety
 */

import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-session-telemetry'
import { dshHomeDisplay, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  applyRestore, CLEAR_ROOTS, clearDirectoryContents, createBackupArchive, extractBackup,
  inspectBackupArchive, measureLayer, RestoreFailure, rootOf,
} from './backup.ts'
import { dataSafetyDomainSpec, type StoredPrivacyState } from './storage.ts'
import {
  BACKUP_LAYERS, CLEAR_LAYERS,
  type BackupRequest, type BackupResult, type ClearImpact, type ClearLayer,
  type ConfirmationToken, type CredentialsReport, type DataSafetyStatus, type ExecuteClearRequest,
  type ExecuteClearResult, type ExecuteRestoreRequest, type ExecuteRestoreResult, type InspectUploadResult,
  type PrepareClearRequest, type PrepareClearResult, type PrepareRestoreRequest, type PrepareRestoreResult,
  type PrivacyState, type RestoreUploadSummary, type SetPrivacyRequest, type SetPrivacyResult, type StatusResult,
} from './types.ts'

export type * from './types.ts'
export { dataSafetyDomainSpec, privacyStateSchema } from './storage.ts'
export { LAYER_ROOTS, CLEAR_ROOTS } from './backup.ts'

/** Validated plugin configuration. */
export interface Config {
  /** Harness home override; defaults to `$DSH_HOME` or `~/.dsh`. */
  home?: string
  /** Memory partition whose records the memory clear removes. */
  defaultOwner?: string
  /** Lifetime of one confirmation token. */
  tokenTtlMs?: number
  /** Maximum accepted restore-upload bytes. */
  maxUploadBytes?: number
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  home: z.string(),
  defaultOwner: z.string().default('local'),
  tokenTtlMs: z.number().step(1).min(10_000).max(3_600_000).default(300_000),
  maxUploadBytes: z.number().step(1).min(1_048_576).max(1_073_741_824).default(268_435_456),
}).default({})

/** Absolute registration path of the archive download route. */
export const DATA_SAFETY_DOWNLOAD_PATH = '/api/data-safety.download'

/** Browser-relative form of {@link DATA_SAFETY_DOWNLOAD_PATH}. */
export const DATA_SAFETY_DOWNLOAD_ROUTE = DATA_SAFETY_DOWNLOAD_PATH.slice(1)

/** Absolute registration path of the restore upload route. */
export const DATA_SAFETY_UPLOAD_PATH = '/api/data-safety.upload'

/** Browser-relative form of {@link DATA_SAFETY_UPLOAD_PATH}. */
export const DATA_SAFETY_UPLOAD_ROUTE = DATA_SAFETY_UPLOAD_PATH.slice(1)

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Data-safety capability; lifecycle-owned by this plugin. */
    nqDataSafety: NqDataSafetyController
  }
}

/** Structural view of the Host session store; no core import is required. */
interface LiveSessionStore {
  list(): readonly unknown[]
  flush(session: unknown): Promise<boolean>
}

/** Structural view of the nq-memory capability used by the memory clear. */
interface MemoryController {
  search(input: { ownerId: string; includeArchived?: boolean; limit?: number }): Promise<readonly { record: { id: string } }[]>
  forget(ownerId: string, id: string): Promise<boolean>
}

/** One issued confirmation token awaiting its single execute call. */
interface TokenRecord {
  kind: ConfirmationToken['kind']
  target: string
  expiresAt: number
}

/** One inspected upload staged for a confirmed restore. */
interface UploadRecord {
  summary: RestoreUploadSummary
  stagedPath: string
}

/** Host capability consumed by the Remote face and the exact Fetch routes. */
export interface NqDataSafetyController {
  /**
   * Read the whole-panel status snapshot.
   * @returns layer sizes, privacy state, credential report, staging counts.
   */
  status(): Promise<DataSafetyStatus>
  /**
   * Archive the selected layers into staging.
   * @param request - optional layer selection.
   * @returns the archive summary or a typed rejection.
   */
  backup(request: BackupRequest): Promise<BackupResult>
  /**
   * Stage and inspect one uploaded archive without touching the live home.
   * @param bytes - complete uploaded archive content.
   * @returns the upload summary or a typed rejection.
   */
  stageUpload(bytes: Uint8Array): Promise<InspectUploadResult>
  /**
   * Issue a one-time restore token after the live-session guard passes.
   * @param request - upload id to authorize.
   * @returns token plus overwrite summary, or a typed rejection.
   */
  prepareRestore(request: PrepareRestoreRequest): Promise<PrepareRestoreResult>
  /**
   * Execute one confirmed restore with move-aside rollback.
   * @param request - upload id and its one-time token.
   * @returns restored layers and kept copies, or a typed rejection.
   */
  executeRestore(request: ExecuteRestoreRequest): Promise<ExecuteRestoreResult>
  /**
   * Issue a one-time clear token after the layer guards pass.
   * @param request - layer to authorize.
   * @returns token plus impact, or a typed rejection.
   */
  prepareClear(request: PrepareClearRequest): Promise<PrepareClearResult>
  /**
   * Execute one confirmed clear; success is irreversible.
   * @param request - layer and its one-time token.
   * @returns removed count, or a typed rejection.
   */
  executeClear(request: ExecuteClearRequest): Promise<ExecuteClearResult>
  /**
   * Persist the privacy toggle.
   * @param request - target state.
   * @returns the stored privacy state, or a typed rejection.
   */
  setPrivacy(request: SetPrivacyRequest): Promise<SetPrivacyResult>
  /**
   * Whether privacy mode currently withholds telemetry.
   * @returns the durable toggle without async storage access.
   */
  privacyEnabled(): boolean
  /**
   * Resolve one staged archive for the download route.
   * @param archiveId - id from a prior backup result.
   * @returns absolute path and filename, or undefined for unknown ids.
   */
  archiveFile(archiveId: string): { path: string; filename: string } | undefined
}

/** Identifier grammar accepted for staging ids; blocks traversal outright. */
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/u

/** Capability implementation; storage access waits for the domain-open effect. */
class DataSafetyCapability implements NqDataSafetyController {
  private domain?: Domain<typeof dataSafetyDomainSpec>
  private readonly ready: Promise<void>
  private readonly home: string
  private readonly homeDisplay: string
  private readonly stagingDir: string
  private readonly tokens = new Map<string, TokenRecord>()
  private readonly uploads = new Map<string, UploadRecord>()
  private readonly archives = new Map<string, { path: string; filename: string }>()

  /**
   * @param ctx - Host context carrying the storage-domain facility.
   * @param config - resolved deployment policy.
   */
  constructor(private readonly context: Context, private readonly config: Required<Config>) {
    this.home = resolveDshHome(config.home)
    this.homeDisplay = dshHomeDisplay(this.home)
    this.stagingDir = join(this.home, 'data-safety-staging')
    this.ready = context.storageDomain.open(dataSafetyDomainSpec).then((domain) => {
      this.domain = domain
      context.effect(() => () => void domain.close(), 'data-safety: domain lifecycle')
    })
  }

  /** Resolve after the storage domain is open or reject with its open failure. */
  waitReady(): Promise<void> {
    return this.ready
  }

  private global(): StoredPrivacyState {
    if (this.domain === undefined) throw new Error('data-safety: domain is not open')
    return this.domain.global.get()
  }

  privacyEnabled(): boolean {
    return this.domain !== undefined && this.global().privacyEnabled
  }

  private privacyState(): PrivacyState {
    const stored = this.global()
    return { enabled: stored.privacyEnabled, updatedAt: stored.updatedAt, memoryWriteSuppression: 'unsupported' }
  }

  private sessions(): LiveSessionStore | undefined {
    // Non-strict reflection: an absent store means no live-session guard.
    return this.context.reflect.get('sessions', false) as LiveSessionStore | undefined
  }

  private liveSessions(): boolean {
    const store = this.sessions()
    return store !== undefined && store.list().length > 0
  }

  private memory(): MemoryController | undefined {
    return this.context.reflect.get('nqMemory', false) as MemoryController | undefined
  }

  private issueToken(kind: ConfirmationToken['kind'], target: string): ConfirmationToken {
    const token = randomBytes(16).toString('hex')
    const expiresAt = Date.now() + this.config.tokenTtlMs
    this.tokens.set(token, { kind, target, expiresAt })
    return { kind, target, token, expiresAt }
  }

  private consumeToken(kind: ConfirmationToken['kind'], target: string, token: ConfirmationToken): 'ok' | 'token-invalid' | 'token-expired' {
    const record = this.tokens.get(token.token)
    if (record === undefined || record.kind !== kind || record.target !== target || token.kind !== kind || token.target !== target) {
      return 'token-invalid'
    }
    // An expired presentation never consumes the stored token; only a valid
    // execute does. Both the host record and the presented copy must be live.
    if (Date.now() > record.expiresAt || Date.now() > token.expiresAt) return 'token-expired'
    this.tokens.delete(token.token)
    return 'ok'
  }

  async status(): Promise<DataSafetyStatus> {
    const layers = []
    for (const layer of BACKUP_LAYERS) {
      layers.push({ layer, ...await measureLayer(this.home, layer) })
    }
    let credentialExists = false
    try {
      await lstat(join(this.home, '.credentials.yaml'))
      credentialExists = true
    } catch {
      // absence is a valid report state
    }
    const credentials: CredentialsReport = {
      storage: 'plaintext-yaml',
      location: `${this.homeDisplay}/.credentials.yaml`,
      fileMode: '0600',
      exists: credentialExists,
      encryptedAtRest: false,
      osKeychain: false,
      gaps: ['encryption-at-rest', 'os-keychain-integration'],
    }
    return {
      home: this.homeDisplay,
      layers,
      privacy: this.privacyState(),
      credentials,
      staging: { archives: this.archives.size, uploads: this.uploads.size },
    }
  }

  async backup(request: BackupRequest): Promise<BackupResult> {
    const layers = request.layers ?? BACKUP_LAYERS
    if (layers.length === 0 || new Set(layers).size !== layers.length || layers.some(layer => !BACKUP_LAYERS.includes(layer))) {
      return { ok: false, code: 'invalid-layers' }
    }
    const store = this.sessions()
    if (store !== undefined) {
      // Best-effort durability: a flush failure must not block the backup.
      for (const session of store.list()) await store.flush(session).catch(() => false)
    }
    const produced = await createBackupArchive({
      home: this.home,
      stagingDir: this.stagingDir,
      layers,
      liveSessions: this.liveSessions(),
    })
    if (produced === undefined) return { ok: false, code: 'nothing-to-back-up' }
    this.archives.set(produced.archive.archiveId, {
      path: join(this.stagingDir, `${produced.archive.archiveId}.tar.gz`),
      filename: produced.archive.filename,
    })
    return { ok: true, archive: produced.archive }
  }

  async stageUpload(bytes: Uint8Array): Promise<InspectUploadResult> {
    if (bytes.length > this.config.maxUploadBytes) return { ok: false, code: 'too-large' }
    let inspected
    try {
      inspected = await inspectBackupArchive(bytes)
    } catch {
      return { ok: false, code: 'invalid-archive' }
    }
    const uploadId = `upload-${String(Date.now())}-${randomBytes(4).toString('hex')}`
    const stagedPath = join(this.stagingDir, `${uploadId}.tar.gz`)
    await mkdir(this.stagingDir, { recursive: true })
    await writeFile(stagedPath, bytes)
    const roots = [...new Set(inspected.manifest.files.map(file => rootOf(file.path))
      .filter((root): root is string => root !== undefined))].sort()
    const summary: RestoreUploadSummary = {
      uploadId,
      createdAt: Date.now(),
      layers: inspected.manifest.layers,
      fileCount: inspected.manifest.files.length,
      bytes: inspected.manifest.files.reduce((total, file) => total + file.bytes, 0),
      overwrite: roots,
      warnings: this.liveSessions() ? ['live-sessions'] : [],
    }
    this.uploads.set(uploadId, { summary, stagedPath })
    return { ok: true, summary }
  }

  async prepareRestore(request: PrepareRestoreRequest): Promise<PrepareRestoreResult> {
    const upload = this.uploads.get(request.uploadId)
    if (upload === undefined) return { ok: false, code: 'unknown-upload' }
    if (this.liveSessions()) return { ok: false, code: 'live-sessions' }
    return { ok: true, token: this.issueToken('restore', request.uploadId), summary: upload.summary }
  }

  async executeRestore(request: ExecuteRestoreRequest): Promise<ExecuteRestoreResult> {
    const upload = this.uploads.get(request.uploadId)
    if (upload === undefined) return { ok: false, code: 'unknown-upload', rolledBack: false }
    const consumed = this.consumeToken('restore', request.uploadId, request.token)
    if (consumed !== 'ok') return { ok: false, code: consumed, rolledBack: false }
    if (this.liveSessions()) return { ok: false, code: 'live-sessions', rolledBack: false }
    let extractDir: string | undefined
    try {
      const bytes = new Uint8Array(await readFile(upload.stagedPath))
      const extracted = await extractBackup(bytes, this.stagingDir)
      extractDir = extracted.extractDir
      const applied = await applyRestore({
        home: this.home,
        homeDisplay: this.homeDisplay,
        extractDir: extracted.extractDir,
        manifest: extracted.manifest,
      })
      this.uploads.delete(request.uploadId)
      await rm(upload.stagedPath, { force: true })
      await rm(extracted.extractDir, { recursive: true, force: true })
      return { ok: true, restoredLayers: applied.restoredLayers, keptBackups: applied.keptBackups }
    } catch (error) {
      if (extractDir !== undefined) await rm(extractDir, { recursive: true, force: true }).catch(() => {})
      if (error instanceof RestoreFailure) return { ok: false, code: 'restore-failed', rolledBack: error.rolledBack }
      return { ok: false, code: 'restore-failed', rolledBack: false }
    }
  }

  private async clearImpact(layer: ClearLayer): Promise<ClearImpact> {
    if (layer === 'memory') {
      const memory = this.memory()
      const matches = memory === undefined ? [] : await memory.search({
        ownerId: this.config.defaultOwner, includeArchived: true, limit: 200,
      })
      return { layer, entries: matches.length, bytes: 0, displayPaths: [`${this.homeDisplay}/storages/nq_memory`] }
    }
    const roots = CLEAR_ROOTS[layer]
    let entries = 0
    let bytes = 0
    const displayPaths: string[] = []
    for (const root of roots) {
      displayPaths.push(`${this.homeDisplay}/${root}`)
      try {
        entries += (await readdir(join(this.home, ...root.split('/')))).length
      } catch {
        // absent root contributes nothing
      }
      if (layer === 'sessions') bytes += (await measureLayer(this.home, 'sessions')).bytes
    }
    return { layer, entries, bytes, displayPaths }
  }

  async prepareClear(request: PrepareClearRequest): Promise<PrepareClearResult> {
    if (!CLEAR_LAYERS.includes(request.layer)) return { ok: false, code: 'invalid-layer' }
    if (request.layer === 'sessions' && this.liveSessions()) return { ok: false, code: 'live-sessions' }
    if (request.layer === 'memory' && this.memory() === undefined) return { ok: false, code: 'memory-unavailable' }
    return { ok: true, token: this.issueToken('clear', request.layer), impact: await this.clearImpact(request.layer) }
  }

  async executeClear(request: ExecuteClearRequest): Promise<ExecuteClearResult> {
    if (!CLEAR_LAYERS.includes(request.layer)) return { ok: false, code: 'invalid-layer' }
    const consumed = this.consumeToken('clear', request.layer, request.token)
    if (consumed !== 'ok') return { ok: false, code: consumed }
    if (request.layer === 'sessions') {
      if (this.liveSessions()) return { ok: false, code: 'live-sessions' }
      const removed = await clearDirectoryContents(join(this.home, 'sessions'))
      return { ok: true, layer: request.layer, removed }
    }
    if (request.layer === 'cache') {
      const removed = await clearDirectoryContents(join(this.home, 'logs'))
      return { ok: true, layer: request.layer, removed }
    }
    const memory = this.memory()
    if (memory === undefined) return { ok: false, code: 'memory-unavailable' }
    let removed = 0
    // Bounded rounds: each round forgets one page until the partition is empty.
    for (let round = 0; round < 50; round += 1) {
      const matches = await memory.search({ ownerId: this.config.defaultOwner, includeArchived: true, limit: 200 })
      if (matches.length === 0) break
      for (const match of matches) {
        if (await memory.forget(this.config.defaultOwner, match.record.id)) removed += 1
      }
    }
    return { ok: true, layer: 'memory', removed }
  }

  async setPrivacy(request: SetPrivacyRequest): Promise<SetPrivacyResult> {
    try {
      if (this.domain === undefined) return { ok: false, code: 'persist-failed' }
      const next: StoredPrivacyState = { privacyEnabled: request.enabled, updatedAt: Date.now() }
      // The write is enqueued; await durability so reads observe the toggle.
      await this.domain.global.set(next)
      return { ok: true, privacy: { enabled: next.privacyEnabled, updatedAt: next.updatedAt, memoryWriteSuppression: 'unsupported' } }
    } catch {
      return { ok: false, code: 'persist-failed' }
    }
  }

  archiveFile(archiveId: string): { path: string; filename: string } | undefined {
    if (!ID_PATTERN.test(archiveId)) return undefined
    return this.archives.get(archiveId)
  }
}

/** Owner-only Remote face; business rejections travel as typed codes. */
export class DataSafetyRemoteService extends TypertRemoteService {
  static inject = ['nqDataSafety']

  /**
   * @param ctx - Host context carrying the live data-safety capability.
   */
  constructor(ctx: Context) {
    super(ctx, 'nqDataSafetyRemote', { namespace: 'nqDataSafety' })
  }

  /**
   * Read the panel status snapshot.
   * @returns the status, or a typed rejection.
   */
  @Remote('status')
  async status(): Promise<StatusResult> {
    try {
      return { ok: true, status: await this.ctx.nqDataSafety.status() }
    } catch {
      return { ok: false, code: 'status-failed' }
    }
  }

  /**
   * Archive the selected layers.
   * @param request - optional layer selection.
   * @returns the archive summary, or a typed rejection.
   */
  @Remote('backup')
  async backup(request: BackupRequest): Promise<BackupResult> {
    try {
      return await this.ctx.nqDataSafety.backup(request)
    } catch {
      return { ok: false, code: 'backup-failed' }
    }
  }

  /**
   * Issue a one-time restore token.
   * @param request - upload id to authorize.
   * @returns token plus summary, or a typed rejection.
   */
  @Remote('prepareRestore')
  async prepareRestore(request: PrepareRestoreRequest): Promise<PrepareRestoreResult> {
    return await this.ctx.nqDataSafety.prepareRestore(request)
  }

  /**
   * Execute one confirmed restore.
   * @param request - upload id and its one-time token.
   * @returns the restore outcome with rollback state on failure.
   */
  @Remote('executeRestore')
  async executeRestore(request: ExecuteRestoreRequest): Promise<ExecuteRestoreResult> {
    return await this.ctx.nqDataSafety.executeRestore(request)
  }

  /**
   * Issue a one-time clear token.
   * @param request - layer to authorize.
   * @returns token plus impact, or a typed rejection.
   */
  @Remote('prepareClear')
  async prepareClear(request: PrepareClearRequest): Promise<PrepareClearResult> {
    return await this.ctx.nqDataSafety.prepareClear(request)
  }

  /**
   * Execute one confirmed clear.
   * @param request - layer and its one-time token.
   * @returns the clear outcome.
   */
  @Remote('executeClear')
  async executeClear(request: ExecuteClearRequest): Promise<ExecuteClearResult> {
    return await this.ctx.nqDataSafety.executeClear(request)
  }

  /**
   * Persist the privacy toggle.
   * @param request - target state.
   * @returns the stored privacy state, or a typed rejection.
   */
  @Remote('setPrivacy')
  async setPrivacy(request: SetPrivacyRequest): Promise<SetPrivacyResult> {
    return await this.ctx.nqDataSafety.setPrivacy(request)
  }
}

/** Plugin name used by composition roots. */
export const name = 'data-safety'

/** Required Host services. */
export const inject = ['storageDomain']

/**
 * Mount the data-safety capability, its Remote face, owner-only Fetch routes,
 * and the fail-closed privacy telemetry guard.
 * @param ctx - Host context providing storage domains.
 * @param config - optional data-safety policy.
 */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const resolved = Config(config) as Required<Config>
  const capability = new DataSafetyCapability(ctx, resolved)
  await capability.waitReady()
  ctx.effect(() => ctx.reflect.provide('nqDataSafety', capability), 'data-safety: capability service')
  ctx.plugin(DataSafetyRemoteService)
  ctx.on('session-telemetry/record', (_record, next) => {
    // Fail-closed: a throwing listener withholds exactly this record and never
    // reaches the agent loop; privacy mode therefore blocks telemetry export.
    if (capability.privacyEnabled()) throw new Error('data-safety: privacy mode withheld a telemetry record')
    return next()
  })
  ctx.inject(['connection'], (scope) => {
    const connection = Reflect.get(scope, 'connection') as {
      fetch: { register(route: {
        path: string
        methods: readonly ('GET' | 'HEAD' | 'POST')[]
        requestBody: 'buffered'
        fetch: (request: Request) => Promise<Response>
      }): () => Promise<void> }
    }
    scope.effect(() => {
      const dispose = connection.fetch.register({
        path: DATA_SAFETY_DOWNLOAD_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const archiveId = new URL(request.url).searchParams.get('archiveId') ?? ''
          const archive = capability.archiveFile(archiveId)
          if (archive === undefined) return new Response('unknown archiveId', { status: 404 })
          const bytes = await readFile(archive.path)
          const response = new Response(bytes, {
            status: 200,
            headers: {
              'content-type': 'application/gzip',
              'content-disposition': `attachment; filename="${archive.filename}"`,
            },
          })
          if (request.method === 'GET') return response
          await response.body?.cancel()
          return new Response(null, { status: response.status, headers: response.headers })
        },
      })
      return () => { void dispose() }
    }, 'data-safety: download route')
    scope.effect(() => {
      const dispose = connection.fetch.register({
        path: DATA_SAFETY_UPLOAD_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const result = await capability.stageUpload(new Uint8Array(await request.arrayBuffer()))
          const status = result.ok ? 200 : result.code === 'too-large' ? 413 : result.code === 'invalid-archive' ? 400 : 500
          return new Response(JSON.stringify(result), { status, headers: { 'content-type': 'application/json' } })
        },
      })
      return () => { void dispose() }
    }, 'data-safety: upload route')
  })
}
