/**
 * 自播动画链：A/B 双缓冲换源、blob 生命周期、点播回执，以及「这一段播完之后该做什么」的判定。
 *
 * 只碰 video 元素与自己的内部状态；React 状态（anim / once / seq / 气泡 / 朝向）不在本模块里改，
 * 需要改的地方以 {@link EndedCue} / {@link FreezeCue} 的形式返回，由组件执行。
 * 同一时刻只有一个 pending 换源；目标视频开始播放且首帧已提交后，才替换可见的前台。
 * @module dsh-pet/src/client/pet/animation/animation
 */
import { isEventAnim } from '../../../shared/pickers.ts';
import { decideEndedCue, type EndedCue, type FreezeCue } from './cues.ts';
import type { ReportableStatus } from '../../../shared/playback.ts';
import type { Animations } from '../../../shared/types.ts';
import type { WorkStatusSnapshot } from '../../../shared/work-status.ts';
import { createAssetLoader, type AssetLoader } from './asset-loader.ts';
import { animationAssetUrl } from './assets.ts';
import { thumbExt } from './media.ts';
import { outfitFilename, selectedOutfit } from '../../../shared/outfits.ts';

export type { EndedCue, FreezeCue };

/** 换源失败与打断的原因，落进回执的 `reason` 字段。 */
const REASON_ASSET_LOAD = 'asset-load';
const REASON_PLAY_REJECTED = 'play-rejected';
const REASON_DECODE = 'decode-error';
const REASON_SUPERSEDED = 'superseded';
const REASON_FROZEN = 'frozen';

/** 素材获取与首帧就绪各自的超时预算（ms）；失败时保留原前台。 */
const ASSET_READY_TIMEOUT_MS = 10_000;

/** 日志时间戳：与其余宠物日志同一格式，便于对照同一次事件。 */
const stamp = (petId: string): string => new Date().toTimeString().slice(0, 8) + ' pet=' + petId;

/** 挂起的换源：世代号用于丢弃迟到的加载结果。 */
interface PendingSwap {
  outfit: string;
  anim: string;
  once: boolean;
  gen: number;
  playbackId: string | null;
}

/** 动画链的依赖：全部用取值函数，避免捕获渲染期的快照。 */
export interface OwnAnimationDeps {
  /** A/B 双缓冲的 A 元素。 */
  videoA: () => HTMLVideoElement | null;
  /** A/B 双缓冲的 B 元素。 */
  videoB: () => HTMLVideoElement | null;
  /** 该宠物的成品配置：素材根、id 与动画池都从它取。 */
  cfg: () => { id: string; assetRoot?: string; outfit?: string; animations: Animations };
  /** 当前动画名。 */
  currentAnim: () => string;
  /** 工作状态叶子；未启用联动时为空。 */
  workStatus: () => WorkStatusSnapshot | null | undefined;
  /** 当前朝向，决定镜像。 */
  facing: () => 'left' | 'right';
  /** 上报第三方点播的真实状态。 */
  report: (playbackId: string, status: ReportableStatus, reason?: string) => void;
  /** 消费掉点播编号（清 React 状态，避免 effect 再跑一趟）。 */
  clearCuePlayback: () => void;
  /** 新动画已就位：组件在这里补 Q 弹与走位驱动。 */
  onFrontReady: (el: HTMLVideoElement) => void;
  /** 前台播完的判定结果；组件据此改 React 状态。 */
  onEnded: (cue: EndedCue) => void;
  /** 用户是否正按着宠物（拖拽期间不推进动画链）。 */
  isDragging: () => boolean;
  /** 挂载那一刻是否已被锁冻住。 */
  initiallyFrozen: boolean;
  /** 素材加载器；缺省用带超时的默认实现。 */
  loader?: AssetLoader;
}

/** 动画链对外能力。 */
export interface OwnAnimation {
  /** 换源播放；`cuePlaybackId` 非空表示这是一次第三方点播，要回执。 */
  switchTo: (next: string, once: boolean, cuePlaybackId: string | null) => void;
  /** 前台播完的判定；回执在这里上报，React 状态由组件按 cue 改。 */
  handleEnded: (event?: Event) => EndedCue;
  /** 把前台的循环关掉并挂上 ended：正在循环的档位动画靠它播完即停。 */
  stopLoopingFront: () => void;
  /** 交接下一次换源要用的完整地址（第三方点播的 url 形态）。 */
  setCueUrl: (url: string) => void;
  /** 冻结/解冻；只做播放控制与回执，气泡与动画选择交给组件。 */
  setFrozen: (next: boolean) => FreezeCue | null;
  /** 当前是否冻结（随机链与自动来源的门禁）。 */
  isFrozen: () => boolean;
  /** 前台元素；进度服务读它。 */
  frontVideo: () => HTMLVideoElement | null;
  /** 正在播的点播编号；自播动画为 `null`。 */
  playingPlayback: () => string | null;
  /** 卸载清理：中断在途请求、释放 blob，之后不可再用。 */
  dispose: () => void;
}

/**
 * 造动画链。
 *
 * @param deps - 元素、配置与回调。
 * @returns 换源、播完判定、冻结控制与清理。
 */
export function createOwnAnimation(deps: OwnAnimationDeps): OwnAnimation {
  /** 当前前台槽位：0 = A，1 = B。 */
  let front = 0;
  /** 挂起的换源；`null` = 没有换源在等首帧。 */
  let pending: PendingSwap | null = null;
  /** 换源世代号，只增不减。 */
  let gen = 0;
  /** 待消费的点播地址，一次性取走。 */
  let cueUrl: string | null = null;
  /** 正在播的点播编号。 */
  let playing: string | null = null;
  /** 冻结标志：只挡自动来源，显式指令照常。 */
  let frozen = deps.initiallyFrozen;
  /** 两个槽位各自的 blob 地址，换源时先释放旧的。 */
  const blobUrl: { a: string | null; b: string | null } = { a: null, b: null };
  const loader = deps.loader ?? createAssetLoader(ASSET_READY_TIMEOUT_MS);
  /** 挂载标志：卸载后迟到的加载结果直接丢弃。 */
  let mounted = true;
  let cancelSwap: ((reason: string) => void) | undefined;

  const slotOf = (index: number): 'a' | 'b' => (index === 0 ? 'a' : 'b');
  const elementOf = (index: number): HTMLVideoElement | null => (index === 0 ? deps.videoA() : deps.videoB());

  const frontVideo = (): HTMLVideoElement | null => elementOf(front);

  /** 上报并清掉正在播的编号。 */
  const reportOnce = (playbackId: string, status: ReportableStatus, reason?: string): void => {
    if (playing === playbackId) playing = null;
    deps.report(playbackId, status, reason);
  };

  const switchTo = (next: string, nextOnce: boolean, cuePlaybackId: string | null): void => {
    if (!mounted) return;
    // 一次性消费点播编号：清空会再跑一趟 effect，那一趟落入防重分支。
    if (cuePlaybackId !== null) deps.clearCuePlayback();
    // url 交接位同样一次性取走，且必须早于任何 return：否则防重分支提前返回时，
    // 它会留到下一次普通换源，把那个动画误播成这个地址。
    const cfg = deps.cfg();
    const url = cueUrl;
    cueUrl = null;
    if (next === '') return;
    const outfit = url === null ? selectedOutfit(cfg.animations, cfg.outfit) : '';
    if (pending !== null && pending.anim === next && pending.once === nextOnce && pending.outfit === outfit) {
      if (cuePlaybackId !== null && pending.playbackId !== cuePlaybackId) {
        const previous = pending.playbackId;
        pending.playbackId = cuePlaybackId;
        if (previous !== null) deps.report(previous, 'cancelled', REASON_SUPERSEDED);
      }
      return;
    }
    if (isEventAnim(cfg.animations.events, next)) {
      console.log('[dsh-pet] ' + stamp(cfg.id) + ' switch ' + next + ' once=' + nextOnce);
    }
    cancelSwap?.(REASON_SUPERSEDED);
    const swapGen = (gen += 1);
    const swap: PendingSwap = { anim: next, once: nextOnce, gen: swapGen, outfit, playbackId: cuePlaybackId };
    pending = swap;
    const targetIndex = front === 0 ? 1 : 0;
    const el = elementOf(targetIndex);
    if (el === null) return;
    el.loop = !nextOnce;
    el.muted = true;
    el.autoplay = false;
    el.playsInline = true;
    el.onended = nextOnce ? (event: Event) => deps.onEnded(handleEnded(event)) : null;
    let tryingVariant = outfit !== '';
    let frameRequest: number | undefined;
    let frameTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const isCurrent = (): boolean => mounted && pending?.gen === swapGen;
    const clearReadiness = (): void => {
      el.removeEventListener('loadeddata', onReady);
      if (frameRequest !== undefined) el.cancelVideoFrameCallback(frameRequest);
      if (frameTimer !== undefined) clearTimeout(frameTimer);
      frameRequest = undefined;
      frameTimer = undefined;
    };
    const cleanup = (): void => {
      clearReadiness();
      el.onerror = null;
      cancelSwap = undefined;
    };
    const cancel = (reason: string): void => {
      if (!isCurrent()) return;
      cleanup();
      pending = null;
      el.onended = null;
      el.pause();
      if (swap.playbackId !== null) deps.report(swap.playbackId, 'cancelled', reason);
    };
    const fail = (reason: string, error?: unknown): void => {
      if (!isCurrent()) return;
      clearReadiness();
      el.pause();
      if (tryingVariant && reason !== REASON_PLAY_REJECTED) {
        tryingVariant = false;
        load(next);
        return;
      }
      cleanup();
      pending = null;
      el.onended = null;
      if (swap.playbackId !== null) deps.report(swap.playbackId, 'failed', reason);
      console.warn('[dsh-pet] 素材加载失败 pet=' + cfg.id + ' anim=' + next + '：', error ?? reason);
    };
    const load = (name: string): void => {
      attempt += 1;
      el.onerror = null;
      loader.load(animationAssetUrl({
        cueUrl: url,
        assetRoot: cfg.assetRoot ?? '',
        id: cfg.id,
        anim: name,
        ext: thumbExt(),
      }), {
        onObjectUrl: (objectUrl) => {
          if (!isCurrent()) {
            loader.release(objectUrl);
            return;
          }
          const slot = slotOf(targetIndex);
          const previous = blobUrl[slot];
          if (previous !== null) loader.release(previous);
          blobUrl[slot] = objectUrl;
          el.onerror = () => fail(REASON_DECODE);
          el.addEventListener('loadeddata', onReady);
          frameTimer = setTimeout(() => fail(REASON_DECODE), ASSET_READY_TIMEOUT_MS);
          el.src = objectUrl;
          el.load();
        },
        onError: (error) => fail(REASON_ASSET_LOAD, error),
      });
    };
    const showFront = (): void => {
      if (!isCurrent()) return;
      cleanup();
      const playbackId = swap.playbackId;
      if (playbackId !== null) el.onerror = () => {
        if (playing === playbackId) reportOnce(playbackId, 'failed', REASON_DECODE);
      };
      const outgoing = elementOf(front);
      el.classList.add('is-front');
      if (outgoing !== null && outgoing !== el) {
        outgoing.classList.remove('is-front');
        // 降级为背景的视频若继续播完，残留的 onended 会掐断当前前台动画：清 handler 并停播。
        outgoing.onended = null;
        outgoing.onerror = null;
        outgoing.pause();
        // 被换下的点播若没播完，如实回 cancelled（补的是点击、拖拽这类非点播打断）。
        if (playing !== null && playing !== playbackId) reportOnce(playing, 'cancelled', REASON_SUPERSEDED);
      }
      front = front === 0 ? 1 : 0;
      pending = null;
      playing = playbackId;
      el.style.transform = deps.facing() === 'right' ? 'scaleX(-1)' : '';
      if (playbackId !== null) deps.report(playbackId, 'playing');
      deps.onFrontReady(el);
    };
    const onReady = (): void => {
      if (!isCurrent()) return;
      el.removeEventListener('loadeddata', onReady);
      const readyAttempt = attempt;
      let started = false;
      let frameReady = typeof el.requestVideoFrameCallback !== 'function';
      const promote = (): void => {
        if (started && frameReady && readyAttempt === attempt) showFront();
      };
      if (!frameReady) {
        frameRequest = el.requestVideoFrameCallback(() => {
          if (!isCurrent() || readyAttempt !== attempt) return;
          frameRequest = undefined;
          frameReady = true;
          promote();
        });
      }
      // 后台先播放，合成器才会提交首帧；不支持帧回调的浏览器以 play 兑现为准。
      el.play()
        .then(() => {
          if (!isCurrent() || readyAttempt !== attempt) return;
          started = true;
          promote();
        })
        .catch((error: unknown) => {
          if (readyAttempt === attempt) fail(REASON_PLAY_REJECTED, error);
        });
    };
    cancelSwap = cancel;
    load(outfitFilename(outfit, next));
  };

  const handleEnded = (event?: Event): EndedCue => {
    // 只认前台元素的 ended：后台即便有残留事件也丢弃，防止掐断当前动画。
    const endedOn = event === undefined ? null : (event.currentTarget as HTMLVideoElement | null);
    if (endedOn !== null && !endedOn.classList.contains('is-front')) return { kind: 'ignore' };
    // 回执放在拖拽守卫之前：「播完」是既成事实，不该受动画链推进逻辑影响。
    const done = playing;
    if (done !== null) {
      playing = null; // 先清再上报，后续换源不会把它当成被打断。
      deps.report(done, 'ended');
    }
    if (pending !== null) return { kind: 'ignore' };
    if (deps.isDragging()) return { kind: 'ignore' };
    // 冻结时不推进：下面每条分支都会按当前工作状态换源，effect 的门禁拦不住。
    if (frozen) return { kind: 'ignore' };
    const cue = decideEndedCue({
      animations: deps.cfg().animations,
      current: deps.currentAnim(),
      workState: deps.workStatus()?.state,
    });
    const petId = deps.cfg().id;
    if (cue.kind === 'work-rotate') {
      console.log('[dsh-pet] ' + stamp(petId) + ' workStatus 档内轮换: ' + deps.currentAnim() + ' -> ' + cue.anim);
    } else if (cue.kind === 'work-replay') {
      console.log('[dsh-pet] ' + stamp(petId) + ' workStatus 循环续播: ' + deps.currentAnim());
    } else if (cue.kind === 'event-done') {
      console.log('[dsh-pet] ' + stamp(petId) + ' 事件动画播完 ended anim=' + deps.currentAnim());
    }
    return cue;
  };

  return {
    switchTo,
    handleEnded,
    stopLoopingFront: () => {
      const el = frontVideo();
      if (el === null) return;
      el.loop = false;
      el.onended = (event: Event) => deps.onEnded(handleEnded(event));
    },
    setCueUrl: (url) => {
      cueUrl = url;
    },
    setFrozen: (next) => {
      if (frozen === next) return null;
      frozen = next;
      if (next) {
        cancelSwap?.(REASON_FROZEN);
        frontVideo()?.pause();
        // 冻结打断了正在播的点播：解冻不会接回来，所以是 cancelled 而不是暂停。
        if (playing !== null) reportOnce(playing, 'cancelled', REASON_FROZEN);
        return { kind: 'frozen' };
      }
      return { kind: 'resumed' };
    },
    isFrozen: () => frozen,
    frontVideo,
    playingPlayback: () => playing,
    dispose: () => {
      cancelSwap?.(REASON_SUPERSEDED);
      mounted = false;
      for (const el of [deps.videoA(), deps.videoB()]) {
        if (el === null) continue;
        el.onended = null;
        el.onerror = null;
        el.pause();
      }
      if (playing !== null) reportOnce(playing, 'cancelled', REASON_SUPERSEDED);
      loader.abortAll();
      if (blobUrl.a !== null) loader.release(blobUrl.a);
      if (blobUrl.b !== null) loader.release(blobUrl.b);
      blobUrl.a = null;
      blobUrl.b = null;
    },
  };
}
