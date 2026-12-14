/**
 * 自播动画链（src/client/pet/animation/animation.ts）的契约测试：假 video、假素材加载器、假 fetch。
 *
 * 首帧提交后才翻前台并上报 playing；被替换、冻结或卸载的换源不再提交迟到结果。
 */
import { describe, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

import { createOwnAnimation, type OwnAnimation, type OwnAnimationDeps } from './animation.ts';
import type { AssetHandlers, AssetLoader } from './asset-loader.ts';
import type { EndedCue } from './cues.ts';
import type { ReportableStatus } from '../../../shared/playback.ts';
import type { Animations } from '../../../shared/types.ts';

/** 假 video：只实现动画链用到的成员。 */
class FakeVideo {
  loop = true;
  muted = false;
  autoplay = false;
  playsInline = false;
  src = '';
  onended: ((event: Event) => void) | null = null;
  onerror: (() => void) | null = null;
  style: Record<string, string> = {};
  paused = true;
  listeners = new Map<string, Array<(event: Event) => void>>();
  playCalls = 0;
  loadCalls = 0;
  playResult: Promise<void> = Promise.resolve();
  requestVideoFrameCallback: ((callback: () => void) => number) | undefined;
  readonly frameCallbacks = new Map<number, () => void>();
  readonly cancelledFrames: number[] = [];
  private nextFrame = 0;
  private readonly classes = new Set<string>();

  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    contains: (name: string) => this.classes.has(name),
  };

  addEventListener(type: string, listener: (event: Event) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((entry) => entry !== listener),
    );
  }

  /** 触发一次事件（模拟浏览器派发）。 */
  fire(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ currentTarget: this } as unknown as Event);
    }
  }

  play(): Promise<void> {
    this.playCalls += 1;
    this.paused = false;
    return this.playResult;
  }

  enableFrames(): void {
    this.requestVideoFrameCallback = (callback) => {
      const id = ++this.nextFrame;
      this.frameCallbacks.set(id, callback);
      return id;
    };
  }

  cancelVideoFrameCallback(id: number): void {
    this.cancelledFrames.push(id);
    this.frameCallbacks.delete(id);
  }

  presentFrame(): void {
    const callbacks = [...this.frameCallbacks.values()];
    this.frameCallbacks.clear();
    for (const callback of callbacks) callback();
  }

  pause(): void {
    this.paused = true;
  }

  load(): void {
    this.loadCalls += 1;
  }
}

/** 假素材加载器：手动决定每次 load 的结局。 */
class FakeLoader implements AssetLoader {
  requests: Array<{ url: string; handlers: AssetHandlers }> = [];
  released: string[] = [];
  aborts = 0;

  load(url: string, handlers: AssetHandlers): void {
    this.requests.push({ url, handlers });
  }

  abortAll(): void {
    this.aborts += 1;
  }

  release(objectUrl: string): void {
    this.released.push(objectUrl);
  }
}

const animations = {
  idle: ['idle1'],
  turn: ['turn1'],
  drag: ['drag1'],
  clicks: ['click1'],
  moves: { default: {}, actions: [] },
  categories: [],
  events: { workStatus: [['ws-run-a', 'ws-run-b']], balance: ['bal1'] },
} as unknown as Animations;

/** 装配一套依赖：两只假 video、假加载器、记录回执与判定。 */
function harness(context: TestContext, overrides: Partial<OwnAnimationDeps> = {}) {
  const videoA = new FakeVideo();
  const videoB = new FakeVideo();
  const loader = new FakeLoader();
  const reports: Array<{ id: string; status: ReportableStatus; reason?: string }> = [];
  const ended: EndedCue[] = [];
  const ready: HTMLVideoElement[] = [];
  let currentAnim = 'idle1';
  let workState: string | null = null;
  let dragging = false;
  let cleared = 0;
  const deps: OwnAnimationDeps = {
    videoA: () => videoA as unknown as HTMLVideoElement,
    videoB: () => videoB as unknown as HTMLVideoElement,
    cfg: () => ({ id: 'pet-1', assetRoot: 'duck', animations }),
    currentAnim: () => currentAnim,
    workStatus: () => (workState === null ? null : ({ state: workState } as never)),
    facing: () => 'left',
    report: (id, status, reason) => reports.push({ id, status, reason }),
    clearCuePlayback: () => {
      cleared += 1;
    },
    onFrontReady: (el) => ready.push(el),
    onEnded: (cue) => ended.push(cue),
    isDragging: () => dragging,
    initiallyFrozen: false,
    loader,
  };
  const anim: OwnAnimation = createOwnAnimation({ ...deps, ...overrides });
  context.after(() => anim.dispose());
  return {
    anim,
    videoA,
    videoB,
    loader,
    reports,
    ended,
    ready,
    get cleared() {
      return cleared;
    },
    setCurrentAnim: (name: string) => {
      currentAnim = name;
    },
    setWorkState: (state: string | null) => {
      workState = state;
    },
    setDragging: (value: boolean) => {
      dragging = value;
    },
  };
}

describe('createOwnAnimation —— 换源与回执', () => {
  test('loadeddata 与 play 就绪后仍保留旧前台，直到目标帧进入合成器', async (context) => {
    const h = harness(context);
    h.videoA.classList.add('is-front');
    h.videoB.enableFrames();
    h.anim.switchTo('idle1', true, 'pb-frame');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    assert.equal(h.videoB.playCalls, 1, '后台播放启动后才可能产生视频帧');
    assert.equal(h.videoA.classList.contains('is-front'), true);
    assert.equal(h.videoB.classList.contains('is-front'), false);
    assert.equal(h.ready.length, 0);
    assert.deepEqual(h.reports, []);
    h.videoB.presentFrame();
    assert.equal(h.videoA.classList.contains('is-front'), false);
    assert.equal(h.videoB.classList.contains('is-front'), true);
    assert.deepEqual(h.reports, [{ id: 'pb-frame', status: 'playing', reason: undefined }]);
    h.anim.dispose();
  });

  test('首帧先于 play 兑现时，等两者就绪再换前台', async (context) => {
    const h = harness(context);
    h.videoB.enableFrames();
    let start!: () => void;
    h.videoB.playResult = new Promise<void>((resolve) => { start = resolve; });
    h.anim.switchTo('idle1', true, 'pb-frame');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    h.videoB.presentFrame();
    assert.equal(h.videoB.classList.contains('is-front'), false);
    start();
    await Promise.resolve();
    assert.equal(h.videoB.classList.contains('is-front'), true);
    assert.deepEqual(h.reports, [{ id: 'pb-frame', status: 'playing', reason: undefined }]);
    h.anim.dispose();
  });

  test('新动作撤销在途首帧，迟到的帧与 play 结果不会切换或上报', async (context) => {
    const h = harness(context);
    h.videoB.enableFrames();
    let start!: () => void;
    h.videoB.playResult = new Promise<void>((resolve) => { start = resolve; });
    h.anim.switchTo('idle1', true, 'pb-old');
    h.loader.requests[0].handlers.onObjectUrl('blob:old');
    h.videoB.fire('loadeddata');
    const lateFrame = [...h.videoB.frameCallbacks.values()][0];
    h.anim.switchTo('turn1', true, null);
    assert.equal(h.videoB.cancelledFrames.length, 1);
    lateFrame();
    start();
    await Promise.resolve();
    assert.equal(h.videoB.classList.contains('is-front'), false);
    assert.deepEqual(h.reports, [{ id: 'pb-old', status: 'cancelled', reason: 'superseded' }]);
    h.anim.dispose();
  });

  test('play 被拒绝时保留旧前台并撤销首帧等待', async (context) => {
    const h = harness(context);
    h.videoA.classList.add('is-front');
    h.videoB.enableFrames();
    h.anim.switchTo('idle1', true, 'pb-denied');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.playResult = Promise.reject(new Error('autoplay denied'));
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h.videoA.classList.contains('is-front'), true);
    assert.equal(h.videoB.classList.contains('is-front'), false);
    assert.equal(h.videoB.frameCallbacks.size, 0);
    assert.deepEqual(h.reports, [{ id: 'pb-denied', status: 'failed', reason: 'play-rejected' }]);
    h.anim.dispose();
  });

  test('没有首帧的目标在现有素材超时预算内失败，旧前台保持可见', async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness(context);
    h.videoA.classList.add('is-front');
    h.videoB.enableFrames();
    h.anim.switchTo('idle1', true, 'pb-stalled');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    context.mock.timers.tick(10_000);
    assert.equal(h.videoA.classList.contains('is-front'), true);
    assert.equal(h.videoB.frameCallbacks.size, 0);
    assert.deepEqual(h.reports, [{ id: 'pb-stalled', status: 'failed', reason: 'decode-error' }]);
  });

  test('loadeddata 一直不来时也会在素材预算内失败', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-no-data');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    context.mock.timers.tick(10_000);
    assert.deepEqual(h.reports, [{ id: 'pb-no-data', status: 'failed', reason: 'decode-error' }]);
    h.anim.switchTo('idle1', true, null);
    assert.equal(h.loader.requests.length, 2);
  });

  test('皮肤解码失败回退基础素材时，旧 play 结果不提交新素材', async (context) => {
    const h = harness(context, { cfg: () => ({
      id: 'lulu', assetRoot: 'lulu', outfit: 'alternate',
      animations: { ...animations, outfits: { variants: ['alternate'] } },
    }) });
    h.videoB.enableFrames();
    let oldStart!: () => void;
    h.videoB.playResult = new Promise<void>((resolve) => { oldStart = resolve; });
    h.anim.switchTo('idle1', true, 'pb-outfit');
    h.loader.requests[0].handlers.onObjectUrl('blob:outfit');
    h.videoB.fire('loadeddata');
    const lateFrame = [...h.videoB.frameCallbacks.values()][0];
    h.videoB.onerror?.();
    assert.match(h.loader.requests[1].url, /\/idle1\.(?:webm|mov)$/);
    h.loader.requests[1].handlers.onObjectUrl('blob:base');
    oldStart();
    lateFrame();
    await Promise.resolve();
    assert.equal(h.videoB.classList.contains('is-front'), false);
    h.videoB.playResult = Promise.resolve();
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    h.videoB.presentFrame();
    assert.equal(h.videoB.classList.contains('is-front'), true);
    assert.deepEqual(h.reports, [{ id: 'pb-outfit', status: 'playing', reason: undefined }]);
    h.anim.dispose();
  });

  test('普通换源：目标槽位挂上 blob 地址并 load', (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, null);
    const [request] = h.loader.requests;
    assert.ok(request.url.includes('/thumb/duck/idle1'), request.url);
    request.handlers.onObjectUrl('blob:1');
    // 首次换源写的是后台槽位 B。
    assert.equal(h.videoB.src, 'blob:1');
    assert.equal(h.videoB.loadCalls, 1);
  });

  test('首帧就位：翻前台、开始播放并回 playing', async (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-1');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    // playing 回执挂在 play() 的微任务上：只有兑现才代表确实开始出画。
    await Promise.resolve();
    assert.equal(h.videoB.classList.contains('is-front'), true);
    assert.equal(h.videoB.playCalls, 1);
    assert.deepEqual(h.reports, [{ id: 'pb-1', status: 'playing', reason: undefined }]);
    assert.equal(h.ready.length, 1, '就位后要通知组件补 Q 弹与走位');
    assert.equal(h.anim.frontVideo(), h.videoB);
  });

  test('防重命中：首帧前只保留最新点播，尚未播放就不回 playing', async (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-1');
    // 首帧还没到就又来了同一条请求（点播编号随 state 变化会再驱动一次 effect）。
    h.reports.length = 0;
    h.anim.switchTo('idle1', true, 'pb-2');
    assert.equal(h.loader.requests.length, 1, '同一段已在播，不该再取一次素材');
    assert.deepEqual(h.reports, [{ id: 'pb-1', status: 'cancelled', reason: 'superseded' }]);
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    assert.deepEqual(h.reports.at(-1), { id: 'pb-2', status: 'playing', reason: undefined });
  });

  test('被新切换覆盖的迟到加载：拿到的地址立即释放，不写进元素', (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, null);
    const first = h.loader.requests[0];
    h.anim.switchTo('turn1', true, null);
    const second = h.loader.requests[1];
    first.handlers.onObjectUrl('blob:stale');
    assert.deepEqual(h.loader.released, ['blob:stale'], '迟到的那份必须释放');
    second.handlers.onObjectUrl('blob:fresh');
    assert.equal(h.videoB.src, 'blob:fresh');
  });

  test('素材加载失败：点播回 failed，且释放挂起的换源', (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-1');
    h.loader.requests[0].handlers.onError(new Error('HTTP 404'));
    assert.deepEqual(h.reports, [{ id: 'pb-1', status: 'failed', reason: 'asset-load' }]);
    // 释放后再切同一段不会被防重挡住。
    h.anim.switchTo('idle1', true, null);
    assert.equal(h.loader.requests.length, 2);
  });

  test('点播编号消费一次：switchTo 会通知组件清掉它', (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-1');
    assert.equal(h.cleared, 1);
    h.anim.switchTo('idle1', true, null);
    assert.equal(h.cleared, 1, '没有点播编号就不该再清');
  });

  test('url 形态：一次性交接，用完整地址而不拼路由', (context) => {
    const h = harness(context);
    h.anim.setCueUrl('https://example.com/a.webm');
    h.anim.switchTo('https://example.com/a.webm', true, null);
    assert.equal(h.loader.requests[0].url, 'https://example.com/a.webm');
  });
});

describe('createOwnAnimation —— 播完与冻结', () => {
  test('旧前台播完不把已排队的点击动作覆盖成待机', async (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'old');
    h.loader.requests[0].handlers.onObjectUrl('blob:idle');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    h.setCurrentAnim('click1');
    h.anim.switchTo('click1', true, 'new');
    assert.deepEqual(h.anim.handleEnded(), { kind: 'ignore' });
    assert.deepEqual(h.reports[h.reports.length - 1], { id: 'old', status: 'ended', reason: undefined });
    assert.equal(h.loader.requests.length, 2);
  });

  test('冻结后新发出的显式点播仍可在首帧就绪时播放', async (context) => {
    const h = harness(context);
    h.videoB.enableFrames();
    h.anim.setFrozen(true);
    h.anim.switchTo('idle1', true, 'pb-explicit');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    h.videoB.presentFrame();
    assert.equal(h.videoB.classList.contains('is-front'), true);
    assert.deepEqual(h.reports, [{ id: 'pb-explicit', status: 'playing', reason: undefined }]);
    h.anim.dispose();
  });

  test('冻结撤销在途首帧，解冻后迟到回调不恢复旧点播', async (context) => {
    const h = harness(context);
    h.videoB.enableFrames();
    h.anim.switchTo('idle1', true, 'pb-pending');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    const lateFrame = [...h.videoB.frameCallbacks.values()][0];
    h.anim.setFrozen(true);
    h.anim.setFrozen(false);
    lateFrame();
    await Promise.resolve();
    assert.equal(h.videoB.classList.contains('is-front'), false);
    assert.equal(h.videoB.paused, true);
    assert.deepEqual(h.reports, [{ id: 'pb-pending', status: 'cancelled', reason: 'frozen' }]);
    h.anim.dispose();
  });

  test('dispose 撤销首帧并阻止迟到回调与新动作启动', async (context) => {
    const h = harness(context);
    h.videoB.enableFrames();
    h.anim.switchTo('idle1', true, 'pb-pending');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    const lateFrame = [...h.videoB.frameCallbacks.values()][0];
    h.anim.dispose();
    lateFrame();
    await Promise.resolve();
    h.anim.switchTo('turn1', true, null);
    assert.equal(h.videoB.classList.contains('is-front'), false);
    assert.equal(h.videoB.paused, true);
    assert.equal(h.videoB.frameCallbacks.size, 0);
    assert.equal(h.loader.requests.length, 1);
    assert.deepEqual(h.reports, [{ id: 'pb-pending', status: 'cancelled', reason: 'superseded' }]);
  });

  test('播完先回 ended，再按动画池给判定', async (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-1');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    h.setCurrentAnim('idle1');
    const cue = h.anim.handleEnded({ currentTarget: h.videoB } as unknown as Event);
    assert.deepEqual(h.reports[h.reports.length - 1], { id: 'pb-1', status: 'ended', reason: undefined });
    assert.deepEqual(cue, { kind: 'random' });
  });

  test('后台元素的 ended 一律丢弃', (context) => {
    const h = harness(context);
    const cue = h.anim.handleEnded({ currentTarget: h.videoA } as unknown as Event);
    assert.deepEqual(cue, { kind: 'ignore' });
  });

  test('拖拽中不推进动画链（但回执照旧）', async (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-1');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    h.setDragging(true);
    const cue = h.anim.handleEnded({ currentTarget: h.videoB } as unknown as Event);
    assert.deepEqual(cue, { kind: 'ignore' });
    assert.deepEqual(h.reports[h.reports.length - 1], { id: 'pb-1', status: 'ended', reason: undefined });
  });

  test('冻结：暂停前台并如实回 cancelled；解冻只翻转状态', async (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, 'pb-1');
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.videoB.fire('loadeddata');
    await Promise.resolve();
    const frozen = h.anim.setFrozen(true);
    assert.deepEqual(frozen, { kind: 'frozen' });
    assert.equal(h.videoB.paused, true, '冻结要把前台暂停');
    assert.deepEqual(h.reports[h.reports.length - 1], { id: 'pb-1', status: 'cancelled', reason: 'frozen' });
    assert.equal(h.anim.isFrozen(), true);
    assert.deepEqual(h.anim.setFrozen(false), { kind: 'resumed' });
    assert.equal(h.anim.setFrozen(false), null, '没翻转就不该再报');
  });

  test('冻结期间播完不推进', (context) => {
    const h = harness(context);
    h.anim.setFrozen(true);
    assert.deepEqual(h.anim.handleEnded(undefined), { kind: 'ignore' });
  });

  test('dispose：中断在途素材并释放已建地址', (context) => {
    const h = harness(context);
    h.anim.switchTo('idle1', true, null);
    h.loader.requests[0].handlers.onObjectUrl('blob:1');
    h.anim.dispose();
    assert.equal(h.loader.aborts, 1);
    assert.deepEqual(h.loader.released, ['blob:1']);
  });
});
