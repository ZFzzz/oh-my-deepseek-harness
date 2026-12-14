/** Browser download operations and FIFO modal state shared by menu actions and `/export`. */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SESSION_LOG_EXPORT_ROUTE, SESSION_MARKDOWN_EXPORT_ROUTE } from '../routes.ts'

/** Download phases presented by the shared modal. */
export type SessionLogDownloadStatus = 'downloading' | 'success' | 'error'

/** Export artifact formats offered by the download controller. */
export type SessionLogDownloadFormat = 'zip' | 'markdown'

/** One Session's current download-dialog state. */
export interface SessionLogDownloadEntry {
  /** Initiation order of this operation; repeated in-flight requests keep it. */
  readonly order: number
  readonly open: boolean
  readonly status: SessionLogDownloadStatus
  readonly error: string | null
  /** Artifact this operation downloads; the modal copy follows it. */
  readonly format: SessionLogDownloadFormat
}

/** Authoritative download states; open entries display in initiation order across Sessions. */
export interface SessionLogDownloadState {
  bySession: Record<string, SessionLogDownloadEntry | undefined>
}

/** HTTP carrier for the export route. */
type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>
type Save = (url: string, filename: string) => void

const INITIAL: SessionLogDownloadState = { bySession: {} }

/**
 * Collapse an untrusted Session id into the filename convention owned by the host endpoint.
 * @param sessionId - Session whose archive is downloaded.
 * @returns one safe browser download filename.
 */
export function sessionLogZipFilename(sessionId: SessionId): string {
  return `dsh-session-${String(sessionId).replace(/[^A-Za-z0-9_-]/g, '_')}.zip`
}

/**
 * Collapse an untrusted Session id into the Markdown filename convention.
 * @param sessionId - Session whose transcript is downloaded.
 * @returns one safe browser download filename.
 */
export function sessionLogMarkdownFilename(sessionId: SessionId): string {
  return `dsh-session-${String(sessionId).replace(/[^A-Za-z0-9_-]/g, '_')}.md`
}

/**
 * Hand a Host download route to the browser download manager, which resolves it
 * against the document's own base.
 * @param url - document-relative Host download route.
 * @param filename - browser download filename.
 */
export function downloadUrl(url: string, filename: string): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Owns one in-flight browser download per Session and publishes modal state. */
export class SessionLogDownloadController {
  /** Stable snapshot source for the root modal and menu availability. */
  readonly store: SnapshotStore<SessionLogDownloadState> = createSnapshotStore(INITIAL)

  private readonly active = new Map<SessionId, {
    readonly abort: AbortController
    readonly done: Promise<void>
    readonly format: SessionLogDownloadFormat
  }>()
  private disposed = false
  private nextOrder = 0

  /**
   * @param fetcher - HTTP carrier used to read the host-streamed ZIP.
   * @param save - browser save operation.
   */
  constructor(
    private readonly fetcher: Fetch = (input, init) => fetch(input, init),
    private readonly save: Save = downloadUrl,
  ) {}

  /**
   * Download one Session tree as ZIP; concurrent gestures for the same Session
   * and format share one operation, while a Markdown gesture supersedes the
   * in-flight ZIP. Different Sessions run concurrently; each new operation
   * joins the modal FIFO.
   * @param sessionId - root Session whose ZIP includes descendants and attachments.
   * @returns after the browser save starts, an error state is published, or a late post-disposal request is ignored.
   */
  download(sessionId: SessionId): Promise<void> {
    return this.start(sessionId, 'zip')
  }

  /**
   * Download one Session transcript as Markdown; concurrent gestures for the
   * same Session and format share one operation, while a ZIP gesture
   * supersedes the in-flight Markdown download.
   * @param sessionId - Session whose transcript is downloaded.
   * @returns after the browser save starts, an error state is published, or a late post-disposal request is ignored.
   */
  downloadMarkdown(sessionId: SessionId): Promise<void> {
    return this.start(sessionId, 'markdown')
  }

  /** Begin or join one Session's download in the requested format. */
  private start(sessionId: SessionId, format: SessionLogDownloadFormat): Promise<void> {
    const existing = this.active.get(sessionId)
    if (existing !== undefined) {
      if (existing.format === format) return existing.done
      existing.abort.abort()
    }
    if (this.disposed) return Promise.resolve()
    const abort = new AbortController()
    const done = this.run(sessionId, format, abort.signal, this.nextOrder++).finally(() => {
      // A superseded operation settles late; only the resident one clears the seat.
      if (this.active.get(sessionId)?.abort === abort) this.active.delete(sessionId)
    })
    this.active.set(sessionId, { abort, done, format })
    return done
  }

  /**
   * Close one Session's dialog without cancelling an in-flight browser download.
   * @param sessionId - Session whose modal closes.
   */
  dismiss(sessionId: SessionId): void {
    const current = this.store.getSnapshot().bySession[String(sessionId)]
    if (current === undefined || !current.open) return
    this.publish(sessionId, { ...current, open: false })
  }

  /**
   * Abort active fetches and reach quiescence.
   * @returns after every active operation settles.
   */
  async dispose(): Promise<void> {
    this.disposed = true
    const active = [...this.active.values()]
    for (const operation of active) operation.abort.abort()
    await Promise.allSettled(active.map(operation => operation.done))
  }

  private async run(sessionId: SessionId, format: SessionLogDownloadFormat, signal: AbortSignal, order: number): Promise<void> {
    this.publish(sessionId, { order, open: true, status: 'downloading', error: null, format })
    try {
      const query = format === 'zip'
        ? new URLSearchParams({ sessionId, includeDescendants: 'true' })
        : new URLSearchParams({ sessionId })
      const route = `${format === 'zip' ? SESSION_LOG_EXPORT_ROUTE : SESSION_MARKDOWN_EXPORT_ROUTE}?${query.toString()}`
      const response = await this.fetcher(route, { method: 'HEAD', signal })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(`Export failed: HTTP ${response.status}${detail === '' ? '' : ` ${detail}`}`)
      }
      if (signal.aborted) return
      this.save(route, format === 'zip' ? sessionLogZipFilename(sessionId) : sessionLogMarkdownFilename(sessionId))
      const open = this.store.getSnapshot().bySession[String(sessionId)]?.open ?? true
      this.publish(sessionId, { order, open, status: 'success', error: null, format })
    } catch (error: unknown) {
      if (signal.aborted) return
      const open = this.store.getSnapshot().bySession[String(sessionId)]?.open ?? true
      this.publish(sessionId, { order, open, status: 'error', error: messageOf(error), format })
    }
  }

  private publish(sessionId: SessionId, entry: SessionLogDownloadEntry): void {
    this.store.update((state) => {
      state.bySession = { ...state.bySession, [String(sessionId)]: entry }
    })
  }
}
