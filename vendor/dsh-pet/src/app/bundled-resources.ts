/** Verified installer-owned resources and recoverable trial upgrades. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePrivateJson } from '../standalone/ai-storage.ts';

interface Resource { path: string; bytes: number; sha256: string }
interface JournalEntry { target: string; existed: boolean }
interface Journal { version: 1; entries: JournalEntry[] }
const safeName = /^(lulu|lumei)-(?:config\.json|(?:avatar|character)\.png|(?:animation|memes)\/[^/\\\0]+)$/u;

async function regular(path: string): Promise<boolean> {
  try { const info = await lstat(path); return info.isFile() && !info.isSymbolicLink(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

async function recover(directory: string): Promise<void> {
  const transaction = join(directory, '.bundled-upgrade');
  const journalFile = join(transaction, 'journal.json');
  if (!existsSync(journalFile)) {
    if (existsSync(transaction)) await rm(transaction, { recursive: true, force: true });
    return;
  }
  const journal = JSON.parse(await readFile(journalFile, 'utf8')) as Journal;
  if (journal.version !== 1 || !Array.isArray(journal.entries) || journal.entries.some(entry =>
    typeof entry.target !== 'string' || !/^[\p{L}\p{N}_-]+-(?:config\.json|animation|memes|avatar\.png|character\.png)$/u.test(entry.target)
      || typeof entry.existed !== 'boolean')) throw new Error('Invalid pet upgrade journal');
  const marker = join(directory, 'trial-seeded.json');
  const complete = existsSync(marker) && JSON.parse(await readFile(marker, 'utf8')).version === 2;
  if (!complete) for (const entry of [...journal.entries].reverse()) {
    const target = join(directory, 'pet', entry.target);
    const backup = join(transaction, 'backup', entry.target);
    if (entry.existed && existsSync(backup)) {
      await rm(target, { recursive: true, force: true });
      await rename(backup, target);
    } else if (!entry.existed) await rm(target, { recursive: true, force: true });
  }
  await rm(transaction, { recursive: true, force: true });
}

/**
 * Verify installer resources and upgrade only the two app-owned trial characters.
 * @param root - Packaged pet resource root.
 * @param home - Standalone application data root.
 * @returns Completion after publishing both characters and the version marker.
 */
export async function seedBundledResources(root: string, home: string): Promise<void> {
  const directory = join(home, 'dsh-pet');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await recover(directory);
  const marker = join(directory, 'trial-seeded.json');
  const version = existsSync(marker) ? JSON.parse(await readFile(marker, 'utf8')).version : 0;
  if (version === 2) return;
  if (version !== 0 && version !== 1) throw new Error('Unsupported pet seed version');
  const resourceRoot = join(root, 'bundled-resources');
  const raw = JSON.parse(await readFile(join(resourceRoot, 'manifest.json'), 'utf8')) as { version?: number; files?: Resource[] };
  if (raw.version !== 1 || !Array.isArray(raw.files) || !raw.files.length) throw new Error('Invalid bundled resource manifest');
  const names = new Set<string>();
  for (const entry of raw.files) {
    if (!entry || typeof entry.path !== 'string' || !safeName.test(entry.path) || names.has(entry.path)
      || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0 || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error('Invalid bundled resource entry');
    names.add(entry.path);
    const path = join(resourceRoot, entry.path);
    if (!await regular(path)) throw new Error('Missing bundled resource: ' + entry.path);
    const bytes = await readFile(path);
    if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256)
      throw new Error('Corrupt bundled resource: ' + entry.path);
  }
  const petDirectory = join(directory, 'pet');
  await mkdir(petDirectory, { recursive: true, mode: 0o700 });
  const ids: Record<string, string> = {};
  const configs = new Map<string, Record<string, unknown>>();
  for (const role of ['lulu', 'lumei']) {
    if (!names.has(role + '-config.json') || !names.has(role + '-avatar.png') || !names.has(role + '-character.png'))
      throw new Error('Incomplete bundled character: ' + role);
    let oldPet: Record<string, unknown> | undefined;
    if (version === 1) {
      const seed = await readFile(join(root, 'seed-packs', role + '-120fps-试用皮肤.zip'));
      const digest = createHash('sha256').update(seed).digest('hex');
      const original = role + '-v5-preview120';
      const suffix = createHash('sha256').update(digest + ':' + original).digest('hex').slice(0, 12);
      const id = original + '-import-' + suffix;
      const old = JSON.parse(await readFile(join(petDirectory, id + '-config.json'), 'utf8')) as { importDigest?: string; pets?: Record<string, unknown>[] };
      if (old.importDigest !== digest || old.pets?.length !== 1 || old.pets[0]?.id !== id) throw new Error('Cannot identify app-owned preview character: ' + role);
      ids[role] = id;
      oldPet = old.pets[0];
    } else ids[role] = role;
    const config = JSON.parse(await readFile(join(resourceRoot, role + '-config.json'), 'utf8')) as Record<string, unknown>;
    if (!Array.isArray(config.pets) || config.pets.length !== 1 || !config.pets[0] || typeof config.pets[0] !== 'object')
      throw new Error('Invalid bundled character configuration: ' + role);
    config.pets = [{ ...config.pets[0], ...oldPet, id: ids[role], assetRoot: ids[role], ...(oldPet ? {} : { display: 'desktop', workStatusEnabled: true }) }];
    configs.set(role, config);
  }
  const transaction = join(directory, '.bundled-upgrade');
  const stage = join(transaction, 'stage');
  const backup = join(transaction, 'backup');
  await mkdir(stage, { recursive: true, mode: 0o700 });
  await mkdir(backup, { recursive: true, mode: 0o700 });
  const entries: JournalEntry[] = [];
  try {
    for (const role of ['lulu', 'lumei']) {
      const id = ids[role]!;
      const groups = ['animation', 'memes', 'avatar.png', 'character.png', 'config.json'];
      for (const group of groups) {
        const name = id + '-' + group;
        const sourcePrefix = role + '-' + group;
        const targets = raw.files.filter(entry => entry.path === sourcePrefix || entry.path.startsWith(sourcePrefix + '/'));
        if (!targets.length) throw new Error('Missing bundled resource group: ' + sourcePrefix);
        const target = join(petDirectory, name);
        const existed = existsSync(target);
        if (version === 0 && existed) throw new Error('New pet conflicts with existing resource: ' + name);
        entries.push({ target: name, existed });
        if (group === 'config.json') await writeFile(join(stage, name), JSON.stringify(configs.get(role)), { mode: 0o600 });
        else if (group === 'animation' || group === 'memes') {
          await mkdir(join(stage, name), { mode: 0o700 });
          for (const item of targets) await copyFile(join(resourceRoot, item.path), join(stage, name, item.path.slice(sourcePrefix.length + 1)));
        } else await copyFile(join(resourceRoot, sourcePrefix), join(stage, name));
      }
    }
    writePrivateJson(join(transaction, 'journal.json'), { version: 1, entries });
    for (const entry of entries) {
      if (entry.existed) await rename(join(petDirectory, entry.target), join(backup, entry.target));
      await rename(join(stage, entry.target), join(petDirectory, entry.target));
    }
    const main = join(directory, 'main-config.jsonc');
    if (!existsSync(main) && !existsSync(join(directory, 'main-config.json'))) await writeFile(main, JSON.stringify({ pets: [] }), { flag: 'wx', mode: 0o600 });
    writePrivateJson(marker, { version: 2, ids });
  } catch (error) { await recover(directory); throw error; }
  await rm(transaction, { recursive: true, force: true });
}
