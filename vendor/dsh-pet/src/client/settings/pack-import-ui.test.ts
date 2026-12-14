/** ZIP import confirmation, serialization, and unmount behavior through real React. */
import assert from 'node:assert/strict';
import { after, afterEach, before, mock, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { jsx } from 'react/jsx-runtime';
import { makePackImport } from './pack-import.ts';
import { en } from './locales/en.ts';
import type { Key } from './locales/zh.ts';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const globals = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const originals = globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
before(() => {
  Object.defineProperties(globalThis, {
    window: { value: dom.window, configurable: true },
    document: { value: dom.window.document, configurable: true },
    HTMLElement: { value: dom.window.HTMLElement, configurable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true, writable: true },
  });
});
afterEach(() => { cleanup(); mock.restoreAll(); });
after(() => {
  dom.window.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const PackImport = makePackImport({
  h: jsx, useCallback, useEffect, useRef, useState, t: (key) => en[key as Key],
});
const archive = new File([new Uint8Array([80, 75, 3, 4])], 'pet.zip');

function selectFile(input: HTMLInputElement): void {
  Object.defineProperty(input, 'files', { value: [archive], configurable: true });
  fireEvent.change(input);
}

test('asks before opening the selector and leaves drafts alone when cancelled', () => {
  const view = render(jsx(PackImport, { disabled: false, onBusy: () => assert.fail(), onImported: () => assert.fail() }));
  const input = view.container.querySelector('input');
  assert.ok(input);
  const click = mock.method(input, 'click', () => {});
  const confirm = mock.method(window, 'confirm', () => false);
  fireEvent.click(view.getByRole('button', { name: en.packImport }));
  assert.equal(confirm.mock.callCount(), 1);
  assert.equal(confirm.mock.calls[0]?.arguments[0], en.packImportConfirm);
  assert.equal(click.mock.callCount(), 0);
  confirm.mock.mockImplementation(() => true);
  fireEvent.click(view.getByRole('button', { name: en.packImport }));
  assert.equal(click.mock.callCount(), 1);
});

test('serializes a selected archive, disables selection, then refreshes the pet list', async () => {
  let settle: (response: Response) => void = () => assert.fail('request not started');
  const transport = mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => { settle = resolve; }));
  const busy: boolean[] = [];
  let imports = 0;
  const view = render(jsx(PackImport, { disabled: false, onBusy: (value: boolean) => busy.push(value), onImported: () => { imports++; } }));
  const input = view.container.querySelector('input');
  assert.ok(input);
  await act(async () => { selectFile(input); selectFile(input); });
  assert.equal(transport.mock.callCount(), 1);
  assert.deepEqual(busy, [true]);
  assert.ok(view.getByRole('button', { name: en.packImporting }).hasAttribute('disabled'));
  await act(async () => { settle(Response.json({ ok: true, ids: ['lulu-copy'], existing: false })); });
  assert.deepEqual(busy, [true, false]);
  assert.equal(imports, 1);
  assert.equal(view.getByRole('status').textContent, 'Imported 1 pets');
});

test('does not refresh or update the parent after the settings page unmounts', async () => {
  let settle: (response: Response) => void = () => assert.fail('request not started');
  mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => { settle = resolve; }));
  const busy: boolean[] = [];
  const view = render(jsx(PackImport, { disabled: false, onBusy: (value: boolean) => busy.push(value), onImported: () => assert.fail('unmounted') }));
  const input = view.container.querySelector('input');
  assert.ok(input);
  await act(async () => { selectFile(input); });
  view.unmount();
  await act(async () => { settle(Response.json({ ok: true, ids: ['lulu-copy'], existing: false })); });
  assert.deepEqual(busy, [true]);
});
