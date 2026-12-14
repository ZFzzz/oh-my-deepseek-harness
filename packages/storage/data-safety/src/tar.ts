/**
 * Minimal USTAR archive writer/reader for data-safety backups. Deliberately
 * dependency-free: only regular files and directories, no symlinks, no PAX or
 * GNU extensions, so a hostile archive cannot smuggle links or long-name
 * tricks past the reader.
 * @module @deepseek-ai/dsh-data-safety/tar
 */

const BLOCK = 512
const NAME_MAX = 100
const PREFIX_MAX = 155

/** One archive member supplied to {@link createTar}. */
export interface TarEntry {
  /** Member path, POSIX separators, relative, no `.` or `..` segments. */
  readonly path: string
  /** File content; empty for directories. */
  readonly bytes: Uint8Array
  /** Whether the member is a directory. */
  readonly directory?: boolean
  /** Unix epoch seconds stored as mtime; defaults to 0 for reproducibility. */
  readonly mtime?: number
}

/** One archive member produced by {@link readTar}. */
export interface TarReadEntry {
  /** Member path exactly as stored, already validated safe. */
  readonly path: string
  /** File content; empty for directories. */
  readonly bytes: Uint8Array
  /** Whether the member is a directory. */
  readonly directory: boolean
}

/** A malformed or unsupported archive; nothing was extracted. */
export class TarFormatError extends Error {
  /**
   * @param message - human-readable rejection reason.
   */
  constructor(message: string) {
    super(message)
    this.name = 'TarFormatError'
  }
}

/** Write one octal field padded with leading zeros and a trailing NUL/space. */
function octal(value: number, width: number): Uint8Array {
  const text = value.toString(8)
  if (text.length > width - 1) throw new TarFormatError(`value ${String(value)} exceeds ${String(width)}-byte octal field`)
  const field = new Uint8Array(width)
  field.set(new TextEncoder().encode(text.padStart(width - 1, '0')), 0)
  field[width - 1] = 0
  return field
}

/** Read one octal field, tolerating trailing NUL/space padding. */
function readOctal(field: Uint8Array): number {
  const text = new TextDecoder().decode(field).replace(/[\0 ]+$/u, '').trim()
  if (text.length === 0) return 0
  if (!/^[0-7]+$/u.test(text)) throw new TarFormatError('non-octal header field')
  return Number.parseInt(text, 8)
}

/** Split a long path into USTAR prefix/name at a `/` boundary. */
function splitName(path: string): { name: string; prefix: string } {
  const encoded = new TextEncoder().encode(path)
  if (encoded.length <= NAME_MAX) return { name: path, prefix: '' }
  for (let index = path.length - 1; index > 0; index -= 1) {
    if (path[index] !== '/') continue
    const name = path.slice(index + 1)
    const prefix = path.slice(0, index)
    if (new TextEncoder().encode(name).length <= NAME_MAX && new TextEncoder().encode(prefix).length <= PREFIX_MAX) {
      return { name, prefix }
    }
  }
  throw new TarFormatError(`path too long for USTAR: ${path}`)
}

/** Reject paths that could escape the extraction root. */
function assertSafePath(path: string): void {
  if (path.length === 0 || path.startsWith('/') || /^[a-zA-Z]:/u.test(path)) {
    throw new TarFormatError(`unsafe archive path: ${path}`)
  }
  const segments = path.split('/')
  if (segments.some(segment => segment === '..' || segment === '.' || segment.length === 0)) {
    throw new TarFormatError(`unsafe archive path: ${path}`)
  }
}

/** Build one 512-byte USTAR header with its checksum. */
function header(entry: TarEntry): Uint8Array {
  assertSafePath(entry.path)
  const { name, prefix } = splitName(entry.path)
  const block = new Uint8Array(BLOCK)
  const encoder = new TextEncoder()
  const write = (offset: number, text: string, width: number): void => {
    const bytes = encoder.encode(text)
    if (bytes.length > width) throw new TarFormatError(`header field overflow: ${text}`)
    block.set(bytes, offset)
  }
  write(0, name, NAME_MAX)
  block.set(octal(0o644, 8), 100)
  block.set(octal(0, 8), 108)
  block.set(octal(0, 8), 116)
  block.set(octal(entry.directory === true ? 0 : entry.bytes.length, 12), 124)
  block.set(octal(entry.mtime ?? 0, 12), 136)
  block.set(new Uint8Array(8).fill(0x20), 148)
  block[156] = entry.directory === true ? 0x35 : 0x30
  write(257, 'ustar\0', 6)
  write(263, '00', 2)
  write(345, prefix, PREFIX_MAX)
  let sum = 0
  for (const byte of block) sum += byte
  // USTAR checksum field: six octal digits, NUL, space.
  const field = new Uint8Array(8)
  field.set(octal(sum, 7), 0)
  field[7] = 0x20
  block.set(field, 148)
  return block
}

/**
 * Serialize entries into one USTAR archive with the two-block terminator.
 * @param entries - members in intended archive order.
 * @returns the complete archive bytes.
 * @throws TarFormatError when a path is unsafe or too long, or a size overflows.
 */
export function createTar(entries: readonly TarEntry[]): Uint8Array {
  const chunks: Uint8Array[] = []
  let total = 0
  const push = (bytes: Uint8Array): void => {
    chunks.push(bytes)
    total += bytes.length
  }
  for (const entry of entries) {
    push(header(entry))
    if (entry.directory === true) continue
    push(entry.bytes)
    const padding = (BLOCK - (entry.bytes.length % BLOCK)) % BLOCK
    if (padding > 0) push(new Uint8Array(padding))
  }
  push(new Uint8Array(BLOCK * 2))
  const archive = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    archive.set(chunk, offset)
    offset += chunk.length
  }
  return archive
}

/**
 * Parse one USTAR archive, validating checksums and rejecting links, PAX/GNU
 * extensions, absolute paths, and traversal segments.
 * @param archive - complete archive bytes including the terminator.
 * @returns members in archive order.
 * @throws TarFormatError on any malformed, unsupported, or unsafe member.
 */
export function readTar(archive: Uint8Array): TarReadEntry[] {
  const entries: TarReadEntry[] = []
  const decoder = new TextDecoder()
  let offset = 0
  let terminated = false
  while (offset + BLOCK <= archive.length) {
    const block = archive.subarray(offset, offset + BLOCK)
    if (block.every(byte => byte === 0)) {
      terminated = true
      break
    }
    let sum = 0
    for (let index = 0; index < BLOCK; index += 1) {
      sum += index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0)
    }
    if (sum !== readOctal(block.subarray(148, 156))) throw new TarFormatError('header checksum mismatch')
    const magic = decoder.decode(block.subarray(257, 263))
    if (magic !== 'ustar\0' && magic !== 'ustar ') throw new TarFormatError('unsupported tar magic')
    const typeflag = block[156]
    const isDirectory = typeflag === 0x35
    if (!isDirectory && typeflag !== 0x30 && typeflag !== 0) {
      throw new TarFormatError(`unsupported tar member type ${String(typeflag)}`)
    }
    const sizeField = block.subarray(124, 136)
    if (((sizeField[0] ?? 0) & 0x80) !== 0) throw new TarFormatError('base-256 size fields are not supported')
    const size = readOctal(sizeField)
    const name = decoder.decode(block.subarray(0, NAME_MAX)).replace(/\0.*$/su, '')
    const prefix = decoder.decode(block.subarray(345, 345 + PREFIX_MAX)).replace(/\0.*$/su, '')
    const path = prefix.length > 0 ? `${prefix}/${name}` : name
    assertSafePath(path)
    const contentStart = offset + BLOCK
    const contentEnd = contentStart + size
    if (contentEnd > archive.length) throw new TarFormatError('truncated tar member content')
    entries.push({
      path: isDirectory ? path.replace(/\/+$/u, '') : path,
      bytes: isDirectory ? new Uint8Array(0) : archive.slice(contentStart, contentEnd),
      directory: isDirectory,
    })
    offset = contentStart + Math.ceil(size / BLOCK) * BLOCK
  }
  if (!terminated) throw new TarFormatError('truncated tar archive: missing terminator')
  return entries
}
