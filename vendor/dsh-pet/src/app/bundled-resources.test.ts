/** Installer resource integrity, preview ownership and preference preservation. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { seedBundledResources } from './bundled-resources.ts';
import { seedTrial } from './trial.ts';

async function fixture(root: string): Promise<void> {
  const bundle = join(root, 'bundled-resources');
  const files: Array<{ path: string; bytes: number; sha256: string }> = [];
  for (const role of ['lulu', 'lumei']) {
    const sources: Record<string, string> = {
      [`${role}-config.json`]: JSON.stringify({ pets: [{ id: role, name: role }], animations: { idle: ['动作'] } }),
      [`${role}-avatar.png`]: 'avatar', [`${role}-character.png`]: 'character',
      [`${role}-animation/动作.webm`]: 'motion', [`${role}-memes/meme.png`]: 'meme',
    };
    for (const [path, value] of Object.entries(sources)) {
      const bytes = Buffer.from(value);
      await mkdir(join(bundle, path.split('/').slice(0, -1).join('/')), { recursive: true });
      await writeFile(join(bundle, path), bytes);
      files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  await writeFile(join(bundle, 'manifest.json'), JSON.stringify({ version: 1, files }));
}

test('installs once and refuses corrupt resources before publishing', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pet-bundle-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'root'); const home = join(dir, 'home');
  await fixture(root);
  await writeFile(join(root, 'bundled-resources/lulu-animation/动作.webm'), 'corrupt');
  await assert.rejects(seedBundledResources(root, home), /Corrupt bundled resource/);
  await fixture(root);
  await seedBundledResources(root, home);
  await seedBundledResources(root, home);
  const marker = JSON.parse(await readFile(join(home, 'dsh-pet/trial-seeded.json'), 'utf8'));
  assert.equal(marker.version, 2);
  assert.equal(marker.ids.lulu, 'lulu');
  assert.equal(await readFile(join(home, 'dsh-pet/pet/lulu-animation/动作.webm'), 'utf8'), 'motion');
});

test('a full release reports a missing bundle instead of accepting a preview marker', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pet-required-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'root'); const home = join(dir, 'home');
  await mkdir(root); await mkdir(join(home, 'dsh-pet'), { recursive: true });
  await writeFile(join(root, 'full-release.json'), '{}');
  await writeFile(join(home, 'dsh-pet/trial-seeded.json'), '{"version":1}');
  await assert.rejects(seedTrial(root, home));
  assert.equal(JSON.parse(await readFile(join(home, 'dsh-pet/trial-seeded.json'), 'utf8')).version, 1);
});

test('upgrades a real preview home while preserving preferences and unrelated pets', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pet-preview-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'root'); const home = join(dir, 'home');
  await fixture(root);
  const assets = '/Users/zhangfeng/Desktop/nqagent/pet-skins/fixed-v5-roundface/trial-120fps-20261128/installer-assets';
  const previous = '/Users/zhangfeng/Desktop/nqagent/pet-skins/fixed-v5-roundface/standalone-app-qa/manual-home';
  await cp(previous, home, { recursive: true });
  await mkdir(join(root, 'seed-packs'));
  for (const role of ['lulu', 'lumei']) await cp(join(assets, role + '-120fps-试用皮肤.zip'), join(root, 'seed-packs', role + '-120fps-试用皮肤.zip'));
  const pet = join(home, 'dsh-pet/pet');
  await writeFile(join(pet, 'custom-config.json'), 'custom data');
  const oldId = 'lulu-v5-preview120-import-e23e9563d5e4';
  const old = JSON.parse(await readFile(join(pet, oldId + '-config.json'), 'utf8'));
  await seedBundledResources(root, home);
  const current = JSON.parse(await readFile(join(pet, oldId + '-config.json'), 'utf8'));
  assert.deepEqual(current.pets[0], old.pets[0]);
  assert.equal(await readFile(join(pet, 'custom-config.json'), 'utf8'), 'custom data');
  assert.equal(await readFile(join(pet, oldId + '-animation/动作.webm'), 'utf8'), 'motion');
});

test('restores interrupted publication before rejecting a damaged bundle', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pet-recovery-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'root'); const home = join(dir, 'home');
  await fixture(root);
  const directory = join(home, 'dsh-pet');
  const pet = join(directory, 'pet');
  const transaction = join(directory, '.bundled-upgrade');
  await mkdir(join(transaction, 'backup'), { recursive: true });
  await mkdir(pet);
  await writeFile(join(pet, 'lulu-config.json'), 'old config');
  await rename(join(pet, 'lulu-config.json'), join(transaction, 'backup/lulu-config.json'));
  await writeFile(join(pet, 'lulu-config.json'), 'partial new config');
  await writeFile(join(transaction, 'journal.json'), JSON.stringify({ version: 1, entries: [{ target: 'lulu-config.json', existed: true }] }));
  await writeFile(join(root, 'bundled-resources/lulu-avatar.png'), 'corrupt');
  await assert.rejects(seedBundledResources(root, home), /Corrupt bundled resource/);
  assert.equal(await readFile(join(pet, 'lulu-config.json'), 'utf8'), 'old config');
});
