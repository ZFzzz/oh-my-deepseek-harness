/** Designer assets, profile work library and publication into the existing file-pet configuration. */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseWork, type Template } from '../../shared/designer.ts';
import { BUILTIN_PET_DIR } from '../builtin-packs.ts';
import { tauriAlphaMovie } from '../tauri-alpha.ts';
import { PACKAGE_ROOT } from '../paths.ts';
import { installWork } from '../designer-install.ts';
import { isWorkId, listWorks, readWork, saveWork } from '../designer-library.ts';
import type { RouteHandler } from './types.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

const pageFiles = new Map([
  ['designer/index.html', ['assets/designer/index.html', 'text/html; charset=utf-8']],
  ['designer/studio.css', ['assets/designer/studio.css', 'text/css']],
  ['designer/studio.js', ['lib/designer.js', 'text/javascript']],
]);

async function actions(id: Template) {
  return (await readdir(join(BUILTIN_PET_DIR, id + '-animation'), { withFileTypes: true }))
    .filter(e => e.isFile() && e.name.endsWith('.webm')).map(e => e.name.slice(0, -5)).sort();
}

export const handleDesignerRoutes: RouteHandler = async (deps, { rest, method, url, body }) => {
  if (!rest.startsWith('designer/')) return;
  const page = pageFiles.get(rest);
  if (page) return method === 'GET' ? { kind: 'file', file: join(PACKAGE_ROOT, page[0]!), contentType: page[1]! } : methodNotAllowed();
  const root = join(deps.userRoot, 'designer');
  const [lulu, lumei] = await Promise.all([actions('lulu'), actions('lumei')]);
  const catalog = { lulu, lumei };
  const id = url.searchParams.get('id');
  const revision = Number(url.searchParams.get('revision'));
  if (method === 'GET') {
    if (rest === 'designer/catalog') return okResult(catalog);
    if (rest === 'designer/works') return okResult(await listWorks(root));
    if (rest === 'designer/media') {
      const template = url.searchParams.get('template');
      const slot = url.searchParams.get('action') ?? '';
      if ((template !== 'lulu' && template !== 'lumei') || !catalog[template].includes(slot))
        return failResult('unknown-animation', 'work-action');
      const webm = join(BUILTIN_PET_DIR, template + '-animation', slot + '.webm');
      const movie = url.searchParams.get('format') === 'webm' ? undefined : await tauriAlphaMovie(webm);
      return movie ? { kind: 'file', file: movie, contentType: 'video/quicktime' }
        : { kind: 'file', file: webm, contentType: 'video/webm' };
    }
  }
  if (!['designer/work', 'designer/apply'].includes(rest)) return methodNotAllowed();
  if (!Number.isSafeInteger(revision) || revision < 0 || (id !== null && !isWorkId(id)))
    return failResult('bad-request', 'work-format');
  if (rest === 'designer/work' && method === 'POST') {
    if ((!id && revision !== 0) || (id && revision === 0)) return failResult('bad-request', 'work-format');
    let input: unknown;
    try { input = JSON.parse(body ?? ''); } catch { return invalidJson(); }
    let work;
    try { work = parseWork(input, catalog); }
    catch (error) { return failResult('bad-request', error instanceof Error ? error.message : 'work-format'); }
    const workId = id ?? randomUUID();
    if (!await saveWork(root, workId, revision, work)) return failResult('bad-request', 'work-conflict');
    return okResult({ id: workId, revision: revision + 1, name: work.name });
  }
  if (!id || revision < 1) return failResult('bad-request', 'work-format');
  let work;
  try { work = await readWork(root, id, revision, catalog); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return failResult('unknown-entry', 'work-missing');
    throw error;
  }
  if (rest === 'designer/work' && method === 'GET') return okResult(work);
  if (rest === 'designer/apply' && method === 'POST') {
    const display = url.searchParams.get('display');
    if (display !== 'web' && display !== 'desktop' && display !== 'both') return failResult('bad-request', 'work-format');
    return installWork(deps, work, catalog[work.template], id + '/' + revision, display);
  }
  return methodNotAllowed();
};
