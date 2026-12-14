/** Lulu 与 Lumei 的导入副本保留单帧切换，其余宠物保留原有淡入淡出。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { injectPetCss } from './css.ts';

test('内置和导入的 Lulu/Lumei 不交叉淡化，maid 与其他名称保持过渡', (context) => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
  context.after(() => dom.window.close());
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  context.after(() => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'document');
    else Object.defineProperty(globalThis, 'document', previous);
  });
  injectPetCss();
  for (const id of ['lulu', 'lumei', 'lulu-import-a1b2c3', 'lumei-import-d4e5f6', 'lulu-v5-preview120', 'lumei-v5-preview120', 'lulu-v5-preview120-import-a1b2c3', 'lumei-v5-preview120-import-d4e5f6', 'maid', 'lulu-custom', 'lumei2', 'lulu-v5-preview120-custom', 'lumei-v5-preview120-importer-a1b2c3']) {
    const root = dom.window.document.createElement('div');
    root.className = 'dsh-pet-root';
    root.dataset.petId = id;
    const video = dom.window.document.createElement('video');
    video.className = 'dsh-pet-video';
    root.appendChild(video);
    dom.window.document.body.appendChild(root);
    const singleFrame = ['lulu', 'lumei', 'lulu-v5-preview120', 'lumei-v5-preview120'].includes(id) || /^(lulu|lumei)-(?:v5-preview120-)?import-/.test(id);
    assert.equal(dom.window.getComputedStyle(video).transition, singleFrame ? 'none' : 'opacity .18s ease', id);
  }
});

test('桌面版的内置和导入 Lulu/Lumei 使用相同的单帧切换', (context) => {
  const html = readFileSync(new URL('../../../runtime/electron-helper/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html);
  context.after(() => dom.window.close());
  for (const id of ['lulu', 'lumei', 'lulu-import-a1b2c3', 'lumei-import-d4e5f6', 'lulu-v5-preview120', 'lumei-v5-preview120', 'lulu-v5-preview120-import-a1b2c3', 'lumei-v5-preview120-import-d4e5f6', 'maid', 'lulu-custom', 'lumei2', 'lulu-v5-preview120-custom', 'lumei-v5-preview120-importer-a1b2c3']) {
    const root = dom.window.document.createElement('div');
    root.className = 'pet-sprite';
    root.dataset.petId = id;
    const video = dom.window.document.createElement('video');
    video.className = 'pet-video';
    root.appendChild(video);
    dom.window.document.body.appendChild(root);
    const singleFrame = ['lulu', 'lumei', 'lulu-v5-preview120', 'lumei-v5-preview120'].includes(id) || /^(lulu|lumei)-(?:v5-preview120-)?import-/.test(id);
    assert.equal(dom.window.getComputedStyle(video).transition, singleFrame ? 'none' : 'opacity 0.18s ease', id);
  }
});
