'use strict';
/** Owns the optional pair window and restores surviving pet windows on every exit path. */
const path = require('node:path');
const { readPairManifest, pairRole, fitPairRect } = require('../pair-scene-core.cjs');

/**
 * Register one pair-video broker for this helper process.
 * @param deps - Electron capabilities and the existing pet-window owner.
 * @returns Idempotent cleanup; close the scene before destroying original windows.
 */
function createPairScenes({ BrowserWindow, ipcMain, screen, petWindows, helperDir, topmostLevel, isBridge }) {
  const statuses = new Map();
  const listeners = [];
  let active = null;
  const petIdFor = sender => [...petWindows.state.windows].find(([, win]) => win.webContents === sender)?.[0];
  const send = (id, channel, payload) => {
    const win = petWindows.state.windows.get(id);
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  const eligible = (id, work = false) => {
    const status = statuses.get(id);
    const win = petWindows.state.windows.get(id);
    return !!win && !win.isDestroyed() && (work ? status?.availableForWork === true && !!status.workTask : status?.available === true)
      && Date.now() - status.at < 2000;
  };
  function finish(failed = false, status = failed ? 'failed' : 'cancelled') {
    const scene = active;
    if (!scene) return;
    active = null;
    clearTimeout(scene.timeout);
    for (const original of scene.originals) {
      original.win.removeListener('closed', scene.closed);
      if (original.win.isDestroyed()) continue;
      original.win.webContents.send('pet:pair-visibility', { token: scene.token, active: false });
      if (original.visible) { original.win.showInactive(); petWindows.keepOffTaskbar(original.win); }
    }
    if (!scene.win.isDestroyed()) scene.win.destroy();
    send(scene.leader, 'pet:pair-finished', { token: scene.token, sceneId: scene.sceneId, failed, status });
  }
  function on(channel, handler) { ipcMain.on(channel, handler); listeners.push([channel, handler]); }
  on('pet:pair-status', (event, status) => {
    const id = petIdFor(event.sender);
    if (!id || !status || typeof status.assetRoot !== 'string') return;
    statuses.set(id, { assetRoot: status.assetRoot, available: status.available === true,
      availableForWork: status.availableForWork === true,
      workTask: typeof status.workTask === 'string' && status.workTask.length > 0 ? status.workTask : null, at: Date.now() });
    if (active?.ids.includes(id) && !eligible(id, active.work)) finish();
    if (active?.work && active.leader === id && !active.win.isDestroyed())
      active.win.webContents.send('pet:pair-task', statuses.get(id).workTask);
    const peers = [...statuses].filter(([peer]) => petWindows.state.windows.has(peer)).map(([peer, value]) => ({
      id: peer, assetRoot: value.assetRoot, available: eligible(peer), availableForWork: eligible(peer, true),
      workTask: value.workTask, ...petWindows.state.petStates.get(peer),
    }));
    for (const [peer] of petWindows.state.windows) send(peer, 'pet:pair-peers', peers);
  });
  on('pet:pair-interrupt', (event) => {
    const id = petIdFor(event.sender);
    if (active && (active.win.webContents === event.sender || active.ids.includes(id))) finish();
  });
  on('pet:pair-request', (event, request) => {
    const leader = petIdFor(event.sender);
    if (!leader || !request || typeof request.token !== 'string' || request.token.length > 100) return;
    const reject = () => send(leader, 'pet:pair-finished', { token: request.token, sceneId: request.sceneId, failed: false, status: 'rejected' });
    const manifest = readPairManifest(request.manifest);
    const scene = manifest?.scenes.find(entry => entry.id === request.sceneId);
    const work = request.work === true && scene?.id === 'work-together';
    const ids = request.ids;
    if (request.explicit === true && active && manifest && scene && Array.isArray(ids) && ids[0] === leader) finish();
    if (active || !manifest || !scene || !Array.isArray(ids) || ids.length !== 2 || ids[0] !== leader
      || (scene.id === 'work-together' && !work) || (request.work === true && !work)
      || !ids.every(id => typeof id === 'string' && eligible(id, work))
      || (work && statuses.get(ids[0])?.workTask !== statuses.get(ids[1])?.workTask)
      || pairRole(statuses.get(ids[0])?.assetRoot ?? '') !== 'lulu'
      || pairRole(statuses.get(ids[1])?.assetRoot ?? '') !== 'lumei') { reject(); return; }
    const a = petWindows.state.petStates.get(ids[0]);
    const b = petWindows.state.petStates.get(ids[1]);
    if (!a?.size || !b?.size) { reject(); return; }
    const x = (a.x + a.size / 2 + b.x + b.size / 2) / 2;
    const y = (a.y + a.size * 9 / 32 + b.y + b.size * 9 / 32) / 2;
    const area = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
    const origin = fitPairRect(area, manifest, { x, y, width: Math.max(a.size, b.size) * 1.7 });
    const bounds = rect => ({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.ceil(rect.width), height: Math.ceil(rect.height) });
    const win = new BrowserWindow({ ...bounds(origin), transparent: true, frame: false, alwaysOnTop: true,
      show: false, skipTaskbar: true, resizable: false, focusable: true, hasShadow: false,
      webPreferences: { preload: path.join(helperDir, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    win.setAlwaysOnTop(true, topmostLevel(process.platform));
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });
    const originals = ids.map(id => { const original = petWindows.state.windows.get(id); return { win: original, visible: original.isVisible() }; });
    const token = request.token;
    const closed = () => finish();
    const timeout = setTimeout(() => finish(true), (scene.duration + 20) * 1000);
    active = { win, token, ids, leader, sceneId: scene.id, originals, closed, timeout, area, origin, bounds, work };
    if (work) { clearTimeout(timeout); active.timeout = setTimeout(() => finish(true), 15000); }
    for (const original of originals) original.win.once('closed', closed);
    win.once('closed', () => { if (active?.win === win) finish(true); });
    win.webContents.once('render-process-gone', () => finish(true));
    win.webContents.once('did-fail-load', () => finish(true));
    win.webContents.once('did-finish-load', () => {
      if (active?.win !== win) return;
      win.showInactive();
      petWindows.keepOffTaskbar(win);
      const configUrl = new URL(process.env.DSH_PET_CONFIG_URL || 'http://127.0.0.1:3080/dsh-pet-7340/config');
      const base = isBridge ? 'dsh-pet-bridge://dsh-pet/dsh-pet-7340' : configUrl.origin + '/dsh-pet-7340';
      const url = base + '/thumb/' + encodeURIComponent(statuses.get(leader).assetRoot) + '/' + encodeURIComponent(scene.file);
      win.webContents.send('pet:pair-play', { token, manifest, sceneId: scene.id, origin, area, url,
        task: work ? statuses.get(leader).workTask : null, work });
    });
    void win.loadFile(path.join(helperDir, 'pair-scene.html')).catch(error => {
      console.warn('[dsh-pet] pair scene window failed', error);
      if (active?.win === win) finish(true);
    });
  });
  on('pet:pair-ready', (event, token) => {
    const scene = active;
    if (!scene || scene.win.webContents !== event.sender || token !== scene.token) return;
    if (scene.ready) return;
    if (!scene.ids.every(id => eligible(id, scene.work))) { finish(); return; }
    scene.ready = true;
    if (scene.work) clearTimeout(scene.timeout);
    for (const original of scene.originals) {
      original.win.webContents.send('pet:pair-visibility', { token: scene.token, active: true });
      original.win.hide();
    }
    scene.win.showInactive();
    scene.win.setIgnoreMouseEvents(false);
    petWindows.keepOffTaskbar(scene.win);
    send(scene.leader, 'pet:pair-started', { token: scene.token, sceneId: scene.sceneId });
  });
  on('pet:pair-place', (event, payload) => {
    const scene = active;
    if (!scene || scene.win.webContents !== event.sender || payload?.token !== scene.token) return;
    const rect = payload.rect;
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return;
    const fitted = fitPairRect(scene.area, scene.origin, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: scene.origin.width });
    scene.win.setContentBounds(scene.bounds(fitted), false);
  });
  on('pet:pair-end', (event, payload) => {
    if (active?.win.webContents === event.sender && payload?.token === active.token)
      finish(payload.failed === true, payload.failed === true ? 'failed' : payload.status === 'ended' ? 'ended' : 'cancelled');
  });
  const watchdog = setInterval(() => { if (active && !active.ids.every(id => eligible(id, active.work))) finish(); }, 250);
  watchdog.unref?.();
  const displayChanged = () => finish();
  screen.on('display-metrics-changed', displayChanged);
  screen.on('display-removed', displayChanged);
  return () => {
    finish();
    clearInterval(watchdog);
    screen.removeListener('display-metrics-changed', displayChanged);
    screen.removeListener('display-removed', displayChanged);
    for (const [channel, handler] of listeners) ipcMain.removeListener(channel, handler);
    statuses.clear();
  };
}
module.exports = { createPairScenes };
