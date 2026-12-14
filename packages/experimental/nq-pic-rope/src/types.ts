/**
 * Wire contracts for the NQ picture rope: an image clipboard backed by durable
 * host storage. Items are images only; the panel captures, imports, pastes,
 * copies, drags, and deletes them. Image bytes travel as base64 only on the
 * add/read endpoints; every listing stays metadata-only.
 * @module @deepseek-ai/dsh-nq-pic-rope/types
 */

/** Image formats the rope accepts; each maps to one stored file extension. */
export type PicRopeImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/** Where one retained image entered the rope. */
export type PicRopeImageSource = 'capture' | 'paste' | 'import'

/** One stored screenshot or imported image. */
export interface PicRopeImageItem {
  /** Stable random identity; also the stored file's base name. */
  readonly id: string
  /** Discriminant kept for forward-compatible readers. */
  readonly kind: 'image'
  /** Stored image format. */
  readonly mime: PicRopeImageMime
  /** Decoded image size in bytes. */
  readonly bytes: number
  /** Pixel width reported by the capture side, when known. */
  readonly width?: number
  /** Pixel height reported by the capture side, when known. */
  readonly height?: number
  /** Optional user-facing label, bounded by `maxLabelChars`. */
  readonly label?: string
  /** How the image entered the rope. */
  readonly source: PicRopeImageSource
  /** Capture time, Unix milliseconds. */
  readonly createdAt: number
  /** SHA-256 of the stored bytes, lowercase hex; the dedupe key. */
  readonly sha256: string
}

/** Why an image add was refused; nothing was written on any failure. */
export type PicRopeAddImageFailure =
  | 'invalid-image'
  | 'invalid-label'
  | 'too-many-items'
  | 'image-too-large'
  | 'storage-full'
  | 'io-error'

/** Metadata-only listing of every retained image, newest first. */
export interface PicRopeListResult {
  /** Every retained image; image bytes are never included. */
  readonly items: readonly PicRopeImageItem[]
}

/** One image add request; `dataBase64` is validated at the wire boundary. */
export interface PicRopeAddImageRequest {
  /** Canonical base64 of the encoded image file. */
  readonly dataBase64: string
  /** Declared image format; must belong to the accepted allowlist. */
  readonly mime: PicRopeImageMime
  /** Optional label, bounded by `maxLabelChars`. */
  readonly label?: string
  /** Optional pixel width reported by the capture side. */
  readonly width?: number
  /** Optional pixel height reported by the capture side. */
  readonly height?: number
  /** How the image entered the rope; defaults to `import`. */
  readonly source?: PicRopeImageSource
}

/** Image add result: the stored item, or a typed refusal that wrote nothing. */
export type PicRopeAddImageResult =
  | {
    readonly ok: true
    readonly item: PicRopeImageItem
    /** True when identical bytes were already retained; no second copy was written. */
    readonly reused: boolean
  }
  | { readonly ok: false; readonly code: PicRopeAddImageFailure }

/** One image read request. */
export interface PicRopeGetImageRequest {
  /** Identity of a stored image item. */
  readonly id: string
}

/** Why an image read failed. */
export type PicRopeImageFailure = 'not-found' | 'io-error'

/** Image read result: re-encoded bytes, or a typed failure. */
export type PicRopeGetImageResult =
  | { readonly ok: true; readonly dataBase64: string; readonly mime: PicRopeImageMime }
  | { readonly ok: false; readonly code: PicRopeImageFailure }

/** One item removal request. */
export interface PicRopeRemoveRequest {
  /** Identity of the item to remove. */
  readonly id: string
}

/** Removal result; storage failures throw a typed `PicRopeStorageError`. */
export interface PicRopeRemoveResult {
  /** Whether a retained item was removed. */
  readonly removed: boolean
}

/** One batch removal request; unknown ids and duplicate ids are skipped. */
export interface PicRopeBatchRequest {
  /** Target item identities. */
  readonly ids: readonly string[]
}

/** Batch result; storage failures throw a typed `PicRopeStorageError`. */
export interface PicRopeBatchResult {
  /** How many retained images were removed. */
  readonly removed: number
}

/** Result of clearing every retained image. */
export interface PicRopeClearResult {
  /** How many retained images were removed. */
  readonly removed: number
}
