/** Ambient synchronized scenes owned by the Web multi-pet container. */
import { ROUTE_PATH } from '../../shared/constants.ts';
import { availablePair, createPairSchedule, fitPairRect, pairRole, readPairManifest,
  type PairArena, type PairManifest, type PairParticipant } from '../../shared/pair-scenes.ts';
import { mountPairVideo } from '../../shared/pair-video.ts';
import { readPairCommand, type PairCommand, type PairPlaybackStatus } from '../../shared/pair-command.ts';

/**
 * Run optional pack scenes while both participants are available.
 * @param arena - Live participant registry; no persistent pet positions are changed.
 * @param busy - Machine-wide work status, including pets with work animation disabled.
 * @param task - Current active task text, or null outside an active task.
 * @returns Cleanup that cancels loads, timers and the current scene before restoring pets.
 */
export function runWebPairScenes(arena: PairArena, busy: () => boolean, task: () => string | null = () => null): () => void {
  const abort = new AbortController();
  const manifests = new Map<string, PairManifest | null>();
  const schedules = new Map<string, ReturnType<typeof createPairSchedule>>();
  let active: { ids: string[]; cancel: () => void; pair: PairParticipant[]; work: boolean; playbackId?: string } | null = null;
  let workSuppressed = false;
  let alive = true;
  let pending: PairCommand | null = null;
  let seen = '';
  let nextHeartbeat = -Infinity;
  const clientId = 'web:' + Date.now().toString(36) + ':' + Math.random().toString(36).slice(2);
  const post = async (endpoint: string, payload: unknown): Promise<{ ok?: boolean; claimed?: boolean } | null> => {
    try {
      const response = await fetch(ROUTE_PATH + '/pair-scene/' + endpoint + '?surface=web', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json() as { ok?: boolean; claimed?: boolean };
    } catch (error) { console.warn('[dsh-pet] pair ' + endpoint + ' failed', error); return null; }
  };
  const report = (command: PairCommand, status: Exclude<PairPlaybackStatus, 'accepted'>, reason?: string): void => {
    void post('report', { playbackId: command.playbackId, clientId, status, reason });
  };
  const previousInterrupt = arena.interrupt;
  arena.interrupt = id => {
    if (pending && (id === undefined || id === pending.petId || id === pending.partnerId)) pending = null;
    if (active && (id === undefined || active.ids.includes(id))) active.cancel();
  };
  const play = (pair: PairParticipant[], manifest: PairManifest, scene: PairManifest['scenes'][number],
    schedule?: ReturnType<typeof createPairSchedule>, command?: PairCommand): void => {
    const root = pair[0]!.assetRoot;
    const a = pair[0]!.rect();
    const b = pair[1]!.rect();
    const area = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    const origin = fitPairRect(area, manifest, { x: (a.x + a.width / 2 + b.x + b.width / 2) / 2,
      y: (a.y + a.height / 2 + b.y + b.height / 2) / 2, width: Math.max(a.width, b.width) * 1.7 });
    const restores: Array<() => void> = [];
    const work = scene.id === 'work-together';
    const eligible = (pet: PairParticipant): boolean => work ? pet.availableForWork?.() === true : pet.available();
    const cancel = mountPairVideo({ host: document.body, scene, manifest, origin, area,
      url: ROUTE_PATH + '/thumb/' + encodeURIComponent(root) + '/' + encodeURIComponent(scene.file),
      ...(work ? { task, loop: true } : {}),
      onReady: () => {
        if (!alive || document.hidden || (work ? !task() : busy()) || pair.some(pet => !arena.participants.has(pet.id) || !eligible(pet))) { active?.cancel(); return; }
        for (const pet of pair) restores.push(pet.suspend());
        if (command) report(command, 'playing');
      },
      onFinish: (failed, status) => {
        if (work && task()) workSuppressed = true;
        active = null;
        for (const restore of restores.reverse()) restore();
        if (failed) schedule?.fail(scene.id, performance.now());
        else schedule?.finish(performance.now());
        if (command) report(command, status);
      },
    });
    active = { ids: pair.map(pet => pet.id), cancel, pair, work, ...(command ? { playbackId: command.playbackId } : {}) };
  };
  const receive = (value: unknown): void => {
    arena.commands = value;
    const command = readPairCommand(value, 'web');
    if (command && active?.playbackId && active.playbackId !== command.playbackId) active.cancel();
    if (command && pending && pending.playbackId !== command.playbackId) pending = null;
    if (!command || command.clientId !== clientId) return;
    if (command.status !== 'accepted') {
      if (command.status !== 'playing') {
        if (pending?.playbackId === command.playbackId) pending = null;
        if (active?.playbackId === command.playbackId) active.cancel();
      }
      return;
    }
    if (seen === command.playbackId) return;
    seen = command.playbackId;
    pending = command;
    active?.cancel();
    void (async () => {
      const claim = await post('claim', { clientId, playbackId: command.playbackId });
      if (!claim?.claimed) { if (pending === command) pending = null; return; }
      if (!alive || pending !== command) { report(command, 'cancelled', 'request-interrupted'); return; }
      pending = null;
      const a = arena.participants.get(command.petId);
      const b = arena.participants.get(command.partnerId);
      const scene = command.manifest.scenes.find(entry => entry.id === command.sceneId);
      if (!a || !b || !scene || scene.id === 'work-together' || a.assetRoot !== command.assetRoot || !a.available() || !b.available() || busy() || document.hidden) {
        report(command, 'rejected', 'participant-unavailable'); return;
      }
      play([a, b], command.manifest, scene, schedules.get(command.assetRoot), command);
    })();
  };
  arena.receiveCommands = receive;
  receive(arena.commands);
  const load = async (root: string): Promise<void> => {
    manifests.set(root, null);
    try {
      const response = await fetch(ROUTE_PATH + '/thumb/' + encodeURIComponent(root) + '/pair-scenes.json',
        { signal: abort.signal, cache: 'no-store' });
      if (!response.ok) {
        if (response.status !== 404) console.warn('[dsh-pet] pair manifest HTTP ' + response.status);
        return;
      }
      const manifest = readPairManifest(await response.json());
      if (!manifest) console.warn('[dsh-pet] invalid pair-scenes.json root=' + root);
      if (!alive || !manifest) return;
      manifests.set(root, manifest);
      schedules.set(root, createPairSchedule(manifest));
    } catch (error) {
      if (!abort.signal.aborted) console.warn('[dsh-pet] pair manifest load failed', error);
    }
  };
  const tick = (): void => {
    if (!alive) return;
    if (!task()) workSuppressed = false;
    if (performance.now() >= nextHeartbeat) {
      nextHeartbeat = performance.now() + 600;
      void post('availability', { clientId, pets: [...arena.participants.values()].filter(pet =>
        pairRole(pet.assetRoot) !== null).map(pet => ({ id: pet.id,
          available: !document.hidden && !busy() && pet.available() })) });
    }
    if (active) {
      if (document.hidden || (active.work ? !task() : busy()) || active.pair.some(pet => !arena.participants.has(pet.id)
        || (active!.work ? pet.availableForWork?.() !== true : !pet.available()))) active.cancel();
      return;
    }
    if (document.hidden || pending) return;
    const workTask = task();
    if (busy() && (!workTask || workSuppressed)) return;
    const participants = [...arena.participants.values()];
    const pair = workTask
      ? availablePair(participants.map(pet => ({ ...pet, available: () => pet.availableForWork?.() === true })))
      : availablePair(participants);
    if (!pair) return;
    const root = pair[0].assetRoot;
    if (!manifests.has(root)) { void load(root); return; }
    const manifest = manifests.get(root);
    const schedule = schedules.get(root);
    if (!manifest || !schedule) return;
    if (workTask) {
      const scene = manifest.scenes.find(entry => entry.id === 'work-together');
      if (scene) play(pair, manifest, scene);
      return;
    }
    const scene = schedule.take(performance.now(), true);
    if (!scene) return;
    play(pair, manifest, scene, schedule);
  };
  const timer = window.setInterval(tick, 120);
  const resize = (): void => arena.interrupt();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', resize);
  return () => {
    alive = false;
    abort.abort();
    window.clearInterval(timer);
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', resize);
    active?.cancel();
    pending = null;
    void post('availability', { clientId, pets: [] });
    if (arena.receiveCommands === receive) arena.receiveCommands = undefined;
    arena.interrupt = previousInterrupt;
  };
}
