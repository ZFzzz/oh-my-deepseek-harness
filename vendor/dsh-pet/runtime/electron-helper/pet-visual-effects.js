"use strict";
var PetVisualEffects = (() => {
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

  // vendor/dsh-pet/src/shared/pet-visual-effects.ts
  var pet_visual_effects_exports = {};
  __export(pet_visual_effects_exports, {
    OUTFIT_SAVE_FAILED: () => OUTFIT_SAVE_FAILED,
    availablePair: () => availablePair,
    createLuluEncounter: () => createLuluEncounter,
    createPairSchedule: () => createPairSchedule,
    createPetRulePlayer: () => createPetRulePlayer,
    fitPairRect: () => fitPairRect,
    isLuluPairMember: () => isLuluPairMember,
    mountPairVideo: () => mountPairVideo,
    outfitFilename: () => outfitFilename,
    outfitMenu: () => outfitMenu,
    pairRoamRect: () => pairRoamRect,
    pairRole: () => pairRole,
    readPairCommand: () => readPairCommand,
    readPairManifest: () => readPairManifest,
    selectedOutfit: () => selectedOutfit,
    showLuluGreeting: () => showLuluGreeting,
    suspendPairPet: () => suspendPairPet
  });

  // vendor/dsh-pet/src/shared/designer.ts
  var MAX_MEDIA_BYTES = 6 * 1024 * 1024;
  function createPetRulePlayer() {
    let previous = null;
    let mode;
    let due = 0;
    return (rules, companion, now) => {
      const next = companion ? "pair" : "solo";
      const rule = rules[next];
      if (mode !== next || previous?.action !== rule?.action || previous?.seconds !== rule?.seconds) {
        mode = next;
        previous = rule;
        due = now + (rule?.seconds ?? 0) * 1e3;
      }
      if (!rule || now < due) return void 0;
      due = now + rule.seconds * 1e3;
      return rule.action;
    };
  }

  // vendor/dsh-pet/src/shared/outfits.ts
  function selectedOutfit(animations, outfit) {
    return outfit && animations.outfits?.variants.includes(outfit) ? outfit : "";
  }
  function outfitFilename(outfit, animation) {
    return outfit ? outfit + "--" + animation : animation;
  }
  function outfitMenu(animations, outfit) {
    const options = animations.outfits;
    if (!options) return [];
    const current = selectedOutfit(animations, outfit);
    return [{
      label: "\u5207\u6362\u76AE\u80A4",
      children: ["", ...options.variants].map((id) => ({
        label: options.labels?.[id] ?? (id || "\u9ED8\u8BA4\u76AE\u80A4"),
        action: "set-outfit",
        outfit: id,
        ...id === current ? { hint: "\u5F53\u524D" } : {}
      }))
    }];
  }
  var OUTFIT_SAVE_FAILED = "\u76AE\u80A4\u5207\u6362\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5";

  // vendor/dsh-pet/src/shared/pair-effects.ts
  function isLuluPairMember(id) {
    return id === "lulu" || id === "lumei";
  }
  function createLuluEncounter() {
    let close = false;
    let last = -Infinity;
    return (lulu, lumei, now = performance.now()) => {
      if (!lulu || !lumei) {
        close = false;
        return false;
      }
      const dx = lumei.x + lumei.width / 2 - (lulu.x + lulu.width / 2);
      const dy = lumei.y + lumei.height / 2 - (lulu.y + lulu.height / 2);
      const distance = Math.hypot(dx, dy);
      const meanWidth = (lulu.width + lumei.width) / 2;
      if (close) {
        if (distance > meanWidth * 0.72) close = false;
        return false;
      }
      if (distance > meanWidth * 0.58) return false;
      close = true;
      if (now - last < 5e3) return false;
      last = now;
      return true;
    };
  }
  function showLuluGreeting(stage, id, direction) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const view = stage.ownerDocument;
    const group = view.createElement("div");
    group.dataset.petGreeting = id;
    group.setAttribute("aria-hidden", "true");
    const left = direction < 0 ? "25%" : "75%";
    Object.assign(group.style, {
      position: "absolute",
      left,
      top: "49%",
      pointerEvents: "none",
      zIndex: "2"
    });
    const colors = id === "lulu" ? ["#ffbf46", "#ffdf80", "#ff9c54"] : ["#f478a9", "#fbc4d8", "#f9a1b9"];
    const animations = colors.map((color, index) => {
      const particle = view.createElement("span");
      particle.textContent = index === 0 ? "\u2665" : "\u2726";
      Object.assign(particle.style, {
        position: "absolute",
        left: "0",
        top: "0",
        font: "bold " + (index === 0 ? "20" : "14") + "px system-ui",
        lineHeight: "1",
        color,
        textShadow: "0 1px 3px #502e4966",
        opacity: "0"
      });
      group.appendChild(particle);
      return particle;
    });
    stage.appendChild(group);
    const runs = animations.map((particle, index) => {
      const dx = (direction < 0 ? -1 : 1) * (13 + index * 11);
      return particle.animate([
        { opacity: 0, transform: "translate(-50%, -50%) scale(.4)" },
        { opacity: 1, transform: "translate(calc(-50% + " + dx / 2 + "px), calc(-50% - 17px)) scale(1)", offset: 0.38 },
        { opacity: 0, transform: "translate(calc(-50% + " + dx + "px), calc(-50% - " + (41 + index * 8) + "px)) scale(.65)" }
      ], { duration: 920, delay: index * 105, easing: "ease-out" }).finished;
    });
    void Promise.allSettled(runs).then(() => group.remove());
  }

  // vendor/dsh-pet/src/shared/pair-scenes.ts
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

  // vendor/dsh-pet/src/shared/pair-video.ts
  function mountPairVideo(input) {
    const { scene, origin, area } = input;
    const layer = document.createElement("div");
    const video = document.createElement("video");
    const subtitle = document.createElement("div");
    layer.dataset.pairScene = scene.id;
    Object.assign(layer.style, {
      position: "fixed",
      zIndex: "2147483000",
      pointerEvents: "auto",
      visibility: "hidden",
      touchAction: "none",
      userSelect: "none"
    });
    Object.assign(video.style, { display: "block", width: "100%", height: "100%", pointerEvents: "none", objectFit: "contain" });
    Object.assign(subtitle.style, {
      position: "absolute",
      left: "5%",
      right: "5%",
      bottom: "4%",
      width: "fit-content",
      maxWidth: "90%",
      margin: "auto",
      padding: "5px 10px",
      color: "#3b294c",
      background: "rgba(255,250,255,.94)",
      borderRadius: "12px",
      fontFamily: "var(--dsh-pet-font-family,sans-serif)",
      fontSize: "clamp(12px,1.2vw,18px)",
      lineHeight: "1.4",
      textAlign: "center",
      whiteSpace: "pre-wrap",
      boxShadow: "0 2px 12px #0002",
      display: "none"
    });
    subtitle.setAttribute("aria-live", "polite");
    video.muted = true;
    video.loop = input.loop === true;
    video.playsInline = true;
    video.preload = "auto";
    layer.append(video, subtitle);
    input.host.appendChild(layer);
    const events = new AbortController();
    let ended = false;
    let ready = false;
    let frame = 0;
    let requestedFrame = null;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const place = (rect) => {
      if (input.place) {
        input.place(rect);
        Object.assign(layer.style, { left: "0px", top: "0px", width: rect.width + "px", height: rect.height + "px" });
      } else Object.assign(layer.style, { left: rect.x + "px", top: rect.y + "px", width: rect.width + "px", height: rect.height + "px" });
    };
    place(origin);
    const timeout = window.setTimeout(() => finish(true), (input.loop ? 15 : scene.duration + 15) * 1e3);
    const finish = (failed, status = failed ? "failed" : "cancelled") => {
      if (ended) return;
      ended = true;
      events.abort();
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      if (requestedFrame !== null && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(requestedFrame);
      video.pause();
      video.removeAttribute("src");
      video.load();
      layer.remove();
      input.onFinish(failed, status);
    };
    const paint = () => {
      if (ended) return;
      const lines = scene.dialogue.filter((line) => video.currentTime >= line.start && video.currentTime < line.end);
      const text = input.task?.() ?? lines.map((line) => (line.speaker === "lulu" ? "Lulu" : "Lumei") + "\uFF1A" + line.text).join("\n");
      if (subtitle.textContent !== text) subtitle.textContent = text;
      subtitle.style.display = text ? "block" : "none";
      place(reducedMotion ? origin : pairRoamRect(scene, origin, area, video.currentTime));
      frame = requestAnimationFrame(paint);
    };
    const show = () => {
      if (ended || ready) return;
      try {
        input.onReady();
      } catch (error) {
        console.warn("[dsh-pet] pair scene suspension failed", error);
        finish(true);
        return;
      }
      if (ended) return;
      ready = true;
      if (input.loop) window.clearTimeout(timeout);
      layer.style.visibility = "visible";
      paint();
    };
    video.addEventListener("loadeddata", () => {
      void video.play().then(() => {
        if (ended) return;
        if (video.requestVideoFrameCallback) requestedFrame = video.requestVideoFrameCallback(show);
        else frame = requestAnimationFrame(show);
      }).catch((error) => {
        if (ended) return;
        console.warn("[dsh-pet] pair scene playback failed", error);
        finish(true);
      });
    }, { once: true, signal: events.signal });
    video.addEventListener("error", () => finish(true), { signal: events.signal });
    video.addEventListener("ended", () => finish(false, "ended"), { signal: events.signal });
    layer.addEventListener("pointerdown", () => finish(false), { signal: events.signal });
    layer.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      finish(false);
    }, { signal: events.signal });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") finish(false);
    }, { signal: events.signal });
    video.src = input.url;
    video.load();
    return () => finish(false);
  }
  function suspendPairPet(root, mayResume) {
    const visibility = root.style.visibility;
    const videos = Array.from(root.querySelectorAll("video"));
    const playing = new Set(videos.filter((video) => !video.paused && !video.ended));
    const pause = (event) => {
      if (event.target instanceof HTMLVideoElement) {
        playing.add(event.target);
        event.target.pause();
      }
    };
    root.addEventListener("playing", pause, true);
    for (const video of videos) video.pause();
    root.style.visibility = "hidden";
    let restored = false;
    return () => {
      if (restored) return;
      restored = true;
      root.removeEventListener("playing", pause, true);
      root.style.visibility = visibility;
      for (const video of playing) {
        if (mayResume(video) && video.isConnected && !video.ended) void video.play().catch((error) => {
          console.warn("[dsh-pet] pair scene pet resume failed", error);
        });
      }
    };
  }

  // vendor/dsh-pet/src/shared/pair-command.ts
  var PAIR_TERMINAL = ["rejected", "cancelled", "failed", "ended"];
  function readPairCommand(value, surface) {
    if (!value || typeof value !== "object") return null;
    const candidate = value[surface];
    if (!candidate || typeof candidate !== "object") return null;
    const v = candidate;
    for (const name of ["playbackId", "petId", "partnerId", "assetRoot", "sceneId", "clientId"]) {
      if (typeof v[name] !== "string" || v[name] === "") return null;
    }
    if (v.surface !== surface || typeof v.status !== "string" || !["accepted", "playing", ...PAIR_TERMINAL].includes(v.status)) return null;
    for (const name of ["createdAt", "updatedAt", "expiresAt"]) {
      if (typeof v[name] !== "number" || !Number.isFinite(v[name])) return null;
    }
    const manifest = readPairManifest(v.manifest);
    if (!manifest || !manifest.scenes.some((scene) => scene.id === v.sceneId)) return null;
    return {
      playbackId: v.playbackId,
      petId: v.petId,
      partnerId: v.partnerId,
      assetRoot: v.assetRoot,
      sceneId: v.sceneId,
      clientId: v.clientId,
      surface,
      status: v.status,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
      expiresAt: v.expiresAt,
      manifest,
      ...typeof v.reason === "string" ? { reason: v.reason } : {}
    };
  }
  return __toCommonJS(pet_visual_effects_exports);
})();
