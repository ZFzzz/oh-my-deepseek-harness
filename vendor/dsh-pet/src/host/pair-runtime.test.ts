/** Native renderer eligibility exercises the shipped script with live sprite state. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { availablePair, createPairSchedule, pairRole, readPairManifest } from '../shared/pair-scenes.ts';
import { readPairCommand, type PairCommand } from '../shared/pair-command.ts';

const source = readFileSync(new URL('../../runtime/electron-helper/pair-runtime.js', import.meta.url), 'utf8');
const manifest = { version: 1, width: 960, height: 540, scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
  scenes: [{ id: 'chase', file: 'pair-chase.webm', duration: 16, dialogue: [] },
    { id: 'work-together', file: 'pair-work-together.webm', duration: 16, dialogue: [] }] };
async function harness(present = true) {
  let now = 0;
  let tick = () => {};
  let peers: (value: unknown) => void = () => {};
  let visibility: (value: { active: boolean }) => void = () => {};
  let finished: (value: { token: string; sceneId: string; failed: boolean; status?: string }) => void = () => {};
  let started: (value: { token: string }) => void = () => {};
  let restored = 0;
  let interrupts = 0;
  const statuses: Array<{ available: boolean }> = [];
  const requests: Array<{ token: string; sceneId?: string; work?: boolean }> = [];
  const http: Array<{ endpoint: string; body: Record<string, unknown> }> = [];
  const sprite = { assetRoot: 'lulu-import-abcdef123456', assetBase: '/thumb/lulu-import-abcdef123456/', pet: { id: 'lulu-import-abcdef123456' },
    el: Object.assign(new EventTarget(), { style: { visibility: '' } }), dragState: { active: false }, sleeping: false, frozen: false, chatOpen: false, todoOpen: false,
    menuOpen: false, throwRef: null, playback: null, workState: null as string | null, whisperOn: false, bubbleOn: false, envOn: false,
    receivePairCommands: null as ((value: unknown) => void) | null,
    stopMove: () => {}, stopThrow: () => {} };
  const page = { __dshPetPairWork: false, __dshPetPairTask: null as string | null, petBridge: {
    reportPairStatus: (status: { available: boolean }) => statuses.push(status),
    requestPair: (request: { token: string; sceneId?: string; work?: boolean }) => requests.push(request), interruptPair: () => { interrupts++; },
    onPairPeers: (callback: typeof peers) => { peers = callback; return () => {}; },
    onPairVisibility: (callback: typeof visibility) => { visibility = callback; return () => {}; },
    onPairFinished: (callback: typeof finished) => { finished = callback; return () => {}; },
    onPairStarted: (callback: typeof started) => { started = callback; return () => {}; },
  } };
  const attach = runInNewContext(source + '\nwindow.attachNativePair', { window: page,
    PetVisualEffects: { availablePair, createPairSchedule, pairRole, readPairManifest, readPairCommand,
      suspendPairPet: (root: { style: { visibility: string } }) => {
        const visibility = root.style.visibility; root.style.visibility = 'hidden';
        let ended = false; return () => { if (!ended) restored++; ended = true; root.style.visibility = visibility; };
      } },
    AbortController, console, performance: { now: () => now }, setInterval: (callback: () => void) => { tick = callback; return 1; },
    clearInterval: () => {}, fetch: async (url: string, options?: RequestInit) => {
      if (url.includes('/pair-scene/')) {
        http.push({ endpoint: url, body: JSON.parse(String(options?.body)) as Record<string, unknown> });
        return Response.json({ ok: true, claimed: true });
      }
      return new Response(present ? JSON.stringify(manifest) : '', { status: present ? 200 : 404 });
    },
  }) as (value: typeof sprite) => () => void;
  const dispose = attach(sprite);
  await new Promise<void>(resolve => setImmediate(resolve));
  peers([{ id: sprite.pet.id, assetRoot: sprite.assetRoot, available: true }, { id: 'lumei-import-123456abcdef', assetRoot: 'lumei-import-123456abcdef', available: true }]);
  tick();
  return { sprite, page, statuses, requests, visibility, finished, started, peers, http, dispose,
    advance: () => { now += 100000; tick(); }, tick: () => tick(), restored: () => restored, interrupts: () => interrupts };
}

test('native work scene starts only with both available pets and does not restart after interruption', async () => {
  const h = await harness();
  try {
    h.page.__dshPetPairWork = true;
    h.page.__dshPetPairTask = '整理资料';
    h.peers([{ id: h.sprite.pet.id, assetRoot: h.sprite.assetRoot, availableForWork: true, workTask: '整理资料' },
      { id: 'lumei-import-123456abcdef', assetRoot: 'lumei-import-123456abcdef', availableForWork: true, workTask: '整理资料' }]);
    h.tick();
    assert.equal(h.requests[0]?.sceneId, 'work-together'); assert.equal(h.requests[0]?.work, true);
    h.sprite.el.dispatchEvent(new Event('pointerdown'));
    h.finished({ token: h.requests[0]!.token, sceneId: 'work-together', failed: false });
    h.tick();
    assert.equal(h.requests.length, 1);
  } finally { h.dispose(); }
});

test('missing manifest never requests a scene and leaves original playback alone', async () => {
  const h = await harness(false);
  try { h.advance(); h.advance(); assert.equal(h.requests.length, 0); assert.equal(h.restored(), 0); }
  finally { h.dispose(); }
});

test('the real native renderer claims an explicit request once and waits for broker first-frame readiness', async () => {
  const h = await harness();
  try {
    const heartbeat = h.http.find(request => request.endpoint.includes('/availability'));
    assert.ok(heartbeat);
    const command: PairCommand = { playbackId: 'pair-native', petId: h.sprite.pet.id,
      partnerId: 'lumei-import-123456abcdef', assetRoot: h.sprite.assetRoot, sceneId: 'chase', surface: 'desktop',
      clientId: String(heartbeat.body.clientId), createdAt: 1, updatedAt: 1, expiresAt: Date.now() + 8000,
      status: 'accepted', manifest: readPairManifest(manifest)! };
    h.sprite.receivePairCommands?.({ desktop: { ...command, clientId: 'other-window' } });
    h.sprite.receivePairCommands?.({ desktop: command });
    h.sprite.receivePairCommands?.({ desktop: command });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(h.http.filter(request => request.endpoint.includes('/claim')).length, 1);
    assert.equal(h.requests.length, 1); assert.equal(h.requests[0]?.token, command.playbackId);
    assert.equal(h.http.filter(request => request.body.status === 'playing').length, 0);
    h.visibility({ active: true }); h.started({ token: command.playbackId });
    assert.equal(h.sprite.el.style.visibility, '');
    assert.equal(h.http.filter(request => request.body.status === 'playing').length, 1);
    h.advance();
    assert.equal(h.statuses.at(-1)?.available, true);
    assert.equal(h.requests.length, 1);
    const freshHeartbeat = h.http.filter(request => request.endpoint.includes('/availability')).at(-1); assert.ok(freshHeartbeat);
    assert.equal((freshHeartbeat.body.pets as Array<{ available: boolean }>)[0]?.available, true);
    h.finished({ token: command.playbackId, sceneId: 'chase', failed: false, status: 'ended' });
    assert.equal(h.http.at(-1)?.body.status, 'ended');
    assert.equal(h.restored(), 0);
    assert.equal(h.sprite.el.style.visibility, '');
    h.visibility({ active: false });
    assert.equal(h.restored(), 1);
    const cancelled = { ...command, playbackId: 'pair-native-cancel' };
    h.sprite.receivePairCommands?.({ desktop: cancelled });
    h.sprite.receivePairCommands?.({ desktop: { ...cancelled, status: 'cancelled' } });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(h.requests.length, 1);
    assert.equal(h.http.at(-1)?.body.status, 'cancelled');
  } finally { h.dispose(); }
});

test('all native interaction, work and sleep states report unavailable before scene scheduling', async (t) => {
  for (const flag of ['drag', 'sleep', 'lock', 'chat', 'todo', 'menu', 'reply', 'work', 'machine-work']) await t.test(flag, async () => {
    const h = await harness();
    try {
      if (flag === 'drag') h.sprite.dragState.active = true;
      else if (flag === 'sleep') h.sprite.sleeping = true;
      else if (flag === 'lock') h.sprite.frozen = true;
      else if (flag === 'chat') h.sprite.chatOpen = true;
      else if (flag === 'todo') h.sprite.todoOpen = true;
      else if (flag === 'menu') h.sprite.menuOpen = true;
      else if (flag === 'reply') h.sprite.whisperOn = true;
      else if (flag === 'work') h.sprite.workState = 'working';
      else h.page.__dshPetPairWork = true;
      h.advance();
      assert.equal(h.statuses.at(-1)?.available, false);
      assert.equal(h.requests.length, 0);
    } finally { h.dispose(); }
  });
});

test('an imported pair requests one synchronized scene and releases suspension on interrupt or cleanup', async () => {
  const h = await harness();
  h.advance();
  assert.equal(h.requests.length, 1);
  h.advance();
  assert.equal(h.requests.length, 1);
  h.visibility({ active: true });
  h.sprite.el.dispatchEvent(new Event('pointerdown'));
  assert.equal(h.restored(), 1);
  assert.ok(h.interrupts() >= 1);
  h.visibility({ active: false });
  assert.equal(h.restored(), 1);
  h.finished({ token: h.requests[0]!.token, sceneId: 'chase', failed: false });
  h.dispose();
  assert.equal(h.statuses.at(-1)?.available, false);
});
