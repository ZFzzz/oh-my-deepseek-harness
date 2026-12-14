/** Python requests pass the actual animation route's lock gate. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createPetLookup } from '../host/plugin/pet-lookup.ts';
import { PollStateStore } from '../host/state.ts';
import { PlaybackStore } from '../host/playback.ts';
import { handleMotionRoutes } from '../host/routes/motion.ts';
import type { PetRouteDeps } from '../host/routes/types.ts';

test('Python play with a lock reaches the real animation gate as its owner', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pet-python-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPaths = { defaultFile: join(dir, 'default.jsonc'), userFile: join(dir, 'user.jsonc'), petDir: join(dir, 'pet') };
  writeFileSync(configPaths.defaultFile, JSON.stringify({ pets: [{ id: 'p', name: 'P', display: 'desktop' }],
    animations: { idle: ['i'], turn: [], drag: [], clicks: [], moves: { default: {}, actions: [] }, categories: [], events: {} } }));
  const state = new PollStateStore();
  const lookup = createPetLookup({ state, configPaths });
  const acquired = lookup.lock.acquire({ petId: 'p' });
  assert.equal(acquired.ok, true);
  if (!acquired.ok) return;
  const code = `import sys\nfrom unittest.mock import patch\nfrom pet_client import PetClient\nclass Response:\n status=200\n def __enter__(self): return self\n def __exit__(self,*args): pass\n def read(self): return b'{"ok":true}'\ndef capture(request, timeout):\n print(request.full_url)\n return Response()\nwith patch('pet_client.urlopen', capture): PetClient('http://localhost/dsh-pet-7340').play('p','i','desktop',sys.argv[1])`;
  const integrationDir = fileURLToPath(new URL('.', import.meta.url));
  const url = new URL(execFileSync('python3', ['-c', code, acquired.lockId], { cwd: integrationDir, encoding: 'utf8' }).trim());
  const deps = { ...lookup, configPaths, state, playback: new PlaybackStore() } as PetRouteDeps;
  const call = (target: URL) => handleMotionRoutes(deps, { rest: 'anim', method: 'POST', url: target, body: JSON.stringify({ name: 'i' }) });
  const response = await call(url);
  assert.equal(response?.kind, 'json');
  if (response?.kind !== 'json') return;
  assert.equal(response.obj.ok, true);
  assert.equal(typeof response.obj.playbackId, 'string');
  url.searchParams.delete('lock');
  const denied = await call(url);
  assert.equal(denied?.kind, 'json');
  if (denied?.kind === 'json') assert.equal(denied.obj.reason, 'lock-required');
});
