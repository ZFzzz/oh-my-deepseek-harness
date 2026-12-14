/**
 * Local SQLite WAL + FTS5 Knowledge Base engine:
 * - Multi-directory collections (global or project-bound)
 * - Incremental sync (mtime + size + SHA-256)
 * - Recursive debounced fs.watch auto-sync
 * - Deterministic offline FTS5 + Chinese Bigram search with optional Embedding RRF hybrid fusion
 */

import { createHash, randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  cosineSimilarity,
  DEFAULT_EMBEDDING_CONFIG,
  DEFAULT_RERANK_CONFIG,
  fetchEmbeddings,
  fetchRerank,
  fuseRrf,
  maskApiKey,
  testEmbeddingConnection,
  testRerankConnection,
  type StoredEmbeddingConfig,
  type StoredRerankConfig,
} from './embeddings.ts'
import {
  IGNORED_DIR_NAMES,
  isSupportedExtension,
  MAX_FILE_BYTES,
  parseDocumentFile,
} from './parser.ts'
import {
  buildFtsMatchQuery,
  buildSnippet,
  isSensitiveFilename,
  tokenizeForFts,
} from './tokenizer.ts'
import type {
  KbChunkReadResult,
  KbCollection,
  KbCollectionDigest,
  KbDocDetailResult,
  KbDocStatus,
  KbDocSummary,
  KbDocument,
  KbEmbeddingConfigInput,
  KbEmbeddingConfigView,
  KbLlmModelRef,
  KbRerankConfigInput,
  KbRerankConfigView,
  KbScope,
  KbSearchHit,
  KbStatePayload,
  KbSyncProgress,
} from './types.ts'

export interface KbStoreOptions {
  readonly dbPath: string
  readonly watchDebounceMs?: number | undefined
  readonly onEvent?: ((event: { type: 'state' | 'progress'; payload: unknown }) => void) | undefined
}

const DEFAULT_WATCH_DEBOUNCE_MS = 1_200
const EMBED_BATCH_SIZE = 16

function toPosix(relPath: string): string {
  return sep === '\\' ? relPath.replaceAll('\\', '/') : relPath
}

function normalizeProjectPath(pathValue: string | null | undefined): string | null {
  const trimmed = pathValue?.trim()
  if (!trimmed) return null
  return resolve(trimmed)
}

export class NqKnowledgeBaseStore {
  private readonly dbPath: string
  private readonly watchDebounceMs: number
  private readonly onEvent?: ((event: { type: 'state' | 'progress'; payload: unknown }) => void) | undefined
  private db: DatabaseSync | null = null
  private opening: Promise<DatabaseSync> | null = null
  private readonly watchers = new Map<string, FSWatcher>()
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly activeSyncs = new Map<string, Promise<KbSyncProgress>>()
  private readonly syncAborts = new Map<string, AbortController>()
  private readonly cancelledCollections = new Set<string>()
  private readonly queuedResyncs = new Set<string>()
  private readonly progressByCollection = new Map<string, KbSyncProgress>()
  private cachedCollections: readonly KbCollection[] = []
  private disposed = false

  constructor(options: KbStoreOptions) {
    this.dbPath = resolve(options.dbPath)
    this.watchDebounceMs = options.watchDebounceMs ?? DEFAULT_WATCH_DEBOUNCE_MS
    this.onEvent = options.onEvent
  }

  get databasePath(): string {
    return this.dbPath
  }

  private async open(): Promise<DatabaseSync> {
    if (this.db !== null) return this.db
    if (this.opening !== null) return this.opening
    this.opening = (async () => {
      await mkdir(dirname(this.dbPath), { recursive: true })
      const { DatabaseSync: SqliteDb } = await import('node:sqlite')
      const db = new SqliteDb(this.dbPath)
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS collections (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          root_path TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'global',
          project_path TEXT,
          description TEXT NOT NULL DEFAULT '',
          auto_watch INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          last_synced_at INTEGER,
          last_error TEXT
        );

        CREATE TABLE IF NOT EXISTS documents (
          id TEXT PRIMARY KEY,
          collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          rel_path TEXT NOT NULL,
          ext TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          mtime_ms INTEGER NOT NULL,
          content_hash TEXT NOT NULL,
          status TEXT NOT NULL,
          error_message TEXT,
          chunk_count INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL,
          UNIQUE(collection_id, rel_path)
        );

        CREATE TABLE IF NOT EXISTS chunks (
          id TEXT PRIMARY KEY,
          collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          chunk_index INTEGER NOT NULL,
          heading TEXT NOT NULL,
          location TEXT NOT NULL,
          content TEXT NOT NULL,
          embedding_json TEXT,
          embedding_model TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_chunks_collection ON chunks(collection_id);
        CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id, chunk_index);

        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
          chunk_id UNINDEXED,
          collection_id UNINDEXED,
          title_tokens,
          content_tokens
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS doc_summaries (
          doc_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
          content_hash TEXT NOT NULL,
          summary TEXT NOT NULL,
          key_points_json TEXT NOT NULL,
          tags_json TEXT NOT NULL,
          model TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS collection_digests (
          collection_id TEXT PRIMARY KEY REFERENCES collections(id) ON DELETE CASCADE,
          source_digest TEXT NOT NULL,
          overview_markdown TEXT NOT NULL,
          doc_count INTEGER NOT NULL,
          model TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `)
      this.db = db
      this.reconcileWatchers()
      return db
    })()
    try {
      return await this.opening
    } finally {
      this.opening = null
    }
  }

  /** Eagerly open the database and start watchers for existing auto-watch collections. */
  async start(): Promise<void> {
    if (this.disposed) return
    await this.open()
  }

  /** Close all fs watchers and the SQLite handle cleanly. */
  dispose(): void {
    this.disposed = true
    for (const timer of this.debounceTimers.values()) clearTimeout(timer)
    this.debounceTimers.clear()
    for (const watcher of this.watchers.values()) {
      try { watcher.close() } catch { /* ignore */ }
    }
    this.watchers.clear()
    if (this.db !== null) {
      try { this.db.close() } catch { /* ignore */ }
      this.db = null
    }
  }

  private emit(type: 'state' | 'progress', payload: unknown): void {
    if (!this.disposed) this.onEvent?.({ type, payload })
  }

  private readEmbeddingConfigSync(db: DatabaseSync): StoredEmbeddingConfig {
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('embedding') as { value_json?: string } | undefined
    if (!row?.value_json) return DEFAULT_EMBEDDING_CONFIG
    try {
      const parsed = JSON.parse(row.value_json) as Partial<StoredEmbeddingConfig>
      return {
        enabled: parsed.enabled === true,
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : DEFAULT_EMBEDDING_CONFIG.baseUrl,
        model: typeof parsed.model === 'string' ? parsed.model : DEFAULT_EMBEDDING_CONFIG.model,
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      }
    } catch {
      return DEFAULT_EMBEDDING_CONFIG
    }
  }

  async getEmbeddingConfigView(): Promise<KbEmbeddingConfigView> {
    const db = await this.open()
    const cfg = this.readEmbeddingConfigSync(db)
    return {
      enabled: cfg.enabled,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      hasApiKey: cfg.apiKey.trim().length > 0,
      apiKeyPreview: maskApiKey(cfg.apiKey),
    }
  }

  async saveEmbeddingConfig(input: KbEmbeddingConfigInput): Promise<KbEmbeddingConfigView> {
    const db = await this.open()
    const prev = this.readEmbeddingConfigSync(db)
    const next: StoredEmbeddingConfig = {
      enabled: Boolean(input.enabled),
      baseUrl: input.baseUrl.trim(),
      model: input.model.trim(),
      apiKey: input.apiKey === undefined ? prev.apiKey : input.apiKey.trim(),
    }
    db.prepare('INSERT INTO settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('embedding', JSON.stringify(next))
    const state = await this.getState()
    this.emit('state', state)
    return state.embedding
  }

  async testEmbedding(input?: KbEmbeddingConfigInput): Promise<{ ok: true; dimensions: number; latencyMs: number } | { ok: false; error: string }> {
    const db = await this.open()
    const prev = this.readEmbeddingConfigSync(db)
    const cfg: StoredEmbeddingConfig = input === undefined
      ? prev
      : {
          enabled: true,
          baseUrl: input.baseUrl.trim(),
          model: input.model.trim(),
          apiKey: input.apiKey === undefined ? prev.apiKey : input.apiKey.trim(),
        }
    return testEmbeddingConnection(cfg)
  }

  private readRerankConfigSync(db: DatabaseSync): StoredRerankConfig {
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('rerank') as { value_json?: string } | undefined
    if (!row?.value_json) return DEFAULT_RERANK_CONFIG
    try {
      const parsed = JSON.parse(row.value_json) as Partial<StoredRerankConfig>
      return {
        enabled: parsed.enabled === true,
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : DEFAULT_RERANK_CONFIG.baseUrl,
        model: typeof parsed.model === 'string' ? parsed.model : DEFAULT_RERANK_CONFIG.model,
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      }
    } catch {
      return DEFAULT_RERANK_CONFIG
    }
  }

  async saveRerankConfig(input: KbRerankConfigInput): Promise<KbRerankConfigView> {
    const db = await this.open()
    const prev = this.readRerankConfigSync(db)
    const next: StoredRerankConfig = {
      enabled: Boolean(input.enabled),
      baseUrl: input.baseUrl.trim(),
      model: input.model.trim(),
      apiKey: input.apiKey === undefined ? prev.apiKey : input.apiKey.trim(),
    }
    db.prepare('INSERT INTO settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('rerank', JSON.stringify(next))
    const state = await this.getState()
    this.emit('state', state)
    return state.rerank
  }

  async testRerank(input?: KbRerankConfigInput): Promise<{ ok: true; topScore: number; latencyMs: number } | { ok: false; error: string }> {
    const db = await this.open()
    const embedCfg = this.readEmbeddingConfigSync(db)
    const prev = this.readRerankConfigSync(db)
    const cfg: StoredRerankConfig = input === undefined
      ? prev
      : {
          enabled: true,
          baseUrl: (input.baseUrl.trim() || embedCfg.baseUrl).trim(),
          model: input.model.trim(),
          apiKey: input.apiKey === undefined ? prev.apiKey : input.apiKey.trim(),
        }
    return testRerankConnection(cfg, embedCfg.apiKey)
  }

  private listCollectionsSync(db: DatabaseSync): KbCollection[] {
    const embeddingCfg = this.readEmbeddingConfigSync(db)
    const activeModel = embeddingCfg.enabled && embeddingCfg.model.trim().length > 0 ? embeddingCfg.model.trim() : null
    const rows = (activeModel !== null
      ? db.prepare(`
        SELECT
          c.id, c.name, c.root_path, c.scope, c.project_path, c.description,
          c.auto_watch, c.enabled, c.created_at, c.updated_at, c.last_synced_at, c.last_error,
          (SELECT COUNT(*) FROM documents d WHERE d.collection_id = c.id AND d.status = 'ok') AS file_count,
          (SELECT COUNT(*) FROM chunks ch WHERE ch.collection_id = c.id) AS chunk_count,
          (SELECT COUNT(*) FROM chunks ch WHERE ch.collection_id = c.id AND ch.embedding_json IS NOT NULL AND ch.embedding_model = ?) AS embedded_chunk_count
        FROM collections c
        ORDER BY c.created_at DESC
      `).all(activeModel)
      : db.prepare(`
        SELECT
          c.id, c.name, c.root_path, c.scope, c.project_path, c.description,
          c.auto_watch, c.enabled, c.created_at, c.updated_at, c.last_synced_at, c.last_error,
          (SELECT COUNT(*) FROM documents d WHERE d.collection_id = c.id AND d.status = 'ok') AS file_count,
          (SELECT COUNT(*) FROM chunks ch WHERE ch.collection_id = c.id) AS chunk_count,
          (SELECT COUNT(*) FROM chunks ch WHERE ch.collection_id = c.id AND ch.embedding_json IS NOT NULL) AS embedded_chunk_count
        FROM collections c
        ORDER BY c.created_at DESC
      `).all()) as Array<Record<string, unknown>>

    const list = rows.map(row => ({
      id: String(row.id),
      name: String(row.name),
      rootPath: String(row.root_path),
      scope: (row.scope === 'project' ? 'project' : 'global') as KbScope,
      projectPath: typeof row.project_path === 'string' ? row.project_path : null,
      description: String(row.description ?? ''),
      autoWatch: Number(row.auto_watch) === 1,
      enabled: Number(row.enabled) === 1,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      lastSyncedAt: row.last_synced_at === null || row.last_synced_at === undefined ? null : Number(row.last_synced_at),
      lastError: typeof row.last_error === 'string' ? row.last_error : null,
      fileCount: Number(row.file_count ?? 0),
      chunkCount: Number(row.chunk_count ?? 0),
      embeddedChunkCount: Number(row.embedded_chunk_count ?? 0),
      watching: this.watchers.has(String(row.id)),
    }))
    this.cachedCollections = list
    return list
  }

  async getState(): Promise<KbStatePayload> {
    const db = await this.open()
    const cfg = this.readEmbeddingConfigSync(db)
    const rerankCfg = this.readRerankConfigSync(db)
    return {
      collections: this.listCollectionsSync(db),
      embedding: {
        enabled: cfg.enabled,
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        hasApiKey: cfg.apiKey.trim().length > 0,
        apiKeyPreview: maskApiKey(cfg.apiKey),
      },
      rerank: {
        enabled: rerankCfg.enabled,
        baseUrl: rerankCfg.baseUrl,
        model: rerankCfg.model,
        hasApiKey: rerankCfg.apiKey.trim().length > 0,
        apiKeyPreview: maskApiKey(rerankCfg.apiKey),
      },
      syncing: [...this.progressByCollection.values()],
      dbPath: this.dbPath,
    }
  }

  async listCollections(projectPath?: string | null): Promise<KbCollection[]> {
    const db = await this.open()
    const all = this.listCollectionsSync(db)
    if (projectPath === undefined) return all
    const normalizedProject = normalizeProjectPath(projectPath)
    return all.filter(c => {
      if (!c.enabled) return false
      if (c.scope === 'global') return true
      if (!normalizedProject || !c.projectPath) return false
      return normalizeProjectPath(c.projectPath) === normalizedProject
    })
  }

  async addCollection(input: {
    readonly name?: string | undefined
    readonly rootPath: string
    readonly scope?: KbScope | undefined
    readonly projectPath?: string | null | undefined
    readonly description?: string | undefined
    readonly autoWatch?: boolean | undefined
  }): Promise<KbCollection> {
    const resolvedRoot = resolve(input.rootPath.trim())
    const info = await stat(resolvedRoot).catch(() => null)
    if (!info || !info.isDirectory()) {
      throw new Error(`目录不存在或无法访问：${resolvedRoot}`)
    }

    const db = await this.open()
    const now = Date.now()
    const id = `kb_${randomUUID().slice(0, 12)}`
    const fallbackName = resolvedRoot.split(/[\\/]/u).filter(Boolean).at(-1) ?? 'Knowledge Base'
    const name = input.name?.trim() || fallbackName
    const scope: KbScope = input.scope === 'project' ? 'project' : 'global'
    const projectPath = scope === 'project' ? normalizeProjectPath(input.projectPath ?? resolvedRoot) : null
    const description = (input.description ?? '').trim().slice(0, 300)
    const autoWatch = input.autoWatch !== false

    db.prepare(`
      INSERT INTO collections(id, name, root_path, scope, project_path, description, auto_watch, enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, name, resolvedRoot, scope, projectPath, description, autoWatch ? 1 : 0, now, now)

    this.reconcileWatchers()
    const created = this.listCollectionsSync(db).find(c => c.id === id)!
    this.emit('state', await this.getState())
    return created
  }

  async updateCollection(id: string, patch: {
    readonly name?: string | undefined
    readonly description?: string | undefined
    readonly scope?: KbScope | undefined
    readonly projectPath?: string | null | undefined
    readonly autoWatch?: boolean | undefined
    readonly enabled?: boolean | undefined
  }): Promise<KbCollection | null> {
    const db = await this.open()
    const existing = this.listCollectionsSync(db).find(c => c.id === id)
    if (!existing) return null

    const nextScope: KbScope = patch.scope ?? existing.scope
    const nextProject = nextScope === 'project'
      ? normalizeProjectPath(patch.projectPath !== undefined ? patch.projectPath : existing.projectPath ?? existing.rootPath)
      : null

    db.prepare(`
      UPDATE collections
      SET name = ?, description = ?, scope = ?, project_path = ?, auto_watch = ?, enabled = ?, updated_at = ?
      WHERE id = ?
    `).run(
      patch.name?.trim() || existing.name,
      patch.description !== undefined ? patch.description.trim().slice(0, 300) : existing.description,
      nextScope,
      nextProject,
      (patch.autoWatch ?? existing.autoWatch) ? 1 : 0,
      (patch.enabled ?? existing.enabled) ? 1 : 0,
      Date.now(),
      id,
    )

    this.reconcileWatchers()
    const updated = this.listCollectionsSync(db).find(c => c.id === id) ?? null
    this.emit('state', await this.getState())
    return updated
  }

  /**
   * Delete ONLY our local SQLite index tables, vectors, FTS entries, summaries, and digests
   * for this collection (immediately aborting any in-flight sync/embedding).
   * NEVER modifies or deletes any original files inside the user's repository on disk.
   */
  async removeCollection(id: string): Promise<boolean> {
    const db = await this.open()
    this.cancelledCollections.add(id)
    this.queuedResyncs.delete(id)
    this.stopWatcher(id)
    this.syncAborts.get(id)?.abort()

    const active = this.activeSyncs.get(id)
    if (active) {
      await Promise.race([
        active.catch(() => undefined),
        new Promise<void>(resolve => { setTimeout(resolve, 2_000) }),
      ])
    }

    let removedCount = 0
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM doc_summaries WHERE doc_id IN (SELECT id FROM documents WHERE collection_id = ?)').run(id)
      db.prepare('DELETE FROM collection_digests WHERE collection_id = ?').run(id)
      db.prepare('DELETE FROM chunks_fts WHERE collection_id = ?').run(id)
      db.prepare('DELETE FROM chunks WHERE collection_id = ?').run(id)
      db.prepare('DELETE FROM documents WHERE collection_id = ?').run(id)
      const res = db.prepare('DELETE FROM collections WHERE id = ?').run(id)
      removedCount = Number(res.changes ?? 0)
      db.exec('COMMIT')
    } catch (err) {
      try { db.exec('ROLLBACK') } catch { /* ignore */ }
      this.cancelledCollections.delete(id)
      throw err
    }

    try {
      db.exec('PRAGMA wal_checkpoint(PASSIVE)')
      const remaining = db.prepare('SELECT COUNT(*) AS cnt FROM collections').get() as { cnt?: number } | undefined
      if (Number(remaining?.cnt ?? 0) === 0) {
        db.exec('VACUUM')
      }
    } catch {
      // Non-fatal maintenance cleanup; deletion already committed.
    }

    this.progressByCollection.delete(id)
    this.syncAborts.delete(id)
    this.cancelledCollections.delete(id)
    this.emit('state', await this.getState())
    return removedCount > 0
  }

  /**
   * Remove a single document's SQLite index rows, FTS entries, vectors, and summary.
   * NEVER touches the original file on disk.
   */
  async removeDocument(collectionId: string, docId: string): Promise<boolean> {
    const db = await this.open()
    let removedCount = 0
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM doc_summaries WHERE doc_id = ?').run(docId)
      const oldChunks = db.prepare('SELECT id FROM chunks WHERE collection_id = ? AND doc_id = ?')
        .all(collectionId, docId) as Array<{ id: string }>
      for (const chunk of oldChunks) {
        db.prepare('DELETE FROM chunks_fts WHERE chunk_id = ?').run(chunk.id)
      }
      db.prepare('DELETE FROM chunks WHERE collection_id = ? AND doc_id = ?').run(collectionId, docId)
      const res = db.prepare('DELETE FROM documents WHERE collection_id = ? AND id = ?').run(collectionId, docId)
      removedCount = Number(res.changes ?? 0)
      db.exec('COMMIT')
    } catch (err) {
      try { db.exec('ROLLBACK') } catch { /* ignore */ }
      throw err
    }
    this.emit('state', await this.getState())
    return removedCount > 0
  }

  async listDocuments(collectionId: string): Promise<KbDocument[]> {
    const db = await this.open()
    const rows = db.prepare(`
      SELECT id, collection_id, rel_path, ext, size_bytes, mtime_ms, status, error_message, chunk_count, updated_at
      FROM documents
      WHERE collection_id = ?
      ORDER BY rel_path ASC
    `).all(collectionId) as Array<Record<string, unknown>>

    return rows.map(row => ({
      id: String(row.id),
      collectionId: String(row.collection_id),
      relPath: String(row.rel_path),
      ext: String(row.ext),
      sizeBytes: Number(row.size_bytes),
      mtimeMs: Number(row.mtime_ms),
      status: (row.status === 'error' ? 'error' : row.status === 'skipped' ? 'skipped' : 'ok'),
      errorMessage: typeof row.error_message === 'string' ? row.error_message : null,
      chunkCount: Number(row.chunk_count ?? 0),
      updatedAt: Number(row.updated_at),
    }))
  }

  private stopWatcher(collectionId: string): void {
    const timer = this.debounceTimers.get(collectionId)
    if (timer) {
      clearTimeout(timer)
      this.debounceTimers.delete(collectionId)
    }
    const existing = this.watchers.get(collectionId)
    if (existing) {
      try { existing.close() } catch { /* ignore */ }
      this.watchers.delete(collectionId)
    }
  }

  private reconcileWatchers(): void {
    if (this.disposed || this.db === null) return
    const collections = this.listCollectionsSync(this.db)
    const wanted = new Set<string>()
    for (const col of collections) {
      if (col.enabled && col.autoWatch) {
        wanted.add(col.id)
        if (!this.watchers.has(col.id)) {
          this.attachWatcher(col.id, col.rootPath)
        }
      }
    }
    for (const id of [...this.watchers.keys()]) {
      if (!wanted.has(id)) this.stopWatcher(id)
    }
  }

  private attachWatcher(collectionId: string, rootPath: string): void {
    const scheduleSync = (filename: string | Buffer | null): void => {
      if (this.disposed) return
      const nameStr = typeof filename === 'string' ? filename : filename?.toString('utf8') ?? ''
      if (nameStr) {
        const parts = nameStr.split(/[\\/]/u)
        if (parts.some(p => IGNORED_DIR_NAMES.has(p))) return
      }
      const existingTimer = this.debounceTimers.get(collectionId)
      if (existingTimer) clearTimeout(existingTimer)
      const timer = setTimeout(() => {
        this.debounceTimers.delete(collectionId)
        if (this.activeSyncs.has(collectionId)) {
          this.queuedResyncs.add(collectionId)
          return
        }
        void this.syncCollection(collectionId).catch(() => { /* error recorded on collection */ })
      }, this.watchDebounceMs)
      this.debounceTimers.set(collectionId, timer)
    }

    try {
      const watcher = watch(rootPath, { recursive: true }, (_event, filename) => scheduleSync(filename))
      watcher.on('error', () => {
        this.stopWatcher(collectionId)
      })
      this.watchers.set(collectionId, watcher)
    } catch {
      try {
        const fallback = watch(rootPath, (_event, filename) => scheduleSync(filename))
        fallback.on('error', () => {
          this.stopWatcher(collectionId)
        })
        this.watchers.set(collectionId, fallback)
      } catch {
        // Directory may be temporarily unavailable; manual sync remains available.
      }
    }
  }

  private async walkDirectory(
    rootPath: string,
    shouldCancel: () => boolean = () => false,
  ): Promise<Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }>> {
    const files: Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }> = []
    const walk = async (dir: string): Promise<void> => {
      if (this.disposed || shouldCancel()) return
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (this.disposed || shouldCancel()) break
        if (entry.isSymbolicLink()) continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (IGNORED_DIR_NAMES.has(entry.name) || entry.name.startsWith('.')) continue
          await walk(full)
          continue
        }
        if (!entry.isFile()) continue
        const relPath = toPosix(relative(rootPath, full))
        if (!isSupportedExtension(relPath) || isSensitiveFilename(relPath)) continue
        try {
          const st = await stat(full)
          files.push({
            absPath: full,
            relPath,
            sizeBytes: st.size,
            mtimeMs: Math.round(st.mtimeMs),
          })
        } catch {
          // Ignore transient files disappearing mid-walk.
        }
      }
    }
    await walk(rootPath)
    return files
  }

  /** Run incremental (or full rebuild) indexing for one mounted collection. */
  syncCollection(collectionId: string, options: { readonly force?: boolean | undefined } = {}): Promise<KbSyncProgress> {
    const running = this.activeSyncs.get(collectionId)
    if (running) return running
    const task = this.runSyncCollection(collectionId, options.force === true).finally(() => {
      this.activeSyncs.delete(collectionId)
      if (!this.disposed && this.queuedResyncs.delete(collectionId)) {
        void this.syncCollection(collectionId).catch(() => { /* recorded on collection */ })
      }
    })
    this.activeSyncs.set(collectionId, task)
    return task
  }

  /** Trigger background vector backfill for every enabled collection missing vectors for the active Embedding model. */
  async reembedAllCollections(): Promise<{ started: number; collectionIds: string[] }> {
    const db = await this.open()
    const embeddingCfg = this.readEmbeddingConfigSync(db)
    const model = embeddingCfg.model.trim()
    if (!embeddingCfg.enabled || !embeddingCfg.baseUrl.trim() || !model) {
      return { started: 0, collectionIds: [] }
    }
    const rows = db.prepare(`
      SELECT DISTINCT c.id
      FROM collections c
      JOIN chunks ch ON ch.collection_id = c.id
      WHERE c.enabled = 1 AND (ch.embedding_json IS NULL OR ch.embedding_model IS NOT ?)
    `).all(model) as Array<{ id: string }>
    const collectionIds = rows.map(r => r.id)
    for (const id of collectionIds) {
      void this.syncCollection(id, { force: false }).catch(() => { /* reported via SSE & lastError */ })
    }
    return { started: collectionIds.length, collectionIds }
  }

  private async runSyncCollection(collectionId: string, force: boolean): Promise<KbSyncProgress> {
    const db = await this.open()
    const col = this.listCollectionsSync(db).find(c => c.id === collectionId)
    if (!col) {
      throw new Error(`知识库不存在：${collectionId}`)
    }

    const abortController = new AbortController()
    this.syncAborts.set(collectionId, abortController)
    const isCancelled = (): boolean =>
      this.disposed || this.cancelledCollections.has(collectionId) || abortController.signal.aborted

    const emitProgress = (progress: KbSyncProgress): void => {
      if (isCancelled()) return
      this.progressByCollection.set(collectionId, progress)
      this.emit('progress', progress)
    }

    let added = 0
    let updated = 0
    let removed = 0
    let skipped = 0
    let errors = 0

    emitProgress({
      collectionId, phase: 'scanning', processed: 0, total: 0,
      added, updated, removed, skipped, errors,
    })

    try {
      const rootInfo = await stat(col.rootPath).catch(() => null)
      if (!rootInfo || !rootInfo.isDirectory()) {
        throw new Error(`无法访问目录：${col.rootPath}`)
      }

      const scanned = await this.walkDirectory(col.rootPath, isCancelled)
      if (isCancelled()) {
        return { collectionId, phase: 'done', processed: 0, total: 0, added, updated, removed, skipped, errors }
      }
      const existingRows = db.prepare(
        'SELECT id, rel_path, size_bytes, mtime_ms, content_hash, status FROM documents WHERE collection_id = ?',
      ).all(collectionId) as Array<Record<string, unknown>>

      const existingByPath = new Map<string, { id: string; sizeBytes: number; mtimeMs: number; contentHash: string; status: string }>()
      for (const row of existingRows) {
        existingByPath.set(String(row.rel_path), {
          id: String(row.id),
          sizeBytes: Number(row.size_bytes),
          mtimeMs: Number(row.mtime_ms),
          contentHash: String(row.content_hash),
          status: String(row.status),
        })
      }

      const seenPaths = new Set<string>()
      const embeddingCfg = this.readEmbeddingConfigSync(db)
      const shouldEmbed = embeddingCfg.enabled && embeddingCfg.baseUrl.length > 0 && embeddingCfg.model.length > 0
      const pendingEmbedChunkIds: string[] = []

      const yieldEventLoop = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
      let lastSkipProgressAt = 0

      for (let idx = 0; idx < scanned.length; idx++) {
        if (isCancelled()) break
        if (idx > 0 && idx % 25 === 0) {
          await yieldEventLoop()
          if (isCancelled()) break
        }
        const file = scanned[idx]!
        seenPaths.add(file.relPath)
        const existing = existingByPath.get(file.relPath)

        if (!force && existing && existing.status === 'ok' && existing.sizeBytes === file.sizeBytes && existing.mtimeMs === file.mtimeMs) {
          skipped++
          const nowMs = Date.now()
          if (idx + 1 === scanned.length || idx % 40 === 0 || nowMs - lastSkipProgressAt >= 120) {
            lastSkipProgressAt = nowMs
            emitProgress({
              collectionId, phase: 'indexing', processed: idx + 1, total: scanned.length,
              currentFile: file.relPath, added, updated, removed, skipped, errors,
            })
          }
          continue
        }

        const ext = extname(file.relPath).toLowerCase()
        const now = Date.now()

        if (file.sizeBytes > MAX_FILE_BYTES) {
          const docId = existing?.id ?? `doc_${randomUUID().slice(0, 12)}`
          this.upsertDocumentMeta(db, docId, collectionId, file.relPath, ext, file.sizeBytes, file.mtimeMs, '', 'skipped', `超过单文件上限（${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB）`, 0, now)
          skipped++
          continue
        }

        try {
          const rawBytes = await readFile(file.absPath)
          const hash = createHash('sha256').update(rawBytes).digest('hex')
          if (!force && existing && existing.status === 'ok' && existing.contentHash === hash) {
            db.prepare('UPDATE documents SET mtime_ms = ?, size_bytes = ?, updated_at = ? WHERE id = ?')
              .run(file.mtimeMs, file.sizeBytes, now, existing.id)
            skipped++
            continue
          }

          const chunks = await parseDocumentFile(file.absPath, file.relPath)
          const docId = existing?.id ?? `doc_${randomUUID().slice(0, 12)}`

          // Replace previous chunks & FTS entries for this document inside one SQLite transaction
          // to avoid thousands of unbatched synchronous fsyncs blocking the Host event loop.
          const insertChunk = db.prepare(`
            INSERT INTO chunks(id, collection_id, doc_id, chunk_index, heading, location, content, embedding_json, embedding_model)
            VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)
          `)
          const insertFts = db.prepare(`
            INSERT INTO chunks_fts(chunk_id, collection_id, title_tokens, content_tokens)
            VALUES (?, ?, ?, ?)
          `)
          const deleteOldFts = db.prepare('DELETE FROM chunks_fts WHERE chunk_id = ?')
          db.exec('BEGIN IMMEDIATE')
          try {
            const oldChunkIds = db.prepare('SELECT id FROM chunks WHERE doc_id = ?').all(docId) as Array<{ id: string }>
            for (const old of oldChunkIds) {
              deleteOldFts.run(old.id)
            }
            db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(docId)

            this.upsertDocumentMeta(
              db, docId, collectionId, file.relPath, ext, file.sizeBytes, file.mtimeMs, hash,
              chunks.length > 0 ? 'ok' : 'skipped',
              chunks.length > 0 ? null : '无可用文本内容',
              chunks.length, now,
            )

            for (const chunk of chunks) {
              const chunkId = `chk_${randomUUID().slice(0, 12)}`
              const titleTokens = tokenizeForFts(`${file.relPath} ${chunk.heading} ${chunk.location}`)
              const contentTokens = tokenizeForFts(chunk.content)
              insertChunk.run(chunkId, collectionId, docId, chunk.chunkIndex, chunk.heading, chunk.location, chunk.content)
              insertFts.run(chunkId, collectionId, titleTokens, contentTokens)
              if (shouldEmbed) pendingEmbedChunkIds.push(chunkId)
            }
            db.exec('COMMIT')
          } catch (txErr) {
            try { db.exec('ROLLBACK') } catch { /* ignore */ }
            throw txErr
          }

          if (existing) updated++
          else added++
        } catch (err) {
          const docId = existing?.id ?? `doc_${randomUUID().slice(0, 12)}`
          const msg = err instanceof Error ? err.message : String(err)
          this.upsertDocumentMeta(db, docId, collectionId, file.relPath, ext, file.sizeBytes, file.mtimeMs, '', 'error', msg.slice(0, 300), 0, now)
          errors++
        }

        emitProgress({
          collectionId, phase: 'indexing', processed: idx + 1, total: scanned.length,
          currentFile: file.relPath, added, updated, removed, skipped, errors,
        })
      }

      if (isCancelled()) {
        return { collectionId, phase: 'done', processed: 0, total: scanned.length, added, updated, removed, skipped, errors }
      }

      // Remove documents deleted from disk.
      for (const [relPath, existing] of existingByPath.entries()) {
        if (isCancelled()) break
        if (!seenPaths.has(relPath)) {
          const oldChunks = db.prepare('SELECT id FROM chunks WHERE doc_id = ?').all(existing.id) as Array<{ id: string }>
          for (const old of oldChunks) db.prepare('DELETE FROM chunks_fts WHERE chunk_id = ?').run(old.id)
          db.prepare('DELETE FROM documents WHERE id = ?').run(existing.id)
          removed++
        }
      }

      // Optional vector embedding pass (also backfills chunks missing vectors for the configured model).
      let embedWarning: string | undefined
      if (shouldEmbed && !isCancelled()) {
        const missingRows = db.prepare(`
          SELECT id, heading, content FROM chunks
          WHERE collection_id = ? AND (embedding_json IS NULL OR embedding_model IS NOT ?)
        `).all(collectionId, embeddingCfg.model) as Array<{ id: string; heading: string; content: string }>

        const toEmbed = missingRows.length > 0 ? missingRows : []
        if (toEmbed.length > 0) {
          const updateEmbed = db.prepare('UPDATE chunks SET embedding_json = ?, embedding_model = ? WHERE id = ?')
          for (let i = 0; i < toEmbed.length; i += EMBED_BATCH_SIZE) {
            if (isCancelled()) break
            const batch = toEmbed.slice(i, i + EMBED_BATCH_SIZE)
            emitProgress({
              collectionId, phase: 'embedding', processed: i, total: toEmbed.length,
              added, updated, removed, skipped, errors,
            })
            try {
              const texts = batch.map(item => `${item.heading}\n${item.content}`)
              const vectors = await fetchEmbeddings(embeddingCfg, texts, abortController.signal)
              if (isCancelled()) break
              db.exec('BEGIN IMMEDIATE')
              try {
                for (let j = 0; j < batch.length; j++) {
                  const vec = vectors[j]
                  if (vec) updateEmbed.run(JSON.stringify(vec), embeddingCfg.model, batch[j]!.id)
                }
                db.exec('COMMIT')
              } catch (txErr) {
                try { db.exec('ROLLBACK') } catch { /* ignore */ }
                throw txErr
              }
            } catch (err) {
              if (isCancelled()) break
              embedWarning = `向量化跳过（已保留纯离线全文索引）：${err instanceof Error ? err.message : String(err)}`
              break
            }
          }
        }
      }

      if (isCancelled()) {
        return { collectionId, phase: 'done', processed: 0, total: scanned.length, added, updated, removed, skipped, errors }
      }

      db.prepare('UPDATE collections SET last_synced_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
        .run(Date.now(), embedWarning ?? null, Date.now(), collectionId)

      const finalProgress: KbSyncProgress = {
        collectionId, phase: 'done', processed: scanned.length, total: scanned.length,
        added, updated, removed, skipped, errors,
        ...(embedWarning ? { message: embedWarning } : {}),
      }
      this.progressByCollection.delete(collectionId)
      this.emit('progress', finalProgress)
      this.emit('state', await this.getState())
      return finalProgress
    } catch (err) {
      if (isCancelled()) {
        return { collectionId, phase: 'done', processed: 0, total: 0, added, updated, removed, skipped, errors }
      }
      const message = err instanceof Error ? err.message : String(err)
      db.prepare('UPDATE collections SET last_error = ?, updated_at = ? WHERE id = ?')
        .run(message.slice(0, 400), Date.now(), collectionId)
      const failed: KbSyncProgress = {
        collectionId, phase: 'error', processed: 0, total: 0,
        added, updated, removed, skipped, errors: errors + 1, message,
      }
      this.progressByCollection.delete(collectionId)
      this.emit('progress', failed)
      this.emit('state', await this.getState())
      return failed
    } finally {
      if (this.syncAborts.get(collectionId) === abortController) {
        this.syncAborts.delete(collectionId)
      }
    }
  }

  private upsertDocumentMeta(
    db: DatabaseSync,
    docId: string,
    collectionId: string,
    relPath: string,
    ext: string,
    sizeBytes: number,
    mtimeMs: number,
    contentHash: string,
    status: string,
    errorMessage: string | null,
    chunkCount: number,
    now: number,
  ): void {
    db.prepare(`
      INSERT INTO documents(id, collection_id, rel_path, ext, size_bytes, mtime_ms, content_hash, status, error_message, chunk_count, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(collection_id, rel_path) DO UPDATE SET
        size_bytes = excluded.size_bytes,
        mtime_ms = excluded.mtime_ms,
        content_hash = excluded.content_hash,
        status = excluded.status,
        error_message = excluded.error_message,
        chunk_count = excluded.chunk_count,
        updated_at = excluded.updated_at
    `).run(docId, collectionId, relPath, ext, sizeBytes, mtimeMs, contentHash, status, errorMessage, chunkCount, now)
  }

  /**
   * Search across active knowledge bases using FTS5 BM25 (+ optional Embedding RRF hybrid fusion).
   */
  async search(input: {
    readonly query: string
    readonly collectionId?: string | undefined
    readonly projectPath?: string | null | undefined
    readonly topK?: number | undefined
  }): Promise<readonly KbSearchHit[]> {
    const trimmed = input.query.trim()
    if (!trimmed) return []
    const db = await this.open()
    const topK = Math.max(1, Math.min(20, Math.round(input.topK ?? 8)))

    const eligibleCollections = input.collectionId
      ? this.listCollectionsSync(db).filter(c => c.id === input.collectionId)
      : await this.listCollections(input.projectPath ?? null)

    if (eligibleCollections.length === 0) return []
    const eligibleIds = eligibleCollections.map(c => c.id)
    const nameById = new Map(eligibleCollections.map(c => [c.id, c.name]))
    const placeholders = eligibleIds.map(() => '?').join(', ')

    // 1. Lexical FTS5 BM25 pass (try strict AND first if multi-term, fall back to OR for recall).
    const lexicalRanked: Array<{ chunkId: string; bm25Score: number }> = []
    const seenLex = new Set<string>()
    for (const requireAll of [true, false]) {
      const ftsExpr = buildFtsMatchQuery(trimmed, requireAll)
      if (!ftsExpr) continue
      const rows = db.prepare(`
        SELECT chunk_id, bm25(chunks_fts, 0.0, 0.0, 3.0, 1.0) AS rank_score
        FROM chunks_fts
        WHERE collection_id IN (${placeholders}) AND chunks_fts MATCH ?
        ORDER BY rank_score ASC
        LIMIT ?
      `).all(...eligibleIds, ftsExpr, topK * 4) as Array<{ chunk_id: string; rank_score: number }>
      for (const row of rows) {
        if (seenLex.has(row.chunk_id)) continue
        seenLex.add(row.chunk_id)
        // SQLite bm25() returns more negative values for stronger matches; invert to positive.
        lexicalRanked.push({ chunkId: row.chunk_id, bm25Score: Math.max(0.01, -Number(row.rank_score) + 1) })
      }
      if (lexicalRanked.length >= topK * 2) break
    }

    // 2. Optional Embedding vector similarity pass + RRF fusion.
    const embeddingCfg = this.readEmbeddingConfigSync(db)
    let usedHybrid = false
    const vectorRanked: Array<{ chunkId: string; similarity: number }> = []

    if (embeddingCfg.enabled && embeddingCfg.baseUrl && embeddingCfg.model) {
      const embeddedRows = db.prepare(`
        SELECT id, embedding_json
        FROM chunks
        WHERE collection_id IN (${placeholders})
          AND embedding_json IS NOT NULL
          AND embedding_model = ?
      `).all(...eligibleIds, embeddingCfg.model) as Array<{ id: string; embedding_json: string }>

      if (embeddedRows.length > 0) {
        try {
          const [queryVec] = await fetchEmbeddings(embeddingCfg, [trimmed])
          if (queryVec && queryVec.length > 0) {
            usedHybrid = true
            for (const row of embeddedRows) {
              try {
                const vec = JSON.parse(row.embedding_json) as number[]
                const sim = cosineSimilarity(queryVec, vec)
                if (sim > 0.15) vectorRanked.push({ chunkId: row.id, similarity: sim })
              } catch { /* ignore malformed vector */ }
            }
            vectorRanked.sort((a, b) => b.similarity - a.similarity)
          }
        } catch {
          // Graceful fallback to pure offline FTS5 if embedding endpoint is unreachable.
          usedHybrid = false
        }
      }
    }

    const rerankCfg = this.readRerankConfigSync(db)
    const rerankBaseUrl = (rerankCfg.baseUrl || embeddingCfg.baseUrl).trim()
    const shouldRerank = rerankCfg.enabled && rerankBaseUrl.length > 0 && rerankCfg.model.trim().length > 0
    const candidateLimit = shouldRerank ? Math.max(topK * 3, 20) : topK

    let orderedIds: Array<{ chunkId: string; score: number }>
    if (usedHybrid && vectorRanked.length > 0) {
      const fused = fuseRrf(
        lexicalRanked.map(r => r.chunkId),
        vectorRanked.slice(0, candidateLimit * 2).map(r => r.chunkId),
      )
      orderedIds = [...fused.entries()]
        .map(([chunkId, score]) => ({ chunkId, score: Math.round(score * 1000) / 10 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, candidateLimit)
    } else {
      orderedIds = lexicalRanked
        .slice(0, candidateLimit)
        .map(item => ({ chunkId: item.chunkId, score: Math.round(item.bm25Score * 100) / 100 }))
    }

    if (orderedIds.length === 0) return []
    const idPlaceholders = orderedIds.map(() => '?').join(', ')
    const rows = db.prepare(`
      SELECT c.id, c.collection_id, c.doc_id, c.chunk_index, c.heading, c.location, c.content, d.rel_path
      FROM chunks c
      JOIN documents d ON d.id = c.doc_id
      WHERE c.id IN (${idPlaceholders})
    `).all(...orderedIds.map(i => i.chunkId)) as Array<Record<string, unknown>>

    const rowMap = new Map(rows.map(r => [String(r.id), r]))
    let finalList: Array<{ chunkId: string; score: number; reranked: boolean }> = orderedIds
      .filter(i => rowMap.has(i.chunkId))
      .map(i => ({ ...i, reranked: false }))

    if (shouldRerank && finalList.length > 1) {
      try {
        const docs = finalList.map(item => {
          const row = rowMap.get(item.chunkId)!
          return `${String(row.rel_path)} | ${String(row.heading)}\n${String(row.content)}`
        })
        const reranked = await fetchRerank(
          { ...rerankCfg, baseUrl: rerankBaseUrl },
          trimmed,
          docs,
          topK,
          embeddingCfg.apiKey,
        )
        if (reranked.length > 0) {
          finalList = reranked.map(item => ({
            chunkId: finalList[item.index]!.chunkId,
            score: Math.round(item.score * 1000) / 1000,
            reranked: true,
          }))
        }
      } catch {
        // Graceful fallback to FTS5 / Hybrid RRF order if rerank endpoint is unreachable.
      }
    }

    const hits: KbSearchHit[] = []
    for (const item of finalList.slice(0, topK)) {
      const row = rowMap.get(item.chunkId)
      if (!row) continue
      const content = String(row.content)
      const collectionId = String(row.collection_id)
      hits.push({
        chunkId: item.chunkId,
        docId: String(row.doc_id),
        collectionId,
        collectionName: nameById.get(collectionId) ?? collectionId,
        relPath: String(row.rel_path),
        heading: String(row.heading),
        location: String(row.location),
        chunkIndex: Number(row.chunk_index),
        snippet: buildSnippet(content, trimmed, 320),
        content,
        score: item.score,
        matchMode: item.reranked ? 'reranked' : usedHybrid ? 'hybrid' : 'lexical',
      })
    }
    return hits
  }

  /** Read a chunk and its surrounding context window for full detail without re-scanning disk. */
  async readChunks(docId: string, chunkIndex = 0, window = 1): Promise<KbChunkReadResult | null> {
    const db = await this.open()
    const doc = db.prepare(`
      SELECT d.id, d.collection_id, d.rel_path, d.chunk_count, c.name AS collection_name
      FROM documents d
      JOIN collections c ON c.id = d.collection_id
      WHERE d.id = ?
    `).get(docId) as Record<string, unknown> | undefined
    if (!doc) return null

    const safeWindow = Math.max(0, Math.min(5, Math.round(window)))
    const start = Math.max(0, Math.round(chunkIndex) - safeWindow)
    const end = Math.round(chunkIndex) + safeWindow
    const rows = db.prepare(`
      SELECT chunk_index, heading, location, content
      FROM chunks
      WHERE doc_id = ? AND chunk_index BETWEEN ? AND ?
      ORDER BY chunk_index ASC
    `).all(docId, start, end) as Array<Record<string, unknown>>

    return {
      docId: String(doc.id),
      collectionId: String(doc.collection_id),
      collectionName: String(doc.collection_name),
      relPath: String(doc.rel_path),
      totalChunks: Number(doc.chunk_count ?? rows.length),
      chunks: rows.map(r => ({
        chunkIndex: Number(r.chunk_index),
        heading: String(r.heading),
        location: String(r.location),
        content: String(r.content),
      })),
    }
  }

  /** Synchronous cached L1 catalog render for Prompt Cache-safe `systemPrompt.context`. */
  renderPromptCatalogSync(projectPath: string | null): string {
    const normalizedProject = normalizeProjectPath(projectPath)
    const populated = this.cachedCollections.filter(c => {
      if (!c.enabled || c.chunkCount <= 0) return false
      if (c.scope === 'global') return true
      if (!normalizedProject || !c.projectPath) return false
      return normalizeProjectPath(c.projectPath) === normalizedProject
    })
    if (populated.length === 0) return ''
    const sorted = [...populated].sort((a, b) => a.id.localeCompare(b.id))
    const lines = sorted.map(c => {
      const scopeTag = c.scope === 'project' ? 'project' : 'global'
      const desc = c.description ? ` — ${c.description}` : ''
      return `- [${scopeTag}] ${c.name} (id: ${c.id}, ${c.fileCount} files, ${c.chunkCount} chunks)${desc}`
    })
    return [
      '## Local Knowledge Bases',
      '',
      'Mounted local document directories are indexed and searchable via `kb_search`, `kb_list`, and `kb_read`.',
      'When answering questions about specs, APIs, SOPs, or project docs, call `kb_search` first and cite the exact file path and section/page.',
      '',
      ...lines,
    ].join('\n')
  }

  /** Render a compact, deterministic L1 knowledge-base catalog for Prompt Cache-safe injection. */
  async renderPromptCatalog(projectPath: string | null): Promise<string> {
    await this.open()
    this.listCollectionsSync(this.db!)
    return this.renderPromptCatalogSync(projectPath)
  }

  /** Read the optional KB-specific LLM model preference (`null` means follow main default model). */
  async getLlmModelConfig(): Promise<KbLlmModelRef | null> {
    const db = await this.open()
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('kb_llm_model') as { value_json?: string } | undefined
    if (!row?.value_json) return null
    try {
      const parsed = JSON.parse(row.value_json) as { provider?: unknown; model?: unknown } | null
      if (parsed && typeof parsed.provider === 'string' && parsed.provider.trim() && typeof parsed.model === 'string' && parsed.model.trim()) {
        return { provider: parsed.provider.trim(), model: parsed.model.trim() }
      }
    } catch {
      // Ignore malformed stored value.
    }
    return null
  }

  /** Save or clear the KB-specific LLM model preference. */
  async saveLlmModelConfig(modelRef: KbLlmModelRef | null): Promise<KbLlmModelRef | null> {
    const db = await this.open()
    if (!modelRef || !modelRef.provider.trim() || !modelRef.model.trim()) {
      db.prepare('DELETE FROM settings WHERE key = ?').run('kb_llm_model')
      return null
    }
    const clean: KbLlmModelRef = { provider: modelRef.provider.trim(), model: modelRef.model.trim() }
    db.prepare(`
      INSERT INTO settings(key, value_json) VALUES(?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
    `).run('kb_llm_model', JSON.stringify(clean))
    return clean
  }

  /** Load full document metadata, cached AI summary (matching content_hash), and chunks. */
  async getDocumentDetail(docId: string, maxChunks = 24): Promise<(KbDocDetailResult & { readonly contentHash: string }) | null> {
    const db = await this.open()
    const doc = db.prepare(`
      SELECT id, collection_id, rel_path, ext, size_bytes, mtime_ms, content_hash, status, error_message, chunk_count, updated_at
      FROM documents WHERE id = ?
    `).get(docId) as Record<string, unknown> | undefined
    if (!doc) return null

    const contentHash = String(doc.content_hash ?? '')
    const sumRow = db.prepare(`
      SELECT doc_id, content_hash, summary, key_points_json, tags_json, model, updated_at
      FROM doc_summaries WHERE doc_id = ?
    `).get(docId) as Record<string, unknown> | undefined

    let summary: KbDocSummary | null = null
    if (sumRow && String(sumRow.content_hash) === contentHash) {
      try {
        summary = {
          docId: String(sumRow.doc_id),
          contentHash: String(sumRow.content_hash),
          summary: String(sumRow.summary),
          keyPoints: JSON.parse(String(sumRow.key_points_json)) as string[],
          tags: JSON.parse(String(sumRow.tags_json)) as string[],
          model: String(sumRow.model),
          updatedAt: Number(sumRow.updated_at),
        }
      } catch {
        summary = null
      }
    }

    const chunkRows = db.prepare(`
      SELECT chunk_index, heading, location, content
      FROM chunks WHERE doc_id = ?
      ORDER BY chunk_index ASC LIMIT ?
    `).all(docId, Math.max(1, Math.min(80, maxChunks))) as Array<Record<string, unknown>>

    return {
      contentHash,
      document: {
        id: String(doc.id),
        collectionId: String(doc.collection_id),
        relPath: String(doc.rel_path),
        ext: String(doc.ext),
        sizeBytes: Number(doc.size_bytes),
        mtimeMs: Number(doc.mtime_ms),
        status: String(doc.status) as KbDocStatus,
        errorMessage: doc.error_message === null ? null : String(doc.error_message),
        chunkCount: Number(doc.chunk_count ?? 0),
        updatedAt: Number(doc.updated_at),
      },
      summary,
      chunks: chunkRows.map(r => ({
        chunkIndex: Number(r.chunk_index),
        heading: String(r.heading),
        location: String(r.location),
        content: String(r.content),
      })),
    }
  }

  /** Save a generated AI document summary keyed by doc_id and content_hash. */
  async saveDocumentSummary(summary: KbDocSummary): Promise<KbDocSummary> {
    const db = await this.open()
    db.prepare(`
      INSERT INTO doc_summaries(doc_id, content_hash, summary, key_points_json, tags_json, model, updated_at)
      VALUES(?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(doc_id) DO UPDATE SET
        content_hash = excluded.content_hash,
        summary = excluded.summary,
        key_points_json = excluded.key_points_json,
        tags_json = excluded.tags_json,
        model = excluded.model,
        updated_at = excluded.updated_at
    `).run(
      summary.docId,
      summary.contentHash,
      summary.summary,
      JSON.stringify(summary.keyPoints),
      JSON.stringify(summary.tags),
      summary.model,
      summary.updatedAt,
    )
    return summary
  }

  /** Read the cached AI-organized Wiki digest for a collection. */
  async getCollectionDigest(collectionId: string): Promise<KbCollectionDigest | null> {
    const db = await this.open()
    const row = db.prepare(`
      SELECT collection_id, source_digest, overview_markdown, doc_count, model, updated_at
      FROM collection_digests WHERE collection_id = ?
    `).get(collectionId) as Record<string, unknown> | undefined
    if (!row) return null
    return {
      collectionId: String(row.collection_id),
      sourceDigest: String(row.source_digest),
      overviewMarkdown: String(row.overview_markdown),
      docCount: Number(row.doc_count),
      model: String(row.model),
      updatedAt: Number(row.updated_at),
    }
  }

  /** Persist a generated AI-organized Wiki digest for a collection. */
  async saveCollectionDigest(digest: KbCollectionDigest): Promise<KbCollectionDigest> {
    const db = await this.open()
    db.prepare(`
      INSERT INTO collection_digests(collection_id, source_digest, overview_markdown, doc_count, model, updated_at)
      VALUES(?, ?, ?, ?, ?, ?)
      ON CONFLICT(collection_id) DO UPDATE SET
        source_digest = excluded.source_digest,
        overview_markdown = excluded.overview_markdown,
        doc_count = excluded.doc_count,
        model = excluded.model,
        updated_at = excluded.updated_at
    `).run(
      digest.collectionId,
      digest.sourceDigest,
      digest.overviewMarkdown,
      digest.docCount,
      digest.model,
      digest.updatedAt,
    )
    return digest
  }

  /** Build a compact snapshot of indexed documents and previews for collection-level AI organization. */
  async getCollectionDigestInputs(collectionId: string): Promise<{
    readonly collection: KbCollection | null
    readonly sourceDigest: string
    readonly documents: readonly {
      readonly id: string
      readonly relPath: string
      readonly chunkCount: number
      readonly cachedSummary?: string | undefined
      readonly preview: string
    }[]
  }> {
    const db = await this.open()
    const collections = this.listCollectionsSync(db)
    const collection = collections.find(c => c.id === collectionId) ?? null
    if (!collection) return { collection: null, sourceDigest: '', documents: [] }

    const docRows = db.prepare(`
      SELECT d.id, d.rel_path, d.content_hash, d.chunk_count, s.summary AS cached_summary, s.content_hash AS summary_hash
      FROM documents d
      LEFT JOIN doc_summaries s ON s.doc_id = d.id
      WHERE d.collection_id = ? AND d.status = 'ok'
      ORDER BY d.rel_path ASC
      LIMIT 120
    `).all(collectionId) as Array<Record<string, unknown>>

    const firstChunkStmt = db.prepare(`
      SELECT heading, content FROM chunks WHERE doc_id = ? ORDER BY chunk_index ASC LIMIT 2
    `)

    const digestParts: string[] = []
    const documents = docRows.map((row) => {
      const id = String(row.id)
      const relPath = String(row.rel_path)
      const contentHash = String(row.content_hash ?? '')
      digestParts.push(`${relPath}:${contentHash}`)
      const cachedSummary = row.cached_summary && String(row.summary_hash ?? '') === contentHash
        ? String(row.cached_summary)
        : undefined
      const chunks = cachedSummary
        ? []
        : firstChunkStmt.all(id) as Array<{ heading?: string; content?: string }>
      const preview = cachedSummary
        ?? chunks.map(c => `${c.heading ? `[${c.heading}] ` : ''}${String(c.content ?? '')}`).join('\n').slice(0, 480)
      return {
        id,
        relPath,
        chunkCount: Number(row.chunk_count ?? 0),
        cachedSummary,
        preview,
      }
    })

    const sourceDigest = createHash('sha256').update(digestParts.join('\n')).digest('hex').slice(0, 24)
    return { collection, sourceDigest, documents }
  }
}
