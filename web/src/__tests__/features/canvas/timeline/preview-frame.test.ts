import { describe, expect, it } from "vitest";

import {
  PREVIEW_MAX_LONG_EDGE,
  PREVIEW_MAX_PIXELS,
  previewBackingSize,
  previewFrameRect,
  previewImageRequest,
} from "@/features/canvas/timeline/preview/frame";

describe("previewFrameRect（10.15.4.1.1）", () => {
  it("2160×959 预览区按 contain 居中：16:9 贴满高度、9:16 贴满高度", () => {
    const landscape = previewFrameRect(2160, 959, 1920, 1080);
    expect(landscape.height).toBeCloseTo(959, 6);
    expect(landscape.width).toBeCloseTo((959 * 16) / 9, 6);
    expect(landscape.width).toBeCloseTo(1704.889, 2);
    expect(landscape.x).toBeCloseTo((2160 - landscape.width) / 2, 6);
    expect(landscape.y).toBeCloseTo(0, 6);

    const portrait = previewFrameRect(2160, 959, 1080, 1920);
    expect(portrait.height).toBeCloseTo(959, 6);
    expect(portrait.width).toBeCloseTo((959 * 9) / 16, 6);
    expect(portrait.x).toBeCloseTo((2160 - portrait.width) / 2, 6);
  });

  it("新增比例预设的画框宽高比与预设一致（误差 ≤1%）", () => {
    for (const [width, height] of [
      [1440, 1080],
      [1620, 1080],
      [1920, 804],
      [1080, 1440],
      [1080, 1620],
    ] as const) {
      const frame = previewFrameRect(2160, 959, width, height);
      expect(frame.width / frame.height).toBeCloseTo(width / height, 2);
      expect(frame.width).toBeLessThanOrEqual(2160 + 1e-6);
      expect(frame.height).toBeLessThanOrEqual(959 + 1e-6);
    }
  });

  it("0/非法尺寸不产生 NaN，也不返回负宽高", () => {
    for (const frame of [
      previewFrameRect(0, 959, 1920, 1080),
      previewFrameRect(2160, 0, 1920, 1080),
      previewFrameRect(Number.NaN, 959, 1920, 1080),
      previewFrameRect(2160, 959, 0, 1080),
    ]) {
      expect(frame).toEqual({ x: 0, y: 0, width: 0, height: 0 });
      expect(Number.isNaN(frame.width)).toBe(false);
      expect(Number.isNaN(frame.height)).toBe(false);
    }
  });
});

describe("previewBackingSize（10.15.4.1.2）", () => {
  it("按 DPR 放大并受 2560 长边 / 4,000,000 像素约束", () => {
    const at1 = previewBackingSize(1704.889, 959, 1);
    expect(at1).toEqual({ width: 1705, height: 959 });

    const at2 = previewBackingSize(1704.889, 959, 2);
    expect(Math.max(at2.width, at2.height)).toBeLessThanOrEqual(PREVIEW_MAX_LONG_EDGE);
    expect(at2.width * at2.height).toBeLessThanOrEqual(PREVIEW_MAX_PIXELS);
    expect(at2.width).toBeGreaterThan(at1.width);
    expect(at2.height).toBeGreaterThan(at1.height);

    // 大画框：4 MP 预算主导，取整后仍不得超限
    const large = previewBackingSize(4000, 3000, 2);
    expect(large.width * large.height).toBeLessThanOrEqual(PREVIEW_MAX_PIXELS);
    expect(Math.max(large.width, large.height)).toBeLessThanOrEqual(PREVIEW_MAX_LONG_EDGE);
  });

  it("DPR 上限为 2，非法画框/DPR 安全回退", () => {
    const at4 = previewBackingSize(800, 450, 4);
    const at2 = previewBackingSize(800, 450, 2);
    expect(at4).toEqual(at2);

    expect(previewBackingSize(0, 450, 2)).toEqual({ width: 2, height: 2 });
    expect(previewBackingSize(800, Number.NaN, 2)).toEqual({ width: 2, height: 2 });
    expect(previewBackingSize(800, 450, Number.NaN)).toEqual({ width: 800, height: 450 });
  });
});

describe("previewImageRequest（10.15.4.1.5）", () => {
  it("按显示宽度向上取档，解码高度保持源比例", () => {
    expect(previewImageRequest(4000, 2250, 1000)).toEqual({
      width: 1280,
      height: 720,
      thumbnail: true,
    });
    expect(previewImageRequest(4000, 2250, 900)).toEqual({
      width: 960,
      height: 540,
      thumbnail: true,
    });
    // 高于 2560 的显示宽度按最大档封顶
    expect(previewImageRequest(6000, 4000, 3000)).toEqual({
      width: 2560,
      height: 1707,
      thumbnail: true,
    });
  });

  it("显示宽度不小于源宽时请求原图，不放大、不产生超过源宽的档位", () => {
    expect(previewImageRequest(640, 360, 900)).toEqual({
      width: 640,
      height: 360,
      thumbnail: false,
    });
    // 目标档位会超过源宽时同样回退原图
    expect(previewImageRequest(100, 50, 90)).toEqual({
      width: 100,
      height: 50,
      thumbnail: false,
    });
    // 档位不超过源宽时仍允许使用该档（64 ≤ 100）
    expect(previewImageRequest(100, 50, 50)).toEqual({
      width: 64,
      height: 32,
      thumbnail: true,
    });
  });
});
