import { describe, expect, it } from "vitest";

import {
  FILMSTRIP_MAX_TILES,
  FILMSTRIP_TILE_HEIGHT,
  filmstripCacheKey,
  normalizeFilmstripDpr,
  planFilmstrip,
  planPosterStrip,
} from "@/features/canvas/timeline/editor/filmstrip";

const TILE_16_9 = (FILMSTRIP_TILE_HEIGHT * 16) / 9;

describe("planFilmstrip（10.15.3.2）", () => {
  it("16:9 片段：块宽按源比例、末块保持块宽由容器裁剪、采样升序去重", () => {
    const plan = planFilmstrip({
      clipIn: 0,
      clipOut: 10,
      clipWidth: 1000,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.tileHeight).toBe(FILMSTRIP_TILE_HEIGHT);
    expect(plan.tileHeight).toBe(53);
    expect(plan.displayTileWidth).toBeCloseTo(TILE_16_9, 9);
    expect(plan.decodeHeight).toBe(64);
    expect(plan.decodeWidth).toBe(114);
    expect(plan.tiles).toHaveLength(11);
    expect(plan.tiles[0]).toMatchObject({ index: 0, left: 0, tick: 0 });
    expect(plan.tiles[10].left).toBeCloseTo(10 * TILE_16_9, 9);
    expect(plan.tiles[10].width).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles[10].left + plan.tiles[10].width).toBeGreaterThan(1000);
    expect(plan.ticks[0]).toBe(0);
    expect(plan.ticks).toEqual([...plan.ticks].sort((a, b) => a - b));
    expect(new Set(plan.ticks).size).toBe(plan.ticks.length);
    expect(plan.ticks.every((tick) => tick >= 0 && tick <= 299)).toBe(true);
  });

  it("9:16 片段：块宽小于片段宽时按源比例排块，末块不缩窄", () => {
    const plan = planFilmstrip({
      clipIn: 0,
      clipOut: 10,
      clipWidth: 1000,
      displayWidth: 1080,
      displayHeight: 1920,
      dpr: 1,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.displayTileWidth).toBeCloseTo((53 * 9) / 16, 9);
    expect(plan.tiles).toHaveLength(34);
    expect(plan.decodeWidth).toBe(36);
    expect(plan.tiles[33].width).toBeCloseTo((53 * 9) / 16, 9);
    expect(plan.tiles[33].left + plan.tiles[33].width).toBeGreaterThan(1000);
  });

  it("长片段块数封顶 63，显示块宽随片段宽增长", () => {
    const plan = planFilmstrip({
      clipIn: 0,
      clipOut: 10,
      clipWidth: 6300,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.tiles).toHaveLength(FILMSTRIP_MAX_TILES);
    expect(plan.displayTileWidth).toBeCloseTo(100, 9);
    expect(plan.decodeWidth).toBe(121);
  });

  it("1 帧片段只排 1 块，块宽不随片段宽度拉伸", () => {
    const plan = planFilmstrip({
      clipIn: 0.1,
      clipOut: 0.1 + 1 / 30,
      clipWidth: 300,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.tiles).toHaveLength(1);
    expect(plan.tiles[0].tick).toBe(3);
    expect(plan.tiles[0].width).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles[0].left).toBeCloseTo(9 * TILE_16_9 - 900, 9);
    expect(plan.ticks).toEqual([3]);
  });

  it("采样以源栅格量化后只做首个可解码帧下钳制，且始终早于 out", () => {
    const plan = planFilmstrip({
      clipIn: 0,
      clipOut: 0.5,
      clipWidth: 560,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
      firstPlayableTick: 10,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.ticks).toEqual([10, 12]);
    expect(plan.tiles.every((tile) => tile.tick >= 10 && tile.tick < 15)).toBe(true);
  });

  it("右侧裁剪不重新采样：保留块的 tick、位置与宽度不变", () => {
    const base = {
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    };
    const before = planFilmstrip({ ...base, clipIn: 0, clipOut: 10, clipWidth: 1000 });
    const after = planFilmstrip({ ...base, clipIn: 0, clipOut: 5, clipWidth: 500 });
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    if (!before || !after) return;
    expect(after.tiles.length).toBeLessThan(before.tiles.length);
    const beforeByIndex = new Map(before.tiles.map((tile) => [tile.index, tile]));
    for (const tile of after.tiles) {
      const original = beforeByIndex.get(tile.index);
      expect(original).toBeDefined();
      if (!original) continue;
      expect(tile.tick).toBe(original.tick);
      expect(tile.left).toBeCloseTo(original.left, 9);
      expect(tile.width).toBeCloseTo(original.width, 9);
    }
    const last = after.tiles[after.tiles.length - 1];
    expect(last.left + last.width).toBeGreaterThan(500);
  });

  it("左侧裁剪保持源栅格锚点：重叠块的采样与源位置不变", () => {
    const base = {
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    };
    const full = planFilmstrip({ ...base, clipIn: 0, clipOut: 10, clipWidth: 1000 });
    const tail = planFilmstrip({ ...base, clipIn: 5, clipOut: 10, clipWidth: 500 });
    expect(full).not.toBeNull();
    expect(tail).not.toBeNull();
    if (!full || !tail) return;
    const fullByIndex = new Map(full.tiles.map((tile) => [tile.index, tile]));
    for (const tile of tail.tiles) {
      const original = fullByIndex.get(tile.index);
      expect(original).toBeDefined();
      if (!original) continue;
      expect(tile.tick).toBe(original.tick);
      expect(tile.left + 5 * (500 / 5)).toBeCloseTo(original.left, 9);
      expect(tile.width).toBeCloseTo(original.width, 9);
    }
  });

  it("DPR 影响解码尺寸：立即钳制到 [1, 2]", () => {
    const base = {
      clipIn: 0,
      clipOut: 10,
      clipWidth: 1000,
      displayWidth: 1920,
      displayHeight: 1080,
    };
    const at1 = planFilmstrip({ ...base, dpr: 1 });
    const at2 = planFilmstrip({ ...base, dpr: 2 });
    const above = planFilmstrip({ ...base, dpr: 3 });
    const fractional = planFilmstrip({ ...base, dpr: 0.5 });
    const invalid = planFilmstrip({ ...base, dpr: Number.NaN });
    expect(at1 && [at1.decodeWidth, at1.decodeHeight]).toEqual([114, 64]);
    expect(at2 && [at2.decodeWidth, at2.decodeHeight]).toEqual([228, 128]);
    expect(above && [above.decodeWidth, above.decodeHeight]).toEqual([228, 128]);
    expect(fractional && [fractional.decodeWidth, fractional.decodeHeight]).toEqual([114, 64]);
    expect(invalid && [invalid.decodeWidth, invalid.decodeHeight]).toEqual([114, 64]);
  });

  it("有效 DPR 归一化：非有限值按 1，钳制到 [1, 2]", () => {
    expect(normalizeFilmstripDpr(0.5)).toBe(1);
    expect(normalizeFilmstripDpr(1)).toBe(1);
    expect(normalizeFilmstripDpr(1.5)).toBe(1.5);
    expect(normalizeFilmstripDpr(2)).toBe(2);
    expect(normalizeFilmstripDpr(2.625)).toBe(2);
    expect(normalizeFilmstripDpr(3)).toBe(2);
    expect(normalizeFilmstripDpr(Number.NaN)).toBe(1);
    expect(normalizeFilmstripDpr(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it("解码画布与显示块宽高比只差整数取整（验收 51 容差）", () => {
    const sizes = [
      { displayWidth: 1920, displayHeight: 1080 },
      { displayWidth: 1080, displayHeight: 1920 },
      { displayWidth: 1440, displayHeight: 1080 },
      { displayWidth: 1920, displayHeight: 804 },
    ];
    for (const display of sizes) {
      for (const dpr of [1, 1.5, 2]) {
        const plan = planFilmstrip({ clipIn: 0, clipOut: 10, clipWidth: 1000, ...display, dpr });
        expect(plan).not.toBeNull();
        if (!plan) continue;
        const tolerance = 0.5 * (1 + plan.displayTileWidth / FILMSTRIP_TILE_HEIGHT);
        expect(
          Math.abs(
            plan.decodeWidth -
              (plan.displayTileWidth * plan.decodeHeight) / FILMSTRIP_TILE_HEIGHT,
          ),
        ).toBeLessThanOrEqual(tolerance);
      }
    }
  });

  it("不排块的边界：0 宽、0 时长、亚帧时长、尺寸非法、首帧晚于 out", () => {
    const base = {
      clipIn: 0,
      clipOut: 1,
      clipWidth: 500,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    };
    expect(planFilmstrip({ ...base, clipWidth: 0.5 })).toBeNull();
    expect(planFilmstrip({ ...base, clipWidth: 0 })).toBeNull();
    expect(planFilmstrip({ ...base, clipOut: 0 })).toBeNull();
    expect(planFilmstrip({ ...base, clipOut: 0.01 })).toBeNull();
    expect(planFilmstrip({ ...base, displayWidth: 0 })).toBeNull();
    expect(planFilmstrip({ ...base, displayHeight: Number.NaN })).toBeNull();
    expect(planFilmstrip({ ...base, firstPlayableTick: 60 })).toBeNull();
  });

  it("缓存键包含源、帧 tick 与整数解码尺寸", () => {
    expect(filmstripCacheKey("src", 12, 160, 64)).toBe("src|12|160|64");
  });
});

describe("planPosterStrip（10.15.3.5）", () => {
  it("16:9 图片：块从片段左边缘平铺，末块保持块宽由容器裁剪", () => {
    const plan = planPosterStrip({
      clipWidth: 400,
      clipOut: 5,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.tileHeight).toBe(53);
    expect(plan.displayTileWidth).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles).toHaveLength(5);
    expect(plan.tiles[0]).toMatchObject({ index: 0, left: 0 });
    expect(plan.tiles[0].width).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles[4].left).toBeCloseTo(4 * TILE_16_9, 9);
    expect(plan.tiles[4].left + plan.tiles[4].width).toBeGreaterThan(400);
    // 图片条没有时间采样产物
    expect(Object.keys(plan).sort()).toEqual(["displayTileWidth", "tileHeight", "tiles"]);
    expect(Object.keys(plan.tiles[0]).sort()).toEqual(["index", "left", "width"]);
  });

  it("9:16 图片：块宽按源比例，块数与显示块宽一致", () => {
    const plan = planPosterStrip({
      clipWidth: 200,
      clipOut: 5,
      sourceWidth: 1080,
      sourceHeight: 1920,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.displayTileWidth).toBeCloseTo((53 * 9) / 16, 9);
    expect(plan.tiles).toHaveLength(7);
    expect(plan.tiles[6].width).toBeCloseTo((53 * 9) / 16, 9);
    expect(plan.tiles[6].left + plan.tiles[6].width).toBeGreaterThan(200);
  });

  it("长片段：显示块宽按 clipWidth/63 增长，块数封顶 63", () => {
    const plan = planPosterStrip({
      clipWidth: 10_000,
      clipOut: 180,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.displayTileWidth).toBeCloseTo(10_000 / FILMSTRIP_MAX_TILES, 9);
    expect(plan.tiles).toHaveLength(FILMSTRIP_MAX_TILES);
    expect(plan.tiles[62].left + plan.tiles[62].width).toBeCloseTo(10_000, 6);
  });

  it("片段窄于块宽时只排 1 块，块宽不缩窄", () => {
    const plan = planPosterStrip({
      clipWidth: 40,
      clipOut: 5,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.tiles).toHaveLength(1);
    expect(plan.tiles[0].width).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles[0].left).toBe(0);
  });

  it("不排块的边界：0 宽、亚帧时长、源宽高非法、时长非有限", () => {
    const base = {
      clipWidth: 500,
      clipOut: 5,
      sourceWidth: 1920,
      sourceHeight: 1080,
    };
    expect(planPosterStrip({ ...base, clipWidth: 0.5 })).toBeNull();
    expect(planPosterStrip({ ...base, clipWidth: 0 })).toBeNull();
    expect(planPosterStrip({ ...base, clipOut: 0 })).toBeNull();
    expect(planPosterStrip({ ...base, clipOut: 0.01 })).toBeNull();
    expect(planPosterStrip({ ...base, clipOut: Number.NaN })).toBeNull();
    expect(planPosterStrip({ ...base, sourceWidth: 0 })).toBeNull();
    expect(planPosterStrip({ ...base, sourceHeight: Number.NaN })).toBeNull();
  });

  it("合法边界：1px 宽与单帧时长仍可排块，精确块宽倍数不多排末块", () => {
    const onePixel = planPosterStrip({
      clipWidth: 1,
      clipOut: 5,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(onePixel).not.toBeNull();
    expect(onePixel?.tiles).toHaveLength(1);

    const oneFrame = planPosterStrip({
      clipWidth: 40,
      clipOut: 1 / 30,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(oneFrame).not.toBeNull();
    expect(oneFrame?.tiles).toHaveLength(1);

    // 恰好 2 倍块宽：容器右边缘与第 2 块右边缘重合，不应再排一块全裁剪的末块
    const exact = planPosterStrip({
      clipWidth: 2 * TILE_16_9,
      clipOut: 5,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(exact).not.toBeNull();
    if (!exact) return;
    expect(exact.tiles).toHaveLength(2);
    expect(exact.tiles[1].left + exact.tiles[1].width).toBeCloseTo(2 * TILE_16_9, 9);
  });

  it("重排只依赖片段宽度：同源同宽得到同一几何", () => {
    const input = {
      clipWidth: 640,
      clipOut: 30,
      sourceWidth: 1440,
      sourceHeight: 1080,
    };
    const first = planPosterStrip(input);
    const second = planPosterStrip(input);
    expect(first).toEqual(second);
    if (!first) return;
    expect(first.tiles.every((tile) => tile.width === first.tiles[0].width)).toBe(true);
    expect(first.tiles.map((tile) => tile.left)).toEqual(
      first.tiles.map((_, index) => index * first.displayTileWidth),
    );
  });
});
