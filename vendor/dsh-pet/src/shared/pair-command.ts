/** Explicit pair-scene requests shared by the host and both rendering surfaces. */
import { readPairManifest, type PairManifest } from './pair-scenes.ts';

/** A request targets exactly one rendering surface. */
export type PairSurface = 'web' | 'desktop';
/** Accepted means queued; playing is reported after the first presented video frame. */
export type PairPlaybackStatus = 'accepted' | 'playing' | 'rejected' | 'cancelled' | 'failed' | 'ended';
/** One host-owned request, including the installed manifest captured at acceptance. */
export interface PairCommand {
  playbackId: string;
  petId: string;
  partnerId: string;
  assetRoot: string;
  sceneId: string;
  surface: PairSurface;
  clientId: string;
  status: PairPlaybackStatus;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  reason?: string;
  manifest: PairManifest;
}
/** Final states cannot be overwritten by late renderer reports. */
export const PAIR_TERMINAL: readonly PairPlaybackStatus[] = ['rejected', 'cancelled', 'failed', 'ended'];

/**
 * Read a command from the host's per-surface section snapshot.
 * @param value - sections.pairScene.data from the state response.
 * @param surface - The receiving renderer's own surface.
 * @returns A validated command or null for an absent/malformed entry.
 */
export function readPairCommand(value: unknown, surface: PairSurface): PairCommand | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = (value as Record<string, unknown>)[surface];
  if (!candidate || typeof candidate !== 'object') return null;
  const v = candidate as Record<string, unknown>;
  for (const name of ['playbackId', 'petId', 'partnerId', 'assetRoot', 'sceneId', 'clientId']) {
    if (typeof v[name] !== 'string' || v[name] === '') return null;
  }
  if (v.surface !== surface || typeof v.status !== 'string' || !['accepted', 'playing', ...PAIR_TERMINAL].includes(v.status)) return null;
  for (const name of ['createdAt', 'updatedAt', 'expiresAt']) {
    if (typeof v[name] !== 'number' || !Number.isFinite(v[name])) return null;
  }
  const manifest = readPairManifest(v.manifest);
  if (!manifest || !manifest.scenes.some(scene => scene.id === v.sceneId)) return null;
  return { playbackId: v.playbackId as string, petId: v.petId as string, partnerId: v.partnerId as string,
    assetRoot: v.assetRoot as string, sceneId: v.sceneId as string, clientId: v.clientId as string,
    surface, status: v.status as PairPlaybackStatus, createdAt: v.createdAt as number,
    updatedAt: v.updatedAt as number, expiresAt: v.expiresAt as number, manifest,
    ...(typeof v.reason === 'string' ? { reason: v.reason } : {}) };
}
