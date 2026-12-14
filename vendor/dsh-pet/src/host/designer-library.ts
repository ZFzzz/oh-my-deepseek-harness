/** Local work revisions. Publishing a numbered JSON file with link() also detects concurrent saves. */
import { link, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { type Catalog, parseWork, type Work } from '../shared/designer.ts';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function isWorkId(id: unknown): id is string { return typeof id === 'string' && UUID.test(id); }

export async function filesOrEmpty(dir: string): Promise<string[]> {
  try { return await readdir(dir); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}

async function latest(dir: string): Promise<number> {
  return (await filesOrEmpty(dir)).reduce((n, file) =>
    /^\d+\.json$/.test(file) ? Math.max(n, Number.parseInt(file)) : n, 0);
}

export async function readWork(root: string, id: string, revision: number, catalog: Catalog): Promise<Work> {
  return parseWork(JSON.parse(await readFile(join(root, id, revision + '.json'), 'utf8')), catalog);
}

export async function listWorks(root: string) {
  return Promise.all((await filesOrEmpty(root)).filter(isWorkId).map(async id => {
    const dir = join(root, id);
    const revision = await latest(dir);
    if (!revision) return null;
    const { name } = JSON.parse(await readFile(join(dir, revision + '.json'), 'utf8'));
    return { id, revision, name };
  })).then(items => items.filter(item => item !== null));
}

/** Write complete bytes before making a file visible to the configuration or library scanner. */
export async function publishJson(path: string, value: unknown) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  await writeFile(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
  try { await link(tmp, path); } finally { await unlink(tmp); }
}

export async function saveWork(root: string, id: string, revision: number, work: Work) {
  const dir = join(root, id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (await latest(dir) !== revision) return false;
  try { await publishJson(join(dir, (revision + 1) + '.json'), work); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error; }
  return true;
}
