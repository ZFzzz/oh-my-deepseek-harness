/** Explicit pair requests, live renderer ownership, cancellation and actual playback reports. */
import { findPetInstance, readAllConfig } from '../config.ts';
import { readInstalledPairManifest } from '../pair-scenes.ts';
import { pairRole } from '../../shared/pair-scenes.ts';
import { PAIR_TERMINAL, type PairPlaybackStatus } from '../../shared/pair-command.ts';
import type { RouteResult } from '../http.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

const validClient = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9:_-]{1,120}$/.test(value);

/**
 * Handle pair playback and renderer telemetry on one explicitly selected surface.
 * @param deps - Authoritative configuration, live state and existing interaction gates.
 * @param input - Parsed HTTP request; DELETE cancellation never depends on visibility.
 * @returns A playback receipt or rejection, or undefined for another route.
 */
export async function handlePairSceneRoutes(
  deps: Pick<PetRouteDeps, 'pairScenes' | 'configPaths' | 'petConfigDir' | 'requirePet' | 'surfaceBlocked' | 'lockBlocked' | 'sleepBlocked'>,
  input: RouteInput,
): Promise<RouteResult | undefined> {
  const { rest, method, url, body } = input;
  if (!['pair-scene', 'pair-scene/availability', 'pair-scene/claim', 'pair-scene/report'].includes(rest)) return undefined;
  const store = deps.pairScenes;
  if (rest === 'pair-scene' && method === 'GET') {
    const id = url.searchParams.get('playbackId') ?? '';
    const record = store.get(id);
    return record ? okResult({ ok: true, ...record }) : failResult('unknown-playback', 'Pair playback does not exist or has expired.');
  }
  if (rest === 'pair-scene' ? method !== 'POST' && method !== 'DELETE' : method !== 'POST') return methodNotAllowed();
  const surface = url.searchParams.get('surface');
  if (surface !== 'web' && surface !== 'desktop') return failResult('bad-request', 'surface must be web or desktop.', { status: 'rejected' });
  if (method === 'DELETE') {
    const record = store.cancel(url.searchParams.get('playbackId') ?? '', surface);
    return record ? okResult({ ok: true, ...record }) : failResult('unknown-playback', 'Pair playback does not exist on this surface.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(body ?? 'null'); } catch { return invalidJson(); }
  const value = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  try {
    if (rest === 'pair-scene/claim' || rest === 'pair-scene/report') {
      if (!validClient(value.clientId) || typeof value.playbackId !== 'string') return failResult('bad-request', 'clientId and playbackId are required.');
      if (rest === 'pair-scene/claim') return okResult({ ok: true, claimed: store.claim(value.playbackId, value.clientId, surface) });
      const status = value.status;
      if (status !== 'playing' && !PAIR_TERMINAL.includes(status as PairPlaybackStatus)) return failResult('bad-request', 'Invalid pair playback status.');
      const accepted = store.report(value.playbackId, value.clientId, surface, status as Exclude<PairPlaybackStatus, 'accepted'>,
        typeof value.reason === 'string' ? value.reason.slice(0, 500) : undefined);
      return accepted ? okResult({ ok: true }) : failResult('unknown-playback', 'No claimed playback matches this renderer.');
    }
    const cfg = readAllConfig(deps.configPaths);
    if (rest === 'pair-scene/availability') {
      if (!validClient(value.clientId) || !Array.isArray(value.pets) || value.pets.length > 64)
        return failResult('bad-request', 'A clientId and a bounded pets array are required.');
      const pets: Array<{ id: string; available: boolean }> = [];
      for (const item of value.pets) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.available !== 'boolean')
          return failResult('bad-request', 'Each participant requires id and available.');
        const found = findPetInstance(cfg, item.id);
        if (!found || pairRole(found.entry) === null) return failResult('unknown-pet', 'Unknown pair participant.');
        const params = new URLSearchParams({ pet: item.id, surface });
        pets.push({ id: item.id, available: item.available && deps.surfaceBlocked(cfg, item.id, params) === null });
      }
      store.availability(value.clientId, surface, pets);
      return okResult({ ok: true });
    }
    const who = deps.requirePet(url.searchParams, () => cfg, { surface: true });
    if (!who.ok) return who.res;
    const partnerId = value.partnerId;
    if (typeof partnerId !== 'string' || partnerId === who.petId || typeof value.sceneId !== 'string')
      return failResult('bad-request', 'partnerId and sceneId are required.', { status: 'rejected' });
    const partner = findPetInstance(cfg, partnerId);
    if (!partner) return failResult('unknown-pet', 'Unknown pair participant.', { status: 'rejected' });
    if (pairRole(who.entry) !== 'lulu' || pairRole(partner.entry) !== 'lumei')
      return failResult('bad-request', 'pet must identify Lulu and partnerId must identify Lumei.', { status: 'rejected' });
    const partnerParams = new URLSearchParams(url.searchParams);
    partnerParams.set('pet', partnerId);
    for (const [id, params] of [[who.petId, url.searchParams], [partnerId, partnerParams]] as const) {
      const blocked = deps.surfaceBlocked(cfg, id, params) ?? deps.lockBlocked(id, params) ?? deps.sleepBlocked(id, params);
      if (blocked) return blocked;
    }
    const installed = readInstalledPairManifest({ assetRoot: who.entry, petConfigDir: deps.petConfigDir });
    if (!installed.manifest) return failResult('unsupported', 'Pair scene manifest is unavailable.', { status: 'rejected', cause: installed.reason });
    if (value.sceneId === 'work-together')
      return failResult('work-status-required', 'Start a work task through POST /work-status to use work-together.', { status: 'rejected' });
    const scene = installed.scenes.find(scene => scene.id === value.sceneId);
    if (!scene) return failResult('unknown-animation', 'Pair scene is missing or its media is unavailable.', { status: 'rejected', media: installed.media });
    const clientId = store.availableClient(surface, [who.petId, partnerId]);
    if (!clientId) return failResult('pose-unavailable', 'Both participants must be available in one live renderer.', { status: 'rejected' });
    const record = store.create({ petId: who.petId, partnerId, sceneId: scene.id, surface, clientId,
      assetRoot: who.entry, manifest: installed.manifest });
    return okResult({ ok: true, ...record });
  } catch (error) { return failResult('generate-error', error instanceof Error ? error.message : String(error), { status: 'rejected' }); }
}
