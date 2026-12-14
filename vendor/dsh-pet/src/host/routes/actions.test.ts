/** Discovery exposes imported instances and follows saved animation changes without a restart. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decideAnim } from '../anim.ts';
import { readAllConfig } from '../config.ts';
import { handleActionsRoutes } from './actions.ts';

test('discovery lists real instance IDs and all named actions, including new imported actions', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pet-actions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const configPaths = {
    defaultFile: fileURLToPath(new URL('../../../assets/config.jsonc', import.meta.url)),
    userFile: join(directory, 'main-config.jsonc'),
    petDir: join(directory, 'pet'),
  };
  mkdirSync(configPaths.petDir);
  writeFileSync(configPaths.userFile, JSON.stringify({ pets: [{ id: 'blue', name: '蓝毛女仆', display: 'none' }] }));
  const pack = JSON.parse(readFileSync(new URL('../../../assets/pet/lulu-config.json', import.meta.url), 'utf8')) as {
    pets: Array<{ id: string; name: string; display: string }>;
    animations: { clicks: string[] };
    whisperPrompt: string;
  };
  pack.pets = [{ id: 'lulu.team.1', name: '噜噜副本', display: 'web' }];
  pack.whisperPrompt = 'PRIVATE-PROMPT';
  const file = join(configPaths.petDir, 'lulu-import-012345abcdef-config.json');
  writeFileSync(file, JSON.stringify(pack));
  const deps = { configPaths, petConfigDir: configPaths.petDir };
  const get = (query = '', method = 'GET') => handleActionsRoutes(deps, {
    rest: 'actions', method, url: new URL('http://127.0.0.1/dsh-pet-7340/actions' + query),
  });
  const list = await get();
  assert.equal(list?.kind, 'json');
  assert.ok(list?.kind === 'json');
  const catalog = list.obj as {
    ok: boolean; apiVersion: number;
    pets: Array<{ id: string; name: string; assetRoot: string; display: string; animations: string[];
      pairScenes: Array<{ id: string }>; pairAvailability: { status: string } }>;
  };
  assert.equal(catalog.ok, true);
  assert.equal(catalog.apiVersion, 1);
  assert.deepEqual(catalog.pets.map(pet => pet.id), ['blue', 'lulu.team.1']);
  const lulu = catalog.pets[1]!;
  assert.equal(lulu.assetRoot, 'lulu-import-012345abcdef');
  assert.equal(lulu.name, '噜噜副本');
  assert.equal(lulu.display, 'web');
  assert.equal(new Set(lulu.animations).size, lulu.animations.length);
  for (const name of ['待机呼吸', '好奇转向', '悬空蹬腿', '散步', '扫地', '睡觉-躺下', '睡觉-呼呼', '睡觉-醒来']) {
    assert.ok(lulu.animations.includes(name), name);
  }
  const cfg = readAllConfig(configPaths);
  for (const name of lulu.animations) {
    assert.equal(decideAnim({ cfg, requested: lulu.id, name, url: undefined }).ok, true, name);
  }
  assert.ok(!JSON.stringify(catalog).includes('PRIVATE-PROMPT'));
  assert.equal(lulu.pairAvailability.status, 'missing');
  const mediaDir = join(configPaths.petDir, lulu.assetRoot + '-animation');
  mkdirSync(mediaDir);
  const manifestFile = join(mediaDir, 'pair-scenes.json');
  const pairStatus = async () => {
    const response = await get('?pet=lulu.team.1');
    assert.ok(response?.kind === 'json');
    return (response.obj as typeof catalog).pets[0]!;
  };
  writeFileSync(manifestFile, '{');
  assert.equal((await pairStatus()).pairAvailability.status, 'invalid');
  writeFileSync(manifestFile, JSON.stringify({ version: 1, width: 960, height: 540,
    scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
    scenes: [{ id: 'chase', file: 'pair-chase.webm', duration: 5, dialogue: [] }] }));
  assert.equal((await pairStatus()).pairAvailability.status, 'incomplete');
  assert.deepEqual((await pairStatus()).pairScenes, []);
  // Header availability is discovery metadata; only a renderer can verify decoding.
  writeFileSync(join(mediaDir, 'pair-chase.webm'), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]));
  const installed = await pairStatus();
  assert.equal(installed.pairAvailability.status, 'ready');
  assert.equal(installed.pairScenes[0]?.id, 'chase');

  pack.animations.clicks.push('新导入动作');
  writeFileSync(file, JSON.stringify(pack));
  const changed = await get('?pet=lulu.team.1');
  assert.ok(changed?.kind === 'json');
  const filtered = changed.obj as typeof catalog;
  assert.equal(filtered.pets.length, 1);
  assert.ok(filtered.pets[0]!.animations.includes('新导入动作'));
  assert.equal((await get('', 'POST'))?.status, 405);
  for (const [query, reason] of [['?pet=', 'pet-required'], ['?pet=missing', 'unknown-pet']]) {
    const response = await get(query);
    assert.ok(response?.kind === 'json');
    assert.equal((response.obj as { reason: string }).reason, reason);
  }
  const other = await handleActionsRoutes(deps, {
    rest: 'anim', method: 'GET', url: new URL('http://127.0.0.1/anim'),
  });
  assert.equal(other, undefined);
  const invalid = await handleActionsRoutes({ ...deps, configPaths: { ...configPaths, defaultFile: file + '.missing' } }, {
    rest: 'actions', method: 'GET', url: new URL('http://127.0.0.1/actions'),
  });
  assert.ok(invalid?.kind === 'json');
  assert.equal((invalid.obj as { reason: string }).reason, 'generate-error');
});
