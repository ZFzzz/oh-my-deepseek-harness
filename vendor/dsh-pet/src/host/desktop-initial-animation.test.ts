/** Pending animation requests survive the desktop renderer's initial state sync. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const events = readFileSync(new URL('../../runtime/electron-helper/events.js', import.meta.url), 'utf8');

test('initial sync plays only the current accepted request', async () => {
  for (const scenario of ['accepted', 'ended', 'superseded'] as const) {
    const played: string[] = [];
    const leaf = { counter: 1, data: { name: 'wave', playbackId: 'first' } };
    const latest = scenario === 'superseded'
      ? { counter: 2, data: { name: 'wave', playbackId: 'second' } }
      : leaf;
    class Sprite {}
    const sprite = {
      pet: { id: 'lulu' },
      onMenuAction: (action: { playbackId: string }) => played.push(action.playbackId),
    };
    const context = {
      PetSprite: Sprite,
      BASE: 'http://localhost',
      STATE_URL: 'http://localhost/state',
      sprites: [sprite],
      S: {
        readAnim: (value: typeof leaf) => value.data,
        fetchState: async () => ({ pets: { lulu: { anim: latest } } }),
      },
      fetch: async () => ({ ok: true, json: async () => ({ petId: 'lulu', status: scenario === 'ended' ? 'ended' : 'accepted' }) }),
    };
    const apply = runInNewContext(`${events}\napplyInitialAnimLeaf`, context) as (petId: string, leaf: unknown) => Promise<void>;
    await apply('lulu', leaf);
    assert.deepEqual(played, scenario === 'accepted' ? ['first'] : [], scenario);
  }
});
