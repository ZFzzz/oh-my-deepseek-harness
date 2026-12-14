/** In-page work editor. Opening an imported file starts an independent work in this profile. */
import { MAX_MEDIA_BYTES, parseWork, PREVIEW_RATES, type Catalog, type Template, type Work } from '../shared/designer.ts';
import { thumbExt } from '../client/pet/animation/media.ts';
import { studioCopy } from './copy.ts';

const lang = new URLSearchParams(location.search).get('lang') || navigator.language;
const t = studioCopy(lang);
document.documentElement.lang = lang.startsWith('zh') ? 'zh-CN' : 'en';
document.title = t.title;
for (const node of document.querySelectorAll<HTMLElement>('[data-t]')) node.textContent = t[node.dataset.t as keyof typeof t];
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => el<HTMLSelectElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
const video = el<HTMLVideoElement>('video');
const editor = el<HTMLFieldSetElement>('editor');
const status = el<HTMLOutputElement>('status');
const modes = ['solo', 'pair'] as const;
type Revision = { id: string; revision: number; name: string };
let catalog: Catalog;
let work: Work;
let saved: Revision | undefined;
let library: Revision[] = [];
let dirty = false;
let ready = false;

function inform(message: string, error = false) {
  status.textContent = message;
  status.dataset.error = String(error);
}
function changed() { dirty = true; inform(t.dirty); }
function discard() { return !dirty || window.confirm(t.discard); }
function task(fn: () => Promise<void>) {
  if (editor.disabled && ready) return;
  editor.disabled = true;
  inform(t.working);
  void fn().catch(error => {
    const code = error instanceof Error ? error.message : '';
    inform(Object.hasOwn(t, code) ? t[code as keyof typeof t] : t['request-error'], true);
  }).finally(() => { editor.disabled = !ready; el('retry').hidden = ready; });
}
async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok || body?.ok === false) throw new Error(body?.message ?? 'request-error');
  return body;
}
function options(id: string, items: string[], value: string, hint?: string) {
  const field = select(id);
  field.replaceChildren(...items.map(item => new Option(item, item)));
  if (hint) field.prepend(new Option(hint, ''));
  field.value = value;
}
function renderLibrary() {
  const list = select('library');
  list.replaceChildren(new Option(t.unsaved, ''), ...library.map(r => new Option(r.name + ' · v' + r.revision, r.id)));
  list.value = saved?.id ?? '';
}
function preview() {
  const slot = select('slot').value;
  const source = work.replacements[slot];
  options('source', catalog[work.template].filter(name => name !== slot), '', t.original);
  el('companion').hidden = !source || !('webm' in source);
  if (source && 'webm' in source) {
    el('removeMov').hidden = !source.mov;
    el('movHint').textContent = source.mov ? t.movReady : t.movHint;
    select('source').add(new Option(t.custom, '@upload', true, true));
    video.src = source.mov && thumbExt() === '.mov' ? 'data:video/quicktime;base64,' + source.mov
      : 'data:video/webm;base64,' + source.webm;
  } else {
    const action = source?.action ?? slot;
    select('source').value = action === slot ? '' : action;
    video.src = 'media?' + new URLSearchParams({ template: work.template, action, format: thumbExt().slice(1) });
  }
  video.defaultPlaybackRate = video.playbackRate = work.previewRate;
}
function render() {
  renderLibrary();
  input('name').value = work.name;
  const names = catalog[work.template];
  options('slot', names, names.includes('待机呼吸') ? '待机呼吸' : names[0]!);
  options('rate', PREVIEW_RATES.map(String), String(work.previewRate));
  for (const mode of modes) {
    const rule = work.triggers[mode];
    options(mode, names, rule?.action ?? '', t.off);
    input(mode + 'Seconds').value = String(rule?.seconds ?? 15);
    input(mode + 'Seconds').disabled = !rule;
  }
  preview();
}
function create(template: Template) {
  saved = undefined;
  dirty = false;
  work = { format:'nq-pet-work', version:1, template, name:t[template] + t.suffix,
    previewRate:1, replacements:{}, triggers:{ solo:null, pair:null } };
  render();
  inform('');
}
async function save() {
  const valid = parseWork(work, catalog);
  if (saved && !dirty) return;
  const qs = new URLSearchParams({revision: String(saved?.revision ?? 0)});
  if (saved) qs.set('id', saved.id);
  saved = await request<Revision>('work?' + qs, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(valid) });
  library = [...library.filter(r => r.id !== saved?.id), saved];
  work = valid;
  input('name').value = valid.name;
  dirty = false;
  renderLibrary();
}
async function load() {
  [catalog, library] = await Promise.all([request<Catalog>('catalog'), request<Revision[]>('works')]);
  create('lulu');
  ready = true;
}
for (const template of ['lulu', 'lumei'] as const) el(template).onclick = () => { if (discard()) create(template); };
select('library').onchange = () => {
  const selected = library.find(r => r.id === select('library').value);
  renderLibrary();
  if (!discard()) return;
  if (!selected) { create('lulu'); return; }
  task(async () => {
    const candidate = await request('work?' + new URLSearchParams({ id:selected.id, revision:String(selected.revision) }));
    work = parseWork(candidate, catalog);
    saved = selected;
    dirty = false;
    render();
    inform(t.saved + ' · v' + saved.revision);
  });
};
input('name').oninput = () => { work.name = input('name').value; changed(); };
select('slot').onchange = preview;
select('source').onchange = () => {
  const slot = select('slot').value;
  const action = select('source').value;
  if (action === '@upload') return;
  if (action) work.replacements[slot] = { action }; else delete work.replacements[slot];
  changed();
  preview();
};
select('rate').onchange = () => {
  work.previewRate = Number(select('rate').value);
  video.defaultPlaybackRate = video.playbackRate = work.previewRate;
  changed();
};
video.onerror = () => inform(t.previewError, true);
for (const mode of modes) {
  const update = () => {
    const action = select(mode).value;
    const interval = input(mode + 'Seconds');
    interval.disabled = !action;
    work.triggers[mode] = action ? { action, seconds:interval.valueAsNumber } : null;
    changed();
  };
  select(mode).onchange = update;
  input(mode + 'Seconds').oninput = update;
}
el('save').onclick = () => task(async () => { await save(); inform(t.saved + ' · v' + saved!.revision); });
el('apply').onclick = () => task(async () => {
  await save();
  const qs = new URLSearchParams({id:saved!.id, revision:String(saved!.revision), display:select('display').value});
  const result = await request<{id:string; existing:boolean}>('apply?' + qs, { method:'POST', headers:{'content-type':'application/json'}, body:'{}' });
  inform((result.existing ? t.existing : t.applied) + ' · ' + work.name);
});
el('import').onclick = () => input('workFile').click();
input('workFile').onchange = () => {
  const file = input('workFile').files?.[0];
  input('workFile').value = '';
  if (!file || !discard()) return;
  task(async () => {
    if (file.size > 10 * 1024 * 1024) throw new Error('work-size');
    let data: unknown;
    try { data = JSON.parse(await file.text()); } catch { throw new Error('work-format'); }
    work = parseWork(data, catalog);
    saved = undefined;
    render();
    changed();
  });
};
el('export').onclick = () => task(async () => {
  const valid = parseWork(work, catalog);
  const url = URL.createObjectURL(new Blob([JSON.stringify(valid, null, 2)], {type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = valid.name.replace(/[^\p{L}\p{N} ._-]/gu, '_') + '.nq-pet.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  inform(dirty ? t.dirty : '');
});
function upload(kind: 'webm' | 'mov', file: File) {
  task(async () => {
    if (file.size > MAX_MEDIA_BYTES) throw new Error('work-size');
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result);
        resolve(url.slice(url.indexOf(',') + 1));
      };
      reader.onerror = () => reject(new Error('work-' + kind));
      reader.readAsDataURL(file);
    });
    const slot = select('slot').value;
    const current = work.replacements[slot];
    if (kind === 'mov' && (!current || !('webm' in current))) throw new Error('work-webm');
    const source = kind === 'webm' ? { webm: data } : { ...current, mov: data };
    work = parseWork({...work, replacements:{...work.replacements, [slot]:source}}, catalog);
    preview();
    changed();
  });
}
for (const [button, field, kind] of [['upload', 'clipFile', 'webm'], ['uploadMov', 'movFile', 'mov']] as const) {
  el(button).onclick = () => input(field).click();
  input(field).onchange = () => {
    const file = input(field).files?.[0];
    input(field).value = '';
    if (file) upload(kind, file);
  };
}
el('removeMov').onclick = () => {
  const slot = select('slot').value;
  const source = work.replacements[slot];
  if (!source || !('webm' in source)) return;
  work.replacements[slot] = { webm: source.webm };
  preview();
  changed();
};
window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
el('retry').onclick = () => task(load);
task(load);
