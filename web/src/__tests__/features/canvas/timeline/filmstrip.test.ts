import { describe, expect, it } from "vitest";

import {
  FILMSTRIP_MAX_TILES,
  FILMSTRIP_SPRITE_MAX_UPSCALE,
  FILMSTRIP_TILE_HEIGHT,
  filmstripCacheKey,
  filmstripPlanGeometry,
  filmstripSpriteCellGeometry,
  filmstripSpriteCellIndex,
  filmstripSpriteEligible,
  type FilmstripSpriteFrame,
  normalizeFilmstripDpr,
  planFilmstrip,
  planPosterStrip,
} from "@/features/canvas/timeline/editor/filmstrip";

const TILE_16_9 = (FILMSTRIP_TILE_HEIGHT * 16) / 9;
const TICKS_PER_SECOND = 120_000;

/** 与 filmstrip.ts 相同的源时间采样口径：块中心秒数向下取整到 1/120000 秒 */
function sampleTick(seconds: number): number {
  return Math.floor(seconds * TICKS_PER_SECOND + 1e-9);
}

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
    expect(plan.tileHeight).toBe(62);
    expect(plan.displayTileWidth).toBeCloseTo(TILE_16_9, 9);
    expect(plan.decodeHeight).toBe(64);
    expect(plan.decodeWidth).toBe(114);
    expect(plan.tiles).toHaveLength(10);
    expect(plan.tiles[0]).toMatchObject({
      index: 0,
      left: 0,
      tick: sampleTick((0.5 * TILE_16_9) / 100),
    });
    expect(plan.tiles[9].left).toBeCloseTo(9 * TILE_16_9, 9);
    expect(plan.tiles[9].width).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles[9].left + plan.tiles[9].width).toBeGreaterThan(1000);
    expect(plan.ticks[0]).toBe(plan.tiles[0].tick);
    expect(plan.ticks).toEqual([...plan.ticks].sort((a, b) => a - b));
    expect(new Set(plan.ticks).size).toBe(plan.ticks.length);
    expect(plan.ticks.every((tick) => tick >= 0 && tick < 10 * TICKS_PER_SECOND)).toBe(true);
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
    expect(plan.displayTileWidth).toBeCloseTo((FILMSTRIP_TILE_HEIGHT * 9) / 16, 9);
    expect(plan.tiles).toHaveLength(29);
    expect(plan.decodeWidth).toBe(36);
    expect(plan.tiles[28].width).toBeCloseTo((FILMSTRIP_TILE_HEIGHT * 9) / 16, 9);
    expect(plan.tiles[28].left + plan.tiles[28].width).toBeGreaterThan(1000);
  });

  it("长片段块数封顶 63，显示块宽随片段宽增长", () => {
    const plan = planFilmstrip({
      clipIn: 0,
      clipOut: 10,
      clipWidth: 7000,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.tiles).toHaveLength(FILMSTRIP_MAX_TILES);
    expect(plan.displayTileWidth).toBeCloseTo(7000 / FILMSTRIP_MAX_TILES, 9);
    expect(plan.decodeWidth).toBe(115);
    expect(plan.tiles[62].left + plan.tiles[62].width).toBeCloseTo(7000, 6);
  });

  it("短于 1 个项目帧的片段仍按源时间栅格排块，块宽不随片段宽度拉伸", () => {
    const clipIn = 0.1;
    const clipOut = 0.1 + 1 / 30;
    const clipWidth = 300;
    const plan = planFilmstrip({
      clipIn,
      clipOut,
      clipWidth,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    // 300px / (1/30)s、块宽 110.22px → 3 块；采样点按源时间 tick 表达
    const pixelsPerSecond = clipWidth / (clipOut - clipIn);
    const expectedTicks = [0, 1, 2].map((index) =>
      sampleTick(clipIn + ((index + 0.5) * TILE_16_9) / pixelsPerSecond));
    expect(plan.tiles).toHaveLength(3);
    expect(plan.tiles.map((tile) => tile.tick)).toEqual(expectedTicks);
    expect(plan.tiles[0].width).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles[0].left).toBe(0);
    expect(plan.ticks).toEqual(expectedTicks);
  });

  it("采样按 1/120000 秒量化，只做首个可解码帧下钳制，且始终早于 out", () => {
    const firstPlayableTick = 40_000;
    const outTick = sampleTick(0.5);
    const plan = planFilmstrip({
      clipIn: 0,
      clipOut: 0.5,
      clipWidth: 560,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
      firstPlayableTick,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    const pixelsPerSecond = 560 / 0.5;
    const expected = [...new Set(
      [0, 1, 2, 3, 4, 5].map((index) => Math.min(
        Math.max(firstPlayableTick, sampleTick(((index + 0.5) * TILE_16_9) / pixelsPerSecond)),
        outTick - 1,
      )),
    )].sort((a, b) => a - b);
    expect(plan.tiles).toHaveLength(6);
    expect(plan.ticks).toEqual(expected);
    expect(plan.tiles.every(
      (tile) => tile.tick >= firstPlayableTick && tile.tick < outTick,
    )).toBe(true);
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

  it("右侧裁剪跨越新右端的末块重采样到 out−1，完全在内的块保留 tick", () => {
    const base = {
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    };
    const before = planFilmstrip({ ...base, clipIn: 0, clipOut: 10, clipWidth: 1000 });
    // 480px / 4.8s 仍是 100 px/s：前 4 块中心均在 out 内；第 5 块中心 4.96s 越过 out
    const after = planFilmstrip({ ...base, clipIn: 0, clipOut: 4.8, clipWidth: 480 });
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    if (!before || !after) return;
    expect(after.tiles).toHaveLength(5);
    const beforeByIndex = new Map(before.tiles.map((tile) => [tile.index, tile]));
    for (const tile of after.tiles.slice(0, 4)) {
      const original = beforeByIndex.get(tile.index);
      expect(original).toBeDefined();
      if (!original) continue;
      expect(tile.tick).toBe(original.tick);
      expect(tile.left).toBeCloseTo(original.left, 9);
      expect(tile.width).toBeCloseTo(original.width, 9);
    }
    const boundary = after.tiles[4];
    const originalBoundary = beforeByIndex.get(4);
    expect(originalBoundary).toBeDefined();
    if (!originalBoundary) return;
    // outTick=576000，末块中心 595200 夹取到 575999；位置与块宽不变
    expect(boundary.tick).toBe(575_999);
    expect(boundary.tick).not.toBe(originalBoundary.tick);
    expect(boundary.left).toBeCloseTo(originalBoundary.left, 9);
    expect(boundary.width).toBeCloseTo(originalBoundary.width, 9);
  });

  it("左侧裁剪按新片段起点重排栅格：块 0 从新 in 起排、块中心采样", () => {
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
    expect(tail.tiles).toHaveLength(5);
    expect(tail.tiles[0].left).toBe(0);
    // 新起点 + 块中心：5s 入点、1.102s 块宽 → 首块中心约 5.55s
    const pixelsPerSecond = 500 / 5;
    expect(tail.tiles.map((tile) => tile.tick)).toEqual(
      [0, 1, 2, 3, 4].map((index) =>
        sampleTick(5 + ((index + 0.5) * TILE_16_9) / pixelsPerSecond)),
    );
    expect(tail.tiles.every((tile) => tile.tick >= 5 * TICKS_PER_SECOND)).toBe(true);
    expect(tail.tiles[0].tick).not.toBe(full.tiles[0].tick);
    for (const tile of tail.tiles) {
      expect(tile.left).toBeCloseTo(tile.index * TILE_16_9, 9);
      expect(tile.width).toBeCloseTo(TILE_16_9, 9);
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

  it("可视窗口只排相交块：块索引/位置/采样与整段计划一致", () => {
    const base = {
      clipIn: 0,
      clipOut: 3000,
      clipWidth: 72_000,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    };
    const full = planFilmstrip(base);
    const windowed = planFilmstrip({ ...base, visibleStart: 36_000, visibleEnd: 38_000 });
    expect(full).not.toBeNull();
    expect(windowed).not.toBeNull();
    if (!full || !windowed) return;
    expect(full.tiles).toHaveLength(FILMSTRIP_MAX_TILES);
    expect(windowed.tiles.length).toBeGreaterThan(0);
    expect(windowed.tiles.length).toBeLessThan(6);
    const fullByIndex = new Map(full.tiles.map((tile) => [tile.index, tile]));
    for (const tile of windowed.tiles) {
      // 与窗口相交（左闭右开，块右端恰好等于窗口起点也算不相交）
      expect(tile.left).toBeLessThan(38_000);
      expect(tile.left + tile.width).toBeGreaterThan(36_000);
      const original = fullByIndex.get(tile.index);
      expect(original).toBeDefined();
      if (!original) continue;
      expect(tile).toEqual(original);
    }
    expect(windowed.tiles.map((tile) => tile.tick)).toEqual(
      windowed.tiles.map((tile) => fullByIndex.get(tile.index)!.tick),
    );
    expect(windowed.ticks).toEqual([...windowed.ticks].sort((a, b) => a - b));
    // 窗口只覆盖局部，采样集合远小于整段
    expect(windowed.ticks.length).toBeLessThan(full.ticks.length);
  });

  it("窗口边界按半开区间：结束于窗口起点的块与起始于窗口终点的块都不排", () => {
    const base = {
      clipIn: 0,
      clipOut: 10,
      clipWidth: 1000,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    };
    const full = planFilmstrip(base);
    expect(full).not.toBeNull();
    if (!full) return;
    const tile = full.tiles[2]!;
    const windowed = planFilmstrip({
      ...base,
      visibleStart: tile.left,
      visibleEnd: tile.left + tile.width,
    });
    expect(windowed).not.toBeNull();
    expect(windowed?.tiles.map((entry) => entry.index)).toEqual([tile.index]);

    // 完全落在最后一块右侧的窗口没有任何相交块
    const last = full.tiles[full.tiles.length - 1]!;
    const beyond = last.left + last.width + 10;
    expect(
      planFilmstrip({ ...base, visibleStart: beyond, visibleEnd: beyond + 100 }),
    ).toBeNull();
    // end <= start 视为没有窗口知识：退回整段计划（组件无布局尺寸时的回退）
    expect(planFilmstrip({ ...base, visibleStart: 0, visibleEnd: 0 })).toEqual(full);
  });

  it("不排块的边界：0 宽、不足 1 tick、尺寸非法、首帧晚于 out", () => {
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
    // 0.25 tick 在 tick 网格上等于 0，不足 1 tick（亚项目帧但 ≥1 tick 仍可排块）
    expect(planFilmstrip({ ...base, clipOut: 1 / 480000 })).toBeNull();
    expect(planFilmstrip({ ...base, displayWidth: 0 })).toBeNull();
    expect(planFilmstrip({ ...base, displayHeight: Number.NaN })).toBeNull();
    expect(planFilmstrip({ ...base, firstPlayableTick: 2 * TICKS_PER_SECOND })).toBeNull();
  });

  it("缓存键包含源、帧 tick 与整数解码尺寸", () => {
    expect(filmstripCacheKey("src", 12, 160, 64)).toBe("src|12|160|64");
  });

  it("实时宽度变化只增减尾部槽位：已有 index/left/width 稳定、tick 可变化", () => {
    const base = { clipIn: 0, clipOut: 2, displayWidth: 1920, displayHeight: 1080, dpr: 1 };
    const narrow = planFilmstrip({ ...base, clipWidth: 400 });
    const wide = planFilmstrip({ ...base, clipWidth: 600 });
    expect(narrow).not.toBeNull();
    expect(wide).not.toBeNull();
    if (!narrow || !wide) return;
    expect(wide.tiles.length).toBeGreaterThan(narrow.tiles.length);
    narrow.tiles.forEach((tile, index) => {
      expect(wide.tiles[index].index).toBe(tile.index);
      expect(wide.tiles[index].left).toBeCloseTo(tile.left, 9);
      expect(wide.tiles[index].width).toBeCloseTo(tile.width, 9);
    });
    // 块中心采样随像素/秒变化：纯缩放不保证 tick 稳定，显示层按槽位 index 保留旧 URL
    expect(wide.tiles[0].tick).not.toBe(narrow.tiles[0].tick);
  });

  it("计划几何代次：纯缩放同代次，密度下限跨阈值换代", () => {
    const base = { clipIn: 0, clipOut: 10, displayWidth: 1920, displayHeight: 1080, dpr: 1 };
    const geometryOf = (plan: ReturnType<typeof planFilmstrip>): string | null =>
      plan == null
        ? null
        : filmstripPlanGeometry({
            displayTileWidth: plan.displayTileWidth,
            tileHeight: plan.tileHeight,
            dpr: 1,
            decodeWidth: plan.decodeWidth,
            decodeHeight: plan.decodeHeight,
          });
    const narrow = planFilmstrip({ ...base, clipWidth: 400 });
    const wide = planFilmstrip({ ...base, clipWidth: 800 });
    const floored = planFilmstrip({ ...base, clipWidth: 8000 });
    expect(geometryOf(narrow)).not.toBeNull();
    expect(geometryOf(narrow)).toBe(geometryOf(wide));
    expect(geometryOf(floored)).not.toBe(geometryOf(narrow));
  });

  it("临时海报计划与同宽高比精确计划得到同一代次几何", () => {
    const exact = planFilmstrip({
      clipIn: 0,
      clipOut: 10,
      clipWidth: 500,
      displayWidth: 1920,
      displayHeight: 1080,
      dpr: 1,
    });
    const poster = planPosterStrip({
      clipWidth: 500,
      clipOut: 10,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(exact).not.toBeNull();
    expect(poster).not.toBeNull();
    if (!exact || !poster) return;
    expect(poster.displayTileWidth).toBeCloseTo(exact.displayTileWidth, 9);
    expect(
      filmstripPlanGeometry({
        displayTileWidth: poster.displayTileWidth,
        tileHeight: poster.tileHeight,
        dpr: 1,
      }),
    ).toBe(
      filmstripPlanGeometry({
        displayTileWidth: exact.displayTileWidth,
        tileHeight: exact.tileHeight,
        dpr: 1,
        decodeWidth: exact.decodeWidth,
        decodeHeight: exact.decodeHeight,
      }),
    );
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
    expect(plan.tileHeight).toBe(62);
    expect(plan.displayTileWidth).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles).toHaveLength(4);
    expect(plan.tiles[0]).toMatchObject({ index: 0, left: 0 });
    expect(plan.tiles[0].width).toBeCloseTo(TILE_16_9, 9);
    expect(plan.tiles[3].left).toBeCloseTo(3 * TILE_16_9, 9);
    expect(plan.tiles[3].left + plan.tiles[3].width).toBeGreaterThan(400);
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
    expect(plan.displayTileWidth).toBeCloseTo((FILMSTRIP_TILE_HEIGHT * 9) / 16, 9);
    expect(plan.tiles).toHaveLength(6);
    expect(plan.tiles[5].width).toBeCloseTo((FILMSTRIP_TILE_HEIGHT * 9) / 16, 9);
    expect(plan.tiles[5].left + plan.tiles[5].width).toBeGreaterThan(200);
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
    expect(planPosterStrip({ ...base, clipOut: 1 / 480000 })).toBeNull();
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

describe("雪碧图胶片（规则 3.1–3.3）", () => {
  const SPRITE: FilmstripSpriteFrame = {
    count: 24,
    cellWidth: 228,
    cellHeight: 128,
    columns: 5,
    rows: 5,
    duration: 12,
  };

  it("时间密度：槽位源时间跨度 ≥ 采样间隔时命中，放大到更深缩放后回退", () => {
    // 10s 片段 1000px → 100px/s；槽位跨度 0.996s ≥ 0.5s 采样间隔
    expect(
      filmstripSpriteEligible({
        displayTileWidth: 99.56,
        tileHeight: FILMSTRIP_TILE_HEIGHT,
        dpr: 1,
        pixelsPerSecond: 100,
        sprite: SPRITE,
      }),
    ).toBe(true);
    // 放大 4 倍后槽位跨度 0.249s < 0.5s：不再命中，整段回退代理解码
    expect(
      filmstripSpriteEligible({
        displayTileWidth: 99.56,
        tileHeight: FILMSTRIP_TILE_HEIGHT,
        dpr: 1,
        pixelsPerSecond: 400,
        sprite: SPRITE,
      }),
    ).toBe(false);
  });

  it("空间密度：按 DPR 与 cover 缩放的上采样系数超过 1.25 时回退", () => {
    const base = {
      displayTileWidth: 99.56,
      tileHeight: FILMSTRIP_TILE_HEIGHT,
      pixelsPerSecond: 100,
      sprite: SPRITE,
    };
    // 高 DPR 2：块高 62 × 2 / 128 = 0.97、块宽 99.56 × 2 / 228 = 0.87，均未超限
    expect(filmstripSpriteEligible({ ...base, dpr: 2 })).toBe(true);
    // 小格雪碧图：62 × 2 / 56 = 2.21 > 1.25
    expect(
      filmstripSpriteEligible({
        ...base,
        dpr: 2,
        sprite: { ...SPRITE, cellWidth: 100, cellHeight: 56 },
      }),
    ).toBe(false);
    expect(FILMSTRIP_SPRITE_MAX_UPSCALE).toBe(1.25);
  });

  it("格时间按格中心最近匹配，边界钳制到首末格", () => {
    // 格 i 中心 = (i + 0.5) × 12 / 24 = 0.25 + 0.5i 秒
    expect(filmstripSpriteCellIndex(0, SPRITE)).toBe(0);
    expect(filmstripSpriteCellIndex(0.8 * TICKS_PER_SECOND, SPRITE)).toBe(1);
    expect(filmstripSpriteCellIndex(0.25 * TICKS_PER_SECOND, SPRITE)).toBe(0);
    expect(filmstripSpriteCellIndex(11.9 * TICKS_PER_SECOND, SPRITE)).toBe(23);
    expect(filmstripSpriteCellIndex(100 * TICKS_PER_SECOND, SPRITE)).toBe(23);
    expect(filmstripSpriteCellIndex(-5, SPRITE)).toBe(0);
  });

  it("多行网格裁格：cover 缩放、按行列取背景偏移，居中让出边缘", () => {
    const sprite: FilmstripSpriteFrame = {
      count: 8,
      cellWidth: 100,
      cellHeight: 50,
      columns: 4,
      rows: 2,
      duration: 4,
    };
    // 第 5 格（index 4）位于第 2 行第 1 列；块 120×62 → cover scale = 1.24
    const cell = filmstripSpriteCellGeometry({
      tick: 2.25 * TICKS_PER_SECOND,
      tileWidth: 120,
      tileHeight: FILMSTRIP_TILE_HEIGHT,
      sprite,
    });
    const scale = Math.max(120 / 100, FILMSTRIP_TILE_HEIGHT / 50);
    expect(cell.width).toBeCloseTo(100 * scale, 9);
    expect(cell.height).toBeCloseTo(50 * scale, 9);
    expect(cell.left).toBeCloseTo((120 - 100 * scale) / 2, 9);
    expect(cell.top).toBeCloseTo((FILMSTRIP_TILE_HEIGHT - 50 * scale) / 2, 9);
    expect(cell.backgroundWidth).toBeCloseTo(4 * 100 * scale, 9);
    expect(cell.backgroundHeight).toBeCloseTo(2 * 50 * scale, 9);
    expect(cell.backgroundX).toBeCloseTo(0, 9);
    expect(cell.backgroundY).toBeCloseTo(-50 * scale, 9);

    // 第 2 格（index 1）位于第 1 行第 2 列
    const second = filmstripSpriteCellGeometry({
      tick: 0.75 * TICKS_PER_SECOND,
      tileWidth: 120,
      tileHeight: FILMSTRIP_TILE_HEIGHT,
      sprite,
    });
    expect(second.backgroundX).toBeCloseTo(-100 * scale, 9);
    expect(second.backgroundY).toBeCloseTo(0, 9);
  });
});
