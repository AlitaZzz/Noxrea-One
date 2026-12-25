import type { InspirationPublicEntry } from "@leosa/shared/inspirations";

/** 无封面 / 宽高缺失 / 封面加载失败时的固定占位比例 */
export const INSPIRATION_COVER_PLACEHOLDER_RATIO = 4 / 3;
/** 列宽上限（px） */
export const INSPIRATION_COLUMN_MAX_WIDTH = 400;
/** 列间距（px，对应 gap-4） */
const MASONRY_GAP = 16;
/** 列数断点：与项目页网格一致的 1–5 列 */
const MASONRY_BREAKPOINTS = [900, 1200, 1560, 2064] as const;

/** 瀑布流骨架封面比例循环序列，让加载占位呈不等高形态 */
const SKELETON_RATIOS = [4 / 3, 16 / 9, 1, 3 / 4] as const;

export function skeletonRatioAt(index: number): number {
  return SKELETON_RATIOS[index % SKELETON_RATIOS.length];
}

/** 封面按真实宽高比完整展示（不裁剪）；宽高缺失 / 非有限数按 4:3 占位 */
export function coverRatioOf(
  entry: Pick<InspirationPublicEntry, "coverUrl" | "coverWidth" | "coverHeight">,
): number {
  if (!entry.coverUrl) return INSPIRATION_COVER_PLACEHOLDER_RATIO;
  const { coverWidth, coverHeight } = entry;
  if (
    typeof coverWidth !== "number" ||
    typeof coverHeight !== "number" ||
    !Number.isFinite(coverWidth) ||
    !Number.isFinite(coverHeight) ||
    coverWidth <= 0 ||
    coverHeight <= 0
  ) {
    return INSPIRATION_COVER_PLACEHOLDER_RATIO;
  }
  return coverWidth / coverHeight;
}

export function masonryColumnCount(viewportWidth: number): number {
  let count = 1;
  for (const breakpoint of MASONRY_BREAKPOINTS) {
    if (viewportWidth >= breakpoint) count += 1;
  }
  return count;
}

/** 列宽 = min(400px, (容器宽 - 列间距) / 列数)；无有效布局宽度时退化为 400px */
export function masonryColumnWidth(containerWidth: number, columnCount: number): number {
  if (
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(columnCount) ||
    columnCount <= 0 ||
    containerWidth <= 0
  ) {
    return INSPIRATION_COLUMN_MAX_WIDTH;
  }
  const available = (containerWidth - MASONRY_GAP * (columnCount - 1)) / columnCount;
  return Math.min(INSPIRATION_COLUMN_MAX_WIDTH, Math.max(0, available));
}

export interface MasonryLayoutEntry<T> {
  key: string;
  item: T;
  /** 封面宽高比（宽 / 高），决定封面框高度与列分配估算 */
  ratio: number;
}

export interface MasonrySlot<T> {
  key: string;
  item: T;
  ratio: number;
}

/**
 * 按「最矮列优先」把条目依次分配到各列（累计高度相同取索引靠前的列）。
 * 相同列数与列宽下，追加条目只会落入最矮列，不改变既有条目的列归属。
 */
export function distributeMasonry<T>(
  entries: readonly MasonryLayoutEntry<T>[],
  columnCount: number,
  columnWidth: number,
): MasonrySlot<T>[][] {
  const count = Math.max(1, Math.floor(columnCount));
  const columns: MasonrySlot<T>[][] = Array.from({ length: count }, () => []);
  const heights = new Array<number>(count).fill(0);
  const width = columnWidth > 0 ? columnWidth : INSPIRATION_COLUMN_MAX_WIDTH;
  for (const entry of entries) {
    let target = 0;
    for (let index = 1; index < count; index += 1) {
      if (heights[index] < heights[target]) target = index;
    }
    const ratio =
      Number.isFinite(entry.ratio) && entry.ratio > 0
        ? entry.ratio
        : INSPIRATION_COVER_PLACEHOLDER_RATIO;
    columns[target].push({ key: entry.key, item: entry.item, ratio });
    heights[target] += width / ratio + MASONRY_GAP;
  }
  return columns;
}
