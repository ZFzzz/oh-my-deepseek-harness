/** Pair command parsing never turns malformed wire data into playback. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPairCommand, type PairCommand } from './pair-command.ts';

const command: PairCommand = { playbackId: 'pair-1', petId: 'lulu', partnerId: 'lumei', assetRoot: 'lulu', sceneId: 'chase',
  surface: 'web', clientId: 'web:one', status: 'accepted', createdAt: 1, updatedAt: 1, expiresAt: 8001,
  manifest: { version: 1, width: 960, height: 540, scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
    scenes: [{ id: 'chase', file: 'pair-chase.webm', duration: 16, dialogue: [] }] } };

test('only the selected surface reads a complete installed-scene command', () => {
  assert.deepEqual(readPairCommand({ web: command }, 'web'), command);
  assert.equal(readPairCommand({ web: command }, 'desktop'), null);
  for (const status of ['playing', 'rejected', 'cancelled', 'failed', 'ended'] as const)
    assert.equal(readPairCommand({ web: { ...command, status } }, 'web')?.status, status);
});

test('malformed statuses, identities, timestamps and scene references are ignored', () => {
  for (const value of [null, {}, { web: null }, { web: { ...command, status: { toString: null } } },
    { web: { ...command, clientId: '' } }, { web: { ...command, sceneId: 'uninstalled' } },
    { web: { ...command, expiresAt: NaN } }, { web: { ...command, manifest: {} } }])
    assert.equal(readPairCommand(value, 'web'), null);
});
