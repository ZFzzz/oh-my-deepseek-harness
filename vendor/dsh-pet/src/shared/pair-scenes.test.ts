/** Pack validation, imported-role matching and deterministic ambient scheduling. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availablePair, createPairSchedule, fitPairRect, pairRoamRect, pairRole, readPairManifest,
  type PairManifest, type PairParticipant } from './pair-scenes.ts';

const manifest: PairManifest = { version: 1, width: 960, height: 540,
  scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
  scenes: ['chase', 'chores', 'stroll', 'scooter', 'travel'].map(id => ({ id, file: 'pair-' + id + '.webm', duration: 18,
    dialogue: [{ start: 1, end: 3, speaker: 'lulu', text: '走吧' }] })),
};
const participant = (id: string, available = true): PairParticipant => ({ id, assetRoot: id,
  available: () => available, rect: () => ({ x: 0, y: 0, width: 200, height: 120 }), suspend: () => () => {} });

test('validates every referenced filename, dialogue interval and scheduling bound', () => {
  assert.deepEqual(readPairManifest(manifest), manifest);
  for (const value of [null, {}, { ...manifest, scenes: [] }, { ...manifest, scheduling: { minIntervalSec: 90, maxIntervalSec: 45 } },
    { ...manifest, scenes: [{ ...manifest.scenes[0], file: '../pair-chase.webm' }] },
    { ...manifest, scenes: [{ ...manifest.scenes[0], file: 'https://example.com/pair-chase.webm' }] },
    { ...manifest, scenes: [{ ...manifest.scenes[0], dialogue: [{ start: 4, end: 2, speaker: 'lulu', text: 'x' }] }] },
    { ...manifest, scenes: [manifest.scenes[0], manifest.scenes[0]] }]) assert.equal(readPairManifest(value), null);
});

test('requires both idle roles and recognizes content-addressed imported instances', () => {
  assert.equal(pairRole('lulu-import-123456abcdef-2'), 'lulu');
  assert.equal(pairRole('lumei-import-abcdef123456'), 'lumei');
  assert.equal(pairRole('lulu-v5-preview120-import-e23e9563d5e4'), 'lulu');
  assert.equal(pairRole('lumei-v5-preview120-import-e2fe93072493'), 'lumei');
  assert.equal(pairRole('lulu-v5-preview120-malicious'), null);
  assert.equal(pairRole('lulu-imposter'), null);
  assert.equal(availablePair([participant('lulu')]), null);
  assert.equal(availablePair([participant('lulu'), participant('lulu-import-123456abcdef')]), null);
  assert.equal(availablePair([participant('lulu'), participant('lumei', false)]), null);
  assert.equal(availablePair([participant('lulu-import-123456abcdef'), participant('lumei-import-abcdef123456')])?.length, 2);
});

test('never schedules a work scene as ambient playback', () => {
  const schedule = createPairSchedule({ ...manifest, scenes: [
    { id: 'work-together', file: 'pair-work-together.webm', duration: 18, dialogue: [] },
  ] }, () => 0);
  assert.equal(schedule.take(0, true), null);
  assert.equal(schedule.take(45000, true), null);
});

test('respects first and subsequent cooldowns, busy participants and no consecutive repeats', () => {
  const schedule = createPairSchedule(manifest, () => 0);
  assert.equal(schedule.take(0, true), null);
  assert.equal(schedule.take(44999, true), null);
  assert.equal(schedule.take(45000, false), null);
  assert.equal(schedule.take(45000, true)?.id, 'chase');
  assert.equal(schedule.take(90000, true), null);
  schedule.finish(90000);
  assert.equal(schedule.take(134999, true), null);
  assert.equal(schedule.take(135000, true)?.id, 'chores');
  schedule.fail('chores', 140000);
  assert.equal(schedule.take(185000, true)?.id, 'chase');
  schedule.finish(200000);
  assert.equal(schedule.take(245000, true)?.id, 'stroll');
});

test('keeps traveling scenes inside a single monitor work area and returns to their origin', () => {
  const area = { x: -1920, y: 100, width: 1280, height: 720 };
  const origin = fitPairRect(area, manifest, { x: 300, y: -100, width: 900 });
  for (const scene of manifest.scenes) for (let time = 0; time <= scene.duration; time += 0.25) {
    const rect = pairRoamRect(scene, origin, area, time);
    assert.ok(rect.x >= area.x && rect.y >= area.y);
    assert.ok(rect.x + rect.width <= area.x + area.width + 0.001);
    assert.ok(rect.y + rect.height <= area.y + area.height + 0.001);
  }
  assert.deepEqual(pairRoamRect(manifest.scenes[1]!, origin, area, 9), origin);
  assert.deepEqual(pairRoamRect({ id: 'work-together', file: 'pair-work-together.webm', duration: 18, dialogue: [] }, origin, area, 9), origin);
  assert.ok(Math.abs(pairRoamRect(manifest.scenes[0]!, origin, area, 18).x - origin.x) < 0.001);
});

test('a single healthy scene repeats after cooldown, including when all alternatives failed', () => {
  const only = { ...manifest, scenes: [manifest.scenes[0]!] };
  const schedule = createPairSchedule(only, () => 0);
  assert.equal(schedule.take(0, true), null);
  assert.equal(schedule.take(45000, true)?.id, 'chase');
  schedule.finish(50000);
  assert.equal(schedule.take(94999, true), null);
  assert.equal(schedule.take(95000, true)?.id, 'chase');
  schedule.fail('chase', 100000);
  assert.equal(schedule.take(145000, true), null);
  const remaining = createPairSchedule({ ...manifest, scenes: manifest.scenes.slice(0, 2) }, () => 0);
  remaining.take(0, true);
  remaining.fail('chores', 0);
  assert.equal(remaining.take(45000, true)?.id, 'chase');
  remaining.finish(50000);
  assert.equal(remaining.take(95000, true)?.id, 'chase');
});
