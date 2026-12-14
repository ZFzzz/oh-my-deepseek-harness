/** Real HTTP work-status updates share the plugin's session state and counters. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { apply } from './index.ts';
import { createStandaloneContext } from '../standalone/context.ts';

interface Snapshot {
  counter: number;
  sections: {
    workStatus: {
      counter: number;
      data: { state: string | null; task: string | null; sessionId: string | null } | null;
    };
  };
}

test('HTTP writes update counters, preserve session ownership and release only the external slot', { timeout: 15_000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-work-http-'));
  const savedHome = process.env.DSH_HOME;
  const savedElectron = process.env.DSH_PET_ELECTRON_PATH;
  process.env.DSH_HOME = home;
  process.env.DSH_PET_ELECTRON_PATH = process.execPath;
  let context: ReturnType<typeof createStandaloneContext> | undefined;
  let server: ReturnType<typeof createServer> | undefined;
  t.after(async () => {
    await context?.dispose();
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server?.close((error) => error ? reject(error) : resolve());
      });
    }
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    if (savedElectron === undefined) delete process.env.DSH_PET_ELECTRON_PATH;
    else process.env.DSH_PET_ELECTRON_PATH = savedElectron;
    rmSync(home, { recursive: true, force: true });
  });

  context = createStandaloneContext({
    port: 0,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  });
  const listeners: Array<(session: { header: { id: string } }, event: Record<string, unknown>) => void> = [];
  context.ctx.on = (name: string, listener: (typeof listeners)[number]): (() => void) => {
    if (name === 'session/event') listeners.push(listener);
    return () => {};
  };
  apply(context.ctx);
  const route = context.routes.find((item) => item.path === '/dsh-pet-7340');
  assert.ok(route);
  server = createServer((req, res) => {
    void Promise.resolve(route.handler(req, res)).catch((error: unknown) => {
      res.writeHead(500);
      res.end(String(error));
    });
  });
  const listening = server;
  await new Promise<void>((resolve, reject) => {
    listening.once('error', reject);
    listening.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}/dsh-pet-7340`;
  const request = (path: string, init?: RequestInit): Promise<Response> =>
    fetch(base + path, { ...init, signal: AbortSignal.timeout(5000) });
  const snapshot = async (): Promise<Snapshot> => {
    const response = await request('/state');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-cache, no-store');
    return await response.json() as Snapshot;
  };
  const post = async (state: string, task?: string): Promise<Record<string, unknown>> => {
    const response = await request('/work-status', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state, ...(task === undefined ? {} : { task }) }),
    });
    assert.equal(response.status, 200);
    return await response.json() as Record<string, unknown>;
  };
  const emit = (sessionId: string, event: Record<string, unknown>): void => {
    for (const listener of listeners) listener({ header: { id: sessionId } }, event);
  };

  const initial = await snapshot();
  assert.deepEqual(await post('working', '运行验证'), { state: 'working', task: '运行验证' });
  const external = await snapshot();
  assert.ok(external.counter > initial.counter);
  assert.deepEqual(external.sections.workStatus.data, { state: 'working', task: '运行验证', sessionId: null });
  assert.equal(external.sections.workStatus.counter, external.counter);

  await post('working', '运行验证');
  assert.equal((await snapshot()).counter, external.counter);
  await post('working', '整理验证结果');
  const updated = await snapshot();
  assert.ok(updated.counter > external.counter);
  assert.equal(updated.sections.workStatus.data?.task, '整理验证结果');
  assert.equal((await post('working', '字'.repeat(41))).reason, 'bad-request');
  assert.equal((await snapshot()).counter, updated.counter);

  emit('session-A', { type: 'turn/start', seq: 100, data: { turn: 1 } });
  emit('session-A', { type: 'todo/write', seq: 101, data: { todos: [{ status: 'in_progress', content: '会话 A 的任务' }] } });
  emit('session-B', { type: 'turn/start', seq: 200, data: { turn: 1 } });
  emit('session-B', { type: 'todo/write', seq: 201, data: { todos: [{ status: 'in_progress', content: '会话 B 的任务' }] } });
  emit('session-B', { type: 'tool/call', seq: 202, data: { name: 'read', callId: 'read-B', arguments: JSON.stringify({ file_path: 'active.ts' }) } });
  await post('waiting', '等待外部确认');
  assert.deepEqual((await snapshot()).sections.workStatus.data, { state: 'waiting', task: '等待外部确认', sessionId: null });
  const deleted = await request('/work-status', { method: 'DELETE' });
  assert.equal(deleted.status, 204);
  assert.equal(await deleted.text(), '');
  const restored = (await snapshot()).sections.workStatus.data;
  assert.equal(restored?.state, 'working');
  assert.equal(restored?.sessionId, 'session-B');
  assert.match(restored?.task ?? '', /active\.ts/);

  emit('session-B', { type: 'turn/end', seq: 203, data: { reason: { kind: 'aborted' } } });
  assert.deepEqual((await snapshot()).sections.workStatus.data, { state: 'thinking', task: '会话 A 的任务', sessionId: 'session-A' });
  emit('session-A', { type: 'turn/end', seq: 102, data: { reason: { kind: 'aborted' } } });
  const idle = await snapshot();
  assert.deepEqual(idle.sections.workStatus.data, { state: null, task: null, sessionId: null });
  const again = await request('/work-status', { method: 'DELETE' });
  assert.equal(again.status, 204);
  await again.text();
  assert.equal((await snapshot()).counter, idle.counter);
});
