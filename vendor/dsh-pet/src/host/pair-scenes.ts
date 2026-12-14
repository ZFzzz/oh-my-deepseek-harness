/** Installed pair media inspection and host-owned explicit playback state. */
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isValidPetId } from './config.ts';
import { BUILTIN_PET_DIR } from './builtin-packs.ts';
import { readPairManifest, type PairManifest, type PairScene } from '../shared/pair-scenes.ts';
import { PAIR_TERMINAL, type PairCommand, type PairPlaybackStatus, type PairSurface } from '../shared/pair-command.ts';
import type { PollStateStore } from './state.ts';

/** Installed media is inspected without borrowing clips from another pack. */
export interface InstalledPairManifest {
  status: 'missing' | 'invalid' | 'incomplete' | 'ready';
  manifest: PairManifest | null;
  /** Only scenes whose local media passed the file/header checks. */
  scenes: PairScene[];
  media: Array<{ sceneId: string; file: string; available: boolean; reason?: string }>;
  reason?: string;
}

/**
 * Inspect one installed pack; a user directory completely shadows its bundled directory.
 * @param input - Asset root and owning user/bundled pet directories.
 * @returns Validated manifest and per-scene file availability; decoding remains renderer-owned.
 */
export function readInstalledPairManifest(input: {
  assetRoot: string; petConfigDir: string; builtinPetDir?: string;
}): InstalledPairManifest {
  const fail = (status: 'missing' | 'invalid', reason: string): InstalledPairManifest =>
    ({ status, manifest: null, scenes: [], media: [], reason });
  if (!isValidPetId(input.assetRoot)) return fail('invalid', 'invalid-asset-root');
  const user = join(input.petConfigDir, input.assetRoot + '-animation');
  const directory = existsSync(user) ? user : join(input.builtinPetDir ?? BUILTIN_PET_DIR, input.assetRoot + '-animation');
  const file = join(directory, 'pair-scenes.json');
  if (!existsSync(directory)) return fail('missing', 'manifest-missing');
  try {
    if (!lstatSync(directory).isDirectory()) return fail('invalid', 'unsafe-pack-directory');
    if (!existsSync(file)) return fail('missing', 'manifest-missing');
    if (!lstatSync(file).isFile() || dirname(realpathSync(file)) !== realpathSync(directory)) return fail('invalid', 'unsafe-manifest');
    if (lstatSync(file).size > 256 * 1024) return fail('invalid', 'manifest-too-large');
    const manifest = readPairManifest(JSON.parse(readFileSync(file, 'utf8')));
    if (!manifest) return fail('invalid', 'manifest-invalid');
    const media = manifest.scenes.map(scene => {
      const mediaFile = join(directory, scene.file);
      let reason: string | undefined;
      try {
        if (!lstatSync(mediaFile).isFile() || dirname(realpathSync(mediaFile)) !== realpathSync(directory)) reason = 'unsafe-media';
        else {
          const fd = openSync(mediaFile, 'r');
          try {
            const header = Buffer.alloc(4);
            if (readSync(fd, header, 0, 4, 0) !== 4 || !header.equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) reason = 'invalid-webm';
          } finally { closeSync(fd); }
        }
      } catch (error) { reason = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'media-missing' : 'media-unreadable'; }
      return { sceneId: scene.id, file: scene.file, available: reason === undefined, ...(reason ? { reason } : {}) };
    });
    const scenes = manifest.scenes.filter(scene => media.some(item => item.sceneId === scene.id && item.available));
    return { status: scenes.length === manifest.scenes.length ? 'ready' : 'incomplete', manifest, scenes, media };
  } catch (error) { return fail('invalid', error instanceof SyntaxError ? 'manifest-invalid' : 'manifest-unreadable'); }
}

interface PairAvailability { at: number; pets: Map<string, boolean>; surface: PairSurface }
/** Host state scoped to its PollStateStore; no process timers or renderer inference are used. */
export class PairSceneStore {
  declare private readonly records: Map<string, PairCommand>;
  declare private readonly clients: Map<string, PairAvailability>;
  declare private readonly latest: Partial<Record<PairSurface, PairCommand>>;
  declare private readonly claimed: Set<string>;
  declare private sequence: number;
  declare private readonly state: PollStateStore;
  constructor(state: PollStateStore) {
    this.state = state;
    this.records = new Map();
    this.clients = new Map();
    this.latest = {};
    this.claimed = new Set();
    this.sequence = 0;
  }

  /** Refresh a renderer's live participant snapshot. */
  availability(clientId: string, surface: PairSurface, pets: Array<{ id: string; available: boolean }>): void {
    this.clients.set(clientId, { at: Date.now(), surface, pets: new Map(pets.map(pet => [pet.id, pet.available])) });
    this.sweep();
  }
  /** Find one live renderer that owns both currently available participants. */
  availableClient(surface: PairSurface, ids: string[]): string | undefined {
    this.sweep();
    return [...this.clients].find(([, value]) => value.surface === surface && ids.every(id => value.pets.get(id) === true))?.[0];
  }
  /** Queue one explicit request, cancelling the previous request on that surface. */
  create(input: Omit<PairCommand, 'playbackId' | 'status' | 'createdAt' | 'updatedAt' | 'expiresAt'>): PairCommand {
    this.sweep();
    const prior = this.latest[input.surface];
    if (prior && !PAIR_TERMINAL.includes(prior.status)) this.update(prior, 'cancelled', 'superseded');
    const now = Date.now();
    const record: PairCommand = { ...input, playbackId: 'pair-' + now.toString(36) + '-' + (++this.sequence).toString(36),
      status: 'accepted', createdAt: now, updatedAt: now, expiresAt: now + 8000 };
    this.records.set(record.playbackId, record);
    this.latest[input.surface] = record;
    this.publish();
    return { ...record };
  }
  /** Query a request, expiring absent renderers and overdue playback first. */
  get(playbackId: string): PairCommand | undefined { this.sweep(); const record = this.records.get(playbackId); return record && { ...record }; }
  /** Claim exactly once; duplicate deliveries cannot launch another video. */
  claim(playbackId: string, clientId: string, surface: PairSurface): boolean {
    this.sweep();
    const record = this.records.get(playbackId);
    if (!record || record.clientId !== clientId || record.surface !== surface || record.status !== 'accepted' || this.claimed.has(playbackId)) return false;
    this.claimed.add(playbackId);
    return true;
  }
  /** Apply only the selected renderer's report; final states are immutable. */
  report(playbackId: string, clientId: string, surface: PairSurface, status: Exclude<PairPlaybackStatus, 'accepted'>, reason?: string): boolean {
    this.sweep();
    const record = this.records.get(playbackId);
    if (!record || record.clientId !== clientId || record.surface !== surface || !this.claimed.has(playbackId)) return false;
    if (PAIR_TERMINAL.includes(record.status) || record.status === status) return true;
    this.update(record, status, reason);
    return true;
  }
  /** Cancel by exact id and surface without requiring a still-visible participant. */
  cancel(playbackId: string, surface: PairSurface): PairCommand | undefined {
    this.sweep();
    const record = this.records.get(playbackId);
    if (!record || record.surface !== surface) return undefined;
    if (!PAIR_TERMINAL.includes(record.status)) this.update(record, 'cancelled', 'requested');
    return { ...record };
  }
  private update(record: PairCommand, status: PairPlaybackStatus, reason?: string): void {
    record.status = status;
    record.updatedAt = Date.now();
    if (reason) record.reason = reason;
    if (status === 'playing') record.expiresAt = Date.now() + ((record.manifest.scenes.find(scene => scene.id === record.sceneId)?.duration ?? 0) + 20) * 1000;
    this.publish();
  }
  private publish(): void {
    this.state.writeSection('pairScene', Object.fromEntries(Object.entries(this.latest).map(([surface, record]) => [surface, { ...record }])));
  }
  private sweep(): void {
    const now = Date.now();
    for (const [id, value] of this.clients) if (now - value.at > 2500) this.clients.delete(id);
    for (const [id, record] of this.records) {
      if (PAIR_TERMINAL.includes(record.status)) {
        if (now - record.updatedAt > 60000) { this.records.delete(id); this.claimed.delete(id); }
      } else if (record.expiresAt <= now) this.update(record, 'failed', record.status === 'accepted' ? 'renderer-timeout' : 'playback-timeout');
      else {
        const client = this.clients.get(record.clientId);
        if (!client || [record.petId, record.partnerId].some(pet => client.pets.get(pet) !== true))
          this.update(record, record.status === 'accepted' ? 'rejected' : 'cancelled', 'participant-unavailable');
      }
    }
  }
}
