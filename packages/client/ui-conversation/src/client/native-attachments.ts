/** Metadata-only composer files backed by desktop-owned upload grants. */
type Pick = { readonly token: string; readonly name: string; readonly size: number }
type Progress = { readonly loaded: number; readonly total: number }

interface AttachmentPicker {
  pick(): Promise<readonly Pick[]>
  upload(token: string, sessionId: string, mediaType?: string): Promise<unknown>
  cancel(token: string): Promise<unknown>
  release(token: string): Promise<unknown>
  onProgress(token: string, observe: (progress: Progress) => void): () => void
}

const grants = new WeakMap<File, { token: string; picker: AttachmentPicker }>()
const imageTypes: Readonly<Record<string, string>> = {
  png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
}

export function nativeAttachmentPicker(): (() => Promise<readonly File[]>) | undefined {
  const picker = (globalThis as { __DSH_ATTACHMENT_PICKER__?: AttachmentPicker }).__DSH_ATTACHMENT_PICKER__
  if (picker === undefined) return undefined
  return async () => (await picker.pick()).map(({ token, name, size }) => {
    const extension = name.split('.').at(-1)?.toLowerCase() ?? ''
    const file = new File([], name, { type: imageTypes[extension] ?? '' })
    Object.defineProperty(file, 'size', { value: size })
    grants.set(file, { token, picker })
    return file
  })
}

export function isNativeAttachment(file: File): boolean {
  return grants.has(file)
}

export function nativeAttachmentPreview(file: File): string | undefined {
  const grant = grants.get(file)
  return grant === undefined ? undefined : `/native-attachment/preview?token=${encodeURIComponent(grant.token)}`
}

export function releaseNativeAttachment(file: File): void {
  const grant = grants.get(file)
  if (grant === undefined) return
  grants.delete(file)
  void grant.picker.release(grant.token).catch(() => { /* the window may already be closed */ })
}

export async function uploadNativeAttachment(
  file: File, sessionId: string, mediaType: string | undefined, signal: AbortSignal, onProgress: (progress: Progress) => void,
): Promise<unknown> {
  const grant = grants.get(file)
  if (grant === undefined) throw new Error('Native attachment is no longer available')
  signal.throwIfAborted()
  const { picker, token } = grant
  const unsubscribe = picker.onProgress(token, onProgress)
  const cancel = () => { void picker.cancel(token).catch(() => { /* the window may already be closed */ }) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await picker.upload(token, sessionId, mediaType)
  } finally {
    unsubscribe()
    signal.removeEventListener('abort', cancel)
  }
}
