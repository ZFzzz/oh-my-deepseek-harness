'use strict';
/** A single video clock drives both characters, subtitles and native roaming. */
let cancelScene = null;
let currentTask = null;
window.petBridge.onPairTask(value => { currentTask = typeof value === 'string' ? value : null; });
window.petBridge.onPairPlay(payload => {
  cancelScene?.();
  const manifest = PetVisualEffects.readPairManifest(payload?.manifest);
  const scene = manifest?.scenes.find(entry => entry.id === payload.sceneId);
  if (!manifest || !scene) { window.petBridge.endPair({ token: payload?.token, failed: true }); return; }
  let lastBounds = '';
  currentTask = typeof payload.task === 'string' ? payload.task : null;
  cancelScene = PetVisualEffects.mountPairVideo({ host: document.body, manifest, scene,
    url: payload.url, origin: payload.origin, area: payload.area,
    ...(payload.work === true ? { loop: true, task: () => currentTask } : {}),
    onReady: () => window.petBridge.readyPair(payload.token),
    onFinish: (failed, status) => window.petBridge.endPair({ token: payload.token, failed, status }),
    place: rect => {
      const bounds = [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',');
      if (bounds === lastBounds) return;
      lastBounds = bounds;
      window.petBridge.placePair({ token: payload.token, rect });
    },
  });
});
window.addEventListener('unload', () => cancelScene?.());
