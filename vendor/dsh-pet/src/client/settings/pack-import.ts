/** ZIP import for pet packs; host validation owns extraction and publication. */
import type { ChangeEvent, FunctionComponent } from 'react';
import { bytesToBase64 } from '../../shared/chat/encode.ts';
import { ROUTE_PATH } from '../../shared/constants.ts';
import type { SettingsRuntime } from './runtime.ts';

/** Maximum compressed archive size accepted by the host. */
export const MAX_PACK_BYTES = 64 * 1024 * 1024;

/** Stable import failures displayed through the settings dictionaries. */
export type PackImportFailure = 'pack-invalid' | 'pack-too-large' | 'pack-incomplete' | 'pack-failed' | 'pack-network';

/** Successful imports identify the new pets; repeated archives retain their existing copies. */
export type PackImportResult =
  | { ok: true; ids: string[]; existing: boolean }
  | { ok: false; message: PackImportFailure };

/**
 * Send one archive to the host. A network failure can follow a completed import;
 * retrying the same archive is safe because the host deduplicates its content.
 * @param file - Selected ZIP archive; oversized files are rejected before reading.
 * @param fetchImpl - HTTP transport, defaulting to browser fetch.
 * @returns Validated import result or a localized failure code.
 */
export async function importPetPack(
  file: Pick<File, 'size' | 'arrayBuffer'>,
  fetchImpl: typeof fetch = fetch,
): Promise<PackImportResult> {
  if (file.size > MAX_PACK_BYTES) return { ok: false, message: 'pack-too-large' };
  if (file.size === 0) return { ok: false, message: 'pack-invalid' };
  let archive: string;
  try {
    archive = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    // File access can fail if the selected file becomes unavailable.
    return { ok: false, message: 'pack-failed' };
  }
  let response: Response;
  try {
    response = await fetchImpl(ROUTE_PATH + '/packs/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ archive }),
    });
  } catch (error) {
    // The host deduplicates archives, including retries after a lost response.
    return { ok: false, message: 'pack-network' };
  }
  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== 'object' || body === null) return { ok: false, message: 'pack-failed' };
  if (response.ok && 'ok' in body && body.ok === true && 'ids' in body && Array.isArray(body.ids)
    && body.ids.length > 0 && body.ids.every((id): id is string => typeof id === 'string' && id.length > 0)
    && 'existing' in body && typeof body.existing === 'boolean') {
    return { ok: true, ids: body.ids, existing: body.existing };
  }
  if ('ok' in body && body.ok === false && 'message' in body) {
    switch (body.message) {
      case 'pack-invalid':
      case 'pack-too-large':
      case 'pack-incomplete':
      case 'pack-failed':
        return { ok: false, message: body.message };
    }
  }
  return { ok: false, message: 'pack-failed' };
}

/** Callbacks keep imports serialized with the surrounding settings writer. */
export interface PackImportProps {
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onImported: () => void;
}

/**
 * Create the ZIP selector and its persistent import result notice.
 * @param rt - Host-injected React capabilities and translations.
 * @returns Stable component type; settings reload only after a successful import.
 */
export function makePackImport(rt: SettingsRuntime): FunctionComponent<PackImportProps> {
  const { h, useState, useEffect, useRef, t } = rt;
  return function PackImport({ disabled, onBusy, onImported }) {
    const input = useRef<HTMLInputElement | null>(null);
    const pending = useRef(false);
    const alive = useRef(true);
    const [active, setActive] = useState(false);
    const [result, setResult] = useState<PackImportResult | null>(null);
    useEffect(() => {
      alive.current = true;
      return () => { alive.current = false; };
    }, []);

    const run = async (file: File): Promise<void> => {
      if (disabled || pending.current) return;
      pending.current = true;
      setActive(true);
      setResult(null);
      onBusy(true);
      try {
        const next = await importPetPack(file);
        if (!alive.current) return;
        setResult(next);
        if (next.ok) onImported();
      } finally {
        pending.current = false;
        if (alive.current) {
          setActive(false);
          onBusy(false);
        }
      }
    };

    const message = result === null ? '' : result.ok
      ? t(result.existing ? 'packImportExisting' : 'packImportSuccess').replace('{n}', String(result.ids.length))
      : t(result.message);
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        h('div', {
          className: 'dsh-pet-cfg__actions',
          children: [
            h('button', {
              type: 'button',
              className: 'dsh-pet-cfg__btn',
              disabled: disabled || active,
              onClick: () => {
                if (!disabled && !pending.current && window.confirm(t('packImportConfirm'))) input.current?.click();
              },
              children: t(active ? 'packImporting' : 'packImport'),
            }, 'select'),
            h('input', {
              ref: input,
              type: 'file',
              accept: '.zip,application/zip,application/x-zip-compressed',
              hidden: true,
              disabled: disabled || active,
              onChange: (event: ChangeEvent<HTMLInputElement>) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void run(file);
              },
            }, 'file'),
          ],
        }, 'actions'),
        h('p', { className: 'dsh-pet-cfg__note', children: t('packImportHint') }, 'hint'),
        h('p', {
          role: result !== null && !result.ok ? 'alert' : 'status',
          className: 'dsh-pet-cfg__msg' + (result !== null && !result.ok ? ' is-err' : ''),
          style: { minHeight: '18px', margin: 0 },
          children: message,
        }, 'result'),
      ],
    });
  };
}
