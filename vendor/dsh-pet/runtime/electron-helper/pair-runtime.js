'use strict';
/** Optional scene scheduling for the original and imported Lulu/Lumei windows. */
window.attachNativePair = function attachNativePair(sprite) {
  const bridge = window.petBridge;
  const role = PetVisualEffects.pairRole(sprite.assetRoot) ?? PetVisualEffects.pairRole(sprite.pet.id);
  if (!bridge?.reportPairStatus || role === null) return () => {};
  const abort = new AbortController();
  let manifest = null;
  let schedule = null;
  let peers = [];
  let token = null;
  let restore = null;
  let disposed = false;
  let serial = 0;
  let pendingCommand = null;
  let activeCommand = null;
  let activeWork = false;
  let workSuppressed = false;
  let lastCommand = '';
  let nextHeartbeat = -Infinity;
  const clientId = 'desktop:' + Date.now().toString(36) + ':' + Math.random().toString(36).slice(2);
  const apiBase = typeof BASE === 'string' ? BASE : '/dsh-pet-7340';
  const post = async (endpoint, payload) => {
    try {
      const response = await fetch(apiBase + '/pair-scene/' + endpoint + '?surface=desktop', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    } catch (error) { console.warn('[dsh-pet] native pair ' + endpoint + ' failed', error); return null; }
  };
  const report = (command, status, reason) => {
    void post('report', { clientId, playbackId: command.playbackId, status, reason });
  };
  const available = () => !sprite.dragState.active && !sprite.sleeping && !sprite.frozen && !sprite.chatOpen
    && !sprite.todoOpen && !sprite.menuOpen && !sprite.sizeDialog?.open && sprite.throwRef === null
    && !sprite.playback && !sprite.workState && !window.__dshPetPairWork && !sprite.whisperOn && !sprite.bubbleOn && !sprite.envOn;
  const availableForWork = () => !sprite.dragState.active && !sprite.sleeping && !sprite.frozen && !sprite.chatOpen
    && !sprite.todoOpen && !sprite.menuOpen && !sprite.sizeDialog?.open && sprite.throwRef === null
    && !sprite.playback && !sprite.whisperOn && (!sprite.bubbleOn || sprite.bubbleSlot === 'work') && !sprite.envOn;
  sprite.interruptPair = () => {
    if (activeWork && window.__dshPetPairTask) workSuppressed = true;
    pendingCommand = null;
    restore?.();
    restore = null;
    bridge.interruptPair();
  };
  sprite.updatePairWork = () => {
    if (!window.__dshPetPairTask) workSuppressed = false;
    if ((activeWork && !window.__dshPetPairTask) || (token && !activeWork && window.__dshPetPairWork)) sprite.interruptPair();
  };
  sprite.receivePairCommands = value => {
    const command = PetVisualEffects.readPairCommand?.(value, 'desktop');
    if (command && ((activeCommand && activeCommand.playbackId !== command.playbackId)
      || (pendingCommand && pendingCommand.playbackId !== command.playbackId))) sprite.interruptPair();
    if (!command || command.clientId !== clientId || command.petId !== sprite.pet.id) return;
    if (command.status !== 'accepted') {
      if (command.status !== 'playing' && (activeCommand?.playbackId === command.playbackId || pendingCommand?.playbackId === command.playbackId)) sprite.interruptPair();
      return;
    }
    if (lastCommand === command.playbackId) return;
    lastCommand = command.playbackId;
    sprite.interruptPair();
    pendingCommand = command;
    void (async () => {
      const claim = await post('claim', { clientId, playbackId: command.playbackId });
      if (!claim?.claimed) { if (pendingCommand === command) pendingCommand = null; return; }
      if (disposed || pendingCommand !== command) { report(command, 'cancelled', 'request-interrupted'); return; }
      pendingCommand = null;
      const partner = peers.find(peer => peer.id === command.partnerId);
      if (command.sceneId === 'work-together' || !available() || partner?.available !== true || sprite.assetRoot !== command.assetRoot) {
        report(command, 'rejected', 'participant-unavailable'); return;
      }
      activeCommand = command;
      token = command.playbackId;
      bridge.requestPair({ token, manifest: command.manifest, sceneId: command.sceneId,
        ids: [command.petId, command.partnerId], explicit: true });
    })();
  };
  const removePeers = bridge.onPairPeers(value => { peers = Array.isArray(value) ? value : []; });
  const removeVisibility = bridge.onPairVisibility(value => {
    if (value.active) {
      restore?.();
      sprite.stopMove();
      sprite.stopThrow();
      const visibility = sprite.el.style.visibility;
      restore = PetVisualEffects.suspendPairPet(sprite.el, video => video === (sprite.front === 0 ? sprite.videoA : sprite.videoB)
        && !sprite.frozen && !sprite.sleeping);
      // BrowserWindow owns concealment; keep its paused pet frame ready for immediate restoration.
      sprite.el.style.visibility = visibility;
    } else { restore?.(); restore = null; }
  });
  const removeFinished = bridge.onPairFinished(value => {
    if (value.token !== token) return;
    if (activeCommand) report(activeCommand, value.status ?? (value.failed ? 'failed' : 'cancelled'));
    activeCommand = null;
    if (activeWork && window.__dshPetPairTask) workSuppressed = true;
    activeWork = false;
    token = null;
    if (value.failed) schedule?.fail(value.sceneId, performance.now());
    else schedule?.finish(performance.now());
  });
  const removeStarted = bridge.onPairStarted?.(value => {
    if (activeCommand && value.token === token) report(activeCommand, 'playing');
  });
  sprite.el.addEventListener('pointerdown', sprite.interruptPair, { capture: true, signal: abort.signal });
  sprite.el.addEventListener('contextmenu', sprite.interruptPair, { capture: true, signal: abort.signal });
  if (role === 'lulu') void (async () => {
    try {
      const response = await fetch(sprite.assetBase + 'pair-scenes.json', { cache: 'no-store', signal: abort.signal });
      if (!response.ok) {
        if (response.status !== 404) console.warn('[dsh-pet] pair manifest HTTP ' + response.status);
        return;
      }
      const parsed = PetVisualEffects.readPairManifest(await response.json());
      if (!parsed) { console.warn('[dsh-pet] invalid pair-scenes.json root=' + sprite.assetRoot); return; }
      if (disposed) return;
      manifest = parsed;
      schedule = PetVisualEffects.createPairSchedule(manifest);
    } catch (error) { if (!abort.signal.aborted) console.warn('[dsh-pet] pair manifest load failed', error); }
  })();
  const timer = setInterval(() => {
    if (disposed) return;
    bridge.reportPairStatus({ assetRoot: sprite.assetRoot, available: available(), availableForWork: availableForWork(),
      workTask: window.__dshPetPairTask || null });
    if (role === 'lulu' && performance.now() >= nextHeartbeat) {
      nextHeartbeat = performance.now() + 600;
      void post('availability', { clientId, pets: [
        { id: sprite.pet.id, available: available() },
        ...peers.filter(peer => PetVisualEffects.pairRole(peer.assetRoot ?? '') === 'lumei')
          .map(peer => ({ id: peer.id, available: peer.available === true })),
      ] });
    }
    if (token || pendingCommand || !schedule || !manifest) return;
    const task = window.__dshPetPairTask;
    if (task) {
      if (role !== 'lulu' || workSuppressed || !availableForWork()) return;
      const partner = peers.find(peer => PetVisualEffects.pairRole(peer.assetRoot ?? '') === 'lumei'
        && peer.availableForWork === true && peer.workTask === task);
      if (!partner || !manifest.scenes.some(scene => scene.id === 'work-together')) return;
      token = sprite.pet.id + ':' + (++serial);
      activeWork = true;
      bridge.requestPair({ token, manifest, sceneId: 'work-together', ids: [sprite.pet.id, partner.id], work: true });
      return;
    }
    if (!available()) return;
    const participants = peers.map(peer => ({ ...peer, available: () => peer.available === true,
      rect: () => ({ x: peer.x, y: peer.y, width: peer.size, height: peer.size * 9 / 16 }), suspend: () => () => {} }));
    const pair = PetVisualEffects.availablePair(participants);
    if (!pair || pair[0].id !== sprite.pet.id) return;
    const scene = schedule.take(performance.now(), true);
    if (!scene) return;
    token = sprite.pet.id + ':' + (++serial);
    bridge.requestPair({ token, manifest, sceneId: scene.id, ids: pair.map(pet => pet.id) });
  }, 120);
  return () => {
    disposed = true;
    abort.abort();
    clearInterval(timer);
    sprite.interruptPair();
    if (activeCommand) report(activeCommand, 'cancelled', 'renderer-disposed');
    activeCommand = null;
    if (role === 'lulu') void post('availability', { clientId, pets: [] });
    bridge.reportPairStatus({ assetRoot: sprite.assetRoot, available: false });
    removePeers(); removeVisibility(); removeFinished(); removeStarted?.();
    sprite.interruptPair = null;
    sprite.updatePairWork = null;
    sprite.receivePairCommands = null;
  };
};
