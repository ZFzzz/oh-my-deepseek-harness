"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// vendor/dsh-pet/src/shared/pair-scenes.ts
var pair_scenes_exports = {};
__export(pair_scenes_exports, {
  availablePair: () => availablePair,
  createPairSchedule: () => createPairSchedule,
  fitPairRect: () => fitPairRect,
  pairRoamRect: () => pairRoamRect,
  pairRole: () => pairRole,
  readPairManifest: () => readPairManifest
});
module.exports = __toCommonJS(pair_scenes_exports);
var record = (value) => typeof value === "object" && value !== null;
var positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
function readPairManifest(raw) {
  if (!record(raw) || raw.version !== 1 || !positive(raw.width) || raw.width > 4096 || !positive(raw.height) || raw.height > 4096 || !record(raw.scheduling) || !positive(raw.scheduling.minIntervalSec) || !positive(raw.scheduling.maxIntervalSec) || raw.scheduling.maxIntervalSec < raw.scheduling.minIntervalSec || raw.scheduling.maxIntervalSec > 86400 || !Array.isArray(raw.scenes) || raw.scenes.length === 0 || raw.scenes.length > 32) return null;
  const scenes = [];
  for (const entry of raw.scenes) {
    if (!record(entry) || typeof entry.id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(entry.id) || scenes.some((scene) => scene.id === entry.id) || typeof entry.file !== "string" || !/^pair-[a-z0-9-]+\.webm$/.test(entry.file) || !positive(entry.duration) || entry.duration > 120 || !Array.isArray(entry.dialogue) || entry.dialogue.length > 64) return null;
    const dialogue = [];
    for (const line of entry.dialogue) {
      if (!record(line) || typeof line.start !== "number" || !Number.isFinite(line.start) || line.start < 0 || !positive(line.end) || line.end <= line.start || line.end > entry.duration || line.speaker !== "lulu" && line.speaker !== "lumei" || typeof line.text !== "string" || line.text.length === 0 || line.text.length > 500) return null;
      dialogue.push({ start: line.start, end: line.end, speaker: line.speaker, text: line.text });
    }
    scenes.push({ id: entry.id, file: entry.file, duration: entry.duration, dialogue });
  }
  return {
    version: 1,
    width: raw.width,
    height: raw.height,
    scheduling: { minIntervalSec: raw.scheduling.minIntervalSec, maxIntervalSec: raw.scheduling.maxIntervalSec },
    scenes
  };
}
function pairRole(id) {
  const match = /^(lulu|lumei)(?:-v5-preview120)?(?:-import-[a-f0-9]{12}(?:-\d+)?)?$/.exec(id);
  return match?.[1] === "lulu" ? "lulu" : match?.[1] === "lumei" ? "lumei" : null;
}
function availablePair(participants) {
  let lulu;
  let lumei;
  for (const participant of participants) {
    if (!participant.available()) continue;
    const role = pairRole(participant.assetRoot) ?? pairRole(participant.id);
    if (role === "lulu") lulu ??= participant;
    if (role === "lumei") lumei ??= participant;
  }
  return lulu && lumei ? [lulu, lumei] : null;
}
function createPairSchedule(manifest, random = Math.random) {
  let next = Infinity;
  let started = false;
  let running = false;
  let previous = null;
  const failed = /* @__PURE__ */ new Set();
  const cool = (now) => {
    const { minIntervalSec: min, maxIntervalSec: max } = manifest.scheduling;
    next = now + (min + random() * (max - min)) * 1e3;
  };
  return {
    /** Check availability without consuming a scene when no complete pair exists. */
    take(now, eligible) {
      if (!started) {
        started = true;
        cool(now);
      }
      if (running || !eligible || now < next) return null;
      const pool = manifest.scenes.filter((scene2) => scene2.id !== "work-together" && !failed.has(scene2.id));
      const choices = pool.length === 1 ? pool : pool.filter((scene2) => scene2.id !== previous);
      if (!choices.length) {
        cool(now);
        return null;
      }
      const scene = choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
      previous = scene.id;
      running = true;
      return scene;
    },
    /** Completion and high-priority interruption both restart the cooldown. */
    finish(now) {
      running = false;
      cool(now);
    },
    /** Failed or missing media are not retried on every ambient tick. */
    fail(id, now) {
      failed.add(id);
      running = false;
      cool(now);
    }
  };
}
function fitPairRect(area, source, preferred) {
  const width = Math.max(1, Math.min(preferred.width, area.width, area.height * source.width / source.height));
  const height = width * source.height / source.width;
  return {
    x: Math.max(area.x, Math.min(area.x + area.width - width, preferred.x - width / 2)),
    y: Math.max(area.y, Math.min(area.y + area.height - height, preferred.y - height / 2)),
    width,
    height
  };
}
function pairRoamRect(scene, origin, area, time) {
  if (scene.id === "chores" || scene.id === "work-together") return origin;
  const progress = Math.max(0, Math.min(1, time / scene.duration));
  const room = area.width - origin.width;
  const direction = origin.x - area.x < room / 2 ? 1 : -1;
  const travel = Math.min(room * 0.45, origin.width * 0.7);
  const x = origin.x + direction * Math.sin(progress * Math.PI) * travel;
  return { ...origin, x: Math.max(area.x, Math.min(area.x + room, x)) };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  availablePair,
  createPairSchedule,
  fitPairRect,
  pairRoamRect,
  pairRole,
  readPairManifest
});
