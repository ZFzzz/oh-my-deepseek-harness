/** The animation canvas bounds in the same coordinate space for both pets. */
export interface PairCanvas {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function isLuluPairMember(id: string): boolean {
  return id === 'lulu' || id === 'lumei';
}

/** Trigger once per encounter. The exit threshold leaves room for small position changes. */
export function createLuluEncounter() {
  let close = false;
  let last = -Infinity;
  return (lulu: PairCanvas | undefined, lumei: PairCanvas | undefined, now = performance.now()) => {
    if (!lulu || !lumei) {
      close = false;
      return false;
    }
    const dx = (lumei.x + lumei.width / 2) - (lulu.x + lulu.width / 2);
    const dy = (lumei.y + lumei.height / 2) - (lulu.y + lulu.height / 2);
    const distance = Math.hypot(dx, dy);
    const meanWidth = (lulu.width + lumei.width) / 2;
    if (close) {
      if (distance > meanWidth * 0.72) close = false;
      return false;
    }
    if (distance > meanWidth * 0.58) return false;
    close = true;
    if (now - last < 5000) return false;
    last = now;
    return true;
  };
}

/** Release three small particles from the side of the canvas facing the other pet. */
export function showLuluGreeting(stage: HTMLElement, id: string, direction: number): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const view = stage.ownerDocument;
  const group = view.createElement('div');
  group.dataset.petGreeting = id;
  group.setAttribute('aria-hidden', 'true');
  const left = direction < 0 ? '25%' : '75%';
  Object.assign(group.style, {
    position: 'absolute', left, top: '49%', pointerEvents: 'none', zIndex: '2',
  });
  const colors = id === 'lulu'
    ? ['#ffbf46', '#ffdf80', '#ff9c54']
    : ['#f478a9', '#fbc4d8', '#f9a1b9'];
  const animations = colors.map((color, index) => {
    const particle = view.createElement('span');
    particle.textContent = index === 0 ? '♥' : '✦';
    Object.assign(particle.style, {
      position: 'absolute', left: '0', top: '0', font: 'bold ' + (index === 0 ? '20' : '14') + 'px system-ui',
      lineHeight: '1', color, textShadow: '0 1px 3px #502e4966', opacity: '0',
    });
    group.appendChild(particle);
    return particle;
  });
  stage.appendChild(group);
  const runs = animations.map((particle, index) => {
    const dx = (direction < 0 ? -1 : 1) * (13 + index * 11);
    return particle.animate([
      { opacity: 0, transform: 'translate(-50%, -50%) scale(.4)' },
      { opacity: 1, transform: 'translate(calc(-50% + ' + dx / 2 + 'px), calc(-50% - 17px)) scale(1)', offset: 0.38 },
      { opacity: 0, transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% - ' + (41 + index * 8) + 'px)) scale(.65)' },
    ], { duration: 920, delay: index * 105, easing: 'ease-out' }).finished;
  });
  void Promise.allSettled(runs).then(() => group.remove());
}
