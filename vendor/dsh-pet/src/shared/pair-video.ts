/** DOM ownership for a single synchronized transparent pair video. */
import { pairRoamRect, type PairManifest, type PairRect, type PairScene } from './pair-scenes.ts';

/** All callbacks belong to the caller's current scene generation. */
export interface PairVideoInput {
  host: HTMLElement;
  url: string;
  scene: PairScene;
  manifest: PairManifest;
  origin: PairRect;
  area: PairRect;
  onReady(): void;
  onFinish(failed: boolean, status: 'ended' | 'cancelled' | 'failed'): void;
  place?(rect: PairRect): void;
  /** Latest actual task text, read at each displayed frame. */
  task?(): string | null;
  /** Keep playing until the owner cancels. */
  loop?: boolean;
}

/**
 * Load a scene before hiding its participants; all completion paths release exactly once.
 * @param input - Media, contained position and owner callbacks.
 * @returns Cancellation; interruption is a successful release, not a media failure.
 */
export function mountPairVideo(input: PairVideoInput): () => void {
  const { scene, origin, area } = input;
  const layer = document.createElement('div');
  const video = document.createElement('video');
  const subtitle = document.createElement('div');
  layer.dataset.pairScene = scene.id;
  Object.assign(layer.style, { position: 'fixed', zIndex: '2147483000', pointerEvents: 'auto', visibility: 'hidden',
    touchAction: 'none', userSelect: 'none' });
  Object.assign(video.style, { display: 'block', width: '100%', height: '100%', pointerEvents: 'none', objectFit: 'contain' });
  Object.assign(subtitle.style, { position: 'absolute', left: '5%', right: '5%', bottom: '4%', width: 'fit-content',
    maxWidth: '90%', margin: 'auto', padding: '5px 10px', color: '#3b294c', background: 'rgba(255,250,255,.94)',
    borderRadius: '12px', fontFamily: 'var(--dsh-pet-font-family,sans-serif)', fontSize: 'clamp(12px,1.2vw,18px)',
    lineHeight: '1.4', textAlign: 'center', whiteSpace: 'pre-wrap', boxShadow: '0 2px 12px #0002', display: 'none' });
  subtitle.setAttribute('aria-live', 'polite');
  video.muted = true;
  video.loop = input.loop === true;
  video.playsInline = true;
  video.preload = 'auto';
  layer.append(video, subtitle);
  input.host.appendChild(layer);
  const events = new AbortController();
  let ended = false;
  let ready = false;
  let frame = 0;
  let requestedFrame: number | null = null;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const place = (rect: PairRect): void => {
    if (input.place) {
      input.place(rect);
      Object.assign(layer.style, { left: '0px', top: '0px', width: rect.width + 'px', height: rect.height + 'px' });
    } else Object.assign(layer.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' });
  };
  place(origin);
  const timeout = window.setTimeout(() => finish(true), (input.loop ? 15 : scene.duration + 15) * 1000);
  const finish = (failed: boolean, status: 'ended' | 'cancelled' | 'failed' = failed ? 'failed' : 'cancelled'): void => {
    if (ended) return;
    ended = true;
    events.abort();
    window.clearTimeout(timeout);
    cancelAnimationFrame(frame);
    if (requestedFrame !== null && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(requestedFrame);
    video.pause();
    video.removeAttribute('src');
    video.load();
    layer.remove();
    input.onFinish(failed, status);
  };
  const paint = (): void => {
    if (ended) return;
    const lines = scene.dialogue.filter(line => video.currentTime >= line.start && video.currentTime < line.end);
    const text = input.task?.() ?? lines.map(line => (line.speaker === 'lulu' ? 'Lulu' : 'Lumei') + '：' + line.text).join('\n');
    if (subtitle.textContent !== text) subtitle.textContent = text;
    subtitle.style.display = text ? 'block' : 'none';
    place(reducedMotion ? origin : pairRoamRect(scene, origin, area, video.currentTime));
    frame = requestAnimationFrame(paint);
  };
  const show = (): void => {
    if (ended || ready) return;
    try { input.onReady(); }
    catch (error) { console.warn('[dsh-pet] pair scene suspension failed', error); finish(true); return; }
    if (ended) return;
    ready = true;
    if (input.loop) window.clearTimeout(timeout);
    layer.style.visibility = 'visible';
    paint();
  };
  video.addEventListener('loadeddata', () => {
    void video.play().then(() => {
      if (ended) return;
      if (video.requestVideoFrameCallback) requestedFrame = video.requestVideoFrameCallback(show);
      else frame = requestAnimationFrame(show);
    }).catch((error: unknown) => {
      if (ended) return;
      console.warn('[dsh-pet] pair scene playback failed', error);
      finish(true);
    });
  }, { once: true, signal: events.signal });
  video.addEventListener('error', () => finish(true), { signal: events.signal });
  video.addEventListener('ended', () => finish(false, 'ended'), { signal: events.signal });
  layer.addEventListener('pointerdown', () => finish(false), { signal: events.signal });
  layer.addEventListener('contextmenu', event => { event.preventDefault(); finish(false); }, { signal: events.signal });
  window.addEventListener('keydown', event => { if (event.key === 'Escape') finish(false); }, { signal: events.signal });
  video.src = input.url;
  video.load();
  return () => finish(false);
}

/**
 * Pause and temporarily conceal one pet without taking or clearing its real lock.
 * @param root - Original pet DOM subtree.
 * @param mayResume - Current owner guard, checked again when the scene releases.
 * @returns Idempotent restoration; original visibility and playback state are retained.
 */
export function suspendPairPet(root: HTMLElement, mayResume: (video: HTMLVideoElement) => boolean): () => void {
  const visibility = root.style.visibility;
  const videos = Array.from(root.querySelectorAll('video'));
  const playing = new Set(videos.filter(video => !video.paused && !video.ended));
  const pause = (event: Event): void => {
    if (event.target instanceof HTMLVideoElement) { playing.add(event.target); event.target.pause(); }
  };
  root.addEventListener('playing', pause, true);
  for (const video of videos) video.pause();
  root.style.visibility = 'hidden';
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    root.removeEventListener('playing', pause, true);
    root.style.visibility = visibility;
    for (const video of playing) {
      if (mayResume(video) && video.isConnected && !video.ended) void video.play().catch((error: unknown) => {
        console.warn('[dsh-pet] pair scene pet resume failed', error);
      });
    }
  };
}
