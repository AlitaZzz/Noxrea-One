/**
 * 统一视频雪碧图几何（specs/canvas/timeline/timeline-sprite-filmstrip.md 规则 2.2 / 2.3）。
 *
 * 格高驱动、格宽按源显示宽高比取偶；多行网格按格数近似正方；整图像素预算与
 * WebP 单边上限约束实际格尺寸。元数据与渲染命令共用同一份纯函数结果。
 */
import { describe, expect, it } from "vitest";

import {
  buildSpriteMetadata,
  SPRITE_MAX_ATLAS_DIMENSION,
  SPRITE_MAX_ATLAS_PIXELS,
  spriteFrameCount,
  spriteGeometryOf,
} from "@server/services/media/renditions";
import { DEFAULT_SPRITE_PARAMS } from "@server/services/media/profiles";

describe("spriteGeometryOf", () => {
  it("16:9 × 128 高：64 格排成 8×8，单张 1824×1024", () => {
    expect(
      spriteGeometryOf({ count: 64, cellHeight: 128, sourceWidth: 1280, sourceHeight: 720 }),
    ).toEqual({ cellWidth: 228, cellHeight: 128, columns: 8, rows: 8 });
    const geometry = spriteGeometryOf({
      count: 64,
      cellHeight: 128,
      sourceWidth: 1280,
      sourceHeight: 720,
    });
    expect(geometry.columns * geometry.cellWidth).toBe(1824);
    expect(geometry.rows * geometry.cellHeight).toBe(1024);
  });

  it("竖屏按宽高比推导格宽；网格覆盖全部格", () => {
    const geometry = spriteGeometryOf({
      count: 8,
      cellHeight: 128,
      sourceWidth: 720,
      sourceHeight: 1280,
    });
    expect(geometry).toMatchObject({ cellWidth: 72, cellHeight: 128 });
    expect(geometry.columns * geometry.rows).toBeGreaterThanOrEqual(8);
    expect(geometry.columns).toBe(3);
    expect(geometry.rows).toBe(3);
  });

  it("格尺寸取偶数，且不放大源", () => {
    const geometry = spriteGeometryOf({
      count: 8,
      cellHeight: 128,
      sourceWidth: 160,
      sourceHeight: 90,
    });
    expect(geometry.cellWidth % 2).toBe(0);
    expect(geometry.cellHeight % 2).toBe(0);
    expect(geometry.cellWidth).toBeLessThanOrEqual(160);
    expect(geometry.cellHeight).toBeLessThanOrEqual(90);
    expect(geometry.cellWidth / geometry.cellHeight).toBeCloseTo(16 / 9, 1);
  });

  it("高格数与超宽源受整图预算与单边上限约束", () => {
    const geometry = spriteGeometryOf({
      count: 100,
      cellHeight: 512,
      sourceWidth: 3840,
      sourceHeight: 1080,
    });
    expect(geometry.cellWidth % 2).toBe(0);
    expect(geometry.cellHeight % 2).toBe(0);
    expect(geometry.columns * geometry.rows).toBeGreaterThanOrEqual(100);
    expect(geometry.columns * geometry.cellWidth).toBeLessThanOrEqual(
      SPRITE_MAX_ATLAS_DIMENSION,
    );
    expect(geometry.rows * geometry.cellHeight).toBeLessThanOrEqual(SPRITE_MAX_ATLAS_DIMENSION);
    expect(100 * geometry.cellWidth * geometry.cellHeight).toBeLessThanOrEqual(
      SPRITE_MAX_ATLAS_PIXELS,
    );
  });
});

describe("buildSpriteMetadata", () => {
  const proxy = { width: 1280, height: 720, fps: 25, duration: 12, size: 1000 };

  it("帧数按配方钳制，几何字段与纯函数一致", () => {
    expect(spriteFrameCount(proxy.duration, DEFAULT_SPRITE_PARAMS)).toBe(24);
    const metadata = buildSpriteMetadata({
      proxy,
      spriteParams: DEFAULT_SPRITE_PARAMS,
      declaredDuration: 12,
      size: 2000,
    });
    expect(metadata).toMatchObject({
      count: 24,
      cell_width: 228,
      cell_height: 128,
      columns: 5,
      rows: 5,
      duration: 12,
      fps: 25,
      truncated: false,
      declared_duration: 12,
      size: 2000,
    });
  });

  it("极短视频按 minFrames，声明时长明显超出时标记截断", () => {
    const metadata = buildSpriteMetadata({
      proxy: { ...proxy, duration: 1 },
      spriteParams: DEFAULT_SPRITE_PARAMS,
      declaredDuration: 15,
      size: 2000,
    });
    expect(metadata.count).toBe(DEFAULT_SPRITE_PARAMS.minFrames);
    expect(metadata.truncated).toBe(true);
  });
});
