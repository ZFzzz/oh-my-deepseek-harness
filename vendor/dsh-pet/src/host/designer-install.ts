/** Materialize one saved revision as a separate file pet. Its config is the publication point. */
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Work } from '../shared/designer.ts';
import { BUILTIN_PET_DIR } from './builtin-packs.ts';
import { findPetInstance, readAllConfig } from './config.ts';
import { filesOrEmpty, publishJson } from './designer-library.ts';
import type { PetRouteDeps } from './routes/types.ts';
import { failResult, okResult } from './routes/result.ts';

export async function installWork(deps: PetRouteDeps, work: Work, slots: string[], key: string, display: string) {
  const digest = createHash('sha256').update(key + '/' + display + '/' + JSON.stringify(work)).digest('hex');
  const id = 'studio-' + digest.slice(0, 20);
  const dir = deps.petConfigDir;
  const pack = (suffix: string) => join(BUILTIN_PET_DIR, work.template + suffix);
  const dest = (suffix: string) => join(dir, id + suffix);
  const files = await filesOrEmpty(dir);
  const configFile = id + '-config.json';
  if (files.includes(configFile)) {
    const installed = JSON.parse(await readFile(dest('-config.json'), 'utf8'));
    if (installed.designerRevision === digest) return okResult({ id, existing: true });
  }
  if (files.some(name => name.startsWith(id + '-')) || findPetInstance(readAllConfig(deps.configPaths), id))
    return failResult('bad-request', 'work-collision');

  const created: string[] = [];
  const copy = async (from: string, to: string) => {
    await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    created.push(to);
  };
  try {
    await mkdir(dir, { recursive: true });
    const animation = dest('-animation');
    await mkdir(animation);
    created.push(animation);
    for (const slot of slots) {
      const source = work.replacements[slot];
      const target = join(animation, slot + '.webm');
      if (source && 'webm' in source) {
        await writeFile(target, Buffer.from(source.webm, 'base64'), { flag: 'wx' });
        if (source.mov) await writeFile(join(animation, slot + '.mov'), Buffer.from(source.mov, 'base64'), { flag: 'wx' });
      } else await copyFile(join(pack('-animation'), (source?.action ?? slot) + '.webm'), target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    }
    for (const suffix of ['-avatar.png', '-character.png']) await copy(pack(suffix), dest(suffix));
    await mkdir(dest('-memes'));
    created.push(dest('-memes'));
    for (const name of await readdir(pack('-memes'))) await copyFile(join(pack('-memes'), name), join(dest('-memes'), name));
    const config = JSON.parse(await readFile(pack('-config.json'), 'utf8'));
    config.pets = [{ ...config.pets[0], id, name: work.name, display }];
    config.animations.designerRules = work.triggers;
    config.designerRevision = digest;
    await publishJson(dest('-config.json'), config);
  } catch (error) {
    for (const path of created.reverse()) await rm(path, { recursive: true, force: true });
    throw error;
  }
  deps.state.writeSection('config', {});
  if (display !== 'web') void deps.requestRestart();
  return okResult({ id, existing: false });
}
