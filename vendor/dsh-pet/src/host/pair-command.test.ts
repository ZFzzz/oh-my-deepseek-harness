/** Installed files and HTTP pair receipts exercise real configuration and renderer reports. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, mock } from 'node:test';
import { findPetInstance } from './config.ts';
import { PairSceneStore, readInstalledPairManifest } from './pair-scenes.ts';
import { PollStateStore } from './state.ts';
import { displayCovers } from './surface.ts';
import { handlePairSceneRoutes } from './routes/pair-scenes.ts';
import { createPetRouter } from './routes/index.ts';
import { failResult } from './routes/result.ts';
import type { PairCommand } from '../shared/pair-command.ts';
import type { PetRouteDeps } from './routes/types.ts';

const manifest = { version: 1, width: 960, height: 540, scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
  scenes: [{ id: 'chase', file: 'pair-chase.webm', duration: 16, dialogue: [] }] };
const ebml = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]);

test('installed inspection distinguishes absence, invalid manifests, missing media and unsafe files without bundle fallback', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pet-pair-files-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const user = join(directory, 'user'); const builtin = join(directory, 'builtin');
  mkdirSync(join(builtin, 'lulu-animation'), { recursive: true }); mkdirSync(user);
  writeFileSync(join(builtin, 'lulu-animation', 'pair-scenes.json'), JSON.stringify(manifest));
  writeFileSync(join(builtin, 'lulu-animation', 'pair-chase.webm'), ebml);
  const read = () => readInstalledPairManifest({ assetRoot: 'lulu', petConfigDir: user, builtinPetDir: builtin });
  assert.equal(read().status, 'ready');
  const own = join(user, 'lulu-animation'); mkdirSync(own);
  assert.equal(read().status, 'missing');
  writeFileSync(join(own, 'pair-scenes.json'), '{'); assert.equal(read().status, 'invalid');
  writeFileSync(join(own, 'pair-scenes.json'), JSON.stringify(manifest));
  assert.equal(read().status, 'incomplete'); assert.equal(read().media[0]?.reason, 'media-missing');
  writeFileSync(join(own, 'pair-chase.webm'), 'not video'); assert.equal(read().media[0]?.reason, 'invalid-webm');
  rmSync(join(own, 'pair-chase.webm'));
  symlinkSync(join(builtin, 'lulu-animation', 'pair-chase.webm'), join(own, 'pair-chase.webm'));
  assert.equal(read().media[0]?.reason, 'unsafe-media'); assert.deepEqual(read().scenes, []);
  rmSync(join(own, 'pair-chase.webm')); writeFileSync(join(own, 'pair-chase.webm'), ebml);
  assert.equal(read().status, 'ready');
  assert.equal(readInstalledPairManifest({ assetRoot: '../lulu', petConfigDir: user }).status, 'invalid');
});

function harness(t: { after(fn: () => void): void }) {
  const directory = mkdtempSync(join(tmpdir(), 'pet-pair-http-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const configPaths = { defaultFile: fileURLToPath(new URL('../../assets/config.jsonc', import.meta.url)),
    userFile: join(directory, 'main-config.jsonc'), petDir: join(directory, 'pet') };
  mkdirSync(configPaths.petDir);
  for (const id of ['lulu', 'lumei']) writeFileSync(join(configPaths.petDir, id + '-config.json'),
    JSON.stringify({ pets: [{ id, name: id, display: 'both' }] }));
  const mediaDir = join(configPaths.petDir, 'lulu-animation'); mkdirSync(mediaDir);
  const state = new PollStateStore(); const pairScenes = new PairSceneStore(state);
  let locked = false; let sleeping = false;
  const surfaceBlocked: PetRouteDeps['surfaceBlocked'] = (cfg, id, params) => {
    const pet = findPetInstance(cfg, id)?.pet;
    return pet && displayCovers(params.get('surface') as 'web' | 'desktop', String(pet.display)) ? null : failResult('pet-not-displayed', 'hidden');
  };
  const deps: Parameters<typeof handlePairSceneRoutes>[0] = {
    pairScenes, configPaths, petConfigDir: configPaths.petDir, surfaceBlocked,
    lockBlocked: () => locked ? failResult('locked', 'locked') : null,
    sleepBlocked: () => sleeping ? failResult('sleeping', 'sleeping') : null,
    requirePet: (params, get) => {
      const cfg = get(); const petId = params.get('pet') ?? ''; const found = findPetInstance(cfg, petId);
      if (!found) return { ok: false, res: failResult('unknown-pet', 'missing') };
      const blocked = surfaceBlocked(cfg, petId, params);
      return blocked ? { ok: false, res: blocked } : { ok: true, petId, ...found };
    },
  };
  // The tested router paths only consume the explicitly supplied pair/discovery dependencies.
  const router = createPetRouter(deps as PetRouteDeps);
  const call = async (query = '?pet=lulu&surface=web', body: unknown = { partnerId: 'lumei', sceneId: 'chase' }, method = 'POST', rest = 'pair-scene') => {
    const response = await handlePairSceneRoutes(deps, { url: new URL('http://localhost/' + rest + query), rest, method, body: JSON.stringify(body) });
    assert.ok(response?.kind === 'json');
    return response.obj as PairCommand & { ok: boolean; reason?: string; cause?: string; claimed?: boolean };
  };
  const install = () => { writeFileSync(join(mediaDir, 'pair-scenes.json'), JSON.stringify(manifest)); writeFileSync(join(mediaDir, 'pair-chase.webm'), ebml); };
  const availability = (clientId = 'web:one', available = true) => call('?surface=web', { clientId,
    pets: [{ id: 'lulu', available }, { id: 'lumei', available }] }, 'POST', 'pair-scene/availability');
  return { call, state, pairScenes, install, availability, mediaDir, configPaths,
    router,
    lock: () => { locked = true; }, sleep: () => { sleeping = true; } };
}

test('HTTP requires a single surface, installed media, real identities and live participants before acceptance', async t => {
  const h = harness(t);
  for (const surface of ['', 'any', 'both', 'WEB']) assert.equal((await h.call('?pet=lulu&surface=' + surface)).reason, 'bad-request');
  assert.equal((await h.call()).cause, 'manifest-missing');
  writeFileSync(join(h.mediaDir, 'pair-scenes.json'), JSON.stringify(manifest));
  assert.equal((await h.call()).reason, 'unknown-animation');
  h.install(); assert.equal((await h.call()).status, 'rejected');
  await h.availability();
  assert.equal((await h.call('?pet=lulu&surface=web', { partnerId: 'lulu', sceneId: 'chase' })).reason, 'bad-request');
  assert.equal((await h.call('?pet=lumei&surface=web', { partnerId: 'lulu', sceneId: 'chase' })).reason, 'bad-request');
  assert.equal((await h.call('?pet=lulu&surface=desktop')).status, 'rejected');
  const accepted = await h.call(); assert.equal(accepted.ok, true); assert.equal(accepted.status, 'accepted');
  assert.equal((h.state.read().sections.pairScene.data as { web: PairCommand }).web.status, 'accepted');
});

test('work-together is rejected before queuing and leaves an active ordinary scene intact', async t => {
  const h = harness(t); h.install(); await h.availability();
  writeFileSync(join(h.mediaDir, 'pair-scenes.json'), JSON.stringify({ ...manifest, scenes: [
    ...manifest.scenes, { id: 'work-together', file: 'pair-work-together.webm', duration: 10, dialogue: [] },
  ] }));
  writeFileSync(join(h.mediaDir, 'pair-work-together.webm'), ebml);
  const active = await h.call();
  const rejected = await h.call('?pet=lulu&surface=web', { partnerId: 'lumei', sceneId: 'work-together' });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'work-status-required');
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.playbackId, undefined);
  assert.equal(h.pairScenes.get(active.playbackId)?.status, 'accepted');
  assert.equal((h.state.read().sections.pairScene.data as { web: PairCommand }).web.playbackId, active.playbackId);
});

test('the assembled router exposes discovery and the complete pair receipt lifecycle without a model', async t => {
  const h = harness(t); h.install();
  const route = async (rest: string, method: string, query = '', body?: unknown) => {
    const response = await h.router(new URL('http://localhost/dsh-pet-7340/' + rest + query), rest, method,
      body === undefined ? undefined : JSON.stringify(body));
    assert.ok(response.kind === 'json');
    return response.obj as Record<string, unknown>;
  };
  const catalog = await route('actions', 'GET', '?pet=lulu');
  assert.equal(catalog.ok, true);
  assert.equal((catalog.pets as Array<{ pairScenes: Array<{ id: string }> }>)[0]?.pairScenes[0]?.id, 'chase');
  await route('pair-scene/availability', 'POST', '?surface=web', { clientId: 'router:one', pets: [
    { id: 'lulu', available: true }, { id: 'lumei', available: true }] });
  const accepted = await route('pair-scene', 'POST', '?pet=lulu&surface=web', { partnerId: 'lumei', sceneId: 'chase' });
  assert.equal(accepted.status, 'accepted');
  const receipt = { clientId: 'router:one', playbackId: accepted.playbackId };
  assert.equal((await route('pair-scene/claim', 'POST', '?surface=web', receipt)).claimed, true);
  for (const status of ['playing', 'ended']) {
    await route('pair-scene/report', 'POST', '?surface=web', { ...receipt, status });
    assert.equal((await route('pair-scene', 'GET', '?playbackId=' + accepted.playbackId)).status, status);
  }
});

test('only the selected renderer claims once; first-frame reports and every terminal status remain observable', async t => {
  const h = harness(t); h.install(); await h.availability(); await h.availability('web:two');
  for (const final of ['ended', 'failed', 'rejected'] as const) {
    const accepted = await h.call(); const playbackId = accepted.playbackId;
    const telemetry = (endpoint: 'claim' | 'report', clientId: string, status?: string) => h.call('?surface=web', { clientId, playbackId, status }, 'POST', 'pair-scene/' + endpoint);
    assert.equal((await telemetry('claim', 'web:two')).claimed, false);
    assert.equal((await telemetry('claim', 'web:one')).claimed, true);
    assert.equal((await telemetry('claim', 'web:one')).claimed, false);
    assert.equal((await h.call('?playbackId=' + playbackId, undefined, 'GET')).status, 'accepted');
    await telemetry('report', 'web:one', 'playing');
    assert.equal((await h.call('?playbackId=' + playbackId, undefined, 'GET')).status, 'playing');
    const oldSnapshot = h.state.read().sections.pairScene.data as { web: PairCommand };
    await h.availability();
    assert.equal(h.pairScenes.get(playbackId)?.status, 'playing');
    await telemetry('report', 'web:one', final);
    assert.equal(oldSnapshot.web.status, 'playing');
    await telemetry('report', 'web:one', 'playing');
    assert.equal((await h.call('?playbackId=' + playbackId, undefined, 'GET')).status, final);
  }
});

test('cancellation is exact and survives late ended reports, hidden pets and superseding requests', async t => {
  const h = harness(t); h.install(); await h.availability();
  const first = await h.call();
  await h.call('?surface=web', { clientId: first.clientId, playbackId: first.playbackId }, 'POST', 'pair-scene/claim');
  const second = await h.call();
  assert.equal(h.pairScenes.get(first.playbackId)?.status, 'cancelled');
  assert.equal((await h.call('?surface=desktop&playbackId=' + second.playbackId, undefined, 'DELETE')).reason, 'unknown-playback');
  writeFileSync(join(h.configPaths.petDir, 'lulu-config.json'), JSON.stringify({ pets: [{ id: 'lulu', display: 'none' }] }));
  assert.equal((await h.call('?surface=web&playbackId=' + second.playbackId, undefined, 'DELETE')).status, 'cancelled');
  await h.call('?surface=web', { clientId: first.clientId, playbackId: first.playbackId, status: 'ended' }, 'POST', 'pair-scene/report');
  assert.equal(h.pairScenes.get(first.playbackId)?.status, 'cancelled');
});

test('sleep and locks block requests, and stale renderer availability never counts as actual playback', async t => {
  const h = harness(t); h.install(); await h.availability();
  h.lock(); assert.equal((await h.call()).reason, 'locked');
  const sleeping = harness(t); sleeping.install(); await sleeping.availability(); sleeping.sleep(); assert.equal((await sleeping.call()).reason, 'sleeping');
  const fresh = harness(t); fresh.install(); await fresh.availability(); const accepted = await fresh.call();
  const now = Date.now(); mock.method(Date, 'now', () => now + 9000); t.after(() => mock.restoreAll());
  assert.equal(fresh.pairScenes.get(accepted.playbackId)?.status, 'failed');
  assert.equal(fresh.pairScenes.get(accepted.playbackId)?.reason, 'renderer-timeout');
});
