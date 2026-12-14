import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { importPetPack, MAX_PACK_BYTES } from './pack-import.ts';

const animations = { idle: ['呼吸'], turn: [], drag: [], clicks: [], moves: { default: {}, actions: [] }, categories: [], events: { balance: ['呼吸'] } };
const config = strToU8(JSON.stringify({ pets: [{ id: 'cat', name: 'Cat' }], animations }));
const clip = strToU8('webm-resource');
function archive(extra: Record<string, Uint8Array> = {}) {
  return zipSync({ 'pet/cat-config.json': config, 'pet/cat-animation/呼吸.webm': clip, ...extra });
}

test('imports a full pack as an editable copy and reimport retains its saved preferences', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-pet-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'cat-config.json'), 'original');
  const bytes = archive();
  const imported = await importPetPack(bytes, dir);
  assert.equal(imported.existing, false);
  assert.equal(imported.ids.length, 1);
  const id = imported.ids[0]!;
  const savedPath = join(dir, id + '-config.json');
  const saved = JSON.parse(await readFile(savedPath, 'utf8'));
  assert.deepEqual(saved.pets.map((pet: { id: string; display: string; assetRoot: string }) => ({ id: pet.id, display: pet.display, assetRoot: pet.assetRoot })), [{ id, display: 'web', assetRoot: id }]);
  assert.equal(await readFile(join(dir, 'cat-config.json'), 'utf8'), 'original');
  assert.deepEqual(await readFile(join(dir, id + '-animation/呼吸.webm')), Buffer.from(clip));
  saved.pets[0].name = 'My cat';
  await writeFile(savedPath, JSON.stringify(saved));
  assert.deepEqual(await importPetPack(bytes, dir), { ids: [id], existing: true });
  assert.equal(JSON.parse(await readFile(savedPath, 'utf8')).pets[0].name, 'My cat');
});

test('rejects invalid, escaping and incomplete archives before publishing files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-pet-invalid-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const bytes of [strToU8('not a zip'), archive({ '../escape.txt': clip }), archive({ 'pet/cat-config.json': strToU8('{}') })]) {
    await assert.rejects(importPetPack(bytes, dir), /pack-invalid/u);
    assert.deepEqual(await readdir(dir), []);
  }
  await assert.rejects(importPetPack(zipSync({ 'pet/cat-config.json': config }), dir), /pack-incomplete/u);
  await assert.rejects(importPetPack(archive({ 'pet/cat-config.json': strToU8(JSON.stringify({ pets: [{ id: 'cat' }], animations: { ...animations, clicks: ['missing'] } })) }), dir), /pack-incomplete/u);
  assert.deepEqual(await readdir(dir), []);
});

test('enforces compressed, expanded per-file and entry-count limits', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-pet-limits-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await assert.rejects(importPetPack(new Uint8Array(MAX_PACK_BYTES + 1), dir), /pack-too-large/u);
  await assert.rejects(importPetPack(archive({ 'pet/cat-animation/huge.webm': new Uint8Array(32 * 1024 * 1024 + 1) }), dir), /pack-too-large/u);
  const many = Object.fromEntries(Array.from({ length: 2049 }, (_, index) => ['entry-' + index, new Uint8Array(0)]));
  await assert.rejects(importPetPack(zipSync(many), dir), /pack-too-large/u);
  assert.deepEqual(await readdir(dir), []);
});

test('accepts our earlier motion-only Lulu and Lumei resource ZIP using bundled metadata', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-pet-motion-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const builtin = new URL('../../assets/pet/', import.meta.url);
  const entries = await readdir(new URL('lulu-animation/', builtin));
  const bytes = zipSync(Object.fromEntries(entries.map(name => ['pet/lulu-animation/' + name, clip])));
  const { ids } = await importPetPack(bytes, dir, builtin.pathname);
  assert.equal(ids.length, 1);
  assert.ok((await readFile(join(dir, ids[0] + '-avatar.png'))).length > 0);
  assert.ok((await readFile(join(dir, ids[0] + '-memes/你好.png'))).length > 0);
});

test('accepts Unicode pack names and refuses existing destinations without replacing files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-pet-unicode-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bytes = zipSync({ 'pet/测试宠-config.json': config, 'pet/测试宠-animation/呼吸.webm': clip });
  const imported = await importPetPack(bytes, dir);
  assert.ok(imported.ids[0]!.startsWith('测试宠-import-'));
  const saved = join(dir, imported.ids[0] + '-config.json');
  await rm(saved);
  await assert.rejects(importPetPack(bytes, dir), /pack-invalid/u);
  assert.deepEqual(await readFile(join(dir, imported.ids[0] + '-animation/呼吸.webm')), Buffer.from(clip));
});

test('imports the scene manifest and all referenced media, rejecting incomplete or escaping references', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-pet-pair-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const manifest = { version: 1, width: 960, height: 540, scheduling: { minIntervalSec: 45, maxIntervalSec: 90 },
    scenes: [{ id: 'chase', file: 'pair-chase.webm', duration: 16, dialogue: [] }] };
  const bytes = strToU8(JSON.stringify(manifest));
  await assert.rejects(importPetPack(archive({ 'pet/cat-animation/pair-scenes.json': bytes }), dir), /pack-incomplete/u);
  await assert.rejects(importPetPack(archive({ 'pet/cat-animation/pair-scenes.json': strToU8(JSON.stringify({ ...manifest,
    scenes: [{ ...manifest.scenes[0], file: '../escape.webm' }] })) }), dir), /pack-invalid/u);
  assert.deepEqual(await readdir(dir), []);
  const imported = await importPetPack(archive({ 'pet/cat-animation/pair-scenes.json': bytes, 'pet/cat-animation/pair-chase.webm': clip }), dir);
  assert.deepEqual(JSON.parse(await readFile(join(dir, imported.ids[0] + '-animation/pair-scenes.json'), 'utf8')), manifest);
  assert.deepEqual(await readFile(join(dir, imported.ids[0] + '-animation/pair-chase.webm')), Buffer.from(clip));
});

test('keeps distinct long pack names separate when their shortened prefixes match', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nq-pet-names-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const roots = ['a'.repeat(40) + 'first', 'a'.repeat(40) + 'second'];
  const bytes = zipSync(Object.fromEntries(roots.flatMap(root => [
    ['pet/' + root + '-config.json', config],
    ['pet/' + root + '-animation/呼吸.webm', clip],
  ])));
  const result = await importPetPack(bytes, dir);
  assert.equal(new Set(result.ids).size, 2);
  assert.deepEqual(await importPetPack(bytes, dir), { ids: result.ids, existing: true });
});
