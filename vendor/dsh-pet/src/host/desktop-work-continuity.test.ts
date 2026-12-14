/** Task text updates do not restart an already playing work loop. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const events = readFileSync(new URL('../../runtime/electron-helper/events.js', import.meta.url), 'utf8');

function fixture() {
  class Sprite {
    pet = { workStatusEnabled: true };
    prevWorkTick = 1;
    prevWorkState = 'working';
    frozen = false;
    sleeping = false;
    front = 0;
    videoA = { loop: true, paused: false };
    videoB = { loop: false, paused: true };
    anim = 'work';
    animations = { events: { workStatus: ['work'] } };
    workText: string | null = null;
    workState: string | null = null;
    workTimer = null;
    switches: string[] = [];
    renders = 0;
    declare onWorkTick: (snapshot: { state: string; task: string }, tick: number) => void;
    stopMove(): void {}
    renderBubble(): void { this.renders++; }
    switchTo(name: string): void { this.switches.push(name); }
  }
  runInNewContext(events, {
    PetSprite: Sprite,
    S: { WORK_STATUS_INDEX: { working: 0 }, pickSlot: (slot: string) => slot },
    console: { log() {}, warn() {} },
  });
  return new Sprite();
}

test('desktop updates the work bubble without restarting the same active loop', () => {
  const sprite = fixture();
  sprite.onWorkTick({ state: 'working', task: '新的任务摘要' }, 2);
  assert.equal(sprite.workText, '新的任务摘要');
  assert.equal(sprite.renders, 1);
  assert.deepEqual(sprite.switches, []);
});

test('desktop shows a task when the pet has no work animation', () => {
  const sprite = fixture();
  sprite.animations.events.workStatus = [];
  sprite.prevWorkState = 'thinking';
  sprite.onWorkTick({ state: 'working', task: '正在整理资料' }, 2);
  assert.equal(sprite.workText, '正在整理资料');
  assert.equal(sprite.renders, 1);
  assert.deepEqual(sprite.switches, []);
});

test('desktop a state change still starts its work animation', () => {
  const sprite = fixture();
  sprite.prevWorkState = 'thinking';
  sprite.onWorkTick({ state: 'working', task: '开始执行' }, 2);
  assert.deepEqual(sprite.switches, ['work']);
});

test('desktop a paused work animation is resumed by a subsequent state update', () => {
  const sprite = fixture();
  sprite.videoA.paused = true;
  sprite.onWorkTick({ state: 'working', task: '继续执行' }, 2);
  assert.deepEqual(sprite.switches, ['work']);
});

test('desktop work status can replace an interaction even when the task state is unchanged', () => {
  const sprite = fixture();
  sprite.anim = 'click';
  sprite.onWorkTick({ state: 'working', task: '继续执行' }, 2);
  assert.deepEqual(sprite.switches, ['work']);
});
