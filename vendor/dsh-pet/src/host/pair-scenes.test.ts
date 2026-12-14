/** Electron broker lifecycle with real event emitters and deterministic window substitutes. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import type { PairManifest, PairRect } from '../shared/pair-scenes.ts';

class FakeContents extends EventEmitter {
  messages: Array<{ channel: string; payload: unknown }> = [];
  send(channel: string, payload: unknown): void { this.messages.push({ channel, payload }); }
}
class FakeWindow extends EventEmitter {
  static all: FakeWindow[] = [];
  webContents = new FakeContents();
  visible = true;
  destroyed = false;
  hides = 0;
  shows = 0;
  loaded = '';
  bounds = { x: 100, y: 100, width: 200, height: 180 };
  constructor(options?: Partial<PairRect> & { show?: boolean }) {
    super(); FakeWindow.all.push(this);
    if (options) { Object.assign(this.bounds, options); this.visible = options.show !== false; }
  }
  isDestroyed(): boolean { return this.destroyed; }
  isVisible(): boolean { return this.visible; }
  hide(): void { this.visible = false; this.hides++; }
  showInactive(): void { this.visible = true; this.shows++; }
  destroy(): void { if (!this.destroyed) { this.destroyed = true; this.emit('closed'); } }
  setAlwaysOnTop(): void {}
  setVisibleOnAllWorkspaces(): void {}
  setIgnoreMouseEvents(): void {}
  setContentBounds(rect: PairRect): void { this.bounds = rect; }
  loadFile(file: string): Promise<void> { this.loaded = file; this.webContents.emit('did-finish-load'); return Promise.resolve(); }
}
const require = createRequire(import.meta.url);
const manifest: PairManifest = { version: 1, width: 960, height: 540, scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
  scenes: [{ id: 'chase', file: 'pair-chase.webm', duration: 16, dialogue: [] },
    { id: 'work-together', file: 'pair-work-together.webm', duration: 16, dialogue: [] }] };
function harness() {
  FakeWindow.all = [];
  const lulu = new FakeWindow(); const lumei = new FakeWindow();
  const windows = new Map([['lulu', lulu], ['lumei', lumei]]);
  const ipcMain = new EventEmitter();
  const screen = Object.assign(new EventEmitter(), { getDisplayNearestPoint: () => ({ workArea: { x: -1000, y: 0, width: 1000, height: 800 } }) });
  const deps = { BrowserWindow: FakeWindow, ipcMain, screen, helperDir: '/helper', topmostLevel: () => 'floating', isBridge: true,
    petWindows: { state: { windows, petStates: new Map([['lulu', { x: -500, y: 300, size: 200 }], ['lumei', { x: -300, y: 300, size: 200 }]]) }, keepOffTaskbar: () => {} } };
  const { createPairScenes } = require('../../runtime/electron-helper/main/pair-scenes.js') as { createPairScenes(input: typeof deps): () => void };
  const dispose = createPairScenes(deps);
  const emit = (channel: string, sender: FakeWindow, payload?: unknown) => ipcMain.emit(channel, { sender: sender.webContents }, payload);
  const status = (pet: FakeWindow, available: boolean) => emit('pet:pair-status', pet, { assetRoot: pet === lulu ? 'lulu' : 'lumei', available });
  const request = () => { emit('pet:pair-request', lulu, { token: 'scene-1', manifest, sceneId: 'chase', ids: ['lulu', 'lumei'] }); return FakeWindow.all[2]; };
  status(lulu, true); status(lumei, true);
  return { lulu, lumei, windows, ipcMain, screen, emit, status, request, dispose };
}

test('native work scene updates task in place and restores pets when work ends', (t) => {
  const h = harness(); t.after(h.dispose);
  const work = (pet: FakeWindow, task: string | null, availableForWork = true) => h.emit('pet:pair-status', pet,
    { assetRoot: pet === h.lulu ? 'lulu' : 'lumei', available: false, availableForWork, workTask: task });
  work(h.lulu, '整理资料'); work(h.lumei, '整理资料');
  h.emit('pet:pair-request', h.lulu, { token: 'work-1', manifest, sceneId: 'work-together',
    ids: ['lulu', 'lumei'], work: true });
  const scene = FakeWindow.all[2]; assert.ok(scene);
  h.emit('pet:pair-ready', scene, 'work-1');
  assert.equal(h.lulu.visible, false); assert.equal(h.lumei.visible, false);
  work(h.lulu, '检查结果'); work(h.lumei, '检查结果');
  assert.equal(scene.destroyed, false);
  assert.equal(scene.webContents.messages.filter(message => message.channel === 'pet:pair-play').length, 1);
  assert.equal(scene.webContents.messages.filter(message => message.channel === 'pet:pair-task').at(-1)?.payload, '检查结果');
  work(h.lulu, null);
  assert.equal(scene.destroyed, true); assert.equal(h.lulu.visible, true); assert.equal(h.lumei.visible, true);
});

test('native work scene yields to sleep or dragging', (t) => {
  const h = harness(); t.after(h.dispose);
  for (const pet of [h.lulu, h.lumei]) h.emit('pet:pair-status', pet,
    { assetRoot: pet === h.lulu ? 'lulu' : 'lumei', availableForWork: true, workTask: '整理资料' });
  h.emit('pet:pair-request', h.lulu, { token: 'work-1', manifest, sceneId: 'work-together', ids: ['lulu', 'lumei'], work: true });
  const scene = FakeWindow.all[2]; assert.ok(scene);
  h.emit('pet:pair-ready', scene, 'work-1');
  h.emit('pet:pair-status', h.lumei, { assetRoot: 'lumei', availableForWork: false, workTask: '整理资料' });
  assert.equal(scene.destroyed, true); assert.equal(h.lulu.visible, true); assert.equal(h.lumei.visible, true);
});

test('waits for first video frame, then hides both originals and restores them on end', (t) => {
  const h = harness(); t.after(h.dispose);
  const originalBounds = [{ ...h.lulu.bounds }, { ...h.lumei.bounds }];
  const scene = h.request(); assert.ok(scene);
  assert.ok(!h.lulu.webContents.messages.some(message => message.channel === 'pet:pair-started'));
  assert.equal(h.lulu.hides, 0); assert.equal(h.lumei.hides, 0);
  assert.equal(scene.visible, true);
  const play = scene.webContents.messages.find(message => message.channel === 'pet:pair-play');
  assert.ok(play);
  assert.ok(JSON.stringify(play.payload).includes('dsh-pet-bridge://dsh-pet/dsh-pet-7340/thumb/lulu/pair-chase.webm'));
  h.emit('pet:pair-ready', scene, 'scene-1');
  assert.equal(h.lulu.visible, false); assert.equal(h.lumei.visible, false); assert.equal(scene.visible, true);
  assert.equal(h.lulu.webContents.messages.filter(message => message.channel === 'pet:pair-started').length, 1);
  h.emit('pet:pair-end', scene, { token: 'scene-1', failed: false, status: 'ended' });
  assert.equal(h.lulu.visible, true); assert.equal(h.lumei.visible, true); assert.equal(scene.destroyed, true);
  assert.deepEqual([h.lulu.bounds, h.lumei.bounds], originalBounds);
  assert.deepEqual(h.lulu.webContents.messages.at(-1)?.payload, { token: 'scene-1', sceneId: 'chase', failed: false, status: 'ended' });
});

test('missing or failed media keeps both original windows visible and releases the scene', (t) => {
  const h = harness(); t.after(h.dispose);
  const scene = h.request(); assert.ok(scene);
  h.emit('pet:pair-end', scene, { token: 'scene-1', failed: true });
  assert.equal(h.lulu.hides, 0); assert.equal(h.lumei.hides, 0);
  assert.equal(h.lulu.visible, true); assert.equal(h.lumei.visible, true);
  assert.equal(scene.destroyed, true);
  assert.deepEqual(h.lulu.webContents.messages.at(-1)?.payload, { token: 'scene-1', sceneId: 'chase', failed: true, status: 'failed' });
});

test('busy, sleep, dragging and explicit replies interrupt and restore both windows', async (t) => {
  for (const cause of ['work', 'sleep', 'drag', 'reply']) await t.test(cause, () => {
    const h = harness();
    try {
      const scene = h.request(); assert.ok(scene); h.emit('pet:pair-ready', scene, 'scene-1');
      if (cause === 'reply') h.emit('pet:pair-interrupt', h.lulu);
      else h.status(h.lumei, false);
      assert.equal(h.lulu.visible, true); assert.equal(h.lumei.visible, true); assert.equal(scene.destroyed, true);
    } finally { h.dispose(); }
  });
});

test('closing one participant or losing a display restores surviving originals and cleans listeners', (t) => {
  const h = harness(); t.after(h.dispose);
  const scene = h.request(); assert.ok(scene); h.emit('pet:pair-ready', scene, 'scene-1');
  h.lumei.destroy(); h.windows.delete('lumei');
  assert.equal(h.lulu.visible, true); assert.equal(scene.destroyed, true);
  assert.equal(h.lulu.listenerCount('closed'), 0);
  assert.equal(h.request(), scene);
  assert.equal(FakeWindow.all.length, 3);
  h.dispose();
  assert.equal(h.ipcMain.listenerCount('pet:pair-request'), 0);
  assert.equal(h.screen.listenerCount('display-removed'), 0);
});

test('rejects incomplete pairs and ignores readiness or end events from another window', (t) => {
  const h = harness(); t.after(h.dispose);
  h.status(h.lumei, false);
  assert.equal(h.request(), undefined);
  h.status(h.lumei, true);
  const scene = h.request(); assert.ok(scene);
  h.emit('pet:pair-ready', h.lulu, 'scene-1');
  h.emit('pet:pair-end', h.lulu, { token: 'scene-1', failed: false });
  assert.equal(h.lulu.hides, 0); assert.equal(scene.destroyed, false);
  h.emit('pet:pair-ready', scene, 'scene-1');
  h.screen.emit('display-removed');
  assert.equal(scene.destroyed, true); assert.equal(h.lulu.visible, true); assert.equal(h.lumei.visible, true);
});
