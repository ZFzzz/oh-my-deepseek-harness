/** Video lifecycle verification; media decoding is covered separately with final pack assets. */
import assert from 'node:assert/strict';
import { after, afterEach, before, mock, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { mountPairVideo, suspendPairPet, type PairVideoInput } from './pair-video.ts';
import type { PairManifest } from './pair-scenes.ts';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const keys = ['window', 'document', 'HTMLElement', 'HTMLVideoElement', 'AbortController', 'requestAnimationFrame', 'cancelAnimationFrame'] as const;
const originals = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let sequence = 0;
const frames = new Map<number, FrameRequestCallback>();
const paused = new WeakMap<HTMLMediaElement, boolean>();
const manifest: PairManifest = { version: 1, width: 960, height: 540, scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
  scenes: [{ id: 'chase', file: 'pair-chase.webm', duration: 16, dialogue: [{ start: 1, end: 3, speaker: 'lulu', text: '为什么打我？' }] }] };
before(() => {
  Object.defineProperties(globalThis, {
    window: { value: dom.window, configurable: true }, document: { value: dom.window.document, configurable: true },
    HTMLElement: { value: dom.window.HTMLElement, configurable: true }, HTMLVideoElement: { value: dom.window.HTMLVideoElement, configurable: true },
    AbortController: { value: dom.window.AbortController, configurable: true },
    requestAnimationFrame: { value: (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; }, configurable: true },
    cancelAnimationFrame: { value: (id: number) => frames.delete(id), configurable: true },
  });
  Object.defineProperty(dom.window.HTMLMediaElement.prototype, 'paused', { get(this: HTMLMediaElement) { return paused.get(this) ?? true; }, configurable: true });
  dom.window.HTMLMediaElement.prototype.load = function () {};
  dom.window.HTMLMediaElement.prototype.play = function () { paused.set(this, false); return Promise.resolve(); };
  dom.window.HTMLMediaElement.prototype.pause = function () { paused.set(this, true); };
});
afterEach(() => { document.body.replaceChildren(); frames.clear(); mock.restoreAll(); });
after(() => {
  dom.window.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
  }
});
function paint(): void { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(0); }
async function ready(): Promise<HTMLVideoElement> {
  const video = document.querySelector<HTMLVideoElement>('[data-pair-scene] video');
  assert.ok(video);
  video.dispatchEvent(new dom.window.Event('loadeddata'));
  await Promise.resolve(); await Promise.resolve(); paint();
  return video;
}
function start(onReady: () => void, onFinish: PairVideoInput['onFinish']): () => void {
  return mountPairVideo({ host: document.body, url: '/pair-chase.webm', manifest, scene: manifest.scenes[0]!,
    origin: { x: 30, y: 30, width: 400, height: 225 }, area: { x: 0, y: 0, width: 1000, height: 700 }, onReady, onFinish });
}

test('keeps original pets visible until ready and restores exactly once on interruption', async () => {
  const pet = document.createElement('div');
  const original = document.createElement('video');
  pet.append(original); document.body.append(pet); await original.play();
  let restore: (() => void) | null = null;
  const results: boolean[] = [];
  const cancel = start(() => { restore = suspendPairPet(pet, () => true); }, failed => { results.push(failed); restore?.(); });
  assert.equal(pet.style.visibility, '');
  assert.equal(original.paused, false);
  await ready();
  assert.equal(pet.style.visibility, 'hidden');
  assert.equal(original.paused, true);
  cancel(); cancel();
  assert.equal(pet.style.visibility, '');
  assert.equal(original.paused, false);
  assert.deepEqual(results, [false]);
  assert.equal(document.querySelector('[data-pair-scene]'), null);
});

test('waits for a submitted video frame before showing the pair layer', async () => {
  let shown = 0;
  const finished: string[] = [];
  const cancel = start(() => { shown++; }, (_failed, status) => { finished.push(status); });
  const layer = document.querySelector<HTMLElement>('[data-pair-scene]');
  const video = layer?.querySelector('video');
  assert.ok(layer && video);
  const callbacks = new Map<number, VideoFrameRequestCallback>();
  video.requestVideoFrameCallback = callback => { callbacks.set(7, callback); return 7; };
  video.cancelVideoFrameCallback = id => { callbacks.delete(id); };
  assert.equal(layer.style.visibility, 'hidden');
  await ready();
  assert.equal(shown, 0);
  assert.equal(layer.style.visibility, 'hidden');
  const submit = callbacks.get(7);
  assert.ok(submit);
  submit(0, { expectedDisplayTime: 0, presentationTime: 0, width: 960, height: 540, mediaTime: 0, presentedFrames: 1 });
  assert.equal(shown, 1);
  assert.equal(layer.style.visibility, 'visible');
  video.dispatchEvent(new dom.window.Event('ended'));
  cancel();
  assert.deepEqual(finished, ['ended']);
});

test('cancellation while waiting for a video frame removes the request and ignores a late callback', async () => {
  let shown = 0;
  const finished: string[] = [];
  const cancel = start(() => { shown++; }, (_failed, status) => { finished.push(status); });
  const video = document.querySelector<HTMLVideoElement>('[data-pair-scene] video');
  assert.ok(video);
  const callbacks = new Map<number, VideoFrameRequestCallback>();
  const cancelled: number[] = [];
  video.requestVideoFrameCallback = callback => { callbacks.set(9, callback); return 9; };
  video.cancelVideoFrameCallback = id => { cancelled.push(id); callbacks.delete(id); };
  await ready();
  const late = callbacks.get(9);
  assert.ok(late);
  cancel(); cancel();
  assert.deepEqual(cancelled, [9]);
  assert.equal(callbacks.size, 0);
  late(0, { expectedDisplayTime: 0, presentationTime: 0, width: 960, height: 540, mediaTime: 0, presentedFrames: 1 });
  paint();
  assert.equal(shown, 0);
  assert.deepEqual(finished, ['cancelled']);
  assert.equal(document.querySelector('[data-pair-scene]'), null);
});

test('media failure before or after ready restores every suspended participant', async () => {
  for (const failAfterReady of [false, true]) {
    let suspended = 0;
    let restored = 0;
    let result: boolean | null = null;
    start(() => { suspended = 2; }, failed => { result = failed; restored = suspended; });
    const video = failAfterReady ? await ready() : document.querySelector('video');
    assert.ok(video);
    video.dispatchEvent(new dom.window.Event('error'));
    assert.equal(result, true);
    assert.equal(restored, suspended);
    assert.equal(document.querySelector('[data-pair-scene]'), null);
  }
});

test('subtitles follow video time after seeking and disappear outside their interval', async () => {
  let finished = 0;
  start(() => {}, () => { finished++; });
  const video = await ready();
  video.currentTime = 2; paint();
  const subtitle = document.querySelector('[aria-live]');
  assert.equal(subtitle?.textContent, 'Lulu：为什么打我？');
  video.currentTime = 5; paint();
  assert.equal(subtitle?.textContent, '');
  video.dispatchEvent(new dom.window.Event('ended'));
  assert.equal(finished, 1);
});

test('updates a live task without restarting the looping video', async () => {
  let task = '整理资料';
  let finished = 0;
  const cancel = mountPairVideo({ host: document.body, url: '/pair-work-together.webm', manifest,
    scene: manifest.scenes[0]!, origin: { x: 30, y: 30, width: 400, height: 225 },
    area: { x: 0, y: 0, width: 1000, height: 700 }, task: () => task, loop: true,
    onReady: () => {}, onFinish: () => { finished++; } });
  const video = await ready();
  assert.equal(video.loop, true);
  assert.equal(document.querySelector('[aria-live]')?.textContent, '整理资料');
  task = '检查结果';
  paint();
  assert.equal(document.querySelector('[aria-live]')?.textContent, '检查结果');
  assert.equal(document.querySelector('[data-pair-scene] video'), video);
  assert.equal(finished, 0);
  cancel();
  assert.equal(finished, 1);
});

test('restoration respects a new sleep or lock state and ignores late readiness after cancellation', async () => {
  const pet = document.createElement('div'); const video = document.createElement('video');
  pet.append(video); document.body.append(pet); await video.play();
  let allowed = true;
  const restore = suspendPairPet(pet, () => allowed);
  allowed = false; restore();
  assert.equal(video.paused, true);
  assert.equal(pet.style.visibility, '');
  let shown = false;
  let finished = 0;
  const cancel = start(() => { shown = true; }, () => { finished++; });
  const pairVideo = document.querySelector('[data-pair-scene] video');
  cancel(); pairVideo?.dispatchEvent(new dom.window.Event('loadeddata'));
  await Promise.resolve(); paint();
  assert.equal(shown, false);
  assert.equal(finished, 1);
});
