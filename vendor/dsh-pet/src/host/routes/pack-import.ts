/** Import pet resource archives through the same serialized configuration owner as settings writes. */
import { importPetPack, MAX_PACK_BYTES, PackImportError } from '../pack-import.ts';
import type { RouteHandler } from './types.ts';
import { failResult, invalidJson, methodNotAllowed, okResult, payloadTooLarge } from './result.ts';

/** Validate the transfer envelope before decoding or publishing any imported resources. */
export const handlePackImportRoute: RouteHandler = async (deps, { rest, method, body }) => {
  if (rest !== 'packs/import') return;
  if (method !== 'POST') return methodNotAllowed();
  let input: unknown;
  try { input = JSON.parse(body ?? ''); } catch (error) { return invalidJson(); }
  if (typeof input !== 'object' || input === null || !('archive' in input) || typeof input.archive !== 'string'
    || input.archive.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(input.archive))
    return failResult('bad-request', 'pack-invalid');
  if (input.archive.length > Math.ceil(MAX_PACK_BYTES / 3) * 4) return payloadTooLarge('pack-too-large');
  try {
    const result = await importPetPack(Buffer.from(input.archive, 'base64'), deps.petConfigDir);
    deps.state.writeSection('config', {});
    return okResult({ ok: true, ...result });
  } catch (error) {
    if (error instanceof PackImportError) return failResult('bad-request', error.code);
    deps.log.warn('Pet pack import failed: ' + (error instanceof Error ? error.message : String(error)));
    return failResult('internal-error', 'pack-failed');
  }
};
