/** Portable pet works reference bundled action names and embed WebM clips and their optional HEVC-alpha counterparts. */
export const TEMPLATES = ['lulu', 'lumei'] as const;
export type Template = typeof TEMPLATES[number];
export type Catalog = Record<Template, string[]>;
export const PREVIEW_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const MAX_MEDIA_BYTES = 6 * 1024 * 1024;
export type Replacement = { action: string } | { webm: string; mov?: string };
export interface Rule { action: string; seconds: number }
export interface PetRules { solo: Rule | null; pair: Rule | null }
export interface Work {
  format: 'nq-pet-work';
  version: 1;
  name: string;
  template: Template;
  previewRate: number;
  replacements: Record<string, Replacement>;
  triggers: PetRules;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate before accepting imported files or using action names as local filenames. */
export function parseWork(value: unknown, catalog: Catalog): Work {
  if (!record(value) || value.format !== 'nq-pet-work' || value.version !== 1 ||
      (value.template !== 'lulu' && value.template !== 'lumei')) throw new Error('work-format');
  const names = catalog[value.template];
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80) throw new Error('work-name');
  if (typeof value.previewRate !== 'number' || !PREVIEW_RATES.includes(value.previewRate)) throw new Error('work-rate');
  if (!record(value.replacements) || !record(value.triggers)) throw new Error('work-format');
  const replacements: Record<string, Replacement> = {};
  let bytes = 0;
  function media(data: unknown, kind: 'webm' | 'mov'): string {
    if (typeof data !== 'string') throw new Error('work-' + kind);
    bytes += data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    if (bytes > MAX_MEDIA_BYTES) throw new Error('work-size');
    if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('work-' + kind);
    if (kind === 'webm') {
      const header = atob(data.slice(0, 256));
      if (!header.startsWith('\x1a\x45\xdf\xa3') || !header.includes('webm')) throw new Error('work-webm');
    } else {
      const movie = atob(data);
      if (movie.slice(4, 8) !== 'ftyp' || !movie.includes('hvcC') || !/hvc1|hev1/.test(movie)) throw new Error('work-mov');
    }
    return data;
  }
  for (const [slot, source] of Object.entries(value.replacements)) {
    if (!names.includes(slot) || !record(source)) throw new Error('work-action');
    if (typeof source.action === 'string' && names.includes(source.action) && source.webm === undefined && source.mov === undefined) {
      replacements[slot] = { action: source.action };
    } else if (typeof source.webm === 'string' && source.action === undefined) {
      const webm = media(source.webm, 'webm');
      replacements[slot] = source.mov === undefined ? { webm } : { webm, mov: media(source.mov, 'mov') };
    } else throw new Error('work-action');
  }
  function rule(raw: unknown): Rule | null {
    if (raw === null) return null;
    if (!record(raw) || typeof raw.action !== 'string' || !names.includes(raw.action) ||
        typeof raw.seconds !== 'number' || !Number.isInteger(raw.seconds) || raw.seconds < 1 || raw.seconds > 3600)
      throw new Error('work-rule');
    return { action: raw.action, seconds: raw.seconds };
  }
  return { format: 'nq-pet-work', version: 1, template: value.template, name: value.name.trim(),
    previewRate: value.previewRate, replacements, triggers: { solo: rule(value.triggers.solo), pair: rule(value.triggers.pair) } };
}

/** Evaluate co-presence only at an autonomous playback boundary, preserving interactive cues. */
export function createPetRulePlayer() {
  let previous: Rule | null = null;
  let mode: keyof PetRules | undefined;
  let due = 0;
  return (rules: PetRules, companion: boolean, now: number): string | undefined => {
    const next = companion ? 'pair' : 'solo';
    const rule = rules[next];
    if (mode !== next || previous?.action !== rule?.action || previous?.seconds !== rule?.seconds) {
      mode = next;
      previous = rule;
      due = now + (rule?.seconds ?? 0) * 1000;
    }
    if (!rule || now < due) return undefined;
    due = now + rule.seconds * 1000;
    return rule.action;
  };
}
