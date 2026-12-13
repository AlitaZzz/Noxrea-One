/**
 * 画布截取/帧条面板的雪碧图格映射（specs/canvas/timeline/timeline-sprite-filmstrip.md
 * 规则 4.1 / 4.2）。
 *
 * 统一雪碧图是服务端产出的多行网格：格几何、行数与总格数全部来自响应元数据。
 * 面板固定 `min(count, 20)` 个显示槽，每个槽按自身时间区间的中心取最近格；
 * 裁格按行列计算 `background-position`，不得假设单行。
 */
import type { CSSProperties } from "react";

export interface SpriteTrackGeometry {
  readonly spriteUrl: string;
  /** 已加载整图的像素尺寸 */
  readonly spriteWidth: number;
  readonly spriteHeight: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly columns: number;
  readonly rows: number;
  /** 雪碧图总格数 */
  readonly count: number;
  /** 面板显示槽数 = min(count, 20) */
  readonly displayCount: number;
  /** 单个显示槽宽度（CSS px） */
  readonly frameWidth: number;
  /** 轨道高度（CSS px） */
  readonly trackHeight: number;
}

/**
 * 显示槽 → 雪碧图格 index：槽中心时间 `(slot + 0.5) / displayCount` 落在第
 * `floor((slot + 0.5) × count / displayCount)` 格（格 i 覆盖 `[i, i+1) / count`）。
 * 短片段 `count === displayCount` 时逐槽对应。
 */
export function spriteDisplayCellIndex(
  slotIndex: number,
  displayCount: number,
  count: number,
): number {
  if (count <= 0 || displayCount <= 0) return 0;
  const index = Math.floor(((slotIndex + 0.5) * count) / displayCount);
  return Math.min(count - 1, Math.max(0, index));
}

/**
 * 单格样式：按 cover 缩放并居中，多行网格按 col/row 取背景偏移。
 * 内层 div 的尺寸等于缩放后的单格，避免居中让出的边缘露出相邻格。
 */
export function spriteCellStyle(
  index: number,
  geometry: SpriteTrackGeometry,
): CSSProperties {
  const { spriteUrl, spriteWidth, spriteHeight, cellWidth, cellHeight, columns, frameWidth, trackHeight } = geometry;
  const scale = cellWidth > 0 && cellHeight > 0
    ? Math.max(frameWidth / cellWidth, trackHeight / cellHeight)
    : 0;
  const column = columns > 0 ? index % columns : 0;
  const row = columns > 0 ? Math.floor(index / columns) : 0;
  return {
    left: (frameWidth - cellWidth * scale) / 2,
    top: (trackHeight - cellHeight * scale) / 2,
    width: cellWidth * scale,
    height: cellHeight * scale,
    backgroundImage: `url(${spriteUrl})`,
    backgroundSize: `${spriteWidth * scale}px ${spriteHeight * scale}px`,
    backgroundPosition: `${-column * cellWidth * scale}px ${-row * cellHeight * scale}px`,
    backgroundRepeat: "no-repeat",
  };
}
