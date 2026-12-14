/** Synchronized pair-scene media, eligibility and bounded ambient scheduling. */

/** One subtitle uses the video's clock, including after buffering or seeking. */
export interface PairDialogue { start: number; end: number; speaker: 'lulu' | 'lumei'; text: string }
/** A complete transparent video contains both characters in the same frame. */
export interface PairScene { id: string; file: string; duration: number; dialogue: PairDialogue[] }
/** Pack-owned playback settings; no host configuration fields are added. */
export interface PairManifest {
  version: 1;
  width: number;
  height: number;
  scheduling: { minIntervalSec: number; maxIntervalSec: number };
  scenes: PairScene[];
}
/** Rectangle in CSS pixels on the Web, or screen pixels in the desktop broker. */
export interface PairRect { x: number; y: number; width: number; height: number }
/** Owned participant capabilities; suspension never acquires the external-control lock. */
export interface PairParticipant {
  id: string;
  assetRoot: string;
  available(): boolean;
  /** Availability during work, excluding the normal work bubble itself. */
  availableForWork?(): boolean;
  rect(): PairRect;
  suspend(): () => void;
}
/** Shared registry filled by mounted pet cards. */
export interface PairArena {
  participants: Map<string, PairParticipant>;
  interrupt: (id?: string) => void;
  /** Current host command snapshot, replayed when the Web coordinator mounts. */
  commands?: unknown;
  receiveCommands?: (value: unknown) => void;
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * Validate pack-controlled media names, subtitle intervals and scheduling bounds.
 * @param raw - Parsed JSON from a pack or asset response.
 * @returns A bounded manifest, or null for malformed/unsupported data.
 */
export function readPairManifest(raw: unknown): PairManifest | null {
  if (!record(raw) || raw.version !== 1 || !positive(raw.width) || raw.width > 4096
    || !positive(raw.height) || raw.height > 4096 || !record(raw.scheduling)
    || !positive(raw.scheduling.minIntervalSec) || !positive(raw.scheduling.maxIntervalSec)
    || raw.scheduling.maxIntervalSec < raw.scheduling.minIntervalSec || raw.scheduling.maxIntervalSec > 86400
    || !Array.isArray(raw.scenes) || raw.scenes.length === 0 || raw.scenes.length > 32) return null;
  const scenes: PairScene[] = [];
  for (const entry of raw.scenes) {
    if (!record(entry) || typeof entry.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(entry.id)
      || scenes.some(scene => scene.id === entry.id) || typeof entry.file !== 'string'
      || !/^pair-[a-z0-9-]+\.webm$/.test(entry.file) || !positive(entry.duration) || entry.duration > 120
      || !Array.isArray(entry.dialogue) || entry.dialogue.length > 64) return null;
    const dialogue: PairDialogue[] = [];
    for (const line of entry.dialogue) {
      if (!record(line) || typeof line.start !== 'number' || !Number.isFinite(line.start) || line.start < 0
        || !positive(line.end) || line.end <= line.start || line.end > entry.duration
        || (line.speaker !== 'lulu' && line.speaker !== 'lumei')
        || typeof line.text !== 'string' || line.text.length === 0 || line.text.length > 500) return null;
      dialogue.push({ start: line.start, end: line.end, speaker: line.speaker, text: line.text });
    }
    scenes.push({ id: entry.id, file: entry.file, duration: entry.duration, dialogue });
  }
  return { version: 1, width: raw.width, height: raw.height,
    scheduling: { minIntervalSec: raw.scheduling.minIntervalSec, maxIntervalSec: raw.scheduling.maxIntervalSec }, scenes };
}

/**
 * Recognize the original pets and content-addressed imported copies.
 * @param id - Pet id or its asset root.
 * @returns The pair role, or null for unrelated pets.
 */
export function pairRole(id: string): 'lulu' | 'lumei' | null {
  const match = /^(lulu|lumei)(?:-v5-preview120)?(?:-import-[a-f0-9]{12}(?:-\d+)?)?$/.exec(id);
  return match?.[1] === 'lulu' ? 'lulu' : match?.[1] === 'lumei' ? 'lumei' : null;
}

/**
 * Choose the first currently available member of each role.
 * @param participants - Mounted cards or native renderer status snapshots.
 * @returns Lulu and Lumei together; incomplete or busy pairs return null.
 */
export function availablePair(participants: Iterable<PairParticipant>): [PairParticipant, PairParticipant] | null {
  let lulu: PairParticipant | undefined;
  let lumei: PairParticipant | undefined;
  for (const participant of participants) {
    if (!participant.available()) continue;
    const role = pairRole(participant.assetRoot) ?? pairRole(participant.id);
    if (role === 'lulu') lulu ??= participant;
    if (role === 'lumei') lumei ??= participant;
  }
  return lulu && lumei ? [lulu, lumei] : null;
}

/**
 * Create an ambient scheduler with a cooldown after completion or interruption.
 * @param manifest - Validated, pack-owned timing and scene pool.
 * @param random - Random number source in [0,1), injectable for deterministic verification.
 * @returns Scene selection and lifecycle controls; failed media stay disabled until reload.
 */
export function createPairSchedule(manifest: PairManifest, random: () => number = Math.random) {
  let next = Infinity;
  let started = false;
  let running = false;
  let previous: string | null = null;
  const failed = new Set<string>();
  const cool = (now: number): void => {
    const { minIntervalSec: min, maxIntervalSec: max } = manifest.scheduling;
    next = now + (min + random() * (max - min)) * 1000;
  };
  return {
    /** Check availability without consuming a scene when no complete pair exists. */
    take(now: number, eligible: boolean): PairScene | null {
      if (!started) { started = true; cool(now); }
      if (running || !eligible || now < next) return null;
      const pool = manifest.scenes.filter(scene => scene.id !== 'work-together' && !failed.has(scene.id));
      const choices = pool.length === 1 ? pool : pool.filter(scene => scene.id !== previous);
      if (!choices.length) { cool(now); return null; }
      const scene = choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))]!;
      previous = scene.id;
      running = true;
      return scene;
    },
    /** Completion and high-priority interruption both restart the cooldown. */
    finish(now: number): void { running = false; cool(now); },
    /** Failed or missing media are not retried on every ambient tick. */
    fail(id: string, now: number): void { failed.add(id); running = false; cool(now); },
  };
}

/**
 * Fit the complete scene inside one usable area, never a multi-display hull gap.
 * @param area - One viewport or monitor work area.
 * @param source - Video dimensions.
 * @param preferred - Combined original pet center and desired rendered width.
 * @returns A fully contained video rectangle.
 */
export function fitPairRect(area: PairRect, source: { width: number; height: number }, preferred: { x: number; y: number; width: number }): PairRect {
  const width = Math.max(1, Math.min(preferred.width, area.width, area.height * source.width / source.height));
  const height = width * source.height / source.width;
  return { x: Math.max(area.x, Math.min(area.x + area.width - width, preferred.x - width / 2)),
    y: Math.max(area.y, Math.min(area.y + area.height - height, preferred.y - height / 2)), width, height };
}

/**
 * Move traveling scenes smoothly while keeping their entire transparent canvas reachable.
 * @param scene - The current scene; chores and work scenes remain stationary.
 * @param origin - Initial fitted rectangle.
 * @param area - The same single usable area selected at scene start.
 * @param time - Video time in seconds, so buffering also pauses movement.
 * @returns The current contained rectangle.
 */
export function pairRoamRect(scene: PairScene, origin: PairRect, area: PairRect, time: number): PairRect {
  if (scene.id === 'chores' || scene.id === 'work-together') return origin;
  const progress = Math.max(0, Math.min(1, time / scene.duration));
  const room = area.width - origin.width;
  const direction = origin.x - area.x < room / 2 ? 1 : -1;
  const travel = Math.min(room * 0.45, origin.width * 0.7);
  const x = origin.x + direction * Math.sin(progress * Math.PI) * travel;
  return { ...origin, x: Math.max(area.x, Math.min(area.x + room, x)) };
}
