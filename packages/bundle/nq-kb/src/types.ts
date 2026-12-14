/** Shared Host/Client types for the Nous·Quest local document directory knowledge base. */

export type KbScope = 'global' | 'project'
export type KbDocStatus = 'ok' | 'error' | 'skipped'
export type KbMatchMode = 'lexical' | 'hybrid' | 'reranked'

export interface KbCollection {
  readonly id: string
  readonly name: string
  readonly rootPath: string
  readonly scope: KbScope
  readonly projectPath: string | null
  readonly description: string
  readonly autoWatch: boolean
  readonly enabled: boolean
  readonly createdAt: number
  readonly updatedAt: number
  readonly lastSyncedAt: number | null
  readonly lastError: string | null
  readonly fileCount: number
  readonly chunkCount: number
  readonly embeddedChunkCount: number
  readonly watching: boolean
}

export interface KbDocument {
  readonly id: string
  readonly collectionId: string
  readonly relPath: string
  readonly ext: string
  readonly sizeBytes: number
  readonly mtimeMs: number
  readonly status: KbDocStatus
  readonly errorMessage: string | null
  readonly chunkCount: number
  readonly updatedAt: number
}

export interface KbSearchHit {
  readonly chunkId: string
  readonly docId: string
  readonly collectionId: string
  readonly collectionName: string
  readonly relPath: string
  readonly heading: string
  readonly location: string
  readonly chunkIndex: number
  readonly snippet: string
  readonly content: string
  readonly score: number
  readonly matchMode: KbMatchMode
}

export interface KbEmbeddingConfigView {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  readonly hasApiKey: boolean
  readonly apiKeyPreview: string
}

export interface KbEmbeddingConfigInput {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  /** Omit or leave undefined to preserve the stored API key; pass empty string to clear it. */
  readonly apiKey?: string | undefined
}

export interface KbRerankConfigView {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  readonly hasApiKey: boolean
  readonly apiKeyPreview: string
}

export interface KbRerankConfigInput {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  /** Omit or leave undefined to preserve the stored API key; pass empty string to clear it. */
  readonly apiKey?: string | undefined
}

export interface KbSyncProgress {
  readonly collectionId: string
  readonly phase: 'scanning' | 'indexing' | 'embedding' | 'done' | 'error'
  readonly processed: number
  readonly total: number
  readonly currentFile?: string | undefined
  readonly added: number
  readonly updated: number
  readonly removed: number
  readonly skipped: number
  readonly errors: number
  readonly message?: string | undefined
}

export interface KbStatePayload {
  readonly collections: readonly KbCollection[]
  readonly embedding: KbEmbeddingConfigView
  readonly rerank: KbRerankConfigView
  readonly syncing: readonly KbSyncProgress[]
  readonly dbPath: string
}

export interface KbChunkReadResult {
  readonly docId: string
  readonly collectionId: string
  readonly collectionName: string
  readonly relPath: string
  readonly chunks: readonly {
    readonly chunkIndex: number
    readonly heading: string
    readonly location: string
    readonly content: string
  }[]
  readonly totalChunks: number
}

export interface KbLlmModelRef {
  readonly provider: string
  readonly model: string
}

export interface KbAvailableModelOption {
  readonly provider: string
  readonly providerName: string
  readonly model: string
  readonly label: string
}

export interface KbDocSummary {
  readonly docId: string
  readonly contentHash: string
  readonly summary: string
  readonly keyPoints: readonly string[]
  readonly tags: readonly string[]
  readonly model: string
  readonly updatedAt: number
}

export interface KbCollectionDigest {
  readonly collectionId: string
  readonly sourceDigest: string
  readonly overviewMarkdown: string
  readonly docCount: number
  readonly model: string
  readonly updatedAt: number
}

export interface KbDocDetailResult {
  readonly document: KbDocument
  readonly summary: KbDocSummary | null
  readonly chunks: readonly {
    readonly chunkIndex: number
    readonly heading: string
    readonly location: string
    readonly content: string
  }[]
}
