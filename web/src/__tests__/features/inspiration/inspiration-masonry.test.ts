import { describe, expect, it } from "vitest";

import {
  coverRatioOf,
  distributeMasonry,
  INSPIRATION_COLUMN_MAX_WIDTH,
  INSPIRATION_COVER_PLACEHOLDER_RATIO,
  masonryColumnCount,
  masonryColumnWidth,
  skeletonRatioAt,
} from "@/features/inspiration/components/inspiration-masonry";

describe("灵感瀑布流比例与列宽", () => {
  it("封面按真实宽高比完整展示（不裁剪），无封面 / 缺失或非法宽高按 4:3 占位", () => {
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: 640, coverHeight: 360 })).toBeCloseTo(16 / 9);
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: 1200, coverHeight: 600 })).toBeCloseTo(2);
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: 360, coverHeight: 640 })).toBeCloseTo(
      360 / 640,
    );
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: 100, coverHeight: 1000 })).toBeCloseTo(0.1);
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: 640, coverHeight: 480 })).toBeCloseTo(4 / 3);
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: null, coverHeight: 360 })).toBe(
      INSPIRATION_COVER_PLACEHOLDER_RATIO,
    );
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: 640, coverHeight: null })).toBe(
      INSPIRATION_COVER_PLACEHOLDER_RATIO,
    );
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: 0, coverHeight: 360 })).toBe(
      INSPIRATION_COVER_PLACEHOLDER_RATIO,
    );
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: -10, coverHeight: -10 })).toBe(
      INSPIRATION_COVER_PLACEHOLDER_RATIO,
    );
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: Number.POSITIVE_INFINITY, coverHeight: 360 })).toBe(
      INSPIRATION_COVER_PLACEHOLDER_RATIO,
    );
    expect(coverRatioOf({ coverUrl: "/c", coverWidth: Number.NaN, coverHeight: 360 })).toBe(
      INSPIRATION_COVER_PLACEHOLDER_RATIO,
    );
    expect(coverRatioOf({ coverUrl: null, coverWidth: 640, coverHeight: 360 })).toBe(
      INSPIRATION_COVER_PLACEHOLDER_RATIO,
    );
  });

  it("列数断点与项目页一致（1–5 列）", () => {
    expect(masonryColumnCount(375)).toBe(1);
    expect(masonryColumnCount(899)).toBe(1);
    expect(masonryColumnCount(900)).toBe(2);
    expect(masonryColumnCount(1199)).toBe(2);
    expect(masonryColumnCount(1200)).toBe(3);
    expect(masonryColumnCount(1560)).toBe(4);
    expect(masonryColumnCount(2063)).toBe(4);
    expect(masonryColumnCount(2064)).toBe(5);
    expect(masonryColumnCount(3000)).toBe(5);
  });

  it("列宽按容器宽度自适应并封顶 400px；无布局宽度退化为 400px", () => {
    expect(masonryColumnWidth(2064, 5)).toBeCloseTo(400);
    expect(masonryColumnWidth(1200, 3)).toBeCloseTo((1200 - 32) / 3);
    expect(masonryColumnWidth(900, 2)).toBe(INSPIRATION_COLUMN_MAX_WIDTH); // (900-16)/2=442 封顶 400
    expect(masonryColumnWidth(0, 3)).toBe(INSPIRATION_COLUMN_MAX_WIDTH);
  });

  it("骨架比例循环覆盖 4:3 / 16:9 / 1:1 / 3:4", () => {
    expect(skeletonRatioAt(0)).toBeCloseTo(4 / 3);
    expect(skeletonRatioAt(1)).toBeCloseTo(16 / 9);
    expect(skeletonRatioAt(2)).toBe(1);
    expect(skeletonRatioAt(3)).toBeCloseTo(3 / 4);
    expect(skeletonRatioAt(4)).toBe(skeletonRatioAt(0));
  });
});

describe("灵感瀑布流列分配", () => {
  const columnWidth = 400;
  const entry = (key: string, ratio: number) => ({ key, ratio, item: key });

  it("按当前最矮列依次放入，列内保持原始顺序", () => {
    const columns = distributeMasonry(
      [
        entry("A", 16 / 9), // 高 225 + 60
        entry("B", 3 / 4), // 高 533.33 + 60
        entry("C", 1), // 高 400 + 60
        entry("D", 3 / 4), // 高 533.33 + 60
        entry("E", 16 / 9), // 高 225 + 60
      ],
      2,
      columnWidth,
    );
    expect(columns.map((column) => column.map((slot) => slot.key))).toEqual([
      ["A", "C", "E"],
      ["B", "D"],
    ]);
  });

  it("累计高度相同时取索引靠前的列", () => {
    const columns = distributeMasonry([entry("A", 1), entry("B", 1)], 3, columnWidth);
    expect(columns.map((column) => column.map((slot) => slot.key))).toEqual([["A"], ["B"], []]);
  });

  it("追加条目只落入最矮列，不改动既有条目的列归属与顺序", () => {
    const base = [
      entry("A", 16 / 9),
      entry("B", 3 / 4),
      entry("C", 1),
      entry("D", 3 / 4),
    ];
    const before = distributeMasonry(base, 2, columnWidth);
    const after = distributeMasonry([...base, entry("E", 16 / 9)], 2, columnWidth);
    for (let index = 0; index < before.length; index += 1) {
      expect(after[index].slice(0, before[index].length)).toEqual(before[index]);
    }
    expect(after[0].at(-1)?.key).toBe("E");
  });

  it("非法比例按 4:3 兜底，列数至少为 1", () => {
    const columns = distributeMasonry([entry("A", 0)], 0, columnWidth);
    expect(columns).toHaveLength(1);
    expect(columns[0][0]?.ratio).toBeCloseTo(INSPIRATION_COVER_PLACEHOLDER_RATIO);
  });
});
