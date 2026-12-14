import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outfitFilename, outfitMenu, selectedOutfit } from './outfits.ts';
import { createLuluEncounter } from './pair-effects.ts';
import { topFieldValid } from '../host/config/validate.ts';
import type { Animations } from './types.ts';

const animations: Animations = {
  idle: ['idle'],
  turn: [],
  drag: [],
  clicks: [],
  moves: { default: { minDist: 0, maxDist: 1 }, actions: [] },
  categories: [],
  events: { balance: ['balance'] },
  outfits: { variants: ['knit'], labels: { '': '橘子帽', knit: '针织服' } },
};

test('uses the selected outfit for both idle and active clips', () => {
  for (const clip of ['idle', 'work', 'idle']) {
    assert.equal(outfitFilename(selectedOutfit(animations, undefined), clip), clip);
    assert.equal(outfitFilename(selectedOutfit(animations, 'knit'), clip), 'knit--' + clip);
    assert.equal(outfitFilename(selectedOutfit(animations, 'removed'), clip), clip);
  }
  assert.deepEqual(outfitMenu(animations, 'knit'), [{
    label: '切换皮肤',
    children: [
      { label: '橘子帽', action: 'set-outfit', outfit: '' },
      { label: '针织服', action: 'set-outfit', outfit: 'knit', hint: '当前' },
    ],
  }]);
});

test('validates outfit file prefixes and menu labels and accepts old rotation settings', () => {
  assert.ok(topFieldValid('animations', animations));
  assert.ok(topFieldValid('animations', { ...animations, outfits: { variants: ['knit'], intervalSec: 45 } }));
  for (const outfits of [
    { variants: ['../other'] },
    { variants: ['knit', 'knit'] },
    { variants: ['knit'], labels: { other: '外套' } },
    { variants: ['knit'], labels: { knit: ' ' } },
  ]) {
    assert.equal(topFieldValid('animations', { ...animations, outfits }), false);
  }
});

test('greets only on entering range with the pair present and after cooldown', () => {
  const encounter = createLuluEncounter();
  const a = { x: 0, y: 0, width: 400, height: 225 };
  const b = (x: number) => ({ ...a, x });
  assert.equal(encounter(a, undefined, 0), false);
  assert.equal(encounter(a, b(300), 0), false);
  assert.equal(encounter(a, b(180), 1), true);
  assert.equal(encounter(a, b(240), 6000), false);
  assert.equal(encounter(a, b(180), 6001), false);
  assert.equal(encounter(a, b(340), 6002), false);
  assert.equal(encounter(a, b(180), 6003), true);
  assert.equal(encounter(a, undefined, 6004), false);
  assert.equal(encounter(a, b(180), 6005), false);
});
