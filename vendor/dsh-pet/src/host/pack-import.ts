/** Bounded ZIP imports publish new pet copies without replacing installed preferences or assets. */
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, link, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { z } from 'zod';
import { BUILTIN_PET_DIR } from './builtin-packs.ts';
import { topFieldValid } from './config/validate.ts';
import { readPairManifest } from '../shared/pair-scenes.ts';

/** Maximum compressed ZIP size; JSON transfer uses at most 86 MiB after base64 encoding. */
export const MAX_PACK_BYTES = 64 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 256 * 1024 * 1024;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 2048;
const ID = '[\\p{L}\\p{N}][\\p{L}\\p{N}_-]{0,63}';
const RESOURCE = new RegExp(`^(${ID})(-animation/(?:[^/]+\\.(?:webm|mov)|pair-scenes\\.json)|-memes/[^/]+\\.(?:png|jpe?g|webp)|-(?:avatar|character)\\.(?:png|jpe?g|webp)|-config\\.json)$`, 'u');
const action = z.string().min(1).refine(name => !name.includes('/') && !name.includes('\\') && !name.includes('\0') && name !== '.' && name !== '..');
const pool = z.array(action);
const animationsSchema = z.looseObject({
  idle: pool.nonempty(), turn: pool, drag: pool, clicks: pool,
  moves: z.looseObject({ default: z.record(z.string(), z.unknown()), actions: z.array(z.looseObject({ name: action })) }),
  categories: z.array(z.looseObject({ id: z.string(), actions: pool })),
  events: z.record(z.string(), z.array(z.union([action, pool.nonempty()])).nonempty()),
  sleep: z.array(z.object({ start: pool.nonempty(), loop: pool.nonempty(), end: pool.nonempty() })).optional(),
  baifan: pool.length(5).optional(),
});
const configSchema = z.looseObject({
  pets: z.array(z.looseObject({ id: z.string(), name: z.string().optional() })).nonempty().max(1000),
  animations: animationsSchema,
});

function animationNames(animations: z.infer<typeof animationsSchema>): Set<string> {
  return new Set([
    ...animations.idle, ...animations.turn, ...animations.drag, ...animations.clicks,
    ...animations.moves.actions.map(entry => entry.name),
    ...animations.categories.flatMap(entry => entry.actions),
    ...Object.values(animations.events).flat(2),
    ...(animations.sleep ?? []).flatMap(entry => [...entry.start, ...entry.loop, ...entry.end]),
    ...(animations.baifan ?? []),
  ]);
}

/** Stable user-facing import categories; internal filesystem details stay in the Host log. */
export class PackImportError extends Error {
  readonly code: 'pack-invalid' | 'pack-too-large' | 'pack-incomplete';
  /** @param code - Localizable failure category. */
  constructor(code: 'pack-invalid' | 'pack-too-large' | 'pack-incomplete') { super(code); this.code = code; }
}

function unpack(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length > MAX_PACK_BYTES) throw new PackImportError('pack-too-large');
  let files = 0;
  let total = 0;
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, { filter(entry) {
      if (++files > MAX_FILES || entry.originalSize > MAX_FILE_BYTES || (total += entry.originalSize) > MAX_EXPANDED_BYTES)
        throw new PackImportError('pack-too-large');
      if (entry.name.includes('\\') || entry.name.includes('\0') || entry.name.startsWith('/')
        || /^[a-z]:/iu.test(entry.name) || entry.name.split('/').some(part => part === '..' || part === '.'))
        throw new PackImportError('pack-invalid');
      return true;
    } });
  } catch (error) {
    if (error instanceof PackImportError) throw error;
    throw new PackImportError('pack-invalid');
  }
  const result = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(raw)) {
    // Our resource archives wrap pet files in pet/ and keep receipts beside it.
    const relative = path.startsWith('pet/') ? path.slice(4) : path;
    if (RESOURCE.test(relative)) result.set(relative, data);
  }
  if (result.size === 0) throw new PackImportError('pack-incomplete');
  return result;
}

/**
 * Install a resource ZIP as separate editable pet copies. Reimporting identical bytes is idempotent.
 * Motion-only Lulu/Lumei archives reuse their bundled configuration and images.
 * @param bytes - Complete compressed ZIP bytes.
 * @param petDirectory - Existing editable pet configuration directory.
 * @param builtinDirectory - Bundled fallback resources; defaults to this plugin's assets.
 * @returns Imported configuration ids and whether every copy already existed.
 */
export async function importPetPack(bytes: Uint8Array, petDirectory: string, builtinDirectory = BUILTIN_PET_DIR): Promise<{ ids: string[]; existing: boolean }> {
  const resources = unpack(bytes);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const roots = [...new Set([...resources.keys()].map(path => RESOURCE.exec(path)![1]!))].sort();
  const packs = await Promise.all(roots.map(async root => {
    let source = resources.get(root + '-config.json');
    if (source === undefined && (root === 'lulu' || root === 'lumei'))
      source = await readFile(join(builtinDirectory, root + '-config.json'));
    if (source === undefined) throw new PackImportError('pack-incomplete');
    let config;
    try { config = configSchema.parse(JSON.parse(Buffer.from(source).toString('utf8'))); }
    catch (_error) { throw new PackImportError('pack-invalid'); }
    if (!topFieldValid('animations', config.animations)) throw new PackImportError('pack-invalid');
    const packDigest = createHash('sha256').update(digest + ':' + root).digest('hex').slice(0, 12);
    const id = root.slice(0, 40).replace(/[\uD800-\uDBFF]$/u, '') + '-import-' + packDigest;
    for (const name of animationNames(config.animations)) {
      if (!resources.has(root + '-animation/' + name + '.webm')) throw new PackImportError('pack-incomplete');
    }
    const pairBytes = resources.get(root + '-animation/pair-scenes.json');
    if (pairBytes !== undefined) {
      let manifest;
      try { manifest = readPairManifest(JSON.parse(Buffer.from(pairBytes).toString('utf8'))); }
      catch (_error) { throw new PackImportError('pack-invalid'); }
      if (manifest === null) throw new PackImportError('pack-invalid');
      for (const scene of manifest.scenes) {
        if (!resources.has(root + '-animation/' + scene.file)) throw new PackImportError('pack-incomplete');
      }
    }
    return { root, id, config: { ...config, importDigest: digest,
      pets: config.pets.map((pet, index) => ({ ...pet, id: index === 0 ? id : id + '-' + index, assetRoot: id, display: 'web' })) } };
  }));
  await mkdir(petDirectory, { recursive: true, mode: 0o700 });
  const existing = new Set<string>();
  for (const pack of packs) {
    try {
      const saved = JSON.parse(await readFile(join(petDirectory, pack.id + '-config.json'), 'utf8'));
      if (saved.importDigest !== digest) throw new PackImportError('pack-invalid');
      existing.add(pack.id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const stage = join(dirname(petDirectory), '.pet-import-' + randomUUID());
  const published: string[] = [];
  try {
    await mkdir(stage, { mode: 0o700 });
    for (const pack of packs) {
      if (existing.has(pack.id)) continue;
      for (const [path, data] of resources) {
        if (RESOURCE.exec(path)?.[1] !== pack.root || path.endsWith('-config.json')) continue;
        const target = join(stage, pack.id + path.slice(pack.root.length));
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, data, { flag: 'wx', mode: 0o600 });
      }
      if (pack.root === 'lulu' || pack.root === 'lumei') {
        for (const suffix of ['-avatar.png', '-character.png']) {
          if (!resources.has(pack.root + suffix)) await copyFile(join(builtinDirectory, pack.root + suffix), join(stage, pack.id + suffix));
        }
        const memeDirectory = join(builtinDirectory, pack.root + '-memes');
        for (const name of await readdir(memeDirectory)) {
          const suffix = '-memes/' + name;
          if (resources.has(pack.root + suffix)) continue;
          const target = join(stage, pack.id + suffix);
          await mkdir(dirname(target), { recursive: true, mode: 0o700 });
          await copyFile(join(memeDirectory, name), target);
        }
      }
      await writeFile(join(stage, pack.id + '-config.json'), JSON.stringify(pack.config), { flag: 'wx', mode: 0o600 });
    }
    const entries = await readdir(stage);
    // Assets exist before a configuration becomes visible to the live scanner.
    for (const name of entries.filter(name => !name.endsWith('-config.json'))) {
      const target = join(petDirectory, name);
      // Imported ids are digest-owned; refuse an existing destination rather than replace it.
      try { await lstat(target); throw new PackImportError('pack-invalid'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      await rename(join(stage, name), target);
      published.push(target);
    }
    for (const name of entries.filter(name => name.endsWith('-config.json'))) {
      const target = join(petDirectory, name);
      await link(join(stage, name), target);
      published.push(target);
    }
    return { ids: packs.map(pack => pack.id), existing: existing.size === packs.length };
  } catch (error) {
    for (const path of published.reverse()) await rm(path, { recursive: true, force: true });
    throw error;
  } finally { await rm(stage, { recursive: true, force: true }); }
}
