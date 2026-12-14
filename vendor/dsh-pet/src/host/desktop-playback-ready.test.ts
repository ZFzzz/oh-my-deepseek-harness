/** Desktop video swaps retain the visible frame until the replacement is playing and decoded. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../runtime/electron-helper/sprite/playback.js', import.meta.url), 'utf8');

class Video {
  src = '';
  loop = false;
  muted = false;
  autoplay = false;
  playsInline = false;
  paused = false;
  readyState = 0;
  playCalls = 0;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  style = { transform: '' };
  playResult: Promise<void> = Promise.resolve();
  readonly classes = new Set<string>();
  readonly frames = new Map<number, () => void>();
  readonly listeners = new Map<string, Set<() => void>>();
  private frameId = 0;
  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    contains: (name: string) => this.classes.has(name),
  };
  requestVideoFrameCallback: ((callback: () => void) => number) | undefined = (callback) => {
    const id = ++this.frameId;
    this.frames.set(id, callback);
    return id;
  };
  cancelVideoFrameCallback(id: number): void { this.frames.delete(id); }
  addEventListener(name: string, listener: () => void): void {
    const listeners = this.listeners.get(name) ?? new Set();
    listeners.add(listener);
    this.listeners.set(name, listeners);
  }
  removeEventListener(name: string, listener: () => void): void { this.listeners.get(name)?.delete(listener); }
  load(): void {}
  play(): Promise<void> { this.playCalls++; this.paused = false; return this.playResult; }
  pause(): void { this.paused = true; }
  ready(): void { for (const listener of [...this.listeners.get('loadeddata') ?? []]) listener(); }
  present(): void {
    const callbacks = [...this.frames.values()];
    this.frames.clear();
    for (const callback of callbacks) callback();
  }
}

function fixture(outfit = '') {
  const timers = new Map<number, () => void>();
  let timerId = 0;
  class Sprite {
    videoA = new Video();
    videoB = new Video();
    front = 0;
    gen = 0;
    anim = 'idle';
    once = true;
    facing = 'left';
    frozen = false;
    sleeping = false;
    dragState = { active: false };
    workTimer = null;
    workOn = false;
    pendingSquash = false;
    pendingMove = null;
    playback: string | null = null;
    pending: { anim: string; once: boolean; gen: number; playbackId?: string | null } | null = null;
    cancelSwap: ((reason?: string) => void) | null = null;
    pet = { id: 'lulu', outfit };
    assetBase = '/thumb/lulu/';
    animations = { idle: ['idle'], turn: [], drag: [], clicks: ['click'], events: {}, moves: {} };
    reports: Array<{ id: string; status: string; reason?: string }> = [];
    squashes: Video[] = [];
    moves: Video[] = [];
    idleCalls = 0;
    declare switchTo: (next: string, once: boolean, playbackId?: string, url?: string) => void;
    declare applyFreeze: (frozen: boolean) => void;
    declare handleEnded: () => void;
    declare playIdle: () => void;
    reportPlayback(id: string, status: string, reason?: string): void { this.reports.push({ id, status, reason }); }
    startSquash(video: Video): void { this.squashes.push(video); }
    startMoveDrive(video: Video): void { this.moves.push(video); }
    stopMove(): void {}
    renderBubble(): void {}
  }
  runInNewContext(source, {
    PetSprite: Sprite,
    window: {
      setTimeout(callback: () => void) { const id = ++timerId; timers.set(id, callback); return id; },
      clearTimeout(id: number) { timers.delete(id); },
    },
    PetVisualEffects: {
      selectedOutfit: () => outfit,
      outfitFilename: (selected: string, name: string) => selected ? `${selected}-${name}` : name,
    },
    S: { ANIMATION_EXT: '.webm', isEventAnim: () => false, pick: (pool: string[]) => pool[0] },
    console: { log() {}, warn() {} },
  });
  const sprite = new Sprite();
  sprite.videoA.classList.add('is-front');
  sprite.playIdle = () => { sprite.idleCalls++; };
  return { sprite, timers };
}

test('desktop keeps the old video visible until play and a replacement frame both arrive', async () => {
  const { sprite, timers } = fixture();
  sprite.pendingSquash = true;
  sprite.switchTo('click', true, 'new');
  sprite.videoB.ready();
  await Promise.resolve();
  assert.equal(sprite.videoA.classList.contains('is-front'), true);
  assert.equal(sprite.videoB.classList.contains('is-front'), false);
  assert.equal(sprite.squashes.length, 0);
  assert.deepEqual(sprite.reports, []);
  sprite.videoB.present();
  assert.equal(sprite.front, 1);
  assert.equal(sprite.videoA.paused, true);
  assert.equal(sprite.videoB.classList.contains('is-front'), true);
  assert.equal(sprite.squashes[0], sprite.videoB);
  assert.deepEqual(sprite.reports, [{ id: 'new', status: 'playing', reason: undefined }]);
  assert.equal(timers.size, 0);
});

test('desktop waits for play when the decoded frame arrives first', async () => {
  const { sprite } = fixture();
  let start!: () => void;
  sprite.videoB.playResult = new Promise<void>((resolve) => { start = resolve; });
  sprite.switchTo('click', true);
  sprite.videoB.ready();
  sprite.videoB.present();
  assert.equal(sprite.front, 0);
  start();
  await Promise.resolve();
  assert.equal(sprite.front, 1);
});

test('desktop rejects a failed play without hiding or pausing the old video', async () => {
  const { sprite, timers } = fixture();
  sprite.videoB.playResult = Promise.reject(new Error('autoplay'));
  sprite.switchTo('click', true, 'new');
  sprite.videoB.ready();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sprite.front, 0);
  assert.equal(sprite.videoA.classList.contains('is-front'), true);
  assert.equal(sprite.videoA.paused, false);
  assert.equal(sprite.videoB.paused, true);
  assert.equal(sprite.videoB.frames.size, 0);
  assert.equal(timers.size, 0);
  assert.deepEqual(sprite.reports, [{ id: 'new', status: 'failed', reason: 'play-rejected' }]);
});

test('desktop supersession cancels a pending frame and ignores its late callback', async () => {
  const { sprite } = fixture();
  sprite.switchTo('click', true, 'old');
  sprite.videoB.ready();
  const late = [...sprite.videoB.frames.values()][0];
  assert.ok(late);
  sprite.switchTo('wave', true, 'new');
  late();
  await Promise.resolve();
  assert.equal(sprite.front, 0);
  assert.equal(sprite.videoB.frames.size, 0);
  assert.deepEqual(sprite.reports, [{ id: 'old', status: 'cancelled', reason: 'superseded' }]);
  sprite.cancelSwap?.();
});

test('desktop duplicate pending cues replace the receipt without prematurely reporting playing', async () => {
  const { sprite } = fixture();
  sprite.switchTo('click', true, 'old');
  sprite.switchTo('click', true, 'new');
  assert.deepEqual(sprite.reports, [{ id: 'old', status: 'cancelled', reason: 'superseded' }]);
  sprite.videoB.ready();
  await Promise.resolve();
  sprite.videoB.present();
  assert.deepEqual(sprite.reports[1], { id: 'new', status: 'playing', reason: undefined });
});

test('desktop first-frame timeout preserves the old front and releases the pending cue', async () => {
  const { sprite, timers } = fixture();
  sprite.switchTo('click', true, 'new');
  sprite.videoB.ready();
  await Promise.resolve();
  const timeout = [...timers.values()][0];
  assert.ok(timeout);
  timeout();
  assert.equal(sprite.front, 0);
  assert.equal(sprite.pending, null);
  assert.equal(sprite.videoB.frames.size, 0);
  assert.deepEqual(sprite.reports, [{ id: 'new', status: 'failed', reason: 'asset-load' }]);
});

test('desktop freeze cancels the pending replacement so its frame cannot unfreeze the pet', async () => {
  const { sprite } = fixture();
  sprite.switchTo('click', true, 'new');
  sprite.videoB.ready();
  const late = [...sprite.videoB.frames.values()][0];
  assert.ok(late);
  sprite.applyFreeze(true);
  late();
  await Promise.resolve();
  assert.equal(sprite.front, 0);
  assert.equal(sprite.videoA.paused, true);
  assert.equal(sprite.videoB.paused, true);
  assert.deepEqual(sprite.reports, [{ id: 'new', status: 'cancelled', reason: 'frozen' }]);
});

test('desktop outgoing ended cannot replace a pending interaction with idle', () => {
  const { sprite } = fixture();
  sprite.playback = 'old';
  sprite.switchTo('click', true, 'new');
  sprite.handleEnded();
  assert.equal(sprite.idleCalls, 0);
  assert.equal(sprite.pending?.anim, 'click');
  assert.deepEqual(sprite.reports, [{ id: 'old', status: 'ended', reason: undefined }]);
  sprite.cancelSwap?.();
});

test('desktop older browsers without frame callbacks promote after play resolves', async () => {
  const { sprite } = fixture();
  sprite.videoB.requestVideoFrameCallback = undefined;
  sprite.switchTo('click', true, 'new');
  sprite.videoB.ready();
  assert.equal(sprite.front, 0);
  await Promise.resolve();
  assert.equal(sprite.front, 1);
});

test('desktop variant fallback ignores the failed source frame before promoting the base animation', async () => {
  const { sprite } = fixture('fancy');
  sprite.switchTo('click', true, 'new');
  assert.equal(sprite.videoB.src, '/thumb/lulu/fancy-click.webm');
  sprite.videoB.ready();
  const late = [...sprite.videoB.frames.values()][0];
  assert.ok(late);
  sprite.videoB.onerror?.();
  assert.equal(sprite.videoB.src, '/thumb/lulu/click.webm');
  late();
  await Promise.resolve();
  assert.equal(sprite.front, 0);
  assert.deepEqual(sprite.reports, []);
  sprite.videoB.ready();
  await Promise.resolve();
  sprite.videoB.present();
  assert.equal(sprite.front, 1);
  assert.deepEqual(sprite.reports, [{ id: 'new', status: 'playing', reason: undefined }]);
});

test('desktop a completed visible interaction starts the normal idle transition', async () => {
  const { sprite } = fixture();
  sprite.switchTo('click', true, 'new');
  sprite.videoB.ready();
  await Promise.resolve();
  sprite.videoB.present();
  sprite.videoB.onended?.();
  assert.equal(sprite.pending?.anim, 'idle');
  assert.equal(sprite.front, 1);
  assert.equal(sprite.videoB.classList.contains('is-front'), true);
  assert.deepEqual(sprite.reports[1], { id: 'new', status: 'ended', reason: undefined });
  sprite.cancelSwap?.();
});
