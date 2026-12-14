import type { MenuBranch } from './menu/types.ts';
import type { Animations } from './types.ts';

/** An alternate outfit id is also the prefix of its animation filenames. */
export function isOutfitId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

/** The base outfit uses an empty id and the unprefixed animation files. */
export function selectedOutfit(animations: Animations, outfit: string | undefined): string {
  return outfit && animations.outfits?.variants.includes(outfit) ? outfit : '';
}

/** Get the clip for the saved outfit without advancing any outfit state. */
export function outfitFilename(outfit: string, animation: string): string {
  return outfit ? outfit + '--' + animation : animation;
}

/** Build a chooser shared by the web and desktop menus. */
export function outfitMenu(animations: Animations, outfit: string | undefined): MenuBranch[] {
  const options = animations.outfits;
  if (!options) return [];
  const current = selectedOutfit(animations, outfit);
  return [{
    label: '切换皮肤',
    children: ['', ...options.variants].map((id) => ({
      label: options.labels?.[id] ?? (id || '默认皮肤'),
      action: 'set-outfit',
      outfit: id,
      ...(id === current ? { hint: '当前' } : {}),
    })),
  }];
}

export const OUTFIT_SAVE_FAILED = '皮肤切换失败，请重试';
