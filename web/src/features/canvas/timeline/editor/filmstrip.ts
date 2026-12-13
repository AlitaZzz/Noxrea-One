/**
 * 轨道片段缩略条纯函数（规则 10.15.2 / 10.15.3.2–3.3 / 10.15.3.5）。
 *
 * 块几何、采样时间、帧钳制与解码尺寸都在这里计算；组件与调度器只消费结果。
 * 采样块不是雪碧图：每块对应片段源时间轴上的一个时间区间，块宽由块高 × 源显示宽高比派生。
 * 栅格以片段起点 clip.in 为锚、由片段的像素/秒比例映射；第 i 块左边缘对应片段内
 * i × displayTileWidth / pixelsPerSecond，采样取块中心；块 0 从 clip.in 起排，
 * 不采样 in 之前的源时间；右端超出片段的部分由片段容器裁剪。
 * 采样点按固定 1/120000 秒 tick 表达，不使用项目帧率冒充源帧率（规则 5.6）。
 * 图片片段复用同一块几何，但按 `planPosterStrip` 重复平铺同一张海报：没有采样、
 * 解码或缓存，块内容只由片段宽度与源宽高决定。
 */
import { TIMELINE_TICKS_PER_SECOND, timelineTicks } from "@/features/canvas/timeline/model";

import { TIMELINE_TRACK_HEIGHT } from "./geometry";

export const FILMSTRIP_MAX_TILES = 63;
const FILMSTRIP_LOGICAL_DECODE_HEIGHT = 64;
const FILMSTRIP_MAX_DPR = 2;
export const FILMSTRIP_JPEG_QUALITY = 0.72;
export const FILMSTRIP_MAX_CACHE_BYTES = 64 * 1024 * 1024;
export const FILMSTRIP_ROOT_MARGIN = "256px";
export const FILMSTRIP_ZOOM_DEBOUNCE_MS = 150;
export const FILMSTRIP_SOURCE_OPEN_TIMEOUT_MS = 20_000;
export const FILMSTRIP_TILE_TIMEOUT_MS = 5_000;
export const FILMSTRIP_SOURCE_TOTAL_TIMEOUT_MS = 300_000;
/** 雪碧图格允许的最大物理上采样系数（规则 3.3，2026-12-13 用户确认）。 */
export const FILMSTRIP_SPRITE_MAX_UPSCALE = 1.25;

/** 片段根节点上下各 1px 边框（border-box），内边距盒（胶片容器）高度当前 62px */
const FILMSTRIP_CLIP_BORDER_Y = 1;
export const FILMSTRIP_TILE_HEIGHT = TIMELINE_TRACK_HEIGHT - FILMSTRIP_CLIP_BORDER_Y * 2;

/**
 * 胶片有效 DPR：排块、解码尺寸、组件订阅代次与缓存键统一使用该值。
 * 非有限值按 1，钳制到 [1, FILMSTRIP_MAX_DPR]；原始 `devicePixelRatio`
 * 在钳制范围内变化不构成新计划或新代次（10.15.3.2.3 / 10.15.3.3.2）。
 */
export function normalizeFilmstripDpr(rawDpr: number): number {
  return Math.min(Math.max(Number.isFinite(rawDpr) ? rawDpr : 1, 1), FILMSTRIP_MAX_DPR);
}

/**
 * 胶片显示/解码代次几何（10.15.13.3）：显示块宽 + 整数解码尺寸。
 * 精确计划直接使用其解码尺寸；临时海报计划没有解码尺寸时按同一公式推导，
 * 使同宽高比的临时计划与精确计划得到同一代次，不强制重挂（10.15.13.3）。
 */
export function filmstripPlanGeometry(input: {
  displayTileWidth: number;
  tileHeight: number;
  dpr: number;
  decodeWidth?: number;
  decodeHeight?: number;
}): string {
  const dpr = normalizeFilmstripDpr(input.dpr);
  const decodeHeight =
    input.decodeHeight ?? Math.max(1, Math.round(FILMSTRIP_LOGICAL_DECODE_HEIGHT * dpr));
  const decodeWidth =
    input.decodeWidth ??
    Math.max(
      1,
      Math.round(
        input.displayTileWidth * (FILMSTRIP_LOGICAL_DECODE_HEIGHT / input.tileHeight) * dpr,
      ),
    );
  return `${input.displayTileWidth}|${decodeWidth}|${decodeHeight}`;
}

export interface FilmstripTile {
  index: number;
  left: number;
  width: number;
  /** 解码/缓存使用的源时间整数 tick（1/120000 秒，同一 tick 的多个块复用一张图） */
  tick: number;
}

export interface FilmstripPlan {
  tileHeight: number;
  displayTileWidth: number;
  decodeWidth: number;
  decodeHeight: number;
  tiles: FilmstripTile[];
  /** 去重升序的采样 tick；传入 `CanvasSink.canvasesAtTimestamps` 时换算为秒 */
  ticks: number[];
}

export interface FilmstripPlanInput {
  clipIn: number;
  clipOut: number;
  clipWidth: number;
  displayWidth: number;
  displayHeight: number;
  dpr: number;
  /** 源首个可解码帧的 tick；缺省为 0（源栅格从源时间 0 开始） */
  firstPlayableTick?: number;
  /**
   * 可视窗口（片段内 CSS px，左闭右开）。提供时只规划与窗口相交的块：
   * 50min 片段宽 72,000px，整段 63 块在打开时会解码大量离屏帧；
   * 打开阶段只应读取「可见缩略图」。
   */
  visibleStart?: number;
  visibleEnd?: number;
}

function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function filmstripCacheKey(
  src: string,
  tick: number,
  decodeWidth: number,
  decodeHeight: number,
): string {
  return `${src}|${tick}|${decodeWidth}|${decodeHeight}`;
}

/** 胶片条使用的雪碧图几何（来自统一雪碧图响应元数据）。 */
export interface FilmstripSpriteFrame {
  readonly count: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly columns: number;
  readonly rows: number;
  readonly duration: number;
}

export interface FilmstripSpriteEligibilityInput {
  /** 实时显示块宽（CSS px） */
  readonly displayTileWidth: number;
  readonly tileHeight: number;
  readonly dpr: number;
  /** 片段内每秒对应的 CSS px（`clipWidth / (clipOut - clipIn)`） */
  readonly pixelsPerSecond: number;
  readonly sprite: FilmstripSpriteFrame;
}

/**
 * 雪碧图命中判据（规则 3.2 / 3.3）：
 * - 时间密度：块对应的源时间跨度 ≥ 采样间隔；
 * - 空间密度：按 DPR 与 cover 缩放需要的上采样系数 ≤ 1.25。
 * 两个判据对同一片段的所有块一致，命中时整段使用雪碧图，否则整段走代理解码。
 */
export function filmstripSpriteEligible(input: FilmstripSpriteEligibilityInput): boolean {
  const { displayTileWidth, tileHeight, dpr, pixelsPerSecond, sprite } = input;
  if (
    !(sprite.count > 0) ||
    !(sprite.cellWidth > 0) ||
    !(sprite.cellHeight > 0) ||
    !(sprite.columns > 0) ||
    !(sprite.rows > 0) ||
    !(sprite.duration > 0) ||
    !(displayTileWidth > 0) ||
    !(tileHeight > 0) ||
    !(pixelsPerSecond > 0)
  ) {
    return false;
  }
  const samplingInterval = sprite.duration / sprite.count;
  const slotSpan = displayTileWidth / pixelsPerSecond;
  if (slotSpan + 1e-9 < samplingInterval) return false;
  const upscale = Math.max(
    (displayTileWidth * dpr) / sprite.cellWidth,
    (tileHeight * dpr) / sprite.cellHeight,
  );
  return upscale <= FILMSTRIP_SPRITE_MAX_UPSCALE + 1e-9;
}

/** 块采样时间 → 最近格：格 i 的中心为 `(i + 0.5) × duration / count`。 */
export function filmstripSpriteCellIndex(tick: number, sprite: FilmstripSpriteFrame): number {
  if (!(sprite.count > 0) || !(sprite.duration > 0)) return 0;
  const seconds = tick / TIMELINE_TICKS_PER_SECOND;
  const index = Math.round((seconds * sprite.count) / sprite.duration - 0.5);
  return Math.min(sprite.count - 1, Math.max(0, index));
}

export interface FilmstripSpriteCellGeometry {
  /** 整图按同一系数缩放后的尺寸与偏移；背景定位使用 */
  readonly backgroundWidth: number;
  readonly backgroundHeight: number;
  readonly backgroundX: number;
  readonly backgroundY: number;
  /** 单格内容在块内的 cover 居中位置与尺寸 */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 块内雪碧图格几何（规则 3.1 / 4.2 同款裁格）：cover 缩放、多行网格取行列偏移。
 * 返回纯数值，组件只负责映射为 CSS。
 */
export function filmstripSpriteCellGeometry(input: {
  tick: number;
  tileWidth: number;
  tileHeight: number;
  sprite: FilmstripSpriteFrame;
}): FilmstripSpriteCellGeometry {
  const { tick, tileWidth, tileHeight, sprite } = input;
  const scale = Math.max(tileWidth / sprite.cellWidth, tileHeight / sprite.cellHeight);
  const index = filmstripSpriteCellIndex(tick, sprite);
  const column = index % sprite.columns;
  const row = Math.floor(index / sprite.columns);
  return {
    backgroundWidth: sprite.columns * sprite.cellWidth * scale,
    backgroundHeight: sprite.rows * sprite.cellHeight * scale,
    backgroundX: -column * sprite.cellWidth * scale,
    backgroundY: -row * sprite.cellHeight * scale,
    left: (tileWidth - sprite.cellWidth * scale) / 2,
    top: (tileHeight - sprite.cellHeight * scale) / 2,
    width: sprite.cellWidth * scale,
    height: sprite.cellHeight * scale,
  };
}

export interface FilmstripTileGeometry {
  tileHeight: number;
  tileWidth: number;
  /** 实际铺块宽度：`max(tileWidth, clipWidth / 63)`，密度下限保证块数上限 63 */
  displayTileWidth: number;
}

/** 片段块几何：块高固定为内容高度，块宽按源显示宽高比，显示块宽受 63 块密度下限约束 */
function filmstripTileGeometry(
  clipWidth: number,
  displayWidth?: number,
  displayHeight?: number,
): FilmstripTileGeometry | null {
  if (
    !isPositiveFinite(clipWidth)
    || !isPositiveFinite(displayWidth)
    || !isPositiveFinite(displayHeight)
  ) {
    return null;
  }
  const tileHeight = FILMSTRIP_TILE_HEIGHT;
  const tileWidth = (tileHeight * displayWidth) / displayHeight;
  if (!isPositiveFinite(tileWidth)) return null;
  return {
    tileHeight,
    tileWidth,
    displayTileWidth: Math.max(tileWidth, clipWidth / FILMSTRIP_MAX_TILES),
  };
}

export interface PosterStripTile {
  index: number;
  left: number;
  width: number;
}

export interface PosterStripPlan {
  tileHeight: number;
  displayTileWidth: number;
  tiles: PosterStripTile[];
}

export interface PosterStripPlanInput {
  /** 片段内容宽度（CSS px） */
  clipWidth: number;
  /** 图片片段时长（`clip.out`；图片片段 `in ≡ 0`） */
  clipOut: number;
  /** 源固有宽高；缺省或非法时返回 null（只显示海报），见 10.15.12.3 */
  sourceWidth?: number;
  sourceHeight?: number;
}

/**
 * 图片片段的重复海报条计划（10.15.3.5）。
 *
 * 图片没有源时间采样：所有块内容相同，从片段左边缘按显示块宽平铺，
 * 块数 `ceil(clipWidth / displayTileWidth)`，由密度下限保证不超过 63；
 * 两端超出片段的部分由片段容器裁剪，末块不缩窄。
 * 片段宽 <1px、时长 <1 tick 或源宽高非法时返回 null（只显示海报）。
 */
export function planPosterStrip(input: PosterStripPlanInput): PosterStripPlan | null {
  const { clipWidth, clipOut, sourceWidth, sourceHeight } = input;
  if (!isPositiveFinite(clipWidth) || clipWidth < 1) return null;
  if (!Number.isFinite(clipOut) || timelineTicks(clipOut) < 1) return null;
  const geometry = filmstripTileGeometry(clipWidth, sourceWidth, sourceHeight);
  if (!geometry) return null;
  const count = Math.min(
    FILMSTRIP_MAX_TILES,
    Math.ceil(clipWidth / geometry.displayTileWidth - 1e-9),
  );
  if (count < 1) return null;
  const tiles: PosterStripTile[] = [];
  for (let index = 0; index < count; index += 1) {
    tiles.push({
      index,
      left: index * geometry.displayTileWidth,
      width: geometry.displayTileWidth,
    });
  }
  return {
    tileHeight: geometry.tileHeight,
    displayTileWidth: geometry.displayTileWidth,
    tiles,
  };
}

/**
 * 计算一个片段的胶片计划；宽 <1px、时长 <1 tick、尺寸非法或没有可采样时间时返回 null。
 *
 * 第 `index` 块左边缘对应片段内时间 `index × displayTileWidth / pixelsPerSecond`，
 * 采样取块中心 `(index + 0.5) × displayTileWidth / pixelsPerSecond`（相对 `clip.in`）；
 * 块 0 从片段起点起排，不采样 `clip.in` 之前的源时间。采样点按源时间 tick 表达，
 * 与项目帧率无关；块数受片段 tick 数与 63 上限约束；
 * `displayTileWidth` 下限保证块数不超过 63；放大的块由 `object-cover` 居中裁切。
 */
export function planFilmstrip(input: FilmstripPlanInput): FilmstripPlan | null {
  const { clipIn, clipOut, clipWidth, displayWidth, displayHeight } = input;
  if (
    !isPositiveFinite(clipWidth) ||
    clipWidth < 1 ||
    !isPositiveFinite(displayWidth) ||
    !isPositiveFinite(displayHeight) ||
    !Number.isFinite(clipIn) ||
    !Number.isFinite(clipOut)
  ) {
    return null;
  }
  const duration = clipOut - clipIn;
  if (!(duration > 0)) return null;

  const inTick = timelineTicks(clipIn);
  const outTick = timelineTicks(clipOut);
  if (outTick - inTick < 1) return null;
  const firstPlayableTick = Number.isFinite(input.firstPlayableTick)
    ? Math.max(0, Math.ceil(input.firstPlayableTick as number))
    : 0;
  // 源首个可解码帧不早于片段 out 时没有可显示帧
  if (firstPlayableTick >= outTick) return null;

  const geometry = filmstripTileGeometry(clipWidth, displayWidth, displayHeight);
  if (!geometry) return null;
  const { tileHeight, displayTileWidth } = geometry;
  const pixelsPerSecond = clipWidth / duration;
  const gridCount = Math.ceil(clipWidth / displayTileWidth - 1e-9);
  const availableTicks = outTick - inTick;
  // 块数受片段源时间 tick 数与 63 上限约束；不足 1 tick 的片段已在上面拒绝
  const tileCount = Math.min(gridCount, FILMSTRIP_MAX_TILES, availableTicks);
  if (tileCount < 1) return null;

  const dpr = normalizeFilmstripDpr(input.dpr);
  const decodeHeight = Math.max(1, Math.round(FILMSTRIP_LOGICAL_DECODE_HEIGHT * dpr));
  const decodeWidth = Math.max(
    1,
    Math.round(displayTileWidth * (FILMSTRIP_LOGICAL_DECODE_HEIGHT / tileHeight) * dpr),
  );

  const hasWindow =
    Number.isFinite(input.visibleStart)
    && Number.isFinite(input.visibleEnd)
    && (input.visibleEnd as number) > (input.visibleStart as number);
  const windowStart = hasWindow ? (input.visibleStart as number) : 0;
  const windowEnd = hasWindow ? (input.visibleEnd as number) : clipWidth;

  const tiles: FilmstripTile[] = [];
  const tickSet = new Set<number>();
  for (let index = 0; index < tileCount; index += 1) {
    // 块宽恒定；右端超出片段的部分由容器的 overflow-hidden 裁剪，不缩窄末块
    const left = index * displayTileWidth;
    if (hasWindow && (left >= windowEnd || left + displayTileWidth <= windowStart)) {
      continue;
    }
    const sampleSeconds =
      clipIn + ((index + 0.5) * displayTileWidth) / pixelsPerSecond;
    // 取块中心所在源时间 tick（向下取整），钳制到片段内最后一个 tick，保证 tick 时间 < clip.out
    const tick = Math.min(
      Math.max(
        firstPlayableTick,
        Math.floor(sampleSeconds * TIMELINE_TICKS_PER_SECOND + 1e-9),
      ),
      outTick - 1,
    );
    tiles.push({ index, left, width: displayTileWidth, tick });
    tickSet.add(tick);
  }
  if (tiles.length === 0) return null;

  return {
    tileHeight,
    displayTileWidth,
    decodeWidth,
    decodeHeight,
    tiles,
    ticks: [...tickSet].sort((a, b) => a - b),
  };
}
