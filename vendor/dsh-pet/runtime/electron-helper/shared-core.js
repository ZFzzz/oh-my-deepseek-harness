"use strict";
var PetShared = (() => {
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

  // vendor/dsh-pet/src/shared/index.ts
  var index_exports = {};
  __export(index_exports, {
    ACCEL_GAIN_MAX: () => ACCEL_GAIN_MAX,
    ACCEL_REF: () => ACCEL_REF,
    ANIMATION_EXT: () => ANIMATION_EXT,
    BUBBLE_FONT_BASE_PX: () => BUBBLE_FONT_BASE_PX,
    BUBBLE_HOLD_IDLE: () => BUBBLE_HOLD_IDLE,
    BUBBLE_HOLD_MAX_MS: () => BUBBLE_HOLD_MAX_MS,
    BUBBLE_HOLD_TAIL_MS: () => BUBBLE_HOLD_TAIL_MS,
    BUBBLE_METRICS: () => BUBBLE_METRICS,
    BUBBLE_OVERLAP_RATIO: () => BUBBLE_OVERLAP_RATIO,
    CANVAS_H: () => CANVAS_H,
    CAPTURE_HOTKEY_HINT: () => CAPTURE_HOTKEY_HINT,
    CHAT_CSS: () => CHAT_CSS,
    CHAT_HOTKEY_HINT: () => CHAT_HOTKEY_HINT,
    CUSTOM_LIMITS: () => CUSTOM_LIMITS,
    CUSTOM_STYLE_KEYS: () => CUSTOM_STYLE_KEYS,
    CUSTOM_TAGS: () => CUSTOM_TAGS,
    DEAD_ZONE_SPEED: () => DEAD_ZONE_SPEED,
    DEFAULT_FONT: () => DEFAULT_FONT,
    DEFAULT_PHYSICS: () => DEFAULT_PHYSICS,
    DEFAULT_ROLLING_LABEL: () => DEFAULT_ROLLING_LABEL,
    DEFAULT_THROW_POWER: () => DEFAULT_THROW_POWER,
    DISPLAY_HOTKEY_HINTS: () => DISPLAY_HOTKEY_HINTS,
    DISPLAY_ORDER: () => DISPLAY_ORDER,
    DRAG_THRESHOLD: () => DRAG_THRESHOLD,
    FEET_Y: () => FEET_Y,
    FONT_PRESETS: () => FONT_PRESETS,
    FONT_REF_SIZE: () => FONT_REF_SIZE,
    FONT_SIZE_MAX: () => FONT_SIZE_MAX,
    FONT_SIZE_MIN: () => FONT_SIZE_MIN,
    GRAVITY: () => GRAVITY,
    GROUND_FRICTION: () => GROUND_FRICTION,
    HANDLERS: () => HANDLERS,
    HIT_BOX: () => HIT_BOX,
    MAX_BODY: () => MAX_BODY,
    MAX_STEP_DT: () => MAX_STEP_DT,
    MAX_THROW_SPEED: () => MAX_THROW_SPEED,
    MEME_BUBBLE_CLASS: () => MEME_BUBBLE_CLASS,
    MEME_BUBBLE_CSS: () => MEME_BUBBLE_CSS,
    MEME_IMG_CLASS: () => MEME_IMG_CLASS,
    MENU_CSS: () => MENU_CSS,
    MIN_REACHABLE_PX: () => MIN_REACHABLE_PX,
    MIN_SPAN_MS: () => MIN_SPAN_MS,
    MORE_MENU_LABEL: () => MORE_MENU_LABEL,
    NOTIFY_ICONS: () => NOTIFY_ICONS,
    PEAK_WEIGHT: () => PEAK_WEIGHT,
    PET_ALPHA_FIX_ENABLED: () => PET_ALPHA_FIX_ENABLED,
    PET_BOUNCE_E: () => PET_BOUNCE_E,
    PET_DISPLAYS: () => PET_DISPLAYS,
    PET_REF_WIDTH: () => PET_REF_WIDTH,
    PLAYBACK_WAIT_MAX_MS: () => PLAYBACK_WAIT_MAX_MS,
    QUOTA_CRIT_PERCENT: () => QUOTA_CRIT_PERCENT,
    QUOTA_WARN_PERCENT: () => QUOTA_WARN_PERCENT,
    RELEASE_STALE_MS: () => RELEASE_STALE_MS,
    RELEASE_WINDOW_MS: () => RELEASE_WINDOW_MS,
    RESTITUTION: () => RESTITUTION,
    REST_NORMAL: () => REST_NORMAL,
    REST_NORMAL_EPS: () => REST_NORMAL_EPS,
    REST_TANGENT: () => REST_TANGENT,
    ROUTE_PATH: () => ROUTE_PATH,
    ROUTE_SEGMENT: () => ROUTE_SEGMENT,
    SCORE_MIN_SPEED: () => SCORE_MIN_SPEED,
    SCORE_POPUP_CSS: () => SCORE_POPUP_CSS,
    SCORE_POPUP_DURATION_MS: () => SCORE_POPUP_DURATION_MS,
    SEG_MIN_DT_MS: () => SEG_MIN_DT_MS,
    SLEEP_HOTKEY_HINT: () => SLEEP_HOTKEY_HINT,
    SLINGSHOT_DOUBLE_MS: () => SLINGSHOT_DOUBLE_MS,
    SLINGSHOT_REF_RATIO: () => SLINGSHOT_REF_RATIO,
    SPRING_C: () => SPRING_C,
    SPRING_K: () => SPRING_K,
    SQ_DURATION_MS: () => SQ_DURATION_MS,
    SQ_HARD_SPEED: () => SQ_HARD_SPEED,
    SQ_MAX_SQUASH: () => SQ_MAX_SQUASH,
    SQ_SOFT_SPEED: () => SQ_SOFT_SPEED,
    SQ_SQUASH: () => SQ_SQUASH,
    SUBSTEP_MAX: () => SUBSTEP_MAX,
    SUBSTEP_PX: () => SUBSTEP_PX,
    THROW_SPEED_ANCHOR: () => THROW_SPEED_ANCHOR,
    TIP_FONT_BASE_PX: () => TIP_FONT_BASE_PX,
    TODOS_PATH: () => TODOS_PATH,
    TODO_HOTKEY_HINT: () => TODO_HOTKEY_HINT,
    TOOLTIP_CLASS: () => TOOLTIP_CLASS,
    TOOLTIP_CSS: () => TOOLTIP_CSS,
    TOOLTIP_GAP_RATIO: () => TOOLTIP_GAP_RATIO,
    TRAIL_KEEP_MS: () => TRAIL_KEEP_MS,
    WINDOW_LABELS: () => WINDOW_LABELS,
    WORK_STATUS_INDEX: () => WORK_STATUS_INDEX,
    WORK_STATUS_STATES: () => WORK_STATUS_STATES,
    addTodo: () => addTodo,
    anchorPixel: () => anchorPixel,
    balanceBubbleView: () => balanceBubbleView,
    balanceDetailView: () => balanceDetailView,
    balanceEventIndex: () => balanceEventIndex,
    balancePageCount: () => balancePageCount,
    balancePageView: () => balancePageView,
    balancePercent: () => balancePercent,
    bodyPixelBox: () => bodyPixelBox,
    boundingRect: () => boundingRect,
    bubbleMaxHeightPx: () => bubbleMaxHeightPx,
    bubbleTopMarginPx: () => bubbleTopMarginPx,
    buildMemeBranch: () => buildMemeBranch,
    buildMenuTree: () => buildMenuTree,
    buildMoreBranch: () => buildMoreBranch,
    clampPointInRect: () => clampPointInRect,
    clampPointToRegion: () => clampPointToRegion,
    clickScore: () => clickScore,
    collidePet: () => collidePet,
    createHearHold: () => createHearHold,
    createMemeImage: () => createMemeImage,
    createMemeImageFromUrl: () => createMemeImageFromUrl,
    createTodoPanel: () => createTodoPanel,
    customClickable: () => customClickable,
    customViews: () => customViews,
    decideBalanceNotice: () => decideBalanceNotice,
    displayMenuBranch: () => displayMenuBranch,
    displayOfHotkey: () => displayOfHotkey,
    distToRectSq: () => distToRectSq,
    dragHasFiles: () => dragHasFiles,
    dueLabel: () => dueLabel,
    envBubbleView: () => envBubbleView,
    envIconShapes: () => envIconShapes,
    estimateReleaseVelocity: () => estimateReleaseVelocity,
    fetchState: () => fetchState,
    firstImageFile: () => firstImageFile,
    firstImageFromClipboard: () => firstImageFromClipboard,
    fitWindowInArea: () => fitWindowInArea,
    flattenConfigPets: () => flattenConfigPets,
    flattenCounters: () => flattenCounters,
    fontStackOf: () => fontStackOf,
    formatDateTimeLocal: () => formatDateTimeLocal,
    frameToToast: () => frameToToast,
    getVoiceState: () => getVoiceState,
    groupMemes: () => groupMemes,
    indexAtPoint: () => indexAtPoint,
    injectMemeBubbleCss: () => injectMemeBubbleCss,
    isCaptureHotkey: () => isCaptureHotkey,
    isChatHotkey: () => isChatHotkey,
    isDesktopVisible: () => isDesktopVisible,
    isEventAnim: () => isEventAnim,
    isHearHotkey: () => isHearHotkey,
    isImageFile: () => isImageFile,
    isNoMirrorAnimation: () => isNoMirrorAnimation,
    isSleepAllowedAction: () => isSleepAllowedAction,
    isSleepHotkey: () => isSleepHotkey,
    isTodoHotkey: () => isTodoHotkey,
    isTypingTarget: () => isTypingTarget,
    isVoiceNotifyEnabled: () => isVoiceNotifyEnabled,
    isWebVisible: () => isWebVisible,
    landingSquash: () => landingSquash,
    loadTodos: () => loadTodos,
    memeImageUrl: () => memeImageUrl,
    memeThumbUrl: () => memeThumbUrl,
    metaLabel: () => metaLabel,
    mountChatDialog: () => mountChatDialog,
    mountContextMenu: () => mountContextMenu,
    mountPrefixOf: () => mountPrefixOf,
    mountScorePopup: () => mountScorePopup,
    nearestIndex: () => nearestIndex,
    nextWorkStatusAnim: () => nextWorkStatusAnim,
    overlapPush: () => overlapPush,
    parseDateTimeLocal: () => parseDateTimeLocal,
    parseTodoItem: () => parseTodoItem,
    parseTodoList: () => parseTodoList,
    patchTodo: () => patchTodo,
    pick: () => pick,
    pickCategoryAction: () => pickCategoryAction,
    pickSleepSet: () => pickSleepSet,
    pickSlot: () => pickSlot,
    pickWeightedCategory: () => pickWeightedCategory,
    planMove: () => planMove,
    playSayVoice: () => playSayVoice,
    pointInRect: () => pointInRect,
    poolIncludes: () => poolIncludes,
    postAction: () => postAction,
    pullAngle: () => pullAngle,
    quotaTone: () => quotaTone,
    randomBetween: () => randomBetween,
    readAnim: () => readAnim,
    readBalance: () => readBalance,
    readEnv: () => readEnv,
    readLock: () => readLock,
    readMenuItems: () => readMenuItems,
    readPosition: () => readPosition,
    readSay: () => readSay,
    readSleep: () => readSleep,
    readThrow: () => readThrow,
    readWorkStatus: () => readWorkStatus,
    rebaseCenter: () => rebaseCenter,
    rectAtPoint: () => rectAtPoint,
    rectBottom: () => rectBottom,
    rectRight: () => rectRight,
    rectsOverlap: () => rectsOverlap,
    reduceBubbleHold: () => reduceBubbleHold,
    regionArea: () => regionArea,
    regionHoleRatio: () => regionHoleRatio,
    remainingLabel: () => remainingLabel,
    removeTodo: () => removeTodo,
    resetInText: () => resetInText,
    resolveFontPx: () => resolveFontPx,
    resolveLeafPath: () => resolveLeafPath,
    resolveRect: () => resolveRect,
    rollKind: () => rollKind,
    routePathOf: () => routePathOf,
    screenOfBox: () => screenOfBox,
    sendChat: () => sendChat,
    setSurface: () => setSurface,
    setVoiceBase: () => setVoiceBase,
    setVoiceConfig: () => setVoiceConfig,
    setVoiceNotifyEnabled: () => setVoiceNotifyEnabled,
    slingshotPower: () => slingshotPower,
    slingshotRefDist: () => slingshotRefDist,
    slingshotVelocity: () => slingshotVelocity,
    slotIncludes: () => slotIncludes,
    softClampSpeed: () => softClampSpeed,
    sortTodoItems: () => sortTodoItems,
    spanText: () => spanText,
    spawnScoreBurst: () => spawnScoreBurst,
    speakNotice: () => speakNotice,
    speakText: () => speakText,
    springStep: () => springStep,
    squashScale: () => squashScale,
    subscribeVoiceState: () => subscribeVoiceState,
    subscribeVoiceUtterance: () => subscribeVoiceUtterance,
    takeChanged: () => takeChanged,
    throwBounds: () => throwBounds,
    throwBoundsIn: () => throwBoundsIn,
    throwSpace: () => throwSpace,
    throwStep: () => throwStep,
    throwStepRegion: () => throwStepRegion,
    throwSubsteps: () => throwSubsteps,
    throwVelocity: () => throwVelocity,
    toBalanceState: () => toBalanceState,
    toWorkStatus: () => toWorkStatus,
    todoPanelTopMarginPx: () => todoPanelTopMarginPx,
    todoUrgency: () => todoUrgency,
    tooltipPlacement: () => tooltipPlacement,
    translateRects: () => translateRects,
    trimTrail: () => trimTrail,
    truncate: () => truncate,
    urgentWindow: () => urgentWindow,
    utteranceToHold: () => utteranceToHold,
    whisperBubbleView: () => whisperBubbleView,
    windowsHandler: () => windowsHandler
  });

  // vendor/dsh-pet/src/shared/constants.ts
  var CANVAS_H = 360;
  var FEET_Y = 330;
  var HIT_BOX = { x0: 200, y0: 50, x1: 440, y1: 335 };
  var DRAG_THRESHOLD = 5;
  var MIN_REACHABLE_PX = 24;
  var SLINGSHOT_DOUBLE_MS = 200;
  var PET_REF_WIDTH = 462;
  var ROUTE_SEGMENT = "/dsh-pet-7340";
  function mountPrefixOf(baseURI) {
    if (baseURI === void 0 || baseURI === "") return "";
    try {
      const url = new URL(baseURI);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      return url.pathname.replace(/\/+$/, "");
    } catch {
      return "";
    }
  }
  function routePathOf(baseURI) {
    return mountPrefixOf(baseURI) + ROUTE_SEGMENT;
  }
  var ROUTE_PATH = routePathOf(typeof document === "undefined" ? void 0 : document.baseURI);
  var PET_ALPHA_FIX_ENABLED = false;
  var ANIMATION_EXT = ".webm";

  // vendor/dsh-pet/src/shared/pickers.ts
  var pick = (pool, exclude) => {
    const entries = exclude ? pool.filter((n) => n !== exclude) : pool;
    const src = entries.length ? entries : pool;
    return src[Math.floor(Math.random() * src.length)];
  };
  var pickSleepSet = (sets) => sets.length > 0 ? sets[Math.floor(Math.random() * sets.length)] : null;
  var pickSlot = (slot, exclude) => {
    if (typeof slot === "string") return slot;
    const entries = exclude === void 0 ? slot : slot.filter((n) => n !== exclude);
    const src = entries.length ? entries : slot;
    return src[Math.floor(Math.random() * src.length)];
  };
  var slotIncludes = (slot, anim) => typeof slot === "string" ? slot === anim : slot.includes(anim);
  var poolIncludes = (pool, anim) => pool.some((slot) => slotIncludes(slot, anim));
  var isEventAnim = (events, anim) => events ? Object.values(events).some((pool) => poolIncludes(pool, anim)) : false;
  var nextWorkStatusAnim = (pool, current) => {
    const idx = pool.findIndex((slot2) => slotIncludes(slot2, current));
    if (idx === -1) return null;
    const slot = pool[idx];
    if (!Array.isArray(slot) || slot.length <= 1) return null;
    return pickSlot(slot, current);
  };
  var randomBetween = (min, max) => Math.floor(min + Math.random() * (max - min));
  var pickWeightedCategory = (categories, facing) => {
    const cats = categories.filter((c) => c.actions.length > 0);
    if (!cats.length) return null;
    const filtered = cats.filter((c) => !(c.noMirror && facing === "right"));
    const eligible = filtered.length ? filtered : cats;
    const totalW = eligible.reduce((s, c) => s + c.weight, 0) || 1;
    let t = Math.random() * totalW;
    for (const c of eligible) {
      t -= c.weight;
      if (t <= 0) return c;
    }
    return eligible[eligible.length - 1];
  };
  var rollKind = (roll, w, opts) => {
    const turn = opts?.fixed ? 0 : w.turn;
    const move = opts?.fixed ? 0 : w.move;
    const topEnd = (w.idle + turn + move) / 100;
    if (roll < w.idle / 100) return "idle";
    if (roll < (w.idle + turn) / 100) return "turn";
    if (roll < topEnd) return "move";
    return "action";
  };
  var pickCategoryAction = (categories, idlePool, facing, current) => {
    const cat = pickWeightedCategory(categories, facing);
    if (!cat) return { id: "FALLBACK", name: pick(idlePool, current) };
    return { id: cat.id, name: pick(cat.actions, current) };
  };

  // vendor/dsh-pet/src/shared/displays.ts
  var rectRight = (r) => r.x + r.width;
  var rectBottom = (r) => r.y + r.height;
  var boundingRect = (rects) => {
    if (rects.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const r of rects) {
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, rectRight(r));
      y1 = Math.max(y1, rectBottom(r));
    }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  };
  var pointInRect = (r, x, y) => x >= r.x && x < rectRight(r) && y >= r.y && y < rectBottom(r);
  var rectAtPoint = (rects, x, y) => {
    for (const r of rects) if (pointInRect(r, x, y)) return r;
    return null;
  };
  var indexAtPoint = (rects, x, y) => {
    for (let i = 0; i < rects.length; i++) if (pointInRect(rects[i], x, y)) return i;
    return -1;
  };
  var distToRectSq = (r, x, y) => {
    const dx = Math.max(r.x - x, 0, x - rectRight(r));
    const dy = Math.max(r.y - y, 0, y - rectBottom(r));
    return dx * dx + dy * dy;
  };
  var nearestIndex = (rects, x, y) => {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < rects.length; i++) {
      const d = distToRectSq(rects[i], x, y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };
  var resolveRect = (rects, x, y) => {
    const hit = rectAtPoint(rects, x, y);
    if (hit) return hit;
    const i = nearestIndex(rects, x, y);
    return i < 0 ? null : rects[i];
  };
  var clampPointInRect = (r, x, y) => ({
    x: Math.min(Math.max(x, r.x), rectRight(r) - 1),
    y: Math.min(Math.max(y, r.y), rectBottom(r) - 1)
  });
  var clampPointToRegion = (rects, x, y) => {
    if (rectAtPoint(rects, x, y)) return { x, y };
    const i = nearestIndex(rects, x, y);
    return i < 0 ? { x, y } : clampPointInRect(rects[i], x, y);
  };
  var rebaseCenter = (center, fromView, toView, areas) => clampPointToRegion(areas, center.x + fromView.x - toView.x, center.y + fromView.y - toView.y);
  var regionArea = (rects) => rects.reduce((s, r) => s + r.width * r.height, 0);
  var regionHoleRatio = (rects) => {
    const hull = boundingRect(rects);
    const hullArea = hull.width * hull.height;
    if (hullArea <= 0) return 0;
    return Math.max(0, 1 - regionArea(rects) / hullArea);
  };
  var translateRects = (rects, dx, dy) => rects.map((r) => ({ x: r.x + dx, y: r.y + dy, width: r.width, height: r.height }));

  // vendor/dsh-pet/src/shared/motion.ts
  var planMove = (o) => {
    const side = o.sideAllow ?? 0;
    const distance = randomBetween(o.minDist, o.maxDist);
    const target = o.cx + o.dir * distance;
    if (o.areas && o.areas.length > 0) {
      const bodyHalf = o.halfW - side;
      if (!rectAtPoint(o.areas, target - bodyHalf - o.margin, o.cy)) return null;
      if (!rectAtPoint(o.areas, target + bodyHalf + o.margin, o.cy)) return null;
    } else {
      const leftBound = o.margin + o.halfW - side;
      const rightBound = o.W - o.margin - o.halfW + side;
      if (target < leftBound || target > rightBound) return null;
    }
    return {
      startRatio: o.cx / o.W,
      startYRatio: o.cy / o.H,
      targetRatio: target / o.W,
      totalRatio: Math.abs(target - o.cx) / o.W
    };
  };
  var anchorPixel = (o) => {
    const height = o.size * 9 / 16;
    const a = o.area ?? { x: 0, y: 0, width: o.W, height: o.H };
    const left = a.x + o.marginX;
    const top = a.y + o.marginY;
    const right = a.x + a.width - o.size - o.marginX;
    const bottom = a.y + a.height - height - o.marginY;
    switch (o.corner) {
      case "top-left":
        return { x: left, y: top };
      case "top-right":
        return { x: right, y: top };
      case "bottom-left":
        return { x: left, y: bottom };
      case "bottom-right":
        return { x: right, y: bottom };
    }
  };
  var clampAxis = (want, min, max) => Math.min(Math.max(want, min), Math.max(min, max));
  var fitWindowInArea = (o) => {
    const wantX = o.bodyX - o.insetX;
    const wantY = o.bodyY - o.insetY;
    if (!o.area) return { x: wantX, y: wantY, offsetX: o.insetX, offsetY: o.insetY };
    const area = o.area;
    const reach = o.reach ?? { left: 0, right: 0, top: 0, bottom: 0 };
    const bodyX = clampAxis(o.bodyX, area.x - reach.left, rectRight(area) - o.bodyWidth + reach.right);
    const bodyY = clampAxis(o.bodyY, area.y - reach.top, rectBottom(area) - o.bodyHeight + reach.bottom);
    const x = clampAxis(bodyX - o.insetX, area.x, rectRight(area) - o.width);
    const y = clampAxis(bodyY - o.insetY, area.y, rectBottom(area) - o.height);
    return { x, y, offsetX: bodyX - x, offsetY: bodyY - y };
  };

  // vendor/dsh-pet/src/shared/balance/tone.ts
  var QUOTA_WARN_PERCENT = 70;
  var QUOTA_CRIT_PERCENT = 90;
  function quotaTone(percent) {
    if (percent >= QUOTA_CRIT_PERCENT) return "crit";
    if (percent >= QUOTA_WARN_PERCENT) return "warn";
    return "ok";
  }

  // vendor/dsh-pet/src/shared/balance/parse.ts
  var CUSTOM_TAGS = ["div", "span", "i", "b", "strong", "em", "img"];
  var CUSTOM_STYLE_KEYS = /* @__PURE__ */ new Set([
    "display",
    "flex",
    "flexDirection",
    "flexWrap",
    "alignItems",
    "justifyContent",
    "gap",
    "margin",
    "marginTop",
    "marginRight",
    "marginBottom",
    "marginLeft",
    "padding",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "width",
    "height",
    "minWidth",
    "maxWidth",
    "minHeight",
    "maxHeight",
    "color",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "lineHeight",
    "letterSpacing",
    "textAlign",
    "textDecoration",
    "whiteSpace",
    "verticalAlign",
    "fontVariantNumeric",
    "background",
    "backgroundColor",
    "border",
    "borderTop",
    "borderBottom",
    "borderLeft",
    "borderRight",
    "borderRadius",
    "overflow",
    "opacity"
  ]);
  var BANNED_STYLE_VALUE = /url\(|expression|javascript:|vbscript:|@import|\\|\/\*/i;
  var CUSTOM_LIMITS = {
    /** 深度上限，根为 0，超出整树作废 */
    maxDepth: 6,
    /** 全树节点数上限，超出整树作废 */
    maxNodes: 200,
    /** 单节点子节点数上限，超出整树作废 */
    maxChildren: 24,
    /** 单段文本上限，超出截断 */
    maxText: 120,
    /** 单条样式值上限，超出只丢该属性 */
    maxStyleValue: 64,
    /** img 地址上限，含 scheme */
    maxSrc: 512,
    /** 多页页数上限：页多了点不过来，也容易撑破气泡容量 */
    maxViews: 4
  };
  function parseCustomNode(raw, depth, budget) {
    if (!raw || typeof raw !== "object") return null;
    if (depth >= CUSTOM_LIMITS.maxDepth) return null;
    budget.nodes += 1;
    if (budget.nodes > CUSTOM_LIMITS.maxNodes) return null;
    const n = raw;
    const tag = typeof n.tag === "string" ? n.tag : "";
    if (!CUSTOM_TAGS.includes(tag)) return null;
    const node = { tag };
    if (typeof n.text === "string" && n.text.length > 0) node.text = n.text.slice(0, CUSTOM_LIMITS.maxText);
    if (tag === "img") {
      const src = typeof n.src === "string" ? n.src.trim() : "";
      if (!/^https?:\/\//i.test(src) || src.length > CUSTOM_LIMITS.maxSrc) return null;
      node.src = src;
    }
    if (n.style && typeof n.style === "object" && !Array.isArray(n.style)) {
      const style = {};
      for (const [k, v] of Object.entries(n.style)) {
        if (!CUSTOM_STYLE_KEYS.has(k)) continue;
        if (typeof v !== "string") continue;
        const value = v.trim();
        if (value === "" || value.length > CUSTOM_LIMITS.maxStyleValue) continue;
        if (BANNED_STYLE_VALUE.test(value)) continue;
        style[k] = value;
      }
      if (Object.keys(style).length > 0) node.style = style;
    }
    if (Array.isArray(n.children)) {
      if (n.children.length > CUSTOM_LIMITS.maxChildren) return null;
      const children = [];
      for (const child of n.children) {
        const parsed = parseCustomNode(child, depth + 1, budget);
        if (parsed === null) return null;
        children.push(parsed);
      }
      if (children.length > 0) node.children = children;
    }
    return node;
  }
  function optNum(value) {
    if (value === void 0 || value === null) return void 0;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function parseUsage(raw) {
    if (raw === void 0) return void 0;
    if (!raw || typeof raw !== "object") return null;
    const u = raw;
    const fields = [u.totalTokens, u.inputTokens, u.outputTokens, u.requests, u.spentUsd].map(optNum);
    if (fields.some((n) => typeof n !== "number")) return null;
    const [totalTokens, inputTokens, outputTokens, requests, spentUsd] = fields;
    return { totalTokens, inputTokens, outputTokens, requests, spentUsd };
  }
  function toBalanceState(raw) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw;
    const provider = String(r.provider ?? "unknown");
    if (r.ok !== true) {
      const reason = r.reason === "unsupported" || r.reason === "credential-missing" || r.reason === "fetch-error" ? r.reason : "fetch-error";
      return { provider, ok: false, reason, message: typeof r.message === "string" ? r.message : void 0 };
    }
    const d = r.data;
    if (!d || typeof d !== "object") return null;
    if (r.shape === "windows") {
      const monthly = optNum(d.monthly);
      const rolling = optNum(d.rolling);
      const weekly = optNum(d.weekly);
      const rollingCapUsd = optNum(d.rollingCapUsd);
      const weeklyCapUsd = optNum(d.weeklyCapUsd);
      const monthlyCapUsd = optNum(d.monthlyCapUsd);
      const usage = parseUsage(d.usage);
      if (monthly === void 0 || monthly === null) return null;
      if (rolling === null || weekly === null || rollingCapUsd === null || weeklyCapUsd === null || monthlyCapUsd === null || usage === null) {
        return null;
      }
      return {
        provider,
        shape: "windows",
        ok: true,
        rolling,
        weekly,
        monthly,
        rollingCapUsd,
        weeklyCapUsd,
        monthlyCapUsd,
        // 没有用量就不带这个键：页数由「键在不在」判定，写 undefined 会让消费方两种写法都判一次。
        ...usage ? { usage } : {},
        rollingLabel: typeof d.rollingLabel === "string" && d.rollingLabel.length > 0 ? d.rollingLabel : void 0,
        rollingResetsAt: typeof d.rollingResetsAt === "string" ? d.rollingResetsAt : void 0,
        weeklyResetsAt: typeof d.weeklyResetsAt === "string" ? d.weeklyResetsAt : void 0,
        monthlyResetsAt: typeof d.monthlyResetsAt === "string" ? d.monthlyResetsAt : void 0
      };
    }
    if (r.shape === "money") {
      const raw2 = Array.isArray(d.wallets) ? d.wallets : [];
      const wallets = [];
      for (const item of raw2) {
        if (!item || typeof item !== "object") continue;
        const w = item;
        if (typeof w.currency !== "string" || w.currency.length === 0) continue;
        if (typeof w.total !== "string" || w.total.length === 0) continue;
        wallets.push({
          currency: w.currency,
          total: w.total,
          granted: typeof w.granted === "string" && w.granted.length > 0 ? w.granted : "0.00",
          toppedUp: typeof w.toppedUp === "string" && w.toppedUp.length > 0 ? w.toppedUp : "0.00",
          fullBalance: typeof w.fullBalance === "string" && w.fullBalance.length > 0 ? w.fullBalance : void 0
        });
      }
      if (wallets.length === 0) return null;
      return {
        provider,
        shape: "money",
        ok: true,
        wallets,
        tier: d.tier === "peak" || d.tier === "idle" ? d.tier : void 0
      };
    }
    if (r.shape === "points") {
      if (typeof d.unit !== "string" || d.unit.length === 0) return null;
      if (typeof d.total !== "string" || d.total.length === 0) return null;
      return {
        provider,
        shape: "points",
        ok: true,
        points: {
          unit: d.unit,
          total: d.total,
          full: typeof d.full === "string" && d.full.length > 0 ? d.full : void 0
        }
      };
    }
    if (r.shape === "custom") {
      let views = [];
      if (Array.isArray(d.views) && d.views.length > 0) {
        if (d.views.length > CUSTOM_LIMITS.maxViews) return null;
        for (const raw2 of d.views) {
          const page = parseCustomNode(raw2, 0, { nodes: 0 });
          if (!page) return null;
          views.push(page);
        }
      } else {
        const rows = parseCustomNode(d.rows, 0, { nodes: 0 });
        if (!rows) return null;
        views = [rows];
        if (d.detailRows !== void 0) {
          const detail = parseCustomNode(d.detailRows, 0, { nodes: 0 });
          if (!detail) return null;
          views.push(detail);
        }
      }
      const pct = typeof d.percent === "number" && Number.isFinite(d.percent) ? Math.max(0, Math.min(100, d.percent)) : void 0;
      return { provider, shape: "custom", ok: true, custom: { views, percent: pct } };
    }
    return null;
  }

  // vendor/dsh-pet/src/shared/balance/handlers/custom.ts
  var customHandler = {
    /** 百分比由第三方直接给（他才知道自己那套额度的分母）；没给则不播档位动画 */
    percent: (v) => v.custom?.percent,
    /** 行数据是内置形态的展示语言，custom 不参与，返回空数组兜底而不是错乱的行 */
    rows: () => [],
    detail: () => [],
    views: (v) => v.custom?.views
  };

  // vendor/dsh-pet/src/shared/balance/handlers/money.ts
  function moneyPercent(v) {
    let remaining = 0;
    let based = 0;
    for (const w of v.wallets ?? []) {
      const total = Number(w.total);
      const full = Number(w.fullBalance);
      if (!Number.isFinite(total) || !Number.isFinite(full) || full <= 0) continue;
      remaining += total / full;
      based++;
    }
    if (based === 0) return void 0;
    return Math.max(0, Math.min(100, 100 - remaining * 100));
  }
  function moneyRows(v) {
    const visible = (v.wallets ?? []).filter((w) => Number(w.total) !== 0).sort((a, b) => (a.currency === "CNY" ? 0 : 1) - (b.currency === "CNY" ? 0 : 1));
    const amount = visible.length > 0 ? visible.map((w) => (w.currency === "USD" ? "$" : "\xA5") + w.total).join("/") : "\xA50.00";
    if (!v.tier) return [{ role: "label", text: "\u4F59\u989D " + amount }];
    return [
      { role: "label", text: "\u4F59\u989D\uFF08" },
      { role: "tier", tier: v.tier, text: v.tier === "peak" ? "\u5CF0" : "\u8C37" },
      { role: "label", text: "\uFF09" + amount }
    ];
  }
  var moneyHandler = {
    percent: moneyPercent,
    rows: moneyRows
  };

  // vendor/dsh-pet/src/shared/balance/handlers/points.ts
  function pointsPercent(v) {
    const total = Number(v.points?.total);
    const full = Number(v.points?.full);
    if (!Number.isFinite(total) || !Number.isFinite(full) || full <= 0) return void 0;
    return Math.max(0, Math.min(100, 100 - total / full * 100));
  }
  function pointsRows(v) {
    const p = v.points;
    if (!p) return [{ role: "label", text: "\u79EF\u5206\u6570\u636E\u4E0D\u53EF\u7528" }];
    return [{ role: "label", text: "\u4F59\u989D " + p.total + " " + p.unit }];
  }
  var pointsHandler = {
    percent: pointsPercent,
    rows: pointsRows
  };

  // vendor/dsh-pet/src/shared/balance/handlers/windows.ts
  var WINDOW_LABELS = {
    weekly: "\u5468",
    monthly: "\u6708"
  };
  var DEFAULT_ROLLING_LABEL = "5h";
  function windowLabel(v, w) {
    if (w === "rolling") return v.rollingLabel ?? DEFAULT_ROLLING_LABEL;
    return WINDOW_LABELS[w];
  }
  function windowQuotas(v) {
    return { rolling: v.rollingCapUsd, weekly: v.weeklyCapUsd, monthly: v.monthlyCapUsd };
  }
  function urgentWindow(v) {
    if (v.shape !== "windows") return void 0;
    const quotas = windowQuotas(v);
    const resets = {
      rolling: v.rollingResetsAt,
      weekly: v.weeklyResetsAt,
      monthly: v.monthlyResetsAt
    };
    const present = ["rolling", "weekly", "monthly"].filter((w) => v[w] !== void 0);
    if (present.length === 0) return void 0;
    const allQuotas = present.every((w) => {
      const quota = quotas[w];
      return quota !== void 0 && quota > 0;
    });
    let best;
    for (const w of present) {
      const percent = v[w] ?? 0;
      const quota = quotas[w];
      const cand = {
        label: windowLabel(v, w),
        percent,
        quotaUsd: quota,
        remainingUsd: allQuotas && quota !== void 0 ? quota * (100 - percent) / 100 : void 0,
        resetsAt: resets[w]
      };
      if (best === void 0) {
        best = cand;
        continue;
      }
      const moreUrgent = allQuotas ? (cand.remainingUsd ?? 0) < (best.remainingUsd ?? 0) : cand.percent > best.percent;
      if (moreUrgent) best = cand;
    }
    return best;
  }
  function resetInText(iso) {
    if (!iso) return "";
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return "";
    const delta = t - Date.now();
    if (delta <= 0) return "\u5DF2\u91CD\u7F6E";
    const hoursF = delta / 36e5;
    if (hoursF >= 96) return (Math.round(hoursF / 24 * 10) / 10).toFixed(1) + " \u5929";
    return Math.max(0.1, Math.round(hoursF * 10) / 10).toFixed(1) + " \u5C0F\u65F6";
  }
  function windowsPercent(v) {
    return Math.max(v.rolling ?? 0, v.weekly ?? 0, v.monthly ?? 0);
  }
  function resetPhrase(reset) {
    if (reset === "") return "\u91CD\u7F6E\u65F6\u95F4\u672A\u77E5";
    return reset === "\u5DF2\u91CD\u7F6E" ? reset : reset + "\u91CD\u7F6E";
  }
  function windowsRows(v) {
    const w = urgentWindow(v);
    if (!w) return [{ role: "label", text: "\u989D\u5EA6\u6570\u636E\u4E0D\u53EF\u7528" }];
    const reset = resetInText(w.resetsAt);
    return [
      { role: "label", text: w.label + "\u989D\u5EA6\u5DF2\u7528 " + Math.round(w.percent) + "%" },
      { role: "sub", text: resetPhrase(reset) }
    ];
  }
  function windowsDetail(v) {
    const resets = {
      rolling: v.rollingResetsAt,
      weekly: v.weeklyResetsAt,
      monthly: v.monthlyResetsAt
    };
    const rows = [];
    for (const w of ["rolling", "weekly", "monthly"]) {
      const percent = v[w];
      if (percent === void 0) continue;
      const reset = resetInText(resets[w]);
      const usedText = Math.round(percent) + "%";
      const resetText = resetPhrase(reset);
      rows.push({
        role: "quota",
        text: windowLabel(v, w) + " " + usedText + " " + resetText,
        label: windowLabel(v, w),
        percent,
        tone: quotaTone(percent),
        usedText,
        resetText
      });
    }
    return rows.length > 0 ? rows : windowsRows(v);
  }
  function compactCount(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(Math.round(n));
  }
  function windowsUsage(v) {
    const u = v.usage;
    if (!u) return void 0;
    const total = compactCount(u.totalTokens);
    const input = compactCount(u.inputTokens) + " \u5165";
    const output = compactCount(u.outputTokens) + " \u51FA";
    const period = "\u672C\u671F " + u.requests + " \u6B21";
    const spend = "$" + u.spentUsd.toFixed(2);
    const sum = u.inputTokens + u.outputTokens;
    const inputPercent = sum > 0 ? u.inputTokens / sum * 100 : void 0;
    return [
      {
        role: "usage",
        text: "Token " + total + " \xB7 " + input + " / " + output + " \xB7 " + period + " \xB7 " + spend,
        title: "Token",
        total,
        input,
        output,
        period,
        spend,
        inputPercent
      }
    ];
  }
  var windowsHandler = {
    percent: windowsPercent,
    rows: windowsRows,
    detail: windowsDetail,
    usage: windowsUsage
  };

  // vendor/dsh-pet/src/shared/balance/handlers/index.ts
  var HANDLERS = {
    windows: windowsHandler,
    money: moneyHandler,
    points: pointsHandler,
    custom: customHandler
  };

  // vendor/dsh-pet/src/shared/balance/percent.ts
  function balancePercent(v) {
    return HANDLERS[v.shape].percent(v);
  }
  function balanceEventIndex(p) {
    if (p === 100) return 5;
    const i = Math.floor(p / 20);
    return i < 5 ? i : 4;
  }

  // vendor/dsh-pet/src/shared/balance/view.ts
  function unavailableRows(state) {
    const rows = state.reason === "unsupported" ? [
      { role: "error", text: "\u5F53\u524D\u670D\u52A1\u5546\u6682\u4E0D\u652F\u6301\u4F59\u989D\u67E5\u8BE2" },
      { role: "sub", text: "\u5F53\u524D\u670D\u52A1\u5546\uFF1A" + state.provider }
    ] : state.reason === "credential-missing" ? [
      // host 的 message 已自带「缺少凭证 X」前缀，这里原样展示，不再加前缀。
      { role: "error", text: "\u7F3A\u5C11\u4F59\u989D\u67E5\u8BE2\u51ED\u8BC1" },
      { role: "sub", text: state.message ?? "" }
    ] : [
      { role: "error", text: "\u4F59\u989D\u67E5\u8BE2\u5931\u8D25" },
      { role: "sub", text: state.message ?? "" }
    ];
    return rows.filter((r) => r.role !== "quota" && r.text !== "");
  }
  function balanceBubbleView(state) {
    if (!state.ok) return unavailableRows(state);
    return HANDLERS[state.shape].rows(state);
  }
  function balanceDetailView(state) {
    if (!state.ok) return unavailableRows(state);
    const handler = HANDLERS[state.shape];
    return handler.detail ? handler.detail(state) : handler.rows(state);
  }
  function balancePageCount(state) {
    if (!state.ok) return 1;
    if (state.shape === "custom") return Math.max(1, customViews(state)?.length ?? 1);
    if (state.shape !== "windows") return 1;
    return state.usage ? 3 : 2;
  }
  function balancePageView(state, page) {
    if (!state.ok) return unavailableRows(state);
    const handler = HANDLERS[state.shape];
    if (state.shape !== "windows" || page <= 0) return handler.rows(state);
    if (page === 1 || !state.usage) return balanceDetailView(state);
    return handler.usage?.(state) ?? balanceDetailView(state);
  }
  function customViews(state) {
    if (!state.ok || state.shape !== "custom") return void 0;
    const views = HANDLERS[state.shape].views?.(state);
    return views && views.length > 0 ? views : void 0;
  }
  function customClickable(state) {
    return (customViews(state)?.length ?? 0) > 1;
  }

  // vendor/dsh-pet/src/shared/balance/notice.ts
  function decideBalanceNotice(state, lastKey, explicit) {
    if (state.ok) return { show: false, key: null };
    const key = state.reason + ":" + state.provider;
    return { show: explicit || key !== lastKey, key };
  }

  // vendor/dsh-pet/src/shared/whisper.ts
  function whisperBubbleView(state) {
    if (state.ok) return [{ role: "label", text: state.text }];
    const msg = state.reason === "provider-missing" ? "\u5F53\u524D\u5BF9\u8BDD\u672A\u914D\u7F6E\u6A21\u578B\uFF0C\u788E\u788E\u5FF5\u4E0D\u53EF\u7528" : "\u788E\u788E\u5FF5\u751F\u6210\u5931\u8D25" + (state.message ? "\uFF1A" + state.message : "");
    return [{ role: "label", text: msg }];
  }
  function memeImageUrl(name, base = ROUTE_PATH, assetRoot = "") {
    const root = String(assetRoot ?? "").trim();
    const prefix = root ? "/pic/memes/" + encodeURIComponent(root) : "/pic/memes";
    return base + prefix + "/" + encodeURIComponent(name) + ".png";
  }
  var MEME_IMG_CLASS = "pet-bub-img";
  var MEME_BUBBLE_CLASS = "has-img";
  var MEME_BUBBLE_CSS = [
    ".pet-bub-img{--m:var(--f,calc(var(--dsh-pet-size,var(--pet-size,462px))*0.0455));display:block;width:calc(var(--m)*7.4725);max-width:100%;height:auto;border-radius:calc(var(--m)*0.5714);margin:0 auto calc(var(--m)*0.3736);object-fit:cover;pointer-events:none;user-select:none}",
    ".pet-bubble.has-img,.dsh-pet-bubble.has-img{min-width:0}",
    // 语音状态角标：两端共用；绝对定位在气泡右下角，不参与文字排版、不撑高气泡。
    ".dsh-pet-voice-badge{position:absolute;right:calc(var(--f,21px)*0.25);bottom:calc(var(--f,21px)*0.15);width:calc(var(--f,21px)*0.66);height:calc(var(--f,21px)*0.66);display:flex;align-items:center;justify-content:center;font-size:calc(var(--f,21px)*0.5);line-height:1;opacity:.65;pointer-events:none}",
    // 加载态：只有上半圈有颜色的细环，靠旋转表达「在转」。
    '.dsh-pet-voice-badge.is-loading::before{content:"";width:calc(var(--f,21px)*0.5);height:calc(var(--f,21px)*0.5);border:1.5px solid rgba(43,43,43,.22);border-top-color:rgba(43,43,43,.7);border-radius:50%;animation:dsh-pet-voice-spin .8s linear infinite}',
    "@keyframes dsh-pet-voice-spin{to{transform:rotate(360deg)}}",
    // 失败态：静音喇叭，压一点透明度——读得出「这句没念出来」，但不抢文字。
    ".dsh-pet-voice-badge.is-failed{opacity:.5}"
  ].join("");
  var memeCssInjected = false;
  function injectMemeBubbleCss() {
    if (memeCssInjected || typeof document === "undefined") return;
    memeCssInjected = true;
    if (document.querySelector('style[data-plugin-css="dsh-pet/meme-bubble"]') !== null) return;
    const tag = document.createElement("style");
    tag.dataset.plugin = "dsh-pet";
    tag.dataset.pluginCss = "dsh-pet/meme-bubble";
    tag.textContent = MEME_BUBBLE_CSS;
    document.head.appendChild(tag);
  }
  function createMemeImage(name, base = ROUTE_PATH, assetRoot = "") {
    const key = String(name ?? "").trim();
    if (!key) return null;
    injectMemeBubbleCss();
    const img = document.createElement("img");
    img.className = MEME_IMG_CLASS;
    img.src = memeImageUrl(key, base, assetRoot);
    img.alt = key;
    return img;
  }
  function createMemeImageFromUrl(url) {
    const href = String(url ?? "").trim();
    if (!href) return null;
    injectMemeBubbleCss();
    const img = document.createElement("img");
    img.className = MEME_IMG_CLASS;
    img.src = href;
    img.alt = "";
    return img;
  }

  // vendor/dsh-pet/src/shared/config.ts
  var PET_DISPLAYS = ["web", "desktop", "both", "none"];
  var isWebVisible = (display) => display === "web" || display === "both";
  var isDesktopVisible = (display) => display === "desktop" || display === "both";
  function flattenConfigPets(merged) {
    const out = [];
    for (const [entry, conf] of Object.entries(merged)) {
      const list = Array.isArray(conf?.pets) ? conf.pets : [];
      for (const p of list) {
        out.push({
          ...p,
          animations: conf.animations,
          animationWeights: conf.animationWeights,
          eventsRefreshSec: conf.eventsRefreshSec,
          physics: conf.physics,
          font: conf.font,
          confineToScreen: conf.confineToScreen,
          workStatusTexts: conf.workStatusTexts,
          // 睡觉文案：渲染端要能「睡着时点对话/碎碎念就弹拒绝台词」，所以必须在拍平时带出来
          // （与 workStatusTexts 同一类条目级字段：多实例共享所属条目那一份）。
          sleepStartTexts: conf.sleepStartTexts,
          sleepEndTexts: conf.sleepEndTexts,
          sleepRefuseTexts: conf.sleepRefuseTexts,
          whisperModel: conf.whisperModel,
          chatModel: conf.chatModel,
          // 表情包三件套：右键「配图」菜单要按配置里的清单与顺序分组，客户端不读磁盘，
          // 所以只能在拍平时一并带出；文件是否存在由宿主在生成时校验（见 host/memes 的池判定）。
          memes: conf.memes,
          chatImageEnabled: conf.chatImageEnabled,
          chatAnimationEnabled: conf.chatAnimationEnabled,
          chatImageLimit: conf.chatImageLimit,
          assetRoot: entry,
          extra: entry !== "main"
        });
      }
    }
    return out;
  }

  // vendor/dsh-pet/src/shared/fonts.ts
  var FONT_PRESETS = [
    {
      id: "candy",
      stack: '"ShangshouSoftCandy","Yuanti SC","YouYuan","\u5E7C\u5706","Comic Sans MS","PingFang SC","Microsoft YaHei",sans-serif'
    },
    { id: "yahei", stack: '"Microsoft YaHei","PingFang SC",sans-serif' },
    { id: "youyuan", stack: '"YouYuan","Yuanti SC",sans-serif' },
    { id: "kaiti", stack: '"KaiTi","STKaiti",serif' },
    { id: "simsun", stack: '"SimSun","Songti SC",serif' },
    { id: "comic", stack: '"Comic Sans MS","Comic Sans",cursive' },
    { id: "system", stack: "system-ui,sans-serif" }
  ];
  var FONT_SIZE_MIN = 4;
  var FONT_SIZE_MAX = 200;
  var DEFAULT_FONT = {
    family: "candy",
    size: 21,
    followPet: true
  };
  function fontStackOf(id) {
    return (FONT_PRESETS.find((p) => p.id === id) ?? FONT_PRESETS[0]).stack;
  }
  var FONT_REF_SIZE = 462;
  var BUBBLE_FONT_BASE_PX = 0.0455 * FONT_REF_SIZE;
  var TIP_FONT_BASE_PX = 0.026 * FONT_REF_SIZE;
  function resolveFontPx(font, size) {
    const own = Number(font?.size);
    const ratio = Number.isFinite(own) && own > 0 ? own / DEFAULT_FONT.size : 1;
    const w = Number(size);
    const follow = font?.followPet !== false;
    const scale = follow && Number.isFinite(w) && w > 0 ? w / FONT_REF_SIZE : 1;
    return {
      bubble: BUBBLE_FONT_BASE_PX * ratio * scale,
      tip: TIP_FONT_BASE_PX * ratio * scale
    };
  }
  var BUBBLE_OVERLAP_RATIO = 0.108;
  var BUBBLE_METRICS = {
    lineHeight: 1.6,
    padY: 0.4835,
    subScale: 0.7692,
    imgWidth: 7.4725,
    imgMargin: 0.3736,
    /** 配图长宽比上限（内置 assets/memes 全为 128 宽、高不超过 128） */
    imgMaxRatio: 1
  };
  function bubbleMaxHeightPx(font, size) {
    const f = resolveFontPx(font, size).bubble;
    const m = BUBBLE_METRICS;
    return m.padY * 2 * f + m.lineHeight * f + m.lineHeight * m.subScale * f + m.imgWidth * m.imgMaxRatio * f + m.imgMargin * f;
  }
  function bubbleTopMarginPx(font, size) {
    const overlap = (Number(size) || 0) * BUBBLE_OVERLAP_RATIO;
    return Math.max(0, Math.ceil(bubbleMaxHeightPx(font, size) - overlap));
  }

  // vendor/dsh-pet/src/shared/notify.ts
  var NOTIFY_ICONS = {
    done: "notify-done",
    error: "notify-error",
    truncated: "notify-truncated",
    approval: "notify-approval",
    question: "notify-question",
    test: "notify-test"
  };
  var MAX_BODY = 80;
  var MAX_SESSION_NAME = 30;
  function truncate(text) {
    return text.length > MAX_BODY ? text.slice(0, MAX_BODY) + "\u2026" : text;
  }
  function sessionNameOf(sessionTitle) {
    const name = sessionTitle?.trim();
    if (!name) return void 0;
    return name.length > MAX_SESSION_NAME ? name.slice(0, MAX_SESSION_NAME) + "\u2026" : name;
  }
  function composeTitle(sessionTitle, label) {
    const name = sessionNameOf(sessionTitle);
    return name ? name + " \xB7 " + label : label;
  }
  function frameToToast(frame, sessionTitle) {
    switch (frame.type) {
      case "session/event": {
        const ev = frame.event ?? {};
        if (ev.type !== "turn/end") return null;
        const kind = ev.data?.reason?.kind;
        if (kind === "completed") {
          const text = typeof ev.data?.text === "string" ? ev.data.text.trim() : "";
          return {
            title: sessionNameOf(sessionTitle) ?? "\u5BF9\u8BDD\u5B8C\u6210",
            body: text ? truncate(text) : "",
            icon: NOTIFY_ICONS.done
          };
        }
        if (kind === "error")
          return {
            title: composeTitle(sessionTitle, "\u751F\u6210\u5931\u8D25"),
            body: ev.data?.reason?.error?.message ?? "",
            icon: NOTIFY_ICONS.error
          };
        if (kind === "max-tokens")
          return {
            title: composeTitle(sessionTitle, "\u8F93\u51FA\u88AB\u622A\u65AD"),
            body: "\u5DF2\u8FBE\u5230\u8F93\u51FA token \u4E0A\u9650",
            icon: NOTIFY_ICONS.truncated
          };
        return null;
      }
      case "approval/requested": {
        const toolName = typeof frame.toolName === "string" ? frame.toolName : "";
        const reason = typeof frame.reason === "string" && frame.reason ? frame.reason : "";
        return {
          title: composeTitle(sessionTitle, "\u6B63\u5728\u7533\u8BF7\u6743\u9650"),
          body: (toolName ? "\u5DE5\u5177\u300C" + toolName + "\u300D" : "") + (reason ? "\uFF1A" + reason : ""),
          icon: NOTIFY_ICONS.approval
        };
      }
      case "question/requested": {
        const q = Array.isArray(frame.questions) && frame.questions[0]?.question || "";
        return { title: composeTitle(sessionTitle, "\u6A21\u578B\u5728\u7B49\u4F60\u56DE\u7B54"), body: q, icon: NOTIFY_ICONS.question };
      }
      case "host/agent-error": {
        return {
          title: "\u751F\u6210\u5931\u8D25",
          body: typeof frame.message === "string" ? frame.message : "",
          icon: NOTIFY_ICONS.error
        };
      }
      default:
        return null;
    }
  }

  // vendor/dsh-pet/src/shared/hotkey.ts
  function isTypingTarget(target) {
    const el = target;
    if (!el || typeof el.tagName !== "string") return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    return el.isContentEditable === true;
  }
  function isBareKey(e, key) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (String(e.key).toLowerCase() !== key) return false;
    return !isTypingTarget(e.target);
  }

  // vendor/dsh-pet/src/shared/display-hotkey.ts
  var DISPLAY_ORDER = ["web", "desktop", "both", "none"];
  var DISPLAY_HOTKEY_HINTS = DISPLAY_ORDER.map((_, index) => String(index + 1) + " \u952E");
  function displayOfHotkey(e) {
    for (let index = 0; index < DISPLAY_ORDER.length; index += 1) {
      if (isBareKey(e, String(index + 1))) return DISPLAY_ORDER[index];
    }
    return void 0;
  }

  // vendor/dsh-pet/src/shared/menu/tree.ts
  var SLEEP_ALLOWED_ACTIONS = ["sleep", "wake", "home", "set-display", "set-outfit", "reload", "third-party"];
  var isSleepAllowedAction = (action) => action !== void 0 && SLEEP_ALLOWED_ACTIONS.includes(action);
  var DISPLAY_LABELS = {
    web: "\u4EC5\u7F51\u9875",
    desktop: "\u4EC5\u684C\u9762",
    both: "\u4E24\u8005",
    none: "\u90FD\u4E0D"
  };
  var displayMenuBranch = () => ({
    label: "\u663E\u793A\u4F4D\u7F6E",
    children: DISPLAY_ORDER.map((display, index) => ({
      label: DISPLAY_LABELS[display],
      action: "set-display",
      display,
      hint: DISPLAY_HOTKEY_HINTS[index]
    }))
  });
  var MORE_MENU_LABEL = "\u66F4\u591A";
  function readMenuItems(data, surface2) {
    if (!data || typeof data !== "object") return [];
    const items = data.items;
    if (!Array.isArray(items)) return [];
    const out = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const rawTarget = rec.target;
      const target = rawTarget === "web" || rawTarget === "desktop" || rawTarget === "both" ? rawTarget : "both";
      if (target !== "both" && target !== surface2) continue;
      const owner = rec.owner;
      const label = rec.label;
      if (typeof owner === "string" && owner !== "" && typeof label === "string" && label !== "") {
        out.push({ owner, label });
      }
    }
    return out;
  }
  function buildMoreBranch(items) {
    const labelCount = /* @__PURE__ */ new Map();
    for (const item of items) labelCount.set(item.label, (labelCount.get(item.label) ?? 0) + 1);
    const children = [];
    const branches = /* @__PURE__ */ new Map();
    for (const item of items) {
      if ((labelCount.get(item.label) ?? 0) === 1) {
        children.push({ label: item.label, action: "third-party", owner: item.owner });
        continue;
      }
      let branch = branches.get(item.owner);
      if (branch === void 0) {
        branch = { label: item.owner, children: [] };
        branches.set(item.owner, branch);
        children.push(branch);
      }
      branch.children.push({ label: item.label, action: "third-party", owner: item.owner });
    }
    return children.length > 0 ? { label: MORE_MENU_LABEL, children } : null;
  }
  var EVENT_LABELS = {
    balance: "\u4F59\u989D\u6863\u4F4D",
    whisper: "\u788E\u788E\u5FF5",
    workStatus: "\u5DE5\u4F5C\u72B6\u6001"
  };
  var leaf = (anim) => ({ label: anim, anim });
  function buildMenuTree(animations) {
    const groups = [];
    const pools = [
      ["\u5F85\u673A", animations.idle],
      ["\u8F6C\u5411", animations.turn],
      ["\u62D6\u62FD", animations.drag],
      ["\u70B9\u51FB\u56DE\u5E94", animations.clicks],
      ["\u79FB\u52A8", animations.moves.actions.map((m) => m.name)]
    ];
    for (const [label, pool] of pools) {
      if (pool.length) groups.push({ label, children: pool.map(leaf) });
    }
    const cats = (animations.categories ?? []).filter((c) => c.actions.length > 0);
    for (const c of cats) {
      groups.push({ label: c.id, children: c.actions.map(leaf) });
    }
    const events = animations.events ?? {};
    for (const key of Object.keys(events)) {
      const pool = events[key] ?? [];
      const names = [];
      for (const slot of pool) {
        if (typeof slot === "string") names.push(slot);
        else names.push(...slot);
      }
      if (names.length) groups.push({ label: EVENT_LABELS[key] ?? key, children: names.map(leaf) });
    }
    if (!groups.length) return [];
    return [{ label: "\u52A8\u4F5C", children: groups }];
  }
  function isNoMirrorAnimation(categories, anim) {
    return (categories ?? []).some((c) => c.noMirror === true && c.actions.includes(anim));
  }

  // vendor/dsh-pet/src/shared/menu/memes.ts
  function usableNames(memes) {
    if (!memes || typeof memes !== "object" || Array.isArray(memes)) return [];
    const out = [];
    for (const [name, desc] of Object.entries(memes)) {
      if (!name.trim()) continue;
      if (typeof desc !== "string" || desc.trim() === "") continue;
      out.push(name);
    }
    return out;
  }
  function groupMemes(source) {
    const names = usableNames(source.memes);
    const limit = Math.floor(Number(source.chatImageLimit));
    const unlimited = !Number.isFinite(limit) || limit <= 0;
    const take = source.chatImageEnabled !== true ? 0 : unlimited ? names.length : Math.min(limit, names.length);
    return { chat: names.slice(0, take), other: names.slice(take) };
  }
  function memeLeaf(name, thumbOf) {
    const leaf2 = { label: name, action: "whisper", image: name };
    if (thumbOf) leaf2.thumb = thumbOf(name);
    return leaf2;
  }
  function memeThumbUrl(baseUrl, assetRoot, name) {
    const root = assetRoot && assetRoot.trim() !== "" ? assetRoot : "main";
    return baseUrl + "/pic/memes/" + encodeURIComponent(root) + "/" + encodeURIComponent(name) + ".png";
  }
  function buildMemeBranch(source, thumbOf) {
    const { chat, other } = groupMemes(source);
    const leaf2 = (name) => memeLeaf(name, thumbOf);
    const groups = [];
    if (chat.length > 0) groups.push({ label: "\u7EB3\u5165\u5BF9\u8BDD\u7684\u914D\u56FE", children: chat.map(leaf2) });
    if (other.length > 0) groups.push({ label: "\u5176\u4ED6", children: other.map(leaf2) });
    if (groups.length === 0) return null;
    return { label: "\u914D\u56FE", children: groups };
  }

  // vendor/dsh-pet/src/shared/menu/css.ts
  var MENU_CSS = [
    // 浮层固定浅色：对比度与两端口径一致，优先于跟随宿主主题。
    ".dsh-pet-menu{position:fixed;left:0;top:0;z-index:2147483000;color:#2b2b2b;font-size:13px;line-height:1.5;",
    "font-family:'Microsoft YaHei UI','Segoe UI','PingFang SC',sans-serif;user-select:none;pointer-events:auto}",
    ".dsh-pet-menu,.dsh-pet-menu *{box-sizing:border-box}",
    ".dsh-pet-menu-column{position:absolute;min-width:150px;max-width:300px;padding:4px;",
    "background:rgba(255,255,255,.98);border:1px solid rgba(0,0,0,.12);border-radius:8px;",
    "box-shadow:0 8px 28px rgba(0,0,0,.2);max-height:min(62vh,460px);overflow-y:auto;",
    // 自定义滚动条：Chromium 系走 ::-webkit-scrollbar，Firefox 走 scrollbar-width/scrollbar-color；
    // thumb 用 border + background-clip 内缩留白，与圆角白底协调。
    "scrollbar-width:thin;scrollbar-color:rgba(0,0,0,.22) transparent}",
    ".dsh-pet-menu-column::-webkit-scrollbar{width:8px;height:8px}",
    ".dsh-pet-menu-column::-webkit-scrollbar-track{background:transparent}",
    ".dsh-pet-menu-column::-webkit-scrollbar-thumb{background:rgba(0,0,0,.16);border-radius:4px;",
    "border:2px solid transparent;background-clip:content-box}",
    ".dsh-pet-menu-column::-webkit-scrollbar-thumb:hover{background:rgba(43,99,255,.4);",
    "border:2px solid transparent;background-clip:content-box}",
    ".dsh-pet-menu-column::-webkit-scrollbar-corner{background:transparent}",
    ".dsh-pet-menu-item{position:relative;display:flex;align-items:center;justify-content:space-between;",
    "gap:14px;padding:5px 12px;border-radius:6px;white-space:nowrap;cursor:default}",
    ".dsh-pet-menu-item:hover{background:rgba(43,99,255,.14)}",
    // 文字占满剩余宽度：菜单项是 space-between 的 flex 行，label 吃掉弹性空间后，箭头与 hint 才会贴右。
    // 按类名选而不是 `>span:first-child`——带缩略图的项里第一个子节点是 img。
    ".dsh-pet-menu-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}",
    // 配图缩略图：裁成方形小图，不参与拉伸；行高由它撑到 28+padding。
    ".dsh-pet-menu-thumb{width:28px;height:28px;border-radius:4px;object-fit:cover;flex:none;",
    "background:rgba(0,0,0,.06)}",
    // 带图的项：图与文字之间收窄（默认 14px 是给「文字 ↔ 箭头」的间距）
    ".dsh-pet-menu-item-pic{gap:8px}",
    // 右侧快捷键提示（菜单项 hint）：与 label 同一 flex 行，space-between 自动贴右
    ".dsh-pet-menu-hint{color:#9aa0a6;font-size:12px;flex:none;white-space:nowrap}",
    ".dsh-pet-menu-arrow{color:#9aa0a6;font-size:12px;flex:none}"
  ].join("");

  // vendor/dsh-pet/src/shared/menu/position.ts
  var PANEL_GAP = 4;
  function pickPanelPosition(input) {
    const { panel, item, parent, others, clamp } = input;
    const minLeft = clamp.x + PANEL_GAP;
    const minTop = clamp.y + PANEL_GAP;
    const maxLeft = clamp.x + clamp.w - PANEL_GAP - panel.w;
    const maxTop = clamp.y + clamp.h - PANEL_GAP - panel.h;
    const clampX = (v) => Math.max(minLeft, Math.min(v, Math.max(minLeft, maxLeft)));
    const clampY = (v) => Math.max(minTop, Math.min(v, Math.max(minTop, maxTop)));
    const hitsOther = (left, top) => others.some((b) => left < b.right && left + panel.w > b.left && top < b.bottom && top + panel.h > b.top);
    const fitsClamp = (left, top) => left >= minLeft - 0.5 && left <= maxLeft + 0.5 && top >= minTop - 0.5 && top <= maxTop + 0.5;
    const topAtItem = clampY(item.top);
    const topAtParent = clampY(parent.top);
    const cands = [
      { left: parent.right + PANEL_GAP, top: topAtItem },
      { left: parent.left - PANEL_GAP - panel.w, top: topAtItem },
      { left: parent.right + PANEL_GAP, top: topAtParent },
      { left: parent.left - PANEL_GAP - panel.w, top: topAtParent }
    ];
    const ideal = cands.find((cd) => fitsClamp(cd.left, cd.top) && !hitsOther(cd.left, cd.top));
    if (ideal) return ideal;
    const fitted = cands.map((cd) => ({ left: clampX(cd.left), top: clampY(cd.top) })).find((cd) => !hitsOther(cd.left, cd.top));
    if (fitted) return fitted;
    return { left: clampX(parent.right + PANEL_GAP), top: clampY(topAtItem) };
  }

  // vendor/dsh-pet/src/shared/menu/mount.ts
  function isBranchNode(n) {
    return "children" in n && Array.isArray(n.children);
  }
  function mountContextMenu(opts) {
    const { tree, x, y, onAction, onClose, clamp } = opts;
    const c = clamp && Number.isFinite(clamp.x + clamp.y + clamp.w + clamp.h) ? clamp : { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
    const root = document.createElement("div");
    root.className = "dsh-pet-menu";
    root.style.left = "0px";
    root.style.top = "0px";
    root.addEventListener("contextmenu", (e) => e.preventDefault());
    let closed = false;
    const openChild = /* @__PURE__ */ new Map();
    let leaveTimer = null;
    const hideChain = (panel) => {
      panel.style.display = "none";
      const child = openChild.get(panel);
      if (child) {
        openChild.delete(panel);
        hideChain(child);
      }
    };
    const showPanel = (panel, item) => {
      const rect = item.getBoundingClientRect();
      panel.style.left = "";
      panel.style.top = "";
      panel.style.display = "block";
      const parentEl = item.parentElement;
      const pr = parentEl ? parentEl.getBoundingClientRect() : rect;
      const pick2 = pickPanelPosition({
        panel: { w: panel.offsetWidth, h: panel.offsetHeight },
        item: { left: rect.left, right: rect.right, top: rect.top },
        parent: { left: pr.left, right: pr.right, top: pr.top },
        others: Array.from(root.querySelectorAll(".dsh-pet-menu-column")).filter((p) => p !== panel && p.style.display !== "none").map((p) => {
          const b = p.getBoundingClientRect();
          return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
        }),
        clamp: { x: c.x, y: c.y, w: c.w, h: c.h }
      });
      panel.style.left = pick2.left + "px";
      panel.style.top = pick2.top + "px";
    };
    const buildPanel = (nodes) => {
      const panel = document.createElement("div");
      panel.className = "dsh-pet-menu-column";
      panel.style.display = "none";
      if (clamp) panel.style.maxHeight = Math.min(460, Math.max(120, c.h - 16)) + "px";
      root.appendChild(panel);
      for (const node of nodes) {
        const item = document.createElement("div");
        item.className = "dsh-pet-menu-item";
        if (isBranchNode(node)) {
          item.classList.add("dsh-pet-menu-branch");
          const label = document.createElement("span");
          label.className = "dsh-pet-menu-label";
          label.textContent = node.label;
          const arrow = document.createElement("span");
          arrow.className = "dsh-pet-menu-arrow";
          arrow.textContent = "\u25B8";
          item.appendChild(label);
          item.appendChild(arrow);
          const childPanel = buildPanel(node.children);
          item.addEventListener("mouseenter", () => {
            const prev = openChild.get(panel);
            if (prev && prev !== childPanel) hideChain(prev);
            openChild.set(panel, childPanel);
            showPanel(childPanel, item);
          });
        } else {
          item.addEventListener("mouseenter", () => {
            const prev = openChild.get(panel);
            if (prev) hideChain(prev);
          });
          if (node.thumb) {
            const thumb = document.createElement("img");
            thumb.className = "dsh-pet-menu-thumb";
            thumb.src = node.thumb;
            thumb.alt = "";
            thumb.draggable = false;
            thumb.loading = "lazy";
            thumb.decoding = "async";
            item.appendChild(thumb);
            item.classList.add("dsh-pet-menu-item-pic");
          }
          const label = document.createElement("span");
          label.className = "dsh-pet-menu-label";
          label.textContent = node.label;
          item.appendChild(label);
          if (node.hint) {
            const hint = document.createElement("span");
            hint.className = "dsh-pet-menu-hint";
            hint.textContent = node.hint;
            item.appendChild(hint);
          }
          item.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            close();
            onAction(node);
          });
        }
        panel.appendChild(item);
      }
      return panel;
    };
    const rootPanel = buildPanel(tree);
    rootPanel.style.display = "block";
    document.body.appendChild(root);
    rootPanel.style.left = "";
    rootPanel.style.top = "";
    const rw = rootPanel.offsetWidth;
    const rh = rootPanel.offsetHeight;
    rootPanel.style.left = Math.max(c.x + 4, Math.min(x, c.x + c.w - rw - 4)) + "px";
    rootPanel.style.top = Math.max(c.y + 4, Math.min(y, c.y + c.h - rh - 4)) + "px";
    root.addEventListener("mouseleave", () => {
      if (leaveTimer !== null) window.clearTimeout(leaveTimer);
      leaveTimer = window.setTimeout(() => {
        leaveTimer = null;
        close();
      }, 200);
    });
    root.addEventListener("mouseover", () => {
      if (leaveTimer !== null) {
        window.clearTimeout(leaveTimer);
        leaveTimer = null;
      }
    });
    const onDocPointerDown = (e) => {
      if (closed) return;
      if (root.contains(e.target)) return;
      close();
    };
    const onDocKeyDown = (e) => {
      if (closed) return;
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDocPointerDown, true);
    document.addEventListener("keydown", onDocKeyDown, true);
    const close = () => {
      if (closed) return;
      closed = true;
      if (leaveTimer !== null) window.clearTimeout(leaveTimer);
      leaveTimer = null;
      document.removeEventListener("mousedown", onDocPointerDown, true);
      document.removeEventListener("keydown", onDocKeyDown, true);
      root.remove();
      if (onClose) onClose();
    };
    return { el: root, close };
  }

  // vendor/dsh-pet/src/shared/chat/image-pick.ts
  var IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  var IMAGE_ACCEPT = IMAGE_TYPES.join(",");
  var IMAGE_EXT = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif"
  };
  function imageMediaTypeOf(file) {
    const declared = String(file.type || "").toLowerCase();
    if (IMAGE_TYPES.includes(declared)) return declared;
    const ext = String(file.name || "").split(".").pop()?.toLowerCase();
    return ext === void 0 ? void 0 : IMAGE_EXT[ext];
  }
  function isImageFile(file) {
    return imageMediaTypeOf(file) !== void 0;
  }
  function dragHasFiles(e) {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes("Files");
  }
  function firstImageFile(dataTransfer) {
    const files = dataTransfer?.files;
    if (!files) return void 0;
    for (const file of Array.from(files)) {
      if (isImageFile(file)) return file;
    }
    return void 0;
  }
  function firstImageFromClipboard(data) {
    if (!data) return void 0;
    const files = data.files;
    if (files) {
      for (const file of Array.from(files)) {
        if (isImageFile(file)) return file;
      }
    }
    const items = data.items;
    if (!items) return void 0;
    for (const item of Array.from(items)) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file && isImageFile(file)) return file;
    }
    return void 0;
  }

  // vendor/dsh-pet/src/shared/chat/encode.ts
  var IMAGE_MAX_BYTES = 640 * 1024;
  var IMAGE_MAX_SIDE = 2048;
  var IMAGE_QUALITIES = [0.85, 0.75, 0.65, 0.55];
  var PREVIEW_SIDE = 96;
  function attachmentBytes(base64) {
    const pad = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
    return Math.floor(base64.length * 3 / 4) - pad;
  }
  function targetSize(width, height, maxSide = IMAGE_MAX_SIDE) {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("\u8FD9\u4E2A\u6587\u4EF6\u8BFB\u4E0D\u51FA\u6765"));
      reader.onload = () => {
        const url = typeof reader.result === "string" ? reader.result : "";
        if (!url) {
          reject(new Error("\u8FD9\u4E2A\u6587\u4EF6\u8BFB\u4E0D\u51FA\u6765"));
          return;
        }
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("\u8FD9\u4E2A\u6587\u4EF6\u89E3\u4E0D\u51FA\u56FE\u7247"));
        img.src = url;
      };
      reader.readAsDataURL(file);
    });
  }
  function bytesToBase64(bytes) {
    let bin = "";
    const CHUNK = 32768;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }
  function drawToCanvas(source, size) {
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d")?.drawImage(source, 0, 0, size.width, size.height);
    return canvas;
  }
  function previewOf(source, width, height) {
    return drawToCanvas(source, targetSize(width, height, PREVIEW_SIDE)).toDataURL("image/jpeg", 0.72);
  }
  function encodeCanvas(canvas) {
    const { width, height } = canvas;
    const previewUrl = previewOf(canvas, width, height);
    const floor = IMAGE_QUALITIES[IMAGE_QUALITIES.length - 1];
    for (const quality of IMAGE_QUALITIES) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const bytes = attachmentBytes(base64);
      if (bytes <= IMAGE_MAX_BYTES || quality === floor) {
        return { base64, mediaType: "image/jpeg", bytes, width, height, resized: true, previewUrl };
      }
    }
    throw new Error("\u65E0\u6CD5\u538B\u5230\u9884\u7B97\u5185");
  }
  async function encodeImageFile(file) {
    const mediaType = imageMediaTypeOf(file);
    if (!mediaType) throw new Error("\u4E0D\u662F\u53EF\u53D1\u9001\u7684\u56FE\u7247");
    const img = await loadImage(file);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const raw = new Uint8Array(await file.arrayBuffer());
    if (raw.length <= IMAGE_MAX_BYTES && Math.max(width, height) <= IMAGE_MAX_SIDE) {
      return {
        base64: bytesToBase64(raw),
        mediaType,
        bytes: raw.length,
        width,
        height,
        resized: false,
        previewUrl: previewOf(img, width, height)
      };
    }
    const target = targetSize(width, height);
    return encodeCanvas(drawToCanvas(img, target));
  }

  // vendor/dsh-pet/src/shared/hear.ts
  var HEAR_SAMPLE_RATE = 16e3;
  var MAX_RECORD_MS = 2e5;
  var SILENCE_PEAK = 2e-3;
  var MIN_RECORD_MS = 300;
  var HEAR_TIMEOUT_MS = 4e4;
  var BLOCK_SAMPLES = 1024;
  var TAIL_SETTLE_MS = 80;
  function canRecord() {
    return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
  }
  function floatToPcm16(samples) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i] < -1 ? -1 : samples[i] > 1 ? 1 : samples[i];
      out[i] = v < 0 ? v * 32768 : v * 32767;
    }
    return out;
  }
  function peakOf(pcm) {
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) {
      const v = pcm[i] < 0 ? -pcm[i] : pcm[i];
      if (v > peak) peak = v;
    }
    return peak / 32768;
  }
  function encodeWave(pcm, sampleRate = HEAR_SAMPLE_RATE) {
    const dataBytes = pcm.length * 2;
    const bytes = new Uint8Array(44 + dataBytes);
    const view = new DataView(bytes.buffer);
    const ascii = (offset, text) => {
      for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
    };
    ascii(0, "RIFF");
    view.setUint32(4, 36 + dataBytes, true);
    ascii(8, "WAVE");
    ascii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, "data");
    view.setUint32(40, dataBytes, true);
    for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
    return bytes;
  }
  function toBase64(bytes) {
    const BASE64_CHUNK_BYTES = 8192;
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
      const end = Math.min(offset + BASE64_CHUNK_BYTES, bytes.length);
      for (let i = offset; i < end; i++) binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  function reasonOf(raw) {
    return raw === "unsupported" || raw === "bad-request" ? raw : "generate-error";
  }
  async function hearAudio(url, audio, signal) {
    const timeout = AbortSignal.timeout(HEAR_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audio }),
        signal: signal === void 0 ? timeout : AbortSignal.any([signal, timeout])
      });
      const raw = await res.json().catch(() => null);
      if (!raw || typeof raw !== "object") {
        return { ok: false, reason: "network", message: "\u8BC6\u522B\u54CD\u5E94\u4E0D\u662F JSON" };
      }
      const body = raw;
      if (body.ok === true && typeof body.text === "string") return { ok: true, text: body.text };
      return {
        ok: false,
        reason: reasonOf(body.reason),
        message: typeof body.message === "string" ? body.message : ""
      };
    } catch (e) {
      return { ok: false, reason: "network", message: e instanceof Error ? e.message : String(e) };
    }
  }
  async function startRecording() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    const ctx = new AudioContext({ sampleRate: HEAR_SAMPLE_RATE });
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(BLOCK_SAMPLES, 1, 1);
    const chunks = [];
    const maxSamples = Math.floor(MAX_RECORD_MS / 1e3 * HEAR_SAMPLE_RATE);
    let frames = 0;
    let closed = false;
    processor.onaudioprocess = (event) => {
      if (frames >= maxSamples) return;
      const samples = event.inputBuffer.getChannelData(0);
      const room = maxSamples - frames;
      const take = samples.length > room ? samples.subarray(0, room) : samples;
      chunks.push(new Float32Array(take));
      frames += take.length;
    };
    source.connect(processor);
    processor.connect(ctx.destination);
    await ctx.resume();
    const teardown = () => {
      if (closed) return;
      closed = true;
      processor.onaudioprocess = null;
      try {
        source.disconnect();
        processor.disconnect();
      } catch {
      }
      for (const track of stream.getTracks()) track.stop();
      void ctx.close();
    };
    return {
      elapsedMs: () => frames / HEAR_SAMPLE_RATE * 1e3,
      async stop() {
        await new Promise((resolve) => setTimeout(resolve, TAIL_SETTLE_MS));
        teardown();
        if (frames === 0) return null;
        const all = new Float32Array(frames);
        let offset = 0;
        for (const chunk of chunks) {
          all.set(chunk, offset);
          offset += chunk.length;
        }
        const pcm = floatToPcm16(all);
        return { wave: encodeWave(pcm), peak: peakOf(pcm) };
      },
      cancel: teardown
    };
  }

  // vendor/dsh-pet/src/shared/chat/hear-control.ts
  function createHearControl(opts) {
    const { micBtn, input, hint, resizeInput, hearUrl } = opts;
    let hearState = "idle";
    let recorder = null;
    let hearTimer = 0;
    let wasReleasedEarly = false;
    const paint = () => {
      if (hearState === "starting" || hearState === "recording") micBtn.dataset.hear = "recording";
      else delete micBtn.dataset.hear;
      micBtn.disabled = hearState === "transcribing";
    };
    const blockedReason = () => {
      if (!canRecord()) return "\u5F53\u524D\u5730\u5740\u4E0D\u652F\u6301\u5F55\u97F3\uFF1A\u7528 https \u6216 localhost \u6253\u5F00\u624D\u6709\u9EA6\u514B\u98CE";
      if (hearUrl === "") return "\u8FD9\u4E2A\u5165\u53E3\u6CA1\u6709\u63A5\u4E0A\u8BC6\u522B\u5730\u5740";
      return "";
    };
    const insertText = (text) => {
      const from = input.selectionStart ?? input.value.length;
      const to = input.selectionEnd ?? from;
      input.value = input.value.slice(0, from) + text + input.value.slice(to);
      const caret = from + text.length;
      input.setSelectionRange(caret, caret);
      resizeInput();
      input.focus();
    };
    const describeFailure = (outcome) => {
      if (outcome.reason === "unsupported") return "\u8FD9\u4E2A\u5BBF\u4E3B\u6CA1\u5F00\u8BED\u97F3\u8BC6\u522B";
      if (outcome.reason === "bad-request") return "\u97F3\u9891\u6CA1\u901A\u8FC7\u5BBF\u4E3B\u6821\u9A8C";
      if (outcome.reason === "network") return "\u8BC6\u522B\u8BF7\u6C42\u5931\u8D25\uFF1A" + outcome.message;
      return "\u8BC6\u522B\u5931\u8D25\uFF1A" + (outcome.message || "\u672A\u77E5\u539F\u56E0");
    };
    const stop = async () => {
      const current = recorder;
      if (!current) return;
      recorder = null;
      window.clearInterval(hearTimer);
      if (current.elapsedMs() < MIN_RECORD_MS) {
        current.cancel();
        hearState = "idle";
        paint();
        hint.hide();
        return;
      }
      hearState = "transcribing";
      paint();
      hint.show("\u8BC6\u522B\u4E2D\u2026");
      try {
        const clip = await current.stop();
        if (clip === null) {
          hint.flash("\u6CA1\u5F55\u5230\u58F0\u97F3");
          return;
        }
        if (clip.peak < SILENCE_PEAK) {
          hint.flash("\u6CA1\u542C\u5230\u58F0\u97F3\uFF0C\u68C0\u67E5\u4E00\u4E0B\u9EA6\u514B\u98CE");
          return;
        }
        if (!input.isConnected) return;
        const outcome = await hearAudio(hearUrl, toBase64(clip.wave));
        if (!input.isConnected) return;
        if (!outcome.ok) {
          hint.flash(describeFailure(outcome));
          return;
        }
        const text = outcome.text.trim();
        if (text === "") {
          hint.flash("\u6CA1\u542C\u6E05\uFF0C\u518D\u8BF4\u4E00\u6B21");
          return;
        }
        hint.hide();
        insertText(text);
      } catch (e) {
        hint.flash("\u5F55\u97F3\u51FA\u9519\uFF1A" + (e instanceof Error ? e.message : String(e)));
      } finally {
        hearState = "idle";
        paint();
      }
    };
    const start = async () => {
      const blocked = blockedReason();
      if (blocked !== "") {
        hint.flash(blocked);
        return;
      }
      if (hearState !== "idle") return;
      if (document.activeElement === input) input.blur();
      hearState = "starting";
      wasReleasedEarly = false;
      paint();
      hint.show("\u6B63\u5728\u6253\u5F00\u9EA6\u514B\u98CE\u2026");
      try {
        recorder = await startRecording();
      } catch (e) {
        hearState = "idle";
        paint();
        hint.flash("\u6253\u4E0D\u5F00\u9EA6\u514B\u98CE\uFF1A" + (e instanceof Error ? e.message : String(e)));
        return;
      }
      if (wasReleasedEarly) {
        void stop();
        return;
      }
      hearState = "recording";
      paint();
      hearTimer = window.setInterval(() => {
        const rec = recorder;
        if (!rec) return;
        if (rec.elapsedMs() >= MAX_RECORD_MS) {
          void stop();
          return;
        }
        const total = Math.floor(rec.elapsedMs() / 1e3);
        hint.show("\u5F55\u97F3\u4E2D " + Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0") + " \xB7 \u677E\u5F00\u7ED3\u675F");
      }, 200);
    };
    micBtn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try {
        micBtn.setPointerCapture(e.pointerId);
      } catch {
      }
      void start();
    });
    const onRelease = () => {
      if (hearState === "starting") {
        wasReleasedEarly = true;
        return;
      }
      if (hearState === "recording") void stop();
    };
    micBtn.addEventListener("pointerup", onRelease);
    micBtn.addEventListener("pointercancel", onRelease);
    return {
      start: () => void start(),
      stop: () => void stop(),
      isHearing: () => hearState === "recording",
      dispose: () => {
        window.clearInterval(hearTimer);
        if (recorder) {
          recorder.cancel();
          recorder = null;
        }
        hearState = "idle";
      }
    };
  }

  // vendor/dsh-pet/src/shared/chat/icons.ts
  var ICON_ATTRS = {
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  };
  function svgNode(tag, attrs) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  }
  function pictureIcon(size = 16) {
    const svg = svgNode("svg", {
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      ...ICON_ATTRS
    });
    svg.append(
      svgNode("rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }),
      svgNode("circle", { cx: "8.5", cy: "8.5", r: "1.5" }),
      svgNode("path", { d: "M21 15l-5-5L5 21" })
    );
    return svg;
  }
  function micIcon(size = 16) {
    const svg = svgNode("svg", {
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      ...ICON_ATTRS
    });
    svg.append(
      svgNode("rect", { x: "9", y: "2", width: "6", height: "11", rx: "3" }),
      svgNode("path", { d: "M5.5 11a6.5 6.5 0 0 0 13 0" }),
      svgNode("path", { d: "M12 17.5V21" }),
      svgNode("path", { d: "M8.5 21h7" })
    );
    return svg;
  }
  function cameraIcon(size = 16) {
    const svg = svgNode("svg", {
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      ...ICON_ATTRS
    });
    svg.append(
      svgNode("path", { d: "M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" }),
      svgNode("circle", { cx: "12", cy: "13", r: "4" })
    );
    return svg;
  }

  // vendor/dsh-pet/src/shared/chat/styles.ts
  var CHAT_CSS = [
    ".dsh-pet-chat{position:fixed;z-index:2147483001;width:160px;max-width:80vw;",
    "background:rgba(255,255,255,.98);border:1px solid rgba(0,0,0,.12);border-radius:10px;",
    "box-shadow:0 10px 32px rgba(0,0,0,.22);color:#2b2b2b;font-size:14px;line-height:1.5;",
    // 字体与桌宠气泡同款（上首软糖体，两端均已注入 @font-face），风格一致不显正式。
    // 字体族走全局配置变量 --dsh-pet-font-family：弹窗挂在 body 下、继承不到宠物根容器，由两端注入在 documentElement。
    // 字号保持固定 14px：配置里的 font.size 只作用于气泡与悬浮提示。
    "font-family:var(--dsh-pet-font-family,'ShangshouSoftCandy','Yuanti SC','YouYuan','\u5E7C\u5706','Comic Sans MS','PingFang SC','Microsoft YaHei',sans-serif);",
    "user-select:none}",
    ".dsh-pet-chat *{box-sizing:border-box}",
    ".dsh-pet-chat-input{display:block;width:100%;border:none;outline:none;background:transparent;",
    "padding:8px 11px 9px;font-size:14px;line-height:1.45;color:#2b2b2b;font-family:inherit;",
    "resize:none;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere}",
    ".dsh-pet-chat-input::placeholder{color:rgba(43,43,43,.45)}",
    ".dsh-pet-chat-input:disabled{opacity:.55}",
    // 操作行：上传 / 截屏 / 按住说话三枚图标按钮（无边框、悬停才显底）
    ".dsh-pet-chat-actions{display:flex;align-items:center;gap:6px;padding:0 8px 7px}",
    ".dsh-pet-chat-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;",
    "border:none;border-radius:6px;background:transparent;color:rgba(43,43,43,.62);font-size:14px;line-height:1;",
    "cursor:pointer;transition:background .15s,color .15s}",
    ".dsh-pet-chat-btn:hover{background:rgba(0,0,0,.06);color:rgba(43,43,43,.9)}",
    ".dsh-pet-chat-btn:disabled{opacity:.45;cursor:default}",
    ".dsh-pet-chat-btn svg{display:block}",
    // 话筒：录音中常亮红底 + 呼吸，告诉用户「正在听」。状态由 dom 写在 data-hear 上。
    '.dsh-pet-chat-btn[data-hear="recording"]{color:#e5484d;background:rgba(229,72,77,.14)}',
    '.dsh-pet-chat-btn[data-hear="recording"]:hover{background:rgba(229,72,77,.2);color:#e5484d}',
    '.dsh-pet-chat-btn[data-hear="recording"] svg{animation:dsh-pet-hear-pulse 1s ease-in-out infinite}',
    "@keyframes dsh-pet-hear-pulse{0%,100%{opacity:1}50%{opacity:.4}}",
    // 已选图片：跟在两枚按钮右侧的一枚小图，不占额外一行
    ".dsh-pet-chat-attach{display:none;align-items:center;gap:4px;margin-left:2px}",
    '.dsh-pet-chat-attach[data-on="1"]{display:inline-flex}',
    ".dsh-pet-chat-thumb{width:24px;height:24px;object-fit:cover;border-radius:4px;",
    "border:1px solid rgba(0,0,0,.1);flex:0 0 auto;background:rgba(0,0,0,.06)}",
    ".dsh-pet-chat-attach-x{border:none;background:transparent;color:rgba(43,43,43,.45);cursor:pointer;",
    "font-size:12px;line-height:1;padding:2px 3px;border-radius:4px}",
    ".dsh-pet-chat-attach-x:hover{background:rgba(0,0,0,.08);color:rgba(43,43,43,.85)}",
    ".dsh-pet-chat-hint{display:none;color:rgba(43,43,43,.55);font-size:12px;padding:0 12px 8px}",
    ".dsh-pet-chat-err{color:#d94f3d;font-size:12px;padding:0 12px 8px;white-space:pre-wrap;overflow-wrap:anywhere}"
  ].join("");
  var CHAT_MIN_W = 160;
  var CHAT_MAX_W = 340;
  var CHAT_H_PAD = 22;
  var chatCssInjected = false;
  function injectChatCss() {
    if (chatCssInjected || typeof document === "undefined") return;
    chatCssInjected = true;
    const tag = document.createElement("style");
    tag.dataset.plugin = "dsh-pet";
    tag.dataset.pluginCss = "dsh-pet/chat";
    tag.textContent = CHAT_CSS;
    document.head.appendChild(tag);
  }

  // vendor/dsh-pet/src/shared/chat/dom.ts
  var HINT_MS = 2200;
  function iconButton(title, icon) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dsh-pet-chat-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.appendChild(icon);
    return btn;
  }
  function enableAutoResize(input, root) {
    let measureCtx = null;
    const resize = () => {
      const ctx = measureCtx ?? (measureCtx = document.createElement("canvas").getContext("2d"));
      ctx.font = getComputedStyle(input).font;
      const textW = ctx.measureText(input.value || " ").width;
      const w = Math.max(CHAT_MIN_W, Math.min(Math.ceil(textW + CHAT_H_PAD), CHAT_MAX_W));
      root.style.width = w + "px";
      input.style.height = "auto";
      input.style.height = Math.max(input.scrollHeight, 22) + "px";
    };
    input.addEventListener("input", resize);
    return resize;
  }
  function createChatDom(opts = {}) {
    const root = document.createElement("div");
    root.className = "dsh-pet-chat";
    const input = document.createElement("textarea");
    input.className = "dsh-pet-chat-input";
    input.placeholder = "\u8BF4\u70B9\u4EC0\u4E48\u2026";
    input.maxLength = 2e3;
    input.rows = 1;
    const err = document.createElement("div");
    err.className = "dsh-pet-chat-err";
    err.style.display = "none";
    const hint = document.createElement("div");
    hint.className = "dsh-pet-chat-hint";
    let hintTimer = 0;
    const showHint = (text) => {
      window.clearTimeout(hintTimer);
      hint.textContent = text;
      hint.style.display = "block";
    };
    const hideHint = () => {
      window.clearTimeout(hintTimer);
      hint.style.display = "none";
    };
    const flash = (text) => {
      showHint(text);
      hintTimer = window.setTimeout(hideHint, HINT_MS);
    };
    const pickBtn = iconButton("\u4E0A\u4F20\u56FE\u7247", pictureIcon());
    const shotBtn = iconButton("\u622A\u53D6\u5F53\u524D\u5C4F\u5E55", cameraIcon());
    const hearUrl = typeof opts.hearUrl === "string" ? opts.hearUrl : "";
    const micBtn = iconButton("\u6309\u4F4F\u8BF4\u8BDD", micIcon());
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = IMAGE_ACCEPT;
    fileInput.style.display = "none";
    const attach = document.createElement("div");
    attach.className = "dsh-pet-chat-attach";
    const thumb = document.createElement("img");
    thumb.className = "dsh-pet-chat-thumb";
    thumb.alt = "\u5DF2\u9009\u56FE\u7247";
    const attachX = document.createElement("button");
    attachX.type = "button";
    attachX.className = "dsh-pet-chat-attach-x";
    attachX.textContent = "\u2715";
    attachX.title = "\u79FB\u9664\u56FE\u7247";
    attachX.setAttribute("aria-label", "\u79FB\u9664\u56FE\u7247");
    attach.append(thumb, attachX);
    const actions = document.createElement("div");
    actions.className = "dsh-pet-chat-actions";
    actions.append(pickBtn, shotBtn, micBtn, fileInput, attach);
    root.append(input, actions, hint, err);
    document.body.appendChild(root);
    const resizeInput = enableAutoResize(input, root);
    let attachment;
    let encoding = false;
    let capturing = false;
    const clearAttach = () => {
      attachment = void 0;
      attach.dataset.on = "0";
      thumb.removeAttribute("src");
      fileInput.value = "";
    };
    const applyEncoded = (encoded) => {
      if (!root.isConnected) return false;
      attachment = { mediaType: encoded.mediaType, data: encoded.base64 };
      thumb.src = encoded.previewUrl;
      attach.dataset.on = "1";
      return true;
    };
    const setImageFile = async (file) => {
      if (!isImageFile(file)) {
        flash("\u53EA\u652F\u6301 PNG / JPEG / WebP / GIF");
        return false;
      }
      encoding = true;
      pickBtn.disabled = true;
      try {
        return applyEncoded(await encodeImageFile(file));
      } catch (e) {
        flash("\u8BFB\u56FE\u5931\u8D25\uFF1A" + (e instanceof Error ? e.message : String(e)));
        return false;
      } finally {
        encoding = false;
        pickBtn.disabled = false;
      }
    };
    pickBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (file) void setImageFile(file);
    });
    attachX.addEventListener("click", clearAttach);
    root.addEventListener("paste", (e) => {
      const file = firstImageFromClipboard(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      void setImageFile(file);
    });
    if (opts.capture) {
      const capture = opts.capture;
      shotBtn.addEventListener("click", () => {
        if (capturing) return;
        capturing = true;
        shotBtn.disabled = true;
        void capture().then((encoded) => applyEncoded(encoded)).catch((e) => flash("\u622A\u5C4F\u5931\u8D25\uFF1A" + (e instanceof Error ? e.message : String(e)))).finally(() => {
          capturing = false;
          shotBtn.disabled = false;
        });
      });
    } else {
      shotBtn.addEventListener("click", () => flash("\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301\u622A\u5C4F\uFF0C\u5148\u7528\u4E0A\u4F20\u8BD5\u8BD5"));
    }
    const hear = createHearControl({
      micBtn,
      input,
      hint: { show: showHint, hide: hideHint, flash },
      resizeInput,
      hearUrl
    });
    resizeInput();
    return {
      root,
      input,
      err,
      shotBtn,
      resizeInput,
      clearAttach,
      setImageFile,
      setEncoded: applyEncoded,
      getAttachment: () => attachment,
      isEncoding: () => encoding || capturing,
      flash,
      startHear: hear.start,
      stopHear: hear.stop,
      isHearing: hear.isHearing,
      dispose: () => {
        window.clearTimeout(hintTimer);
        hear.dispose();
      }
    };
  }

  // vendor/dsh-pet/src/shared/chat/enter.ts
  var COMPOSITION_SETTLE_MS = 80;
  function createCompositionWatch() {
    let composing = false;
    let endedAt = Number.NEGATIVE_INFINITY;
    return {
      start: () => {
        composing = true;
      },
      end: (at) => {
        composing = false;
        endedAt = at;
      },
      isComposing: () => composing,
      endedWithin: (now) => now - endedAt < COMPOSITION_SETTLE_MS
    };
  }
  function decideEnter(event, watch, now) {
    if (event.key !== "Enter" || event.shiftKey) return "ignore";
    if (event.isComposing === true || event.keyCode === 229 || watch.isComposing()) return "ignore";
    if (event.repeat === true) return "swallow";
    if (watch.endedWithin(now)) return "swallow";
    return "send";
  }

  // vendor/dsh-pet/src/shared/chat/send.ts
  var SEND_TIMEOUT_MS = 6e4;
  async function sendChat(baseUrl, text, attachment) {
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(attachment ? { text, attachment } : { text }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
    });
    const raw = await res.json().catch(() => null);
    if (!raw || typeof raw !== "object") {
      throw new Error("dsh-pet: \u5BF9\u8BDD\u54CD\u5E94\u975E\u6CD5");
    }
    const o = raw;
    if (o.ok !== true) {
      return {
        ok: false,
        reason: o.reason === "provider-missing" || o.reason === "generate-error" || o.reason === "config-error" ? o.reason : "bad-request",
        message: typeof o.message === "string" ? o.message : void 0
      };
    }
    return { ok: true };
  }

  // vendor/dsh-pet/src/shared/chat/dialog.ts
  function bindDismiss(root, isClosed, onDismiss) {
    const onPointerDown = (e) => {
      if (isClosed() || root.contains(e.target)) return;
      onDismiss();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") onDismiss();
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }
  function bindSend(binding) {
    let sending = false;
    const doSend = () => {
      if (binding.isClosed() || sending) return;
      if (binding.isEncoding()) {
        binding.notify("\u56FE\u7247\u8FD8\u5728\u5904\u7406\uFF0C\u7A0D\u7B49\u4E00\u4E0B");
        return;
      }
      const text = binding.input.value.trim();
      if (!text) return;
      sending = true;
      binding.input.disabled = true;
      sendChat(binding.url, text, binding.attachment()).then((state) => {
        if (state.ok) binding.onOk();
        else {
          binding.err.textContent = "\u5BF9\u8BDD\u5931\u8D25\uFF1A" + (state.message ?? state.reason);
          binding.err.style.display = "block";
        }
      }).catch((e) => {
        binding.err.textContent = "\u5BF9\u8BDD\u5F02\u5E38\uFF1A" + String(e && e.message ? e.message : e);
        binding.err.style.display = "block";
      }).finally(() => {
        sending = false;
        binding.input.disabled = false;
        if (!binding.isClosed()) binding.input.focus();
      });
    };
    const ime = createCompositionWatch();
    binding.input.addEventListener("compositionstart", ime.start);
    binding.input.addEventListener("compositionend", () => ime.end(performance.now()));
    binding.input.addEventListener("keydown", (e) => {
      const action = decideEnter(e, ime, performance.now());
      if (action === "ignore") return;
      e.preventDefault();
      if (action === "send") doSend();
    });
  }
  function hearUrlOf(baseUrl) {
    return baseUrl.replace(/\/chat$/, "") + "/voice/hear";
  }
  function mountChatDialog(opts) {
    injectChatCss();
    const { petId, surface: surface2, x, y, onSent, onClose, clamp } = opts;
    const baseUrl = opts.baseUrl ?? ROUTE_PATH + "/chat";
    const withPet = baseUrl + "?pet=" + encodeURIComponent(petId) + "&surface=" + surface2;
    const c = clamp && Number.isFinite(clamp.x + clamp.y + clamp.w + clamp.h) ? clamp : { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
    const dom = createChatDom({ capture: opts.capture, hearUrl: opts.hearUrl ?? hearUrlOf(baseUrl) });
    const { root, input, err } = dom;
    const place = () => {
      const r = root.getBoundingClientRect();
      root.style.left = Math.max(c.x + 4, Math.min(x, c.x + c.w - r.width - 4)) + "px";
      root.style.top = Math.max(c.y + 4, Math.min(y, c.y + c.h - r.height - 4)) + "px";
    };
    let closed = false;
    let unbindDismiss = () => {
    };
    const close = () => {
      if (closed) return;
      closed = true;
      unbindDismiss();
      dom.dispose();
      dom.clearAttach();
      root.remove();
      if (onClose) onClose();
    };
    unbindDismiss = bindDismiss(root, () => closed, close);
    bindSend({
      input,
      err,
      url: withPet,
      isClosed: () => closed,
      onOk: () => {
        close();
        if (onSent) onSent();
      },
      attachment: () => dom.getAttachment(),
      isEncoding: () => dom.isEncoding(),
      notify: (text) => dom.flash(text)
    });
    dom.resizeInput();
    place();
    if (opts.initialImage) void dom.setImageFile(opts.initialImage);
    if (opts.initialEncoded) dom.setEncoded(opts.initialEncoded);
    input.focus();
    return {
      el: root,
      close,
      startHear: dom.startHear,
      stopHear: dom.stopHear,
      isHearing: dom.isHearing,
      setEncoded: dom.setEncoded,
      setImageFile: dom.setImageFile,
      flash: dom.flash
    };
  }

  // vendor/dsh-pet/src/shared/chat/hear-hold.ts
  var HEAR_KEY = "m";
  function isHearHotkey(e) {
    return isBareKey(e, HEAR_KEY);
  }
  function createHearHold(hooks) {
    let holding = false;
    const sameKey = (key) => String(key).toLowerCase() === HEAR_KEY;
    const release = () => {
      if (!holding) return;
      holding = false;
      hooks.onRelease();
    };
    return {
      onKeyDown(e) {
        if (holding) return sameKey(e.key);
        if (e.repeat === true || !isHearHotkey(e) || !hooks.isArmed()) return false;
        holding = true;
        hooks.onPress();
        return true;
      },
      onKeyUp(e) {
        if (sameKey(e.key)) release();
      },
      release
    };
  }

  // vendor/dsh-pet/src/shared/chat/hotkey.ts
  var CHAT_HOTKEY_HINT = "L \u952E";
  var CAPTURE_HOTKEY_HINT = "S \u952E";
  function isChatHotkey(e) {
    return isBareKey(e, "l");
  }
  function isCaptureHotkey(e) {
    return isBareKey(e, "s");
  }

  // vendor/dsh-pet/src/shared/physics/constants.ts
  var SPRING_K = 200;
  var SPRING_C = 30;
  var TRAIL_KEEP_MS = 200;
  var RELEASE_WINDOW_MS = 150;
  var RELEASE_STALE_MS = 150;
  var MIN_SPAN_MS = 20;
  var SEG_MIN_DT_MS = 8;
  var DEAD_ZONE_SPEED = 500;
  var MAX_THROW_SPEED = 3600;
  var PEAK_WEIGHT = 0.5;
  var ACCEL_REF = 8e3;
  var ACCEL_GAIN_MAX = 0.6;
  var GRAVITY = 1400;
  var RESTITUTION = 0.78;
  var GROUND_FRICTION = 2.5;
  var DEFAULT_PHYSICS = {
    gravity: GRAVITY,
    restitution: RESTITUTION,
    groundFriction: GROUND_FRICTION,
    ceilingBounce: true,
    throwPower: 1,
    petCollision: true,
    hapticEnabled: true,
    tiltGravity: true,
    shakeThrow: true
  };
  var DEFAULT_THROW_POWER = 1;
  var REST_NORMAL = 40;
  var REST_TANGENT = 15;
  var REST_NORMAL_EPS = 1;
  var MAX_STEP_DT = 0.05;
  var SQ_SQUASH = 0.55;
  var SQ_DURATION_MS = 220;
  var SQ_SOFT_SPEED = 300;
  var SQ_HARD_SPEED = 1500;
  var SQ_MAX_SQUASH = 0.55;
  var THROW_SPEED_ANCHOR = 1200;
  var SLINGSHOT_REF_RATIO = 0.6;
  var SUBSTEP_PX = 8;
  var SUBSTEP_MAX = 64;
  var PET_BOUNCE_E = 0.995;

  // vendor/dsh-pet/src/shared/physics/squash.ts
  var landingSquash = (impactSpeed) => {
    const t = Math.min(Math.max((Math.abs(impactSpeed) - SQ_SOFT_SPEED) / (SQ_HARD_SPEED - SQ_SOFT_SPEED), 0), 1);
    return Math.min(0.8, 1 - t * (1 - SQ_MAX_SQUASH));
  };
  var squashScale = (u, squash = SQ_SQUASH) => {
    if (u < 0.45) {
      const p2 = u / 0.45;
      return 1 - (1 - squash) * p2 * p2;
    }
    const p = (u - 0.45) / 0.55;
    const c1 = 1.70158;
    const c3 = c1 + 1;
    const f = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
    return Math.min(1.12, squash + (1 - squash) * Math.max(f, 0));
  };

  // vendor/dsh-pet/src/shared/physics/contact.ts
  var CONTACT_NORMALS = {
    left: { nx: 1, ny: 0 },
    right: { nx: -1, ny: 0 },
    ceiling: { nx: 0, ny: 1 },
    floor: { nx: 0, ny: -1 }
  };
  var resolveContact = (speed, edge, physics, dt) => {
    const { nx, ny } = CONTACT_NORMALS[edge];
    const tx = -ny;
    const ty = nx;
    const vn = speed.vx * nx + speed.vy * ny;
    const vt = speed.vx * tx + speed.vy * ty;
    const normalSpeed = Math.abs(vn) < REST_NORMAL ? 0 : Math.abs(vn) * physics.restitution;
    const tangentSpeed = vt * Math.max(0, 1 - physics.groundFriction * dt);
    return {
      vx: normalSpeed * nx + tangentSpeed * tx,
      vy: normalSpeed * ny + tangentSpeed * ty,
      normalSpeed,
      tangentSpeed
    };
  };
  var isRestingOnContacts = (edges, speed) => {
    if (edges.length === 0) return false;
    return edges.every((edge) => {
      const { nx, ny } = CONTACT_NORMALS[edge];
      const normal = Math.abs(speed.vx * nx + speed.vy * ny);
      const tangent = Math.abs(speed.vx * -ny + speed.vy * nx);
      return normal < REST_NORMAL_EPS && tangent < REST_TANGENT;
    });
  };

  // vendor/dsh-pet/src/shared/physics/throw.ts
  var throwBounds = (o) => {
    const h = o.size * 9 / 16;
    return { minX: -o.sideAllow, minY: 0, maxX: o.W - o.size + o.sideAllow, maxY: o.H - h };
  };
  var throwBoundsIn = (area, size, sideAllow) => {
    const h = size * 9 / 16;
    return {
      minX: area.x - sideAllow,
      minY: area.y,
      maxX: rectRight(area) - size + sideAllow,
      maxY: rectBottom(area) - h
    };
  };
  var throwSpace = (o) => ({
    bounds: o.areas.map((a) => throwBoundsIn(a, o.size, o.sideAllow)),
    areas: o.areas,
    panels: o.panels && o.panels.length === o.areas.length ? o.panels : o.areas,
    // 面板缺失或不同序：退化用工作区
    size: o.size,
    sideAllow: o.sideAllow
  });
  var screenOfBox = (space, x, y) => {
    const cx = x + space.size / 2;
    const cy = y + space.size * 9 / 16 / 2;
    const hit = indexAtPoint(space.areas, cx, cy);
    return hit >= 0 ? hit : nearestIndex(space.areas, cx, cy);
  };
  var throwStep = (s, dtRaw, b, physics = DEFAULT_PHYSICS, gravity) => {
    const dt = Math.min(Math.max(dtRaw, 0), MAX_STEP_DT);
    const g = gravity ?? { gx: 0, gy: physics.gravity };
    let { x, y, vx, vy } = s;
    vx += g.gx * dt;
    vy += g.gy * dt;
    x += vx * dt;
    y += vy * dt;
    let bounced = false;
    let hit = null;
    const contacts = [];
    const record = (edge, speed) => {
      contacts.push(edge);
      if (hit === null || speed > hit.speed) hit = { edge, speed };
    };
    if (x < b.minX) {
      record("left", Math.abs(vx));
      x = b.minX;
      const out = resolveContact({ vx, vy }, "left", physics, dt);
      vx = out.vx;
      vy = out.vy;
      bounced = true;
    } else if (x > b.maxX) {
      record("right", Math.abs(vx));
      x = b.maxX;
      const out = resolveContact({ vx, vy }, "right", physics, dt);
      vx = out.vx;
      vy = out.vy;
      bounced = true;
    }
    if (y < b.minY) {
      if (physics.ceilingBounce) {
        record("ceiling", Math.abs(vy));
        y = b.minY;
        const out = resolveContact({ vx, vy }, "ceiling", physics, dt);
        vx = out.vx;
        vy = out.vy;
        bounced = true;
      }
    } else if (y >= b.maxY) {
      record("floor", Math.abs(vy));
      y = b.maxY;
      const out = resolveContact({ vx, vy }, "floor", physics, dt);
      vx = out.vx;
      vy = out.vy;
      bounced = true;
    }
    return { x, y, vx, vy, bounced, atRest: isRestingOnContacts(contacts, { vx, vy }), hit, contacts };
  };
  var throwStepRegion = (s, dtRaw, space, physics = DEFAULT_PHYSICS, lockScreen = -1, gravity) => {
    const dt = Math.min(Math.max(dtRaw, 0), MAX_STEP_DT);
    const g = gravity ?? { gx: 0, gy: physics.gravity };
    let { x, y, vx, vy } = s;
    vx += g.gx * dt;
    vy += g.gy * dt;
    x += vx * dt;
    y += vy * dt;
    if (space.areas.length === 0) {
      return { x, y, vx, vy, screen: -1, bounced: false, atRest: false, hit: null, contacts: [] };
    }
    const h = space.size * 9 / 16;
    let bounced = false;
    let hit = null;
    const contacts = [];
    const record = (edge, speed) => {
      contacts.push(edge);
      if (hit === null || speed > hit.speed) hit = { edge, speed };
    };
    const locked = Number.isInteger(lockScreen) && lockScreen >= 0 && lockScreen < space.areas.length;
    const pick2 = (i) => locked ? lockScreen : i;
    let cur = screenOfBox(space, x, y);
    let b = space.bounds[pick2(cur)];
    let a = space.areas[pick2(cur)];
    const pa = space.panels[pick2(cur)] || a;
    const cy = y + h / 2;
    if (x < b.minX) {
      if (locked || indexAtPoint(space.panels, pa.x - 1, cy) < 0) {
        record("left", Math.abs(vx));
        x = b.minX;
        const out = resolveContact({ vx, vy }, "left", physics, dt);
        vx = out.vx;
        vy = out.vy;
        bounced = true;
      }
    } else if (x > b.maxX) {
      if (locked || indexAtPoint(space.panels, rectRight(pa), cy) < 0) {
        record("right", Math.abs(vx));
        x = b.maxX;
        const out = resolveContact({ vx, vy }, "right", physics, dt);
        vx = out.vx;
        vy = out.vy;
        bounced = true;
      }
    }
    cur = screenOfBox(space, x, y);
    b = space.bounds[pick2(cur)];
    a = space.areas[pick2(cur)];
    const pa2 = space.panels[pick2(cur)] || a;
    const cx = x + space.size / 2;
    if (y < b.minY) {
      if (physics.ceilingBounce && (locked || indexAtPoint(space.panels, cx, pa2.y - 1) < 0)) {
        record("ceiling", Math.abs(vy));
        y = b.minY;
        const out = resolveContact({ vx, vy }, "ceiling", physics, dt);
        vx = out.vx;
        vy = out.vy;
        bounced = true;
      }
    } else if (y >= b.maxY) {
      if (locked || indexAtPoint(space.panels, cx, rectBottom(pa2)) < 0) {
        record("floor", Math.abs(vy));
        y = b.maxY;
        const out = resolveContact({ vx, vy }, "floor", physics, dt);
        vx = out.vx;
        vy = out.vy;
        bounced = true;
      }
    }
    cur = pick2(screenOfBox(space, x, y));
    return {
      x,
      y,
      vx,
      vy,
      screen: cur,
      bounced,
      atRest: isRestingOnContacts(contacts, { vx, vy }),
      hit,
      contacts
    };
  };
  var throwSubsteps = (vx, vy, dt) => {
    const travel = Math.hypot(vx, vy) * Math.min(Math.max(dt, 0), MAX_STEP_DT);
    if (!(travel > SUBSTEP_PX)) return 1;
    return Math.min(SUBSTEP_MAX, Math.ceil(travel / SUBSTEP_PX));
  };

  // vendor/dsh-pet/src/shared/physics/spring.ts
  var springStep = (v, x, target, dt, power = DEFAULT_THROW_POWER) => v + ((target - x) * SPRING_K - v * SPRING_C) * power * dt;
  var softClampSpeed = (speed) => {
    if (speed <= 0) return 0;
    return MAX_THROW_SPEED * (1 - Math.exp(-speed / MAX_THROW_SPEED));
  };

  // vendor/dsh-pet/src/shared/physics/release.ts
  var trimTrail = (trail, now) => {
    const cutoff = now - TRAIL_KEEP_MS;
    let i = 0;
    while (i < trail.length && trail[i].t < cutoff) i++;
    return i === 0 ? trail : trail.slice(i);
  };
  var throwVelocity = (angleDeg, power) => {
    const speed = softClampSpeed(power * THROW_SPEED_ANCHOR);
    const rad = angleDeg * Math.PI / 180;
    return { vx: Math.cos(rad) * speed, vy: -Math.sin(rad) * speed };
  };
  var slingshotRefDist = (size) => size > 0 ? size * SLINGSHOT_REF_RATIO : 0;
  var slingshotPower = (dist, size) => {
    const ref = slingshotRefDist(size);
    if (!(ref > 0) || !(dist > 0) || !Number.isFinite(dist)) return 0;
    return dist / ref;
  };
  var pullAngle = (pullX, pullY) => Math.atan2(pullY, -pullX) * 180 / Math.PI;
  var slingshotVelocity = (angleDeg, power, throwPower = DEFAULT_THROW_POWER) => {
    const speed = THROW_SPEED_ANCHOR * Math.max(0, power) * Math.max(0, throwPower);
    if (speed === 0) return { vx: 0, vy: 0 };
    const rad = angleDeg * Math.PI / 180;
    return { vx: Math.cos(rad) * speed, vy: -Math.sin(rad) * speed };
  };
  var estimateReleaseVelocity = (trail, now, physics = DEFAULT_PHYSICS) => {
    if (trail.length === 0) return null;
    const last = trail[trail.length - 1];
    if (now - last.t > RELEASE_STALE_MS) return null;
    const win = trail.filter((s) => now - s.t <= RELEASE_WINDOW_MS);
    if (win.length < 2) return null;
    const t0 = win[0].t;
    const x0 = win[0].x;
    const y0 = win[0].y;
    const t1 = win[win.length - 1].t;
    const x1 = win[win.length - 1].x;
    const y1 = win[win.length - 1].y;
    const spanMs = t1 - t0;
    if (spanMs < MIN_SPAN_MS) return null;
    const baseVx = (x1 - x0) / spanMs * 1e3;
    const baseVy = (y1 - y0) / spanMs * 1e3;
    const baseSpeed = Math.hypot(baseVx, baseVy);
    if (baseSpeed < 1e-6) return null;
    const segSpeeds = [];
    let px = x0;
    let py = y0;
    let pt = t0;
    for (const s of win.slice(1)) {
      const dt = s.t - pt;
      if (dt >= SEG_MIN_DT_MS) {
        segSpeeds.push({ speed: Math.hypot(s.x - px, s.y - py) / dt * 1e3, tEnd: s.t });
        px = s.x;
        py = s.y;
        pt = s.t;
      }
    }
    const peakSpeed = segSpeeds.length ? Math.max(...segSpeeds.map((v) => v.speed)) : baseSpeed;
    let accel = 0;
    if (segSpeeds.length >= 2) {
      const lastSeg = segSpeeds[segSpeeds.length - 1];
      const firstSeg = segSpeeds[0];
      accel = (lastSeg.speed - firstSeg.speed) / Math.max((lastSeg.tEnd - firstSeg.tEnd) / 1e3, MIN_SPAN_MS / 1e3);
    }
    const speedBeforeClamp = ((1 - PEAK_WEIGHT) * baseSpeed + PEAK_WEIGHT * peakSpeed) * (1 + Math.min(Math.max(accel, 0) / ACCEL_REF, 1) * ACCEL_GAIN_MAX);
    const speed = softClampSpeed(speedBeforeClamp) * physics.throwPower;
    if (speed < DEAD_ZONE_SPEED) return null;
    return { vx: baseVx / baseSpeed * speed, vy: baseVy / baseSpeed * speed };
  };

  // vendor/dsh-pet/src/shared/physics/collide.ts
  var bodyPixelBox = (o) => {
    const h = o.size * 9 / 16;
    return {
      left: o.x + HIT_BOX.x0 / 640 * o.size,
      top: o.y + o.bottomPad + HIT_BOX.y0 / 360 * h,
      right: o.x + HIT_BOX.x1 / 640 * o.size,
      bottom: o.y + o.bottomPad + HIT_BOX.y1 / 360 * h
    };
  };
  var rectsOverlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  var collidePet = (fly, hit) => {
    const hf = fly.size * 9 / 16 / 2;
    const hh = hit.size * 9 / 16 / 2;
    const cx = hit.x + hit.size / 2 - (fly.x + fly.size / 2);
    const cy = hit.y + hh - (fly.y + hf);
    const dist = Math.hypot(cx, cy);
    if (dist < 1e-6) return null;
    const nx = cx / dist;
    const ny = cy / dist;
    const vrel = (fly.vx - hit.vx) * nx + (fly.vy - hit.vy) * ny;
    if (vrel <= 0) return null;
    const e = PET_BOUNCE_E;
    const m1 = fly.size * fly.size;
    const m2 = hit.size * hit.size;
    const v1n = fly.vx * nx + fly.vy * ny;
    const v2n = hit.vx * nx + hit.vy * ny;
    const v1n2 = ((m1 - e * m2) * v1n + (1 + e) * m2 * v2n) / (m1 + m2);
    const v2n2 = ((m2 - e * m1) * v2n + (1 + e) * m1 * v1n) / (m1 + m2);
    return {
      fvx: fly.vx - v1n * nx + v1n2 * nx,
      fvy: fly.vy - v1n * ny + v1n2 * ny,
      hvx: hit.vx - v2n * nx + v2n2 * nx,
      hvy: hit.vy - v2n * ny + v2n2 * ny,
      impactSpeed: vrel
    };
  };
  var overlapPush = (a, b) => {
    const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (ox <= 0 || oy <= 0) return null;
    const alongX = ox <= oy;
    const sign = alongX ? (a.left + a.right) / 2 >= (b.left + b.right) / 2 ? 1 : -1 : (a.top + a.bottom) / 2 >= (b.top + b.bottom) / 2 ? 1 : -1;
    return alongX ? { dx: sign * ox / 2, dy: 0 } : { dx: 0, dy: sign * oy / 2 };
  };

  // vendor/dsh-pet/src/shared/score.ts
  var SCORE_MIN_SPEED = 400;
  var SCORE_SPEED_PER_POINT = 100;
  var clickScore = (speed, size) => {
    if (speed <= 0 || size <= 0) return 0;
    return Math.max(1, Math.round(speed / SCORE_SPEED_PER_POINT * (PET_REF_WIDTH / size)));
  };

  // vendor/dsh-pet/src/shared/score-popup.ts
  var SCORE_POPUP_DURATION_MS = 2200;
  var SCORE_POPUP_CSS = [
    ".dsh-pet-score{position:fixed;z-index:2147483002;min-width:120px;text-align:center;",
    "background:rgba(255,255,255,.97);border:1px solid rgba(255,179,0,.35);border-radius:12px;",
    "box-shadow:0 10px 32px rgba(0,0,0,.22);padding:8px 16px 9px;user-select:none;pointer-events:auto;",
    // 字体族走全局配置变量（两端注入在 documentElement）：弹窗挂在 body 下，继承不到宠物根容器。
    // 字号固定 px——配置的 font.size 只作用于气泡与悬浮提示。
    "font-family:var(--dsh-pet-font-family,'ShangshouSoftCandy','Yuanti SC','YouYuan','\u5E7C\u5706','Comic Sans MS','PingFang SC','Microsoft YaHei',sans-serif);}",
    ".dsh-pet-score.is-in{animation:dshPetScorePop .28s ease}",
    ".dsh-pet-score-val{font-size:22px;line-height:1.25;font-weight:700;color:#ff8f00;font-variant-numeric:tabular-nums}",
    ".dsh-pet-score-sub{font-size:11px;line-height:1.4;color:rgba(43,43,43,.6);margin-top:2px;white-space:nowrap}",
    // 粒子层：整屏固定、不挡交互；粒子为绝对定位小圆点，位移与透明度由 rAF 直接写
    ".dsh-pet-score-burst{position:fixed;inset:0;pointer-events:none;z-index:2147483002}",
    ".dsh-pet-score-particle{position:absolute;border-radius:50%;pointer-events:none}",
    "@keyframes dshPetScorePop{from{transform:scale(.6);opacity:0}to{transform:scale(1);opacity:1}}"
  ].join("");
  var scoreCssInjected = false;
  function injectScoreCss() {
    if (scoreCssInjected || typeof document === "undefined") return;
    scoreCssInjected = true;
    const tag = document.createElement("style");
    tag.dataset.plugin = "dsh-pet";
    tag.dataset.pluginCss = "dsh-pet/score";
    tag.textContent = SCORE_POPUP_CSS;
    document.head.appendChild(tag);
  }
  var BURST_COUNT = 20;
  var BURST_SPEED_MIN = 120;
  var BURST_SPEED_MAX = 460;
  var BURST_GRAVITY = 700;
  var BURST_LIFE_MIN = 500;
  var BURST_LIFE_MAX = 900;
  var BURST_RADIUS_MIN = 3;
  var BURST_RADIUS_MAX = 7;
  var BURST_COLORS = ["#ffb300", "#ff8f00", "#ff7043", "#f4511e", "#ffc400", "#ffd54f", "#ef5350"];
  function spawnScoreBurst(x, y) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    injectScoreCss();
    const root = document.createElement("div");
    root.className = "dsh-pet-score-burst";
    document.body.appendChild(root);
    const parts = [];
    for (let i = 0; i < BURST_COUNT; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = BURST_SPEED_MIN + Math.random() * (BURST_SPEED_MAX - BURST_SPEED_MIN);
      const r = BURST_RADIUS_MIN + Math.random() * (BURST_RADIUS_MAX - BURST_RADIUS_MIN);
      const el = document.createElement("div");
      el.className = "dsh-pet-score-particle";
      el.style.left = x + "px";
      el.style.top = y + "px";
      el.style.width = r * 2 + "px";
      el.style.height = r * 2 + "px";
      el.style.background = BURST_COLORS[Math.floor(Math.random() * BURST_COLORS.length)];
      root.appendChild(el);
      parts.push({
        el,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 80,
        t0: performance.now(),
        life: BURST_LIFE_MIN + Math.random() * (BURST_LIFE_MAX - BURST_LIFE_MIN)
      });
    }
    const step = () => {
      const now = performance.now();
      let alive = false;
      for (const p of parts) {
        const tSec = (now - p.t0) / 1e3;
        const lifeRatio = (now - p.t0) / p.life;
        if (lifeRatio >= 1) continue;
        alive = true;
        p.el.style.transform = "translate(" + p.vx * tSec + "px," + (p.vy * tSec + 0.5 * BURST_GRAVITY * tSec * tSec) + "px)";
        p.el.style.opacity = String(Math.max(0, 1 - lifeRatio));
      }
      if (alive) requestAnimationFrame(step);
      else root.remove();
    };
    requestAnimationFrame(step);
  }
  function mountScorePopup(opts) {
    injectScoreCss();
    const x = opts.x;
    const y = opts.y;
    const root = document.createElement("div");
    root.className = "dsh-pet-score";
    const val = document.createElement("div");
    val.className = "dsh-pet-score-val";
    val.textContent = "+" + opts.score;
    const sub = document.createElement("div");
    sub.className = "dsh-pet-score-sub";
    sub.textContent = "\u901F\u5EA6 " + Math.round(opts.speed) + " \xB7 \u5927\u5C0F " + Math.round(opts.size);
    root.appendChild(val);
    root.appendChild(sub);
    document.body.appendChild(root);
    const rr = root.getBoundingClientRect();
    root.style.left = Math.max(4, Math.min(x - rr.width / 2, window.innerWidth - rr.width - 4)) + "px";
    root.style.top = Math.max(4, y - rr.height - 14) + "px";
    void root.offsetWidth;
    root.classList.add("is-in");
    let closed = false;
    let timer = null;
    const close = () => {
      if (closed) return;
      closed = true;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      document.removeEventListener("mousedown", onDocPointerDown, true);
      document.removeEventListener("keydown", onDocKeyDown, true);
      root.remove();
      if (opts.onClose) opts.onClose();
    };
    const mountedAt = performance.now();
    let graceConsumed = false;
    const onDocPointerDown = (e) => {
      if (closed) return;
      if (!graceConsumed) {
        graceConsumed = true;
        if (e.timeStamp - mountedAt < 300) return;
      }
      if (root.contains(e.target)) return;
      close();
    };
    const onDocKeyDown = (e) => {
      if (closed) return;
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDocPointerDown, true);
    document.addEventListener("keydown", onDocKeyDown, true);
    timer = window.setTimeout(close, SCORE_POPUP_DURATION_MS);
    return { el: root, close };
  }

  // vendor/dsh-pet/src/shared/work-status.ts
  var WORK_STATUS_STATES = ["thinking", "working", "result", "waiting", "success", "error"];
  var WORK_STATUS_INDEX = {
    thinking: 0,
    // turn/start → 思考
    working: 1,
    // tool/call → 工作
    result: 2,
    // tool/result → 整理
    waiting: 3,
    // approval/asked → 等待
    success: 4,
    // turn/end completed → 完成
    error: 5
    // turn/end error/max-tokens → 出错
  };
  function toWorkStatus(raw) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw;
    const state = r.state === null || typeof r.state === "string" && WORK_STATUS_STATES.includes(r.state) ? r.state : null;
    const sessionId = typeof r.sessionId === "string" && r.sessionId !== "" && r.sessionId !== "unknown" ? r.sessionId : null;
    return { state, task: typeof r.task === "string" ? r.task : null, sessionId };
  }

  // vendor/dsh-pet/src/shared/state.ts
  function normLeaf(value) {
    if (!value || typeof value !== "object") return null;
    const leaf2 = value;
    if (typeof leaf2.counter !== "number" || !Number.isFinite(leaf2.counter)) return null;
    return { counter: leaf2.counter, data: leaf2.data ?? null };
  }
  async function fetchState(baseUrl = ROUTE_PATH + "/state", wait) {
    try {
      const url = wait ? `${baseUrl}?since=${wait.since}&timeout=${wait.timeoutMs}` : baseUrl;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return null;
      const raw = await res.json().catch(() => null);
      if (!raw || typeof raw !== "object" || raw.ok === false) return null;
      const sections = {};
      const rawSections = raw.sections && typeof raw.sections === "object" ? raw.sections : {};
      for (const [name, value] of Object.entries(rawSections)) {
        const leaf2 = normLeaf(value);
        if (leaf2) sections[name] = leaf2;
      }
      const pets = {};
      const rawPets = raw.pets && typeof raw.pets === "object" ? raw.pets : {};
      for (const [petId, entry] of Object.entries(rawPets)) {
        if (!entry || typeof entry !== "object") continue;
        const leaves = {};
        for (const [name, value] of Object.entries(entry)) {
          const leaf2 = normLeaf(value);
          if (leaf2) leaves[name] = leaf2;
        }
        pets[petId] = leaves;
      }
      return {
        counter: typeof raw.counter === "number" && Number.isFinite(raw.counter) ? raw.counter : void 0,
        sections,
        pets
      };
    } catch {
      return null;
    }
  }
  function* walkLeaves(s) {
    for (const [name, leaf2] of Object.entries(s.sections ?? {})) yield ["sections." + name, leaf2];
    for (const [petId, leaves] of Object.entries(s.pets ?? {})) {
      for (const [name, leaf2] of Object.entries(leaves ?? {})) yield ["pets." + petId + "." + name, leaf2];
    }
  }
  function flattenCounters(s) {
    const out = {};
    for (const [path, leaf2] of walkLeaves(s)) out[path] = leaf2.counter;
    return out;
  }
  function takeChanged(s, baseline) {
    const out = [];
    for (const [path, leaf2] of walkLeaves(s)) {
      if (baseline[path] === leaf2.counter) continue;
      baseline[path] = leaf2.counter;
      out.push({ path, leaf: leaf2 });
    }
    return out;
  }
  var SECTION_LEAF_NAMES = ["config", "balance", "workStatus", "notify", "menu", "focusSession", "env", "pairScene"];
  var PET_LEAF_NAMES = ["say", "anim", "position", "throw", "lock", "sleep"];
  function isSectionLeafName(name) {
    return SECTION_LEAF_NAMES.includes(name);
  }
  function isPetLeafName(name) {
    return PET_LEAF_NAMES.includes(name);
  }
  function resolveLeafPath(path) {
    if (path.startsWith("sections.")) {
      const name2 = path.slice("sections.".length);
      return isSectionLeafName(name2) ? { where: "section", name: name2 } : null;
    }
    if (!path.startsWith("pets.")) return null;
    const rest = path.slice("pets.".length);
    const dot2 = rest.lastIndexOf(".");
    if (dot2 <= 0) return null;
    const name = rest.slice(dot2 + 1);
    return isPetLeafName(name) ? { where: "pet", name, petId: rest.slice(0, dot2) } : null;
  }
  function readBalance(leaf2) {
    const state = toBalanceState(leaf2.data);
    if (!state) return null;
    const manual = leaf2.data.manual === true;
    const rawPetId = leaf2.data.petId;
    const petId = typeof rawPetId === "string" && rawPetId !== "" ? rawPetId : void 0;
    return petId === void 0 ? { state, manual } : { state, manual, petId };
  }
  function readSay(leaf2) {
    if (!leaf2.data || typeof leaf2.data !== "object") return null;
    const d = leaf2.data;
    if (d.clear === true) return { kind: "clear" };
    if (typeof d.text !== "string" || !d.text) return null;
    return {
      kind: "say",
      text: d.text,
      image: typeof d.image === "string" ? d.image : void 0,
      // 第三方给的配图地址（完整 URL，scheme 已由宿主卡在 http/https）。与 image 并列、互斥，
      // 消费端有 url 就用 url，否则拼表情包路径——判别位在字段名上，见 SayCue 的说明。
      url: typeof d.url === "string" ? d.url : void 0,
      // 只认 ≥0 的有限数：非法值当没给（写端已校验，这里只是防御，不让脏数据毁掉整拍）
      duration: typeof d.duration === "number" && Number.isFinite(d.duration) && d.duration >= 0 ? d.duration : void 0,
      anim: typeof d.anim === "boolean" ? d.anim : void 0,
      // 只认两个合法字面量：写错的一端名等于「不指定」，消费端据此不念
      voiceTo: d.voiceTo === "web" || d.voiceTo === "desktop" ? d.voiceTo : void 0
    };
  }
  function readWorkStatus(leaf2) {
    return toWorkStatus(leaf2.data);
  }
  function readEnv(leaf2) {
    if (!leaf2.data || typeof leaf2.data !== "object") return null;
    const d = leaf2.data;
    if (typeof d.petId !== "string" || d.petId === "") return null;
    if (typeof d.ts !== "number" || !Number.isFinite(d.ts)) return null;
    const weather = d.weather === void 0 ? void 0 : envWeatherOf(d.weather);
    if (d.weather !== void 0 && weather === void 0) return null;
    return {
      ...typeof d.region === "string" && d.region !== "" ? { region: d.region } : {},
      ...typeof d.city === "string" && d.city !== "" ? { city: d.city } : {},
      ...weather === void 0 ? {} : { weather },
      petId: d.petId,
      ts: d.ts
    };
  }
  function envWeatherOf(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return void 0;
    const w = value;
    const num = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
    const city = typeof w.city === "string" ? w.city : void 0;
    const summary = typeof w.summary === "string" ? w.summary : void 0;
    const observedAt = typeof w.observedAt === "string" ? w.observedAt : void 0;
    const temperatureC = num(w.temperatureC);
    const apparentC = num(w.apparentC);
    const humidityPercent = num(w.humidityPercent);
    const windKph = num(w.windKph);
    const code = num(w.code);
    if (city === void 0 || summary === void 0 || observedAt === void 0 || temperatureC === void 0 || apparentC === void 0 || humidityPercent === void 0 || windKph === void 0 || code === void 0) {
      return void 0;
    }
    return { city, summary, temperatureC, apparentC, humidityPercent, windKph, code, observedAt };
  }
  function readAnim(leaf2) {
    if (!leaf2.data || typeof leaf2.data !== "object") return null;
    const d = leaf2.data;
    const name = typeof d.name === "string" && d.name ? d.name : void 0;
    const url = typeof d.url === "string" && d.url ? d.url : void 0;
    if (name === void 0 && url === void 0) return null;
    return {
      name,
      url,
      playbackId: typeof d.playbackId === "string" && d.playbackId ? d.playbackId : void 0,
      // 朝向：只认两个字面量，其余（含缺省、老宿主、脏值）一律 undefined = 不动朝向
      facing: d.facing === "left" || d.facing === "right" ? d.facing : void 0
    };
  }
  function readLock(leaf2) {
    if (!leaf2.data || typeof leaf2.data !== "object") return null;
    const d = leaf2.data;
    if (d.locked === false) return { locked: false };
    if (d.locked !== true) return null;
    if (typeof d.expiresAt !== "number" || !Number.isFinite(d.expiresAt)) return null;
    return { locked: true, expiresAt: d.expiresAt };
  }
  function readSleep(leaf2) {
    if (!leaf2.data || typeof leaf2.data !== "object") return null;
    const d = leaf2.data;
    if (d.sleeping === false) return { sleeping: false };
    if (d.sleeping !== true) return null;
    for (const name of [d.start, d.loop, d.end]) {
      if (typeof name !== "string" || name === "") return null;
    }
    return { sleeping: true, start: d.start, loop: d.loop, end: d.end };
  }
  function readPosition(leaf2) {
    if (!leaf2.data || typeof leaf2.data !== "object") return null;
    const d = leaf2.data;
    if (typeof d.x !== "number" || !Number.isFinite(d.x)) return null;
    if (typeof d.y !== "number" || !Number.isFinite(d.y)) return null;
    if (d.mode !== "instant" && d.mode !== "spring" && d.mode !== "line") return null;
    if (d.mode === "line") {
      if (typeof d.duration !== "number" || !Number.isFinite(d.duration) || d.duration < 0) return null;
      return { x: d.x, y: d.y, mode: "line", duration: d.duration };
    }
    return { x: d.x, y: d.y, mode: d.mode, duration: 0 };
  }
  function readThrow(leaf2) {
    if (!leaf2.data || typeof leaf2.data !== "object") return null;
    const d = leaf2.data;
    if (typeof d.angle !== "number" || !Number.isFinite(d.angle)) return null;
    if (typeof d.power !== "number" || !Number.isFinite(d.power) || d.power <= 0) return null;
    return { angle: d.angle, power: d.power };
  }
  async function postAction(baseUrl, body) {
    try {
      const res = await fetch(baseUrl, {
        method: "POST",
        ...body === void 0 ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => null);
      return data?.ok === true;
    } catch {
      return false;
    }
  }

  // vendor/dsh-pet/src/shared/env-icon.ts
  var line = (x1, y1, x2, y2) => ({ kind: "line", x1, y1, x2, y2 });
  var dot = (cx, cy, r) => ({ kind: "circle", cx, cy, r });
  var CLOUD = {
    kind: "path",
    d: "M8.4 18h9.1a3.5 3.5 0 0 0 .3-6.98A4.7 4.7 0 0 0 9 10.4 3.1 3.1 0 0 0 8.4 18z"
  };
  var CLOUD_SM = {
    kind: "path",
    d: "M10.6 18.2h7.5a3 3 0 0 0 .3-6A4 4 0 0 0 11.1 11.6a2.8 2.8 0 0 0-.5 6.6z"
  };
  var CLOUD_LG = {
    kind: "path",
    d: "M7.6 18.4h10.2a3.8 3.8 0 0 0 .4-7.6A5 5 0 0 0 8.6 10.2 3.4 3.4 0 0 0 7.6 18.4z"
  };
  var SUN = [
    dot(12, 12, 4),
    line(12, 3.4, 12, 5.4),
    line(12, 18.6, 12, 20.6),
    line(3.4, 12, 5.4, 12),
    line(18.6, 12, 20.6, 12),
    line(5.9, 5.9, 7.3, 7.3),
    line(18.2, 5.9, 16.7, 7.3),
    line(5.9, 18.2, 7.3, 16.7),
    line(18.2, 18.2, 16.7, 16.7)
  ];
  var SUN_CORNER = [
    dot(8, 7.6, 2.5),
    line(8, 3.1, 8, 4.6),
    line(3.5, 7.6, 5, 7.6),
    line(4.9, 4.5, 5.9, 5.5),
    line(11.1, 4.5, 10.1, 5.5)
  ];
  var FOG = [line(7.6, 19.4, 16.4, 19.4), line(9.2, 21.4, 14.8, 21.4)];
  var DRIZZLE_2 = [line(10, 19.4, 9.4, 20.9), line(13.4, 19.4, 12.8, 20.9)];
  var DRIZZLE_3 = [
    line(9.4, 19.4, 8.8, 21),
    line(12, 19.4, 11.4, 21),
    line(14.6, 19.4, 14, 21)
  ];
  var DRIZZLE_4 = [
    line(8.6, 19.4, 8.1, 20.6),
    line(11, 19.4, 10.5, 20.6),
    line(13.4, 19.4, 12.9, 20.6),
    line(15.8, 19.4, 15.3, 20.6)
  ];
  var RAIN_3 = [
    line(9.4, 19.4, 8.4, 21.8),
    line(12, 19.4, 11, 21.8),
    line(14.6, 19.4, 13.6, 21.8)
  ];
  var RAIN_4 = [
    line(8.6, 19.2, 7.5, 22),
    line(11.2, 19.2, 10.1, 22),
    line(13.8, 19.2, 12.7, 22),
    line(16.4, 19.2, 15.3, 22)
  ];
  var RAIN_5 = [
    line(7.6, 19, 6.6, 21.6),
    line(9.8, 19, 8.8, 21.6),
    line(12, 19, 11, 22),
    line(14.2, 19, 13.2, 21.6),
    line(16.4, 19, 15.4, 21.6)
  ];
  var SNOW_3 = [dot(9.6, 20.4, 0.95), dot(12.4, 21.4, 0.95), dot(15.2, 20.4, 0.95)];
  var SNOW_5 = [
    dot(8.6, 19.8, 0.8),
    dot(11.2, 20.8, 0.8),
    dot(13.6, 19.8, 0.8),
    dot(16, 20.8, 0.8),
    dot(13.6, 22, 0.8)
  ];
  var SNOW_6 = [
    dot(8, 19.6, 0.75),
    dot(10.4, 20.6, 0.75),
    dot(12.8, 19.6, 0.75),
    dot(15.2, 20.6, 0.75),
    dot(17.6, 19.6, 0.75),
    dot(12.8, 21.8, 0.75)
  ];
  var GRAIN = [dot(10.4, 20.6, 0.7), dot(13.6, 21.2, 0.7)];
  var ICE = [dot(18.6, 20.2, 0.95)];
  var BOLT = { kind: "path", d: "M12.8 12.6l-2.6 4.6h2.2l-1.1 3.8 4.2-5.6h-2.2l1.4-2.8z" };
  var HAIL_1 = [dot(9.4, 21.2, 0.9)];
  var HAIL_2 = [dot(9.4, 21.2, 0.9), dot(14.4, 21.6, 0.9)];
  var ICONS = /* @__PURE__ */ new Map([
    [0, SUN],
    [1, [...SUN_CORNER, CLOUD_SM]],
    [2, [...SUN_CORNER, CLOUD_LG]],
    [3, [CLOUD]],
    [45, [CLOUD, ...FOG]],
    [48, [CLOUD, ...FOG, ...ICE]],
    [51, [CLOUD, ...DRIZZLE_2]],
    [53, [CLOUD, ...DRIZZLE_3]],
    [55, [CLOUD, ...DRIZZLE_4]],
    [56, [CLOUD, ...DRIZZLE_3, ...ICE]],
    [57, [CLOUD, ...DRIZZLE_4, ...ICE]],
    [61, [CLOUD, ...RAIN_3]],
    [63, [CLOUD, ...RAIN_4]],
    [65, [CLOUD, ...RAIN_5]],
    [66, [CLOUD, ...RAIN_3, ...ICE]],
    [67, [CLOUD, ...RAIN_4, ...ICE]],
    [71, [CLOUD, ...SNOW_3]],
    [73, [CLOUD, ...SNOW_5]],
    [75, [CLOUD, ...SNOW_6]],
    [77, [CLOUD, ...GRAIN]],
    [80, [...SUN_CORNER, CLOUD_SM, ...DRIZZLE_2]],
    [81, [...SUN_CORNER, CLOUD_SM, ...DRIZZLE_3]],
    [82, [...SUN_CORNER, CLOUD_SM, ...DRIZZLE_4]],
    [85, [...SUN_CORNER, CLOUD_SM, ...SNOW_3]],
    [86, [...SUN_CORNER, CLOUD_SM, ...SNOW_5]],
    [95, [CLOUD, BOLT]],
    [96, [CLOUD, BOLT, ...HAIL_1]],
    [99, [CLOUD, BOLT, ...HAIL_2]]
  ]);
  var FALLBACK = [CLOUD];
  function envIconShapes(code) {
    return ICONS.get(code) ?? FALLBACK;
  }

  // vendor/dsh-pet/src/shared/env-view.ts
  function numText(value) {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }
  function observedTimeOf(raw) {
    if (!raw.includes("T")) return void 0;
    const time = raw.split("T")[1] ?? "";
    return time.slice(0, 5) === "" ? void 0 : time.slice(0, 5);
  }
  function envBubbleView(state) {
    const place = [state.region ?? "", state.city ?? ""].filter((part) => part !== "").join("");
    const title = place === "" ? "\u5929\u6C14" : place;
    const weather = state.weather;
    if (weather === void 0) return { title, rows: [], emptyText: "\u6682\u65F6\u67E5\u4E0D\u5230\u5929\u6C14" };
    const observed = observedTimeOf(weather.observedAt);
    return {
      title,
      icon: envIconShapes(weather.code),
      temperature: numText(weather.temperatureC) + "\xB0C",
      summary: weather.summary,
      rows: [
        { label: "\u4F53\u611F", value: numText(weather.apparentC) + "\xB0C" },
        { label: "\u6E7F\u5EA6", value: numText(weather.humidityPercent) + "%" },
        { label: "\u98CE\u901F", value: numText(weather.windKph) + " km/h" }
      ],
      ...observed === void 0 ? {} : { footer: "\u89C2\u6D4B " + observed }
    };
  }

  // vendor/dsh-pet/src/shared/bubble-hold.ts
  var BUBBLE_HOLD_TAIL_MS = 1500;
  var BUBBLE_HOLD_MAX_MS = 5e4;
  function utteranceToHold(event) {
    return { kind: event.kind === "start" ? "hold" : "release", seq: event.seq };
  }
  var BUBBLE_HOLD_IDLE = { on: false, delayMs: null, holdSeq: null };
  function reduceBubbleHold(state, event) {
    if (event.kind === "show") return { delayMs: Math.max(0, event.durationMs), holdSeq: null, on: true };
    if (event.kind === "clear") return BUBBLE_HOLD_IDLE;
    if (event.kind === "hide") return state.on ? BUBBLE_HOLD_IDLE : state;
    if (!state.on) return state;
    if (event.kind === "hold") {
      if (state.holdSeq === event.seq) return state;
      return { delayMs: BUBBLE_HOLD_MAX_MS, holdSeq: event.seq, on: true };
    }
    if (state.holdSeq !== event.seq) return state;
    return { delayMs: BUBBLE_HOLD_TAIL_MS, holdSeq: null, on: true };
  }

  // vendor/dsh-pet/src/shared/sleep-hotkey.ts
  var SLEEP_HOTKEY_HINT = "Z \u952E";
  function isSleepHotkey(e) {
    return isBareKey(e, "z");
  }

  // vendor/dsh-pet/src/shared/todo/types.ts
  function numberOr(raw, fallback) {
    return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
  }
  function parseTodoItem(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = raw;
    if (typeof record.id !== "string" || record.id === "") return null;
    if (typeof record.text !== "string") return null;
    const dueAt = record.dueAt === null || record.dueAt === void 0 ? null : typeof record.dueAt === "number" && Number.isFinite(record.dueAt) ? record.dueAt : void 0;
    if (dueAt === void 0) return null;
    return {
      id: record.id,
      text: record.text,
      dueAt,
      done: record.done === true,
      createdAt: numberOr(record.createdAt, 0),
      updatedAt: numberOr(record.updatedAt, 0),
      completedAt: typeof record.completedAt === "number" ? record.completedAt : null
    };
  }
  function parseTodoList(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      const todo = parseTodoItem(item);
      if (todo !== null) out.push(todo);
    }
    return out;
  }
  function sortTodoItems(list) {
    return [...list].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.done) return (b.completedAt ?? 0) - (a.completedAt ?? 0);
      const aDue = a.dueAt ?? Number.POSITIVE_INFINITY;
      const bDue = b.dueAt ?? Number.POSITIVE_INFINITY;
      if (aDue !== bDue) return aDue - bDue;
      return a.createdAt - b.createdAt;
    });
  }

  // vendor/dsh-pet/src/shared/todo/api.ts
  var TODOS_PATH = ROUTE_PATH + "/todos";
  async function send(url, method, body) {
    try {
      const response = await fetch(url, {
        method,
        cache: "no-store",
        ...body === void 0 ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) return { failed: true, message: `\u8BF7\u6C42\u5931\u8D25\uFF08HTTP ${response.status}\uFF09` };
      if (payload === null) return { failed: true, message: "\u54CD\u5E94\u4E0D\u662F JSON" };
      if (payload.ok === false) {
        const reason = typeof payload.message === "string" ? payload.message : payload.reason;
        return { failed: true, message: typeof reason === "string" && reason !== "" ? reason : "\u8BF7\u6C42\u88AB\u62D2\u7EDD" };
      }
      return { failed: false, body: payload };
    } catch (error) {
      return { failed: true, message: "\u8FDE\u4E0D\u4E0A\u684C\u5BA0\u670D\u52A1\uFF1A" + (error instanceof Error ? error.message : String(error)) };
    }
  }
  function readTodo(body) {
    const todo = parseTodoItem(body.todo);
    return todo === null ? { ok: false, message: "\u54CD\u5E94\u91CC\u6CA1\u6709\u6709\u6548\u7684\u5F85\u529E" } : { ok: true, value: todo };
  }
  async function loadTodos(baseUrl = TODOS_PATH) {
    const result = await send(baseUrl, "GET");
    if (result.failed) return { ok: false, message: result.message };
    return { ok: true, value: parseTodoList(result.body.todos) };
  }
  async function addTodo(text, dueAt, baseUrl = TODOS_PATH) {
    const result = await send(baseUrl, "POST", { text, dueAt });
    if (result.failed) return { ok: false, message: result.message };
    return readTodo(result.body);
  }
  async function patchTodo(id, patch, baseUrl = TODOS_PATH) {
    const result = await send(baseUrl + "/" + encodeURIComponent(id), "PATCH", patch);
    if (result.failed) return { ok: false, message: result.message };
    return readTodo(result.body);
  }
  async function removeTodo(id, baseUrl = TODOS_PATH) {
    const result = await send(baseUrl + "/" + encodeURIComponent(id), "DELETE");
    if (result.failed) return { ok: false, message: result.message };
    return { ok: true, value: typeof result.body.removed === "number" ? result.body.removed : 0 };
  }

  // vendor/dsh-pet/src/shared/todo/format.ts
  var MINUTE_MS = 60 * 1e3;
  var HOUR_MS = 60 * MINUTE_MS;
  var DAY_MS = 24 * HOUR_MS;
  var WEEKDAYS = ["\u5468\u65E5", "\u5468\u4E00", "\u5468\u4E8C", "\u5468\u4E09", "\u5468\u56DB", "\u5468\u4E94", "\u5468\u516D"];
  function pad2(value) {
    return String(value).padStart(2, "0");
  }
  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  }
  function dayDiff(target, base) {
    return Math.round((startOfDay(target) - startOfDay(base)) / DAY_MS);
  }
  function spanText(ms) {
    const minutes = Math.max(1, Math.round(Math.abs(ms) / MINUTE_MS));
    if (minutes < 60) return `${minutes}\u5206\u949F`;
    const hours = Math.max(1, Math.round(minutes / 60));
    if (hours < 24) return `${hours}\u5C0F\u65F6`;
    return `${Math.max(1, Math.round(hours / 24))}\u5929`;
  }
  function dueLabel(dueAt, now) {
    if (dueAt === null) return "\u65E0\u671F\u9650";
    const due = new Date(dueAt);
    const clock = `${pad2(due.getHours())}:${pad2(due.getMinutes())}`;
    const days = dayDiff(due, new Date(now));
    if (days === 0) return `\u4ECA\u5929 ${clock}`;
    if (days === 1) return `\u660E\u5929 ${clock}`;
    if (days === 2) return `\u540E\u5929 ${clock}`;
    if (days > 2 && days < 7) return `${WEEKDAYS[due.getDay()]} ${clock}`;
    return `${due.getMonth() + 1}\u6708${due.getDate()}\u65E5 ${clock}`;
  }
  function remainingLabel(dueAt, now) {
    if (dueAt === null) return "";
    if (dueAt <= now) return `\u5DF2\u903E\u671F${spanText(now - dueAt)}`;
    return `\u8FD8\u5269${spanText(dueAt - now)}`;
  }
  function todoUrgency(dueAt, now) {
    if (dueAt === null) return "undated";
    const remaining = dueAt - now;
    if (remaining <= 0) return "overdue";
    if (remaining <= 6 * HOUR_MS) return "soon";
    if (remaining <= DAY_MS) return "today";
    return "later";
  }
  function metaLabel(todo, now) {
    if (todo.done) {
      return todo.dueAt === null ? "\u5DF2\u5B8C\u6210" : `\u5DF2\u5B8C\u6210 \xB7 ${dueLabel(todo.dueAt, now)}`;
    }
    if (todo.dueAt === null) return "\u65E0\u671F\u9650";
    const relative = remainingLabel(todo.dueAt, now);
    if (todo.dueAt <= now) return relative;
    return `${dueLabel(todo.dueAt, now)} \xB7 ${relative}`;
  }
  function formatDateTimeLocal(ms) {
    const date = new Date(ms);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  function parseDateTimeLocal(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const date = new Date(year, month - 1, day, hour, minute, 0, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date.getTime();
  }

  // vendor/dsh-pet/src/shared/todo/calendar.ts
  function monthCells(year, month) {
    const first = new Date(year, month, 1);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    const rows = Math.ceil((lead + days) / 7);
    const cells = [];
    for (let i = 0; i < rows * 7; i++) {
      const date = new Date(year, month, 1 - lead + i);
      cells.push({ date, out: date.getMonth() !== month });
    }
    return cells;
  }

  // vendor/dsh-pet/src/shared/todo/due-picker.ts
  var WEEK_HEAD = ["\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94", "\u516D", "\u65E5"];
  var MINUTE_STEP = 5;
  var DEFAULT_HOUR = 9;
  function pad22(value) {
    return String(value).padStart(2, "0");
  }
  function make(tag, className) {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  }
  function makeButton(className, text) {
    const button = make("button", className);
    button.type = "button";
    if (text !== void 0) button.textContent = text;
    return button;
  }
  function buildPickerDom() {
    const el = makeButton("dsh-pet-todo-due", "\u65E0\u671F\u9650");
    el.setAttribute("aria-haspopup", "dialog");
    el.setAttribute("aria-expanded", "false");
    el.setAttribute("aria-label", "\u63D0\u9192\u65F6\u95F4\uFF08\u53EF\u9009\uFF09");
    const calendar = make("div", "dsh-pet-todo-cal");
    calendar.setAttribute("role", "dialog");
    calendar.setAttribute("aria-label", "\u9009\u62E9\u63D0\u9192\u65F6\u95F4");
    const head = make("div", "dsh-pet-todo-cal-head");
    const prev = makeButton("dsh-pet-todo-cal-nav", "\u2039");
    prev.dataset.act = "prev";
    prev.setAttribute("aria-label", "\u4E0A\u4E2A\u6708");
    const title = make("span", "dsh-pet-todo-cal-title");
    const next = makeButton("dsh-pet-todo-cal-nav", "\u203A");
    next.dataset.act = "next";
    next.setAttribute("aria-label", "\u4E0B\u4E2A\u6708");
    head.append(prev, title, next);
    const week = make("div", "dsh-pet-todo-cal-week");
    for (const name of WEEK_HEAD) {
      const cell = make("span", "");
      cell.textContent = name;
      week.appendChild(cell);
    }
    const grid = make("div", "dsh-pet-todo-cal-grid");
    const foot = make("div", "dsh-pet-todo-cal-foot");
    const today = makeButton("dsh-pet-todo-cal-act", "\u4ECA\u5929");
    today.dataset.act = "today";
    const clear = makeButton("dsh-pet-todo-cal-act", "\u6E05\u9664");
    clear.dataset.act = "clear";
    const grow = make("span", "dsh-pet-todo-cal-grow");
    const hourChip = makeButton("dsh-pet-todo-cal-chip", "09");
    hourChip.dataset.act = "hour";
    hourChip.setAttribute("aria-label", "\u9009\u62E9\u5C0F\u65F6");
    const colon = make("span", "dsh-pet-todo-cal-colon");
    colon.textContent = ":";
    const minuteChip = makeButton("dsh-pet-todo-cal-chip", "00");
    minuteChip.dataset.act = "minute";
    minuteChip.setAttribute("aria-label", "\u9009\u62E9\u5206\u949F");
    const done = makeButton("dsh-pet-todo-cal-act", "\u5B8C\u6210");
    done.dataset.act = "done";
    foot.append(today, clear, grow, hourChip, colon, minuteChip, done);
    calendar.append(head, week, grid, foot);
    return { el, calendar, prev, next, title, grid, hourChip, minuteChip };
  }
  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }
  function dueMs(state) {
    if (state.picked === null) return null;
    const { picked } = state;
    return new Date(picked.getFullYear(), picked.getMonth(), picked.getDate(), state.hour, state.minute).getTime();
  }
  function cellButton(text, selected) {
    const button = makeButton("dsh-pet-todo-cal-cell", text);
    button.classList.toggle("is-sel", selected);
    button.setAttribute("aria-pressed", String(selected));
    return button;
  }
  function renderDays(dom, state) {
    const today = /* @__PURE__ */ new Date();
    for (const cell of monthCells(state.view.getFullYear(), state.view.getMonth())) {
      const { date } = cell;
      const button = cellButton(String(date.getDate()), state.picked !== null && sameDay(state.picked, date));
      button.classList.toggle("is-out", cell.out);
      button.classList.toggle("is-today", sameDay(today, date));
      button.dataset.ts = String(date.getTime());
      button.setAttribute("aria-label", `${date.getMonth() + 1}\u6708${date.getDate()}\u65E5`);
      dom.grid.appendChild(button);
    }
  }
  function renderNumbers(dom, state) {
    const isHour = state.mode === "hour";
    const count = isHour ? 24 : 60;
    const step = isHour ? 1 : MINUTE_STEP;
    for (let value = 0; value < count; value += step) {
      const button = cellButton(pad22(value), (isHour ? state.hour : state.minute) === value);
      button.dataset.num = String(value);
      button.setAttribute("aria-label", `${value} ${isHour ? "\u65F6" : "\u5206"}`);
      dom.grid.appendChild(button);
    }
  }
  function syncPicker(dom, state) {
    const ms = dueMs(state);
    dom.el.textContent = ms === null ? "\u65E0\u671F\u9650" : dueLabel(ms, Date.now());
    dom.el.classList.toggle("is-set", ms !== null);
    dom.hourChip.textContent = pad22(state.hour);
    dom.minuteChip.textContent = pad22(state.minute);
    dom.hourChip.classList.toggle("is-on", state.mode === "hour");
    dom.minuteChip.classList.toggle("is-on", state.mode === "minute");
  }
  function renderPicker(dom, state) {
    const day = state.mode === "day";
    dom.title.textContent = day ? `${state.view.getFullYear()}\u5E74${state.view.getMonth() + 1}\u6708` : state.mode === "hour" ? "\u9009\u62E9\u5C0F\u65F6" : "\u9009\u62E9\u5206\u949F";
    dom.prev.hidden = !day;
    dom.next.hidden = !day;
    dom.grid.className = "dsh-pet-todo-cal-grid is-" + state.mode;
    dom.grid.textContent = "";
    if (day) renderDays(dom, state);
    else renderNumbers(dom, state);
    syncPicker(dom, state);
  }
  function pickDay(dom, state, date) {
    state.picked = date;
    state.view = new Date(date.getFullYear(), date.getMonth(), 1);
    state.mode = "day";
    renderPicker(dom, state);
  }
  function onCalendarClick(dom, state, button, close) {
    const { ts, num, act } = button.dataset;
    if (ts !== void 0) {
      pickDay(dom, state, new Date(Number(ts)));
      return;
    }
    if (num !== void 0) {
      if (state.mode === "hour") state.hour = Number(num);
      else state.minute = Number(num);
      state.mode = "day";
      renderPicker(dom, state);
      return;
    }
    if (act === "prev" || act === "next") {
      state.view = new Date(state.view.getFullYear(), state.view.getMonth() + (act === "prev" ? -1 : 1), 1);
      renderPicker(dom, state);
      return;
    }
    if (act === "hour" || act === "minute") {
      state.mode = state.mode === act ? "day" : act;
      renderPicker(dom, state);
      return;
    }
    if (act === "today") {
      const now = /* @__PURE__ */ new Date();
      pickDay(dom, state, new Date(now.getFullYear(), now.getMonth(), now.getDate()));
      return;
    }
    if (act === "clear") state.picked = null;
    renderPicker(dom, state);
    if (act === "clear" || act === "done") close();
  }
  function createDuePicker(options = {}) {
    const now = /* @__PURE__ */ new Date();
    const state = {
      picked: null,
      hour: DEFAULT_HOUR,
      minute: 0,
      view: new Date(now.getFullYear(), now.getMonth(), 1),
      mode: "day",
      open: false
    };
    const dom = buildPickerDom();
    const setOpen = (open) => {
      if (state.open === open) return;
      state.open = open;
      dom.el.setAttribute("aria-expanded", String(open));
      options.onOpenChange?.(open);
    };
    dom.el.addEventListener("click", () => {
      if (!state.open) {
        const anchor = state.picked ?? /* @__PURE__ */ new Date();
        state.view = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
        state.mode = "day";
        renderPicker(dom, state);
      }
      setOpen(!state.open);
    });
    dom.calendar.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (button !== null) onCalendarClick(dom, state, button, () => setOpen(false));
    });
    const onDocMouseDown = (event) => {
      if (!state.open) return;
      const target = event.target;
      if (target !== null && (dom.el.contains(target) || dom.calendar.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown, true);
    renderPicker(dom, state);
    return {
      el: dom.el,
      calendar: dom.calendar,
      value: () => {
        const ms = dueMs(state);
        return ms === null ? "" : formatDateTimeLocal(ms);
      },
      close: () => setOpen(false),
      reset: () => {
        state.picked = null;
        state.hour = DEFAULT_HOUR;
        state.minute = 0;
        state.mode = "day";
        renderPicker(dom, state);
        setOpen(false);
      },
      dispose: () => document.removeEventListener("mousedown", onDocMouseDown, true)
    };
  }

  // vendor/dsh-pet/src/shared/todo/render.ts
  var DELETE_ARM_MS = 2500;
  var EMPTY_TEXT = "\u8FD8\u6CA1\u6709\u5F85\u529E\u3002\u8BB0\u4E00\u4EF6\u8981\u505A\u7684\u4E8B\uFF0C\u5230\u70B9\u6211\u4F1A\u63D0\u9192\u4F60\uFF5E";
  var LIST_ROWS = 2;
  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== void 0) node.textContent = text;
    return node;
  }
  function fold(className, children) {
    const outer = element("div", "dsh-pet-todo-fold " + className);
    const clip = element("div", "dsh-pet-todo-foldClip");
    clip.append(...children);
    outer.appendChild(clip);
    return outer;
  }
  function createTodoPanelParts() {
    const root = element("div", "dsh-pet-todo");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "\u5F85\u529E\u4E8B\u9879");
    const head = element("div", "dsh-pet-todo-head");
    const title = element("span", "dsh-pet-todo-title", "\u5F85\u529E\u4E8B\u9879");
    const count = element("span", "dsh-pet-todo-count", "0 \u9879\u672A\u5B8C\u6210");
    count.setAttribute("aria-live", "polite");
    const closeButton = element("button", "dsh-pet-todo-close", "\u2715");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "\u5173\u95ED\u5F85\u529E\u9762\u677F");
    head.append(title, count, closeButton);
    const form = element("form", "dsh-pet-todo-form");
    const input = element("input", "dsh-pet-todo-input");
    input.type = "text";
    input.maxLength = 200;
    input.placeholder = "\u8BB0\u4E00\u4EF6\u8981\u505A\u7684\u4E8B\u2026";
    input.autocomplete = "off";
    input.setAttribute("aria-label", "\u5F85\u529E\u5185\u5BB9");
    const row = element("div", "dsh-pet-todo-row");
    const duePicker = createDuePicker({ onOpenChange: (open) => root.classList.toggle("is-picking", open) });
    const addButton = element("button", "dsh-pet-todo-add", "\u6DFB\u52A0");
    addButton.type = "submit";
    row.append(duePicker.el, addButton);
    form.append(input, row);
    const error = element("div", "dsh-pet-todo-err");
    error.hidden = true;
    const empty = element("div", "dsh-pet-todo-empty", EMPTY_TEXT);
    empty.hidden = true;
    const list = element("ul", "dsh-pet-todo-list");
    const hint = element("div", "dsh-pet-todo-hint", "\u79BB\u5230\u671F\u8D8A\u8FD1\uFF0C\u6211\u4F1A\u63D0\u9192\u5F97\u8D8A\u52E4\u5FEB\uFF5E");
    const lower = element("div", "dsh-pet-todo-lower");
    lower.append(fold("is-cal", [duePicker.calendar]), fold("is-list", [error, empty, list, hint]));
    root.append(head, form, lower);
    return { root, form, input, duePicker, addButton, list, empty, count, closeButton, error };
  }
  function capListHeight(list) {
    const first = list.firstElementChild;
    if (first === null) {
      list.style.maxHeight = "";
      return;
    }
    const rowHeight = first.getBoundingClientRect().height;
    if (rowHeight <= 0) return;
    const pad = parseFloat(getComputedStyle(list).paddingTop) || 0;
    list.style.maxHeight = rowHeight * LIST_ROWS + pad * 2 + "px";
  }
  function renderTodoList(parts, todos, handlers, now) {
    parts.list.textContent = "";
    const pending = todos.filter((todo) => !todo.done).length;
    parts.count.textContent = `${pending} \u9879\u672A\u5B8C\u6210`;
    parts.empty.textContent = EMPTY_TEXT;
    parts.empty.hidden = todos.length > 0;
    for (const todo of todos) parts.list.appendChild(renderItem(todo, handlers, now));
    capListHeight(parts.list);
  }
  function renderItem(todo, handlers, now) {
    const item = element("li", "dsh-pet-todo-item" + (todo.done ? " is-done" : ""));
    if (!todo.done) item.dataset.urgency = todoUrgency(todo.dueAt, now);
    const check = element("input", "dsh-pet-todo-check");
    check.type = "checkbox";
    check.checked = todo.done;
    check.setAttribute("aria-label", (todo.done ? "\u6807\u8BB0\u672A\u5B8C\u6210\uFF1A" : "\u6807\u8BB0\u5B8C\u6210\uFF1A") + todo.text);
    check.addEventListener("change", () => handlers.onToggle(todo, check.checked));
    const main = element("div", "dsh-pet-todo-main");
    const text = element("div", "dsh-pet-todo-text", todo.text);
    const meta = element("div", "dsh-pet-todo-meta", metaLabel(todo, now));
    main.append(text, meta);
    const remove = element("button", "dsh-pet-todo-del", "\u2715");
    remove.type = "button";
    remove.setAttribute("aria-label", "\u5220\u9664\uFF1A" + todo.text);
    remove.addEventListener("click", () => {
      if (remove.dataset.armed !== "1") {
        remove.dataset.armed = "1";
        remove.classList.add("is-armed");
        remove.textContent = "\u786E\u8BA4";
        window.setTimeout(() => {
          if (!remove.isConnected) return;
          delete remove.dataset.armed;
          remove.classList.remove("is-armed");
          remove.textContent = "\u2715";
        }, DELETE_ARM_MS);
        return;
      }
      handlers.onDelete(todo);
    });
    item.append(check, main, remove);
    return item;
  }
  function setTodoError(parts, message) {
    parts.error.hidden = message === null;
    parts.error.textContent = message ?? "";
  }
  function setTodoBusy(parts, busy) {
    parts.input.disabled = busy;
    parts.duePicker.el.disabled = busy;
    parts.addButton.disabled = busy;
  }

  // vendor/dsh-pet/src/shared/todo/styles.ts
  var TODO_FONT_SCALE = 0.618;
  var TODO_PANEL_METRICS = {
    /** 头部：上下内边距 + 标题行（行高 1.5 × 字号 1.077）。 */
    head: 0.769 + 0.615 + 1.077 * 1.5,
    /** 表单：正文框 + 间距 + 时间行 + 下内边距。 */
    form: 0.462 * 2 + 1.4 + 0.462 + (0.462 * 2 + 1.4) + 0.769,
    /** 清单态：上下内边距 + 两行条目（每行 = 内边距 + 正文 + 行距 + 时间标签）。 */
    list: 0.462 * 2 + 2 * (0.538 * 2 + 1.5 + 0.154 + 0.846 * 1.5),
    /** 底部提示。 */
    hint: 0.462 + 0.692 + 0.846 * 1.5,
    /** 日历态：内边距 + 标题行 + 星期行 + 六行日期 + 底部操作行 + 行间空隙。 */
    calendar: 1.077 + 1.077 * 1.5 + 0.846 * 1.5 + 6 * (1.4 + 0.231 * 2) + 5 * 0.154 + (0.923 * 1.5 + 0.462) + 0.308 * 3
  };
  var TODO_CSS = [
    // 气泡变体：两端气泡的基础类不同（网页 .dsh-pet-bubble / 桌面 .pet-bubble），所以并列两条提高特异性，
    // 不依赖注入顺序压过基础样式。宽度锚 --f（14.65 × 21.02 ≈ 308px），max() 给 220px 下限防止
    // 小字号下输入框与按钮挤成一列，max-width 再把整体夹回视口。
    ".dsh-pet-bubble.dsh-pet-todo-bubble,.pet-bubble.dsh-pet-todo-bubble{padding:0;",
    "width:max(220px,calc(var(--f)*14.65));max-width:calc(100vw - 16px);pointer-events:auto;cursor:default}",
    // 面板本体：只负责竖向排布，外框（底色/圆角/阴影/尾巴）全部交给气泡，圆角用 inherit 对齐。
    // 尺寸一律 em，基准是本行的 --t；自己改了 font-size 的元素内边距改用 calc(var(--t)*k)，
    // 否则 em 会按它自己的字号再缩一遍。
    ".dsh-pet-todo{--t:calc(var(--f)*" + TODO_FONT_SCALE + ");display:flex;flex-direction:column;",
    "box-sizing:border-box;border-radius:inherit;overflow:hidden;color:#2b2b2b;font-size:var(--t);",
    "line-height:1.5;user-select:none;",
    "font-family:var(--dsh-pet-font-family,'ShangshouSoftCandy','Yuanti SC','YouYuan','\u5E7C\u5706','Comic Sans MS','PingFang SC','Microsoft YaHei',sans-serif);",
    "}",
    ".dsh-pet-todo *{box-sizing:border-box}",
    ".dsh-pet-todo-head{display:flex;align-items:center;gap:.615em;padding:.769em .923em .615em}",
    ".dsh-pet-todo-title{flex:1;font-size:1.077em;font-weight:600}",
    ".dsh-pet-todo-count{color:rgba(43,43,43,.55);font-size:.923em}",
    ".dsh-pet-todo-close{border:none;background:transparent;color:rgba(43,43,43,.5);font-family:inherit;",
    "font-size:1em;line-height:1;padding:.308em .385em;border-radius:.462em;cursor:pointer}",
    ".dsh-pet-todo-close:hover{background:rgba(0,0,0,.06);color:rgba(43,43,43,.9)}",
    ".dsh-pet-todo-form{display:flex;flex-direction:column;gap:.462em;padding:0 .923em .769em;",
    "border-bottom:1px solid rgba(0,0,0,.07)}",
    ".dsh-pet-todo-input{width:100%;border:1px solid rgba(0,0,0,.12);border-radius:.615em;",
    "background:rgba(255,255,255,.9);padding:.462em .615em;font-size:1em;line-height:1.4;color:#2b2b2b;",
    "font-family:inherit;outline:none}",
    ".dsh-pet-todo-input:focus{border-color:rgba(64,128,255,.55);box-shadow:0 0 0 .154em rgba(64,128,255,.14)}",
    ".dsh-pet-todo-input::placeholder{color:rgba(43,43,43,.42)}",
    ".dsh-pet-todo-row{display:flex;align-items:center;gap:.462em}",
    // 到期按钮：长得像输入框，点开是自绘日历；没选时文字偏淡，选了转深。
    ".dsh-pet-todo-due{flex:1;min-width:0;text-align:left;border:1px solid rgba(0,0,0,.12);border-radius:.615em;",
    "background:rgba(255,255,255,.9);padding:.462em .615em;font-size:1em;line-height:1.4;font-family:inherit;",
    "color:rgba(43,43,43,.55);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".dsh-pet-todo-due:hover{border-color:rgba(64,128,255,.45)}",
    ".dsh-pet-todo-due.is-set{color:#2b2b2b}",
    '.dsh-pet-todo-due[aria-expanded="true"]{border-color:rgba(64,128,255,.55);',
    "box-shadow:0 0 0 .154em rgba(64,128,255,.14)}",
    ".dsh-pet-todo-add{border:none;border-radius:.615em;background:#4a7dff;color:#fff;font-size:1em;",
    "padding:.462em .923em;cursor:pointer;font-family:inherit;white-space:nowrap}",
    ".dsh-pet-todo-add:hover{background:#3a6ce8}",
    ".dsh-pet-todo-add:disabled,.dsh-pet-todo-input:disabled{opacity:.55;cursor:default}",
    // 内嵌日历：白底淡灰衬底，选中日实心主色，非本月日期变淡，今天描一圈。
    ".dsh-pet-todo-cal{display:flex;flex-direction:column;gap:.308em;",
    "padding:.462em .615em .615em;background:rgba(43,43,43,.025)}",
    ".dsh-pet-todo-cal-head{display:flex;align-items:center;gap:.308em}",
    ".dsh-pet-todo-cal-title{flex:1;text-align:center;font-size:1.077em;font-weight:600}",
    ".dsh-pet-todo-cal-nav{border:none;background:transparent;color:rgba(43,43,43,.55);font-family:inherit;",
    "font-size:1.154em;line-height:1;padding:.154em .385em;border-radius:.462em;cursor:pointer}",
    ".dsh-pet-todo-cal-nav:hover{background:rgba(0,0,0,.07);color:#2b2b2b}",
    ".dsh-pet-todo-cal-week,.dsh-pet-todo-cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:.154em}",
    // 日期行高固定，日历高度因此是常量（与 TODO_PANEL_METRICS.calendar 同源），折叠时才能算得准。
    ".dsh-pet-todo-cal-grid{grid-auto-rows:1.862em}",
    // 小时 24 格、分钟 12 格都排 6 列，行数少，整体居中。
    ".dsh-pet-todo-cal-grid.is-hour,.dsh-pet-todo-cal-grid.is-minute{grid-template-columns:repeat(6,1fr);",
    "grid-auto-rows:1.6em;align-content:center}",
    ".dsh-pet-todo-cal-week{font-size:.846em;line-height:1.5;color:rgba(43,43,43,.45);text-align:center}",
    ".dsh-pet-todo-cal-cell{border:none;background:transparent;font-family:inherit;font-size:1em;line-height:1.4;",
    "color:#2b2b2b;padding:.231em 0;border-radius:.462em;cursor:pointer;font-variant-numeric:tabular-nums}",
    ".dsh-pet-todo-cal-cell:hover{background:rgba(0,0,0,.06)}",
    ".dsh-pet-todo-cal-cell.is-out{color:rgba(43,43,43,.26)}",
    ".dsh-pet-todo-cal-cell.is-today{box-shadow:inset 0 0 0 1px rgba(74,125,255,.55)}",
    ".dsh-pet-todo-cal-cell.is-sel{background:#4a7dff;color:#fff;font-weight:600}",
    ".dsh-pet-todo-cal-foot{display:flex;align-items:center;gap:.308em}",
    ".dsh-pet-todo-cal-act{border:none;background:transparent;color:#4a7dff;font-family:inherit;font-size:.923em;",
    "line-height:1.5;padding:.231em .385em;border-radius:.462em;cursor:pointer}",
    ".dsh-pet-todo-cal-act:hover{background:rgba(74,125,255,.1)}",
    ".dsh-pet-todo-cal-grow{flex:1}",
    // 时/分标签：点开就是对应的数字网格，再点一次退回日期。
    ".dsh-pet-todo-cal-chip{border:1px solid rgba(0,0,0,.12);border-radius:.462em;background:rgba(255,255,255,.95);",
    "color:#2b2b2b;font-family:inherit;font-size:.923em;line-height:1.4;padding:.154em .385em;cursor:pointer;",
    "font-variant-numeric:tabular-nums}",
    ".dsh-pet-todo-cal-chip.is-on{border-color:rgba(74,125,255,.55);color:#4a7dff;",
    "box-shadow:0 0 0 .154em rgba(74,125,255,.14)}",
    ".dsh-pet-todo-cal-colon{color:rgba(43,43,43,.45)}",
    // 下半区：两块内容各占一个折叠区，谁出现谁展开，面板高度跟着内容走，不留空白。
    // 折叠用 grid-template-rows 的 0fr→1fr：内容高度是 auto 也能过渡，不用猜 max-height。
    ".dsh-pet-todo-lower{display:flex;flex-direction:column}",
    ".dsh-pet-todo-fold{display:grid;grid-template-rows:0fr;visibility:hidden;",
    "transition:grid-template-rows .18s ease,visibility 0s .18s}",
    ".dsh-pet-todo-fold>.dsh-pet-todo-foldClip{overflow:hidden;min-height:0}",
    ".dsh-pet-todo-fold.is-list{grid-template-rows:1fr;visibility:visible;transition-delay:0s}",
    ".dsh-pet-todo.is-picking .dsh-pet-todo-fold.is-cal{grid-template-rows:1fr;visibility:visible;",
    "transition-delay:0s}",
    // 收起的那一侧等过渡走完再隐藏，否则内容会在半路上突然消失；visibility 同时挡掉键盘焦点。
    ".dsh-pet-todo.is-picking .dsh-pet-todo-fold.is-list{grid-template-rows:0fr;visibility:hidden;",
    "transition-delay:0s,.18s}",
    // 清单高度由 capListHeight 按两行写在行内；这里只保证超出就滚动、滚动不带动气泡外的东西。
    ".dsh-pet-todo-list{list-style:none;margin:0;padding:.462em;overflow-y:auto;overscroll-behavior:contain;",
    "flex:0 1 auto;min-height:0;scrollbar-width:thin}",
    ".dsh-pet-todo-item{display:flex;align-items:flex-start;gap:.615em;padding:.538em .462em;border-radius:.615em}",
    ".dsh-pet-todo-item:hover{background:rgba(0,0,0,.045)}",
    ".dsh-pet-todo-check{margin-top:.231em;width:1.154em;height:1.154em;flex:0 0 auto;cursor:pointer;",
    "accent-color:#4a7dff}",
    ".dsh-pet-todo-main{flex:1;min-width:0}",
    ".dsh-pet-todo-text{overflow-wrap:anywhere;white-space:pre-wrap}",
    ".dsh-pet-todo-meta{margin-top:calc(var(--t)*0.154);font-size:.846em;color:rgba(43,43,43,.5)}",
    '.dsh-pet-todo-item[data-urgency="overdue"] .dsh-pet-todo-meta{color:#d94f3d}',
    '.dsh-pet-todo-item[data-urgency="soon"] .dsh-pet-todo-meta{color:#c9761b}',
    '.dsh-pet-todo-item[data-urgency="today"] .dsh-pet-todo-meta{color:#3f6fd8}',
    ".dsh-pet-todo-item.is-done .dsh-pet-todo-text{text-decoration:line-through;color:#2e9e4f}",
    ".dsh-pet-todo-del{border:none;background:transparent;color:rgba(43,43,43,.34);font-size:.923em;line-height:1;",
    "padding:calc(var(--t)*0.308) calc(var(--t)*0.385);border-radius:.462em;cursor:pointer;flex:0 0 auto;",
    "min-width:calc(var(--t)*1.692)}",
    ".dsh-pet-todo-del:hover{background:rgba(0,0,0,.07);color:rgba(43,43,43,.8)}",
    ".dsh-pet-todo-del.is-armed{background:rgba(217,79,61,.12);color:#d94f3d}",
    ".dsh-pet-todo-empty{padding:calc(var(--t)*1.538) calc(var(--t)*0.923);text-align:center;",
    "color:rgba(43,43,43,.44);font-size:.923em}",
    ".dsh-pet-todo-empty[hidden]{display:none}",
    ".dsh-pet-todo-err{flex:0 0 auto;padding:0 calc(var(--t)*0.923) calc(var(--t)*0.615);color:#d94f3d;",
    "font-size:.923em;white-space:pre-wrap;overflow-wrap:anywhere}",
    ".dsh-pet-todo-err[hidden]{display:none}",
    // margin-top:auto 把提示钉在下半区底部：清单只有两行时，多出来的空当留在中间而不是堆在提示下面。
    ".dsh-pet-todo-hint{margin-top:auto;padding:calc(var(--t)*0.462) calc(var(--t)*0.923) calc(var(--t)*0.692);",
    "color:rgba(43,43,43,.4);font-size:.846em;text-align:center}"
  ].join("");
  var todoCssInjected = false;
  function injectTodoCss() {
    if (todoCssInjected || typeof document === "undefined") return;
    todoCssInjected = true;
    const tag = document.createElement("style");
    tag.dataset.plugin = "dsh-pet";
    tag.dataset.pluginCss = "dsh-pet/todo";
    tag.textContent = TODO_CSS;
    document.head.appendChild(tag);
  }
  function todoPanelTopMarginPx(font, size) {
    const m = TODO_PANEL_METRICS;
    const panelPx = (m.head + m.form + Math.max(m.list + m.hint, m.calendar)) * resolveFontPx(font, size).bubble * TODO_FONT_SCALE;
    const overlap = (Number(size) || 0) * BUBBLE_OVERLAP_RATIO;
    return Math.max(0, Math.ceil(panelPx - overlap));
  }

  // vendor/dsh-pet/src/shared/todo/panel.ts
  function createTodoPanel(options = {}) {
    injectTodoCss();
    const parts = createTodoPanelParts();
    const baseUrl = options.baseUrl ?? TODOS_PATH;
    let disposed = false;
    let busy = false;
    let todos = [];
    const handlers = {
      onToggle: (todo, done) => void mutate(() => patchTodo(todo.id, { done }, baseUrl)),
      onDelete: (todo) => void mutate(() => removeTodo(todo.id, baseUrl))
    };
    async function reload() {
      const result = await loadTodos(baseUrl);
      if (disposed) return;
      if (!result.ok) {
        setTodoError(parts, result.message);
        parts.empty.textContent = "\u6E05\u5355\u52A0\u8F7D\u5931\u8D25\uFF0C\u5173\u6389\u9762\u677F\u518D\u5F00\u4E00\u6B21\u8BD5\u8BD5";
        parts.empty.hidden = false;
        return;
      }
      todos = result.value;
      setTodoError(parts, null);
      renderTodoList(parts, todos, handlers, Date.now());
    }
    async function mutate(task) {
      if (disposed || busy) return;
      busy = true;
      setTodoBusy(parts, true);
      setTodoError(parts, null);
      const result = await task();
      busy = false;
      if (disposed) return;
      setTodoBusy(parts, false);
      if (!result.ok) {
        setTodoError(parts, result.message);
        return;
      }
      await reload();
    }
    const submitAdd = () => {
      const text = parts.input.value.trim();
      if (text === "") {
        parts.input.focus();
        return;
      }
      const dueText = parts.duePicker.value();
      const dueAt = dueText === "" ? null : parseDateTimeLocal(dueText);
      parts.duePicker.close();
      if (dueAt !== null && dueAt < Date.now()) {
        setTodoError(parts, "\u8FD9\u4E2A\u65F6\u95F4\u5DF2\u7ECF\u8FC7\u53BB\u4E86\uFF0C\u6362\u4E00\u4E2A\u5427");
        return;
      }
      void mutate(async () => {
        const result = await addTodo(text, dueAt, baseUrl);
        if (result.ok) {
          parts.input.value = "";
          parts.duePicker.reset();
        }
        return result;
      });
    };
    parts.form.addEventListener("submit", (event) => {
      event.preventDefault();
      submitAdd();
    });
    const onDocMouseDown = (event) => {
      if (disposed) return;
      const target = event.target;
      if (target !== null && parts.root.contains(target)) return;
      if (options.keepOpenOn?.(event.target) === true) return;
      options.onClose?.();
    };
    document.addEventListener("mousedown", onDocMouseDown, true);
    parts.closeButton.addEventListener("click", () => options.onClose?.());
    parts.empty.textContent = "\u52A0\u8F7D\u4E2D\u2026";
    parts.empty.hidden = false;
    void reload();
    return {
      el: parts.root,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        document.removeEventListener("mousedown", onDocMouseDown, true);
        parts.duePicker.dispose();
        parts.root.remove();
      }
    };
  }

  // vendor/dsh-pet/src/shared/todo/hotkey.ts
  var TODO_HOTKEY_HINT = "D \u952E";
  function isTodoHotkey(e) {
    return isBareKey(e, "d");
  }

  // vendor/dsh-pet/src/shared/tooltip.ts
  var TOOLTIP_CLASS = "pet-tooltip";
  var TOOLTIP_GAP_RATIO = 0.022;
  function tooltipPlacement(cursor, tip, bounds, gap) {
    const clamp = (v, lo, hi) => hi < lo ? lo : Math.min(Math.max(v, lo), hi);
    const rightMax = bounds.x + bounds.w;
    const bottomMax = bounds.y + bounds.h;
    let x = cursor.x + gap;
    if (x + tip.w > rightMax) x = cursor.x - gap - tip.w;
    x = clamp(x, bounds.x, rightMax - tip.w);
    let y = cursor.y + gap;
    if (y + tip.h > bottomMax) y = cursor.y - gap - tip.h;
    y = clamp(y, bounds.y, bottomMax - tip.h);
    return { x, y };
  }
  var TOOLTIP_CSS = [
    ".pet-tooltip{",
    // fixed + 坐标由 JS 按光标写：left/top 只是未定位前的兜底，不会真的显示
    "position:fixed;left:0;top:0;",
    "max-width:calc(var(--dsh-pet-size,var(--pet-size,462px))*0.8);",
    "padding:calc(var(--dsh-pet-size,var(--pet-size,462px))*0.010) calc(var(--dsh-pet-size,var(--pet-size,462px))*0.021);",
    "border-radius:calc(var(--dsh-pet-size,var(--pet-size,462px))*0.016);",
    // 白底黑字：对齐原生提示的观感，深色胶囊落在浅色宠物身上太抢眼
    "background:rgba(255,255,255,.96);color:#1f1f1f;",
    // 细边框：白底压在浅色宠物或浅色页面上会糊成一片，靠它划出轮廓
    "border:1px solid rgba(0,0,0,.12);",
    // 字体与气泡同一套；字体族走全局配置变量（注入在 documentElement），继承不到宠物根容器
    'font-family:var(--dsh-pet-font-family,"ShangshouSoftCandy","Yuanti SC","YouYuan","\u5E7C\u5706","Comic Sans MS","PingFang SC","Microsoft YaHei",sans-serif);',
    // 字号对齐 Windows 原生提示（9pt ≈ 12px）：462px 的宠物下 0.026 → 约 12px。
    // --dsh-pet-font-tip 由两端按该宠物尺寸算好注入（shared/fonts.ts 的 resolveFontPx），未注入时回退原表达式。
    "font-size:var(--dsh-pet-font-tip,calc(var(--dsh-pet-size,var(--pet-size,462px))*0.026));line-height:1.4;",
    // nowrap + 截断：宽度锁成一行才好和光标一起摆（换行会让宽度随位置跳变）
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
    // 不设 backdrop-filter：白底没必要，原生提示也没有毛玻璃
    "box-shadow:0 calc(var(--dsh-pet-size,var(--pet-size,462px))*0.004) calc(var(--dsh-pet-size,var(--pet-size,462px))*0.013) rgba(0,0,0,.18);",
    // 层级低于气泡：两者不抢同一块地方（提示跟光标、气泡在头顶），保留层序只是兜底
    "opacity:0;transition:opacity .12s ease;pointer-events:none;z-index:2}",
    ".pet-tooltip.is-on{opacity:1}"
  ].join("");

  // vendor/dsh-pet/src/shared/voice.ts
  var voiceName = "";
  var voiceVolume = 1;
  var notifyEnabled = false;
  var surface = null;
  var voiceBase = ROUTE_PATH;
  var configLoaded = false;
  var voiceState = "idle";
  var stateListeners = /* @__PURE__ */ new Set();
  var utteranceListeners = /* @__PURE__ */ new Set();
  var utteranceSeq = 0;
  var SPEAK_TIMEOUT_MS = 3e4;
  var PLAYBACK_WAIT_MAX_MS = 6e4;
  function speakSignal() {
    return AbortSignal.timeout(SPEAK_TIMEOUT_MS);
  }
  function setVoiceState(next) {
    if (voiceState === next) return;
    voiceState = next;
    for (const listener of stateListeners) listener(next);
  }
  function getVoiceState() {
    return voiceState;
  }
  function subscribeVoiceState(listener) {
    stateListeners.add(listener);
    listener(voiceState);
    return () => {
      stateListeners.delete(listener);
    };
  }
  function subscribeVoiceUtterance(listener) {
    utteranceListeners.add(listener);
    return () => {
      utteranceListeners.delete(listener);
    };
  }
  function emitUtterance(event) {
    for (const listener of utteranceListeners) listener(event);
  }
  function setVoiceBase(base) {
    if (typeof base === "string" && base) voiceBase = base;
  }
  function setSurface(next) {
    if (next === "web" || next === "desktop") surface = next;
  }
  function setVoiceConfig(name, volume) {
    voiceName = typeof name === "string" ? name : "";
    voiceVolume = clampVolume(volume);
    configLoaded = true;
  }
  function setVoiceNotifyEnabled(on) {
    notifyEnabled = on === true;
  }
  function isVoiceNotifyEnabled() {
    return notifyEnabled;
  }
  function clampVolume(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
  }
  async function loadConfigOnce() {
    if (configLoaded) return;
    try {
      const response = await fetch(voiceBase + "/config", { cache: "no-store" });
      const body = await response.json();
      const main = body?.main;
      voiceName = typeof main?.voiceName === "string" ? main.voiceName : "";
      voiceVolume = clampVolume(main?.voiceVolume);
      setVoiceNotifyEnabled(main?.voiceNotifyEnabled);
      configLoaded = true;
    } catch {
    }
  }
  function playSayVoice(say) {
    const isMine = say.voiceTo !== void 0 && say.voiceTo === surface;
    if (!say.text || !isMine) {
      setVoiceState("idle");
      return;
    }
    if (surface === "web" && typeof document !== "undefined" && document.hidden) {
      setVoiceState("idle");
      return;
    }
    void speakWhenReady(say.text);
  }
  async function speakWhenReady(text, canPlayHidden = false) {
    await loadConfigOnce();
    const seq = ++utteranceSeq;
    emitUtterance({ kind: "start", seq, text });
    setVoiceState("loading");
    try {
      await speak(text, canPlayHidden);
    } finally {
      emitUtterance({ kind: "end", seq, text });
    }
  }
  function speakNotice(text) {
    if (text === "") return;
    void speakWhenReady(text, true);
  }
  function waitForPlaybackEnd(audio, objectUrl) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        URL.revokeObjectURL(objectUrl);
        resolve();
      };
      timer = setTimeout(finish, PLAYBACK_WAIT_MAX_MS);
      timer.unref?.();
      audio.onended = finish;
      audio.onerror = finish;
      audio.onpause = finish;
    });
  }
  var autoAudio = null;
  var autoSeq = 0;
  var autoAudioCanPlayHidden = false;
  function stopAutoAudio() {
    const audio = autoAudio;
    autoAudio = null;
    autoAudioCanPlayHidden = false;
    if (audio === null) return;
    try {
      audio.pause();
    } catch {
    }
  }
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && !autoAudioCanPlayHidden) stopAutoAudio();
    });
  }
  async function speak(text, canPlayHidden = false) {
    const token = ++autoSeq;
    stopAutoAudio();
    try {
      const response = await fetch(voiceBase + "/voice/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, ...voiceName ? { voice: voiceName } : {} }),
        signal: speakSignal()
      });
      if (token !== autoSeq) return;
      if (!response.ok || !(response.headers.get("content-type") ?? "").includes("audio")) {
        setVoiceState("failed");
        return;
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      if (token !== autoSeq) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      const audio = new Audio(objectUrl);
      audio.volume = voiceVolume;
      if (!canPlayHidden && typeof document !== "undefined" && document.hidden) {
        URL.revokeObjectURL(objectUrl);
        setVoiceState("idle");
        return;
      }
      setVoiceState("ready");
      autoAudioCanPlayHidden = canPlayHidden;
      autoAudio = audio;
      try {
        await audio.play();
      } catch {
        URL.revokeObjectURL(objectUrl);
        if (autoAudio === audio) {
          autoAudio = null;
          autoAudioCanPlayHidden = false;
        }
        setVoiceState("failed");
        return;
      }
      await waitForPlaybackEnd(audio, objectUrl);
      if (autoAudio === audio) autoAudio = null;
    } catch {
      if (token === autoSeq) setVoiceState("failed");
    }
  }
  var manualAudio = null;
  var manualSeq = 0;
  function speakText(text, onPhase) {
    if (!text) return;
    void playManual(text, onPhase);
  }
  async function playManual(text, onPhase) {
    const token = ++manualSeq;
    await loadConfigOnce();
    if (manualAudio) {
      manualAudio.pause();
      manualAudio = null;
    }
    if (token !== manualSeq) return;
    onPhase?.("loading");
    try {
      const response = await fetch(voiceBase + "/voice/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, ...voiceName ? { voice: voiceName } : {} }),
        signal: speakSignal()
      });
      if (token !== manualSeq) return;
      if (!response.ok || !(response.headers.get("content-type") ?? "").includes("audio")) {
        onPhase?.("failed");
        return;
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      if (token !== manualSeq) return;
      const audio = new Audio(objectUrl);
      audio.volume = voiceVolume;
      audio.onended = () => {
        URL.revokeObjectURL(objectUrl);
        if (manualAudio === audio) {
          manualAudio = null;
          onPhase?.("idle");
        }
      };
      audio.onerror = () => URL.revokeObjectURL(objectUrl);
      manualAudio = audio;
      onPhase?.("playing");
      await audio.play();
    } catch {
      if (token === manualSeq) onPhase?.("failed");
    }
  }
  return __toCommonJS(index_exports);
})();
