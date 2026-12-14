/** Pet ZIP request validation and recovery after HTTP or local file failures. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ROUTE_PATH } from '../../shared/constants.ts';
import { importPetPack, MAX_PACK_BYTES } from './pack-import.ts';

const archive = new File([new Uint8Array([80, 75, 3, 4])], 'pet.zip');

describe('pet ZIP import', () => {
  test('posts raw archive bytes and retains the imported ids', async () => {
    let calls = 0;
    const transport: typeof fetch = async (url, init) => {
      calls++;
      assert.equal(url, ROUTE_PATH + '/packs/import');
      assert.equal(init?.method, 'POST');
      assert.deepEqual(init?.headers, { 'content-type': 'application/json' });
      assert.deepEqual(JSON.parse(String(init?.body)), { archive: 'UEsDBA==' });
      return Response.json({ ok: true, ids: ['lulu-import-test'], existing: false });
    };
    assert.deepEqual(await importPetPack(archive, transport), { ok: true, ids: ['lulu-import-test'], existing: false });
    assert.equal(calls, 1);
  });

  test('reports duplicate imports without creating another copy', async () => {
    assert.deepEqual(await importPetPack(archive, async () => Response.json({
      ok: true, ids: ['lulu-import-test'], existing: true,
    })), { ok: true, ids: ['lulu-import-test'], existing: true });
  });

  test('rejects oversized or empty archives before reading or sending them', async () => {
    const noRead = async (): Promise<ArrayBuffer> => { assert.fail('must not read'); };
    const noFetch: typeof fetch = async () => { assert.fail('must not send'); };
    assert.deepEqual(await importPetPack({ size: MAX_PACK_BYTES + 1, arrayBuffer: noRead }, noFetch), {
      ok: false, message: 'pack-too-large',
    });
    assert.deepEqual(await importPetPack({ size: 0, arrayBuffer: noRead }, noFetch), { ok: false, message: 'pack-invalid' });
  });

  test('reports unavailable files without starting an import', async () => {
    assert.deepEqual(await importPetPack({
      size: 4, arrayBuffer: async () => { throw new Error('file removed'); },
    }, async () => { assert.fail('must not send'); }), { ok: false, message: 'pack-failed' });
  });

  test('retains declared host failures, including non-success HTTP responses', async () => {
    for (const message of ['pack-invalid', 'pack-too-large', 'pack-incomplete', 'pack-failed']) {
      assert.deepEqual(await importPetPack(archive, async () => Response.json({ ok: false, message }, { status: 400 })), {
        ok: false, message,
      });
    }
  });

  test('rejects malformed success responses and private host diagnostics', async () => {
    for (const body of [null, {}, { ok: true }, { ok: true, ids: [], existing: false },
      { ok: true, ids: [42], existing: false }, { ok: true, ids: ['a'] },
      { ok: false, message: 'private path' }]) {
      assert.deepEqual(await importPetPack(archive, async () => Response.json(body)), { ok: false, message: 'pack-failed' });
    }
    assert.deepEqual(await importPetPack(archive, async () => new Response('not json')), { ok: false, message: 'pack-failed' });
    assert.deepEqual(await importPetPack(archive, async () => Response.json({
      ok: true, ids: ['a'], existing: false,
    }, { status: 500 })), { ok: false, message: 'pack-failed' });
  });

  test('distinguishes a lost response so the UI can explain safe deduplicated retry', async () => {
    assert.deepEqual(await importPetPack(archive, async () => { throw new Error('offline'); }), {
      ok: false, message: 'pack-network',
    });
  });
});
