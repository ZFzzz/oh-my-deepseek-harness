/** Web coordinator integration with a DOM video substitute and controlled scheduler clock. */
import assert from 'node:assert/strict';
import { after, afterEach, before, mock, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { runWebPairScenes } from './pair-scenes.ts';
import type { PairArena, PairManifest, PairParticipant } from '../../shared/pair-scenes.ts';
import type { PairCommand } from '../../shared/pair-command.ts';
import { suspendPairPet } from '../../shared/pair-video.ts';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const keys = ['window', 'document', 'HTMLElement', 'HTMLVideoElement', 'AbortController', 'requestAnimationFrame', 'cancelAnimationFrame'] as const;
const originals = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const cleanups: Array<() => void> = [];
const frames = new Map<number, FrameRequestCallback>();
let sequence = 0;
const manifest: PairManifest = { version: 1, width: 960, height: 540, scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
  scenes: [{ id: 'travel', file: 'pair-travel.webm', duration: 18, dialogue: [] },
    { id: 'work-together', file: 'pair-work-together.webm', duration: 18, dialogue: [] }] };
before(() => {
  Object.defineProperties(globalThis, {
    window: { value: dom.window, configurable: true }, document: { value: dom.window.document, configurable: true },
    HTMLElement: { value: dom.window.HTMLElement, configurable: true }, HTMLVideoElement: { value: dom.window.HTMLVideoElement, configurable: true },
    AbortController: { value: dom.window.AbortController, configurable: true },
    requestAnimationFrame: { value: (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; }, configurable: true },
    cancelAnimationFrame: { value: (id: number) => frames.delete(id), configurable: true },
  });
});
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); mock.restoreAll(); frames.clear(); document.body.replaceChildren(); });
after(() => {
  dom.window.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
  }
});

async function harness(present = true, complete = true) {
  let tick = () => {};
  let now = 0;
  let busy = false;
  let task: string | null = null;
  let available = true;
  let suspended = 0;
  let restored = 0;
  mock.method(window, 'setInterval', (handler: TimerHandler) => { assert.equal(typeof handler, 'function'); tick = handler as () => void; return 1; });
  mock.method(window, 'clearInterval', () => {});
  mock.method(performance, 'now', () => now);
  mock.method(Math, 'random', () => 0);
  mock.method(dom.window.HTMLMediaElement.prototype, 'load', () => {});
  mock.method(dom.window.HTMLMediaElement.prototype, 'play', () => Promise.resolve());
  mock.method(dom.window.HTMLMediaElement.prototype, 'pause', () => {});
  const fetch = mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => String(url).includes('/pair-scene/') && options?.method === 'POST'
    ? Response.json({ ok: true, claimed: true })
    : new Response(present ? JSON.stringify(manifest) : '', { status: present ? 200 : 404 }));
  const roots: HTMLElement[] = [];
  const participant = (id: string): PairParticipant => {
    const root = document.createElement('div'); root.append(document.createElement('video'));
    document.body.append(root); roots.push(root);
    return { id, assetRoot: id, available: () => available, availableForWork: () => available,
      rect: () => ({ x: 200, y: 200, width: 200, height: 112.5 }),
      suspend: () => { suspended++; const restore = suspendPairPet(root, () => available);
        return () => { restored++; restore(); }; } };
  };
  const lulu = participant('lulu-import-abcdef123456');
  const lumei = participant('lumei-import-123456abcdef');
  const arena: PairArena = { participants: new Map([[lulu.id, lulu], ...(complete ? [[lumei.id, lumei] as const] : [])]), interrupt: () => {} };
  const dispose = runWebPairScenes(arena, () => busy, () => task);
  cleanups.push(dispose);
  tick(); await new Promise<void>(resolve => setImmediate(resolve)); tick();
  return { arena, fetch, roots, tick: () => tick(), advance: () => { now = 45000; tick(); }, busy: () => { busy = true; },
    work: (value: string | null) => { task = value; busy = value !== null; },
    unavailable: () => { available = false; }, suspended: () => suspended, restored: () => restored };
}
async function show(): Promise<HTMLVideoElement> {
  const video = document.querySelector<HTMLVideoElement>('[data-pair-scene] video'); assert.ok(video);
  video.dispatchEvent(new dom.window.Event('loadeddata'));
  await Promise.resolve(); await Promise.resolve();
  const callbacks = [...frames.values()]; frames.clear(); for (const callback of callbacks) callback(0);
  return video;
}

test('missing manifest is attempted once and an incomplete pair never requests optional media', async () => {
  const missing = await harness(false);
  missing.advance(); missing.tick(); missing.tick();
  assert.equal(missing.fetch.mock.calls.filter(call => String(call.arguments[0]).endsWith('pair-scenes.json')).length, 1);
  assert.equal(document.querySelector('[data-pair-scene]'), null);
  for (const cleanup of cleanups.splice(0)) cleanup(); mock.restoreAll();
  const single = await harness(true, false);
  single.advance(); single.tick();
  assert.equal(single.fetch.mock.calls.filter(call => String(call.arguments[0]).endsWith('pair-scenes.json')).length, 0);
});

test('a real work task starts a stationary loop, updates text and restores both pets on completion', async () => {
  const h = await harness();
  h.work('整理资料'); h.tick();
  const video = await show();
  assert.equal(document.querySelector('[data-pair-scene]')?.getAttribute('data-pair-scene'), 'work-together');
  assert.equal(video.loop, true);
  assert.equal(document.querySelector('[aria-live]')?.textContent, '整理资料');
  h.work('检查结果'); h.tick();
  const callbacks = [...frames.values()]; frames.clear(); for (const callback of callbacks) callback(0);
  assert.equal(document.querySelector('[data-pair-scene] video'), video);
  assert.equal(document.querySelector('[aria-live]')?.textContent, '检查结果');
  h.work(null); h.tick();
  assert.equal(h.restored(), 2);
  assert.equal(document.querySelector('[data-pair-scene]'), null);
});

test('an explicit Web receipt claims once, reports playing at first frame, and reports ended or cancelled accurately', async () => {
  const h = await harness();
  const requests = (endpoint: string): Array<Record<string, unknown>> => h.fetch.mock.calls
    .filter(call => String(call.arguments[0]).includes('/pair-scene/' + endpoint + '?'))
    .map(call => JSON.parse(String(call.arguments[1]?.body)) as Record<string, unknown>);
  const clientId = requests('availability')[0]?.clientId; assert.equal(typeof clientId, 'string');
  const command: PairCommand = { playbackId: 'pair-explicit', petId: 'lulu-import-abcdef123456', partnerId: 'lumei-import-123456abcdef',
    assetRoot: 'lulu-import-abcdef123456', sceneId: 'travel', surface: 'web', clientId: String(clientId),
    status: 'accepted', createdAt: 1, updatedAt: 1, expiresAt: Date.now() + 8000, manifest };
  h.arena.receiveCommands?.({ web: { ...command, clientId: 'another-tab' } });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(requests('claim').length, 0);
  h.arena.receiveCommands?.({ web: command }); h.arena.receiveCommands?.({ web: command });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(requests('claim').length, 1);
  assert.equal(h.suspended(), 0);
  assert.equal(requests('report').filter(value => value.status === 'playing').length, 0);
  const video = await show();
  assert.equal(h.suspended(), 2);
  assert.ok(h.roots.every(root => root.style.visibility === 'hidden'));
  assert.ok([...h.arena.participants.values()].every(pet => pet.available()));
  assert.equal(requests('report').at(-1)?.status, 'playing');
  h.advance();
  const heartbeat = requests('availability').at(-1); assert.ok(heartbeat);
  assert.equal((heartbeat.pets as Array<{ available: boolean }>)[0]?.available, true);
  assert.equal(requests('report').at(-1)?.status, 'playing');
  video.dispatchEvent(new dom.window.Event('ended'));
  assert.equal(requests('report').at(-1)?.status, 'ended'); assert.equal(h.restored(), 2);
  const next = { ...command, playbackId: 'pair-explicit-2' };
  h.arena.receiveCommands?.({ web: next });
  await new Promise<void>(resolve => setImmediate(resolve)); await show();
  h.arena.receiveCommands?.({ web: { ...next, status: 'cancelled' } });
  assert.equal(requests('report').at(-1)?.status, 'cancelled'); assert.equal(h.restored(), 4);
});

test('a cancellation received while claiming cannot show a late first frame', async () => {
  const h = await harness();
  const first = h.fetch.mock.calls.find(call => String(call.arguments[0]).includes('/pair-scene/availability'));
  const clientId = (JSON.parse(String(first?.arguments[1]?.body)) as { clientId: string }).clientId;
  const command: PairCommand = { playbackId: 'pair-late', petId: 'lulu-import-abcdef123456', partnerId: 'lumei-import-123456abcdef',
    assetRoot: 'lulu-import-abcdef123456', sceneId: 'travel', surface: 'web', clientId,
    status: 'accepted', createdAt: 1, updatedAt: 1, expiresAt: Date.now() + 8000, manifest };
  h.arena.receiveCommands?.({ web: command });
  h.arena.receiveCommands?.({ web: { ...command, status: 'cancelled' } });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(document.querySelector('[data-pair-scene]'), null); assert.equal(h.suspended(), 0);
});

test('video errors before first frame leave both pets visible and suppress that failed scene', async () => {
  const h = await harness(); h.advance();
  const video = document.querySelector('[data-pair-scene] video'); assert.ok(video);
  video.dispatchEvent(new dom.window.Event('error'));
  assert.equal(h.suspended(), 0); assert.equal(h.restored(), 0);
  h.tick(); assert.equal(document.querySelector('[data-pair-scene]'), null);
});

test('global work status interrupts a ready scene and immediately restores both pets', async () => {
  const h = await harness(); h.advance(); await show();
  assert.equal(h.suspended(), 2);
  h.busy(); h.tick();
  assert.equal(h.restored(), 2); assert.equal(document.querySelector('[data-pair-scene]'), null);
});

test('sleep or dragging blocks ready playback, and explicit replies cancel synchronously', async () => {
  const h = await harness(); h.advance(); await show();
  h.unavailable(); h.tick();
  assert.equal(h.restored(), 2);
  assert.equal(document.querySelector('[data-pair-scene]'), null);
  for (const cleanup of cleanups.splice(0)) cleanup(); mock.restoreAll();
  const next = await harness(); next.advance(); await show();
  next.arena.interrupt('lulu-import-abcdef123456');
  assert.equal(next.restored(), 2);
  assert.equal(document.querySelector('[data-pair-scene]'), null);
});
