/** Resolve a packaged HEVC-with-alpha copy of the selected WebM, including user overrides. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * @param webmPath - WebM selected by the pet asset resolver.
 * @param cache - Read-only directory of movies named after the source WebM digest.
 * @returns Matching movie path when the Tauri package contains that rendition.
 */
export async function tauriAlphaMovie(webmPath: string, cache = process.env.DSH_PET_ALPHA_CACHE): Promise<string | undefined> {
  if (!cache) return undefined;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(webmPath)) hash.update(chunk);
  const path = join(cache, hash.digest('hex') + '.mov');
  try {
    return (await stat(path)).isFile() ? path : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
