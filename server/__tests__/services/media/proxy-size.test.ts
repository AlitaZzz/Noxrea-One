import { describe, expect, it } from "vitest";

import { proxyTargetWidth } from "@server/services/media/proxy-size";

describe("proxyTargetWidth", () => {
  it("横屏按短边（高度）钳制，宽度向下取偶数", () => {
    expect(proxyTargetWidth(1920, 1080, 720)).toBe(1280);
    expect(proxyTargetWidth(1919, 1080, 720)).toBe(1278);
    expect(proxyTargetWidth(4096, 2160, 720)).toBe(1364);
  });

  it("竖屏与方形按宽度钳制", () => {
    expect(proxyTargetWidth(1080, 1920, 720)).toBe(720);
    expect(proxyTargetWidth(1000, 1000, 720)).toBe(720);
  });

  it("源短边不超过上限时不放大", () => {
    expect(proxyTargetWidth(640, 360, 720)).toBe(640);
    expect(proxyTargetWidth(360, 640, 720)).toBe(360);
    expect(proxyTargetWidth(721, 721, 720)).toBe(720);
  });

  it("推导出的短边不超过上限且为偶数", () => {
    const cases: Array<[number, number]> = [
      [1920, 1080],
      [1919, 1080],
      [1080, 1920],
      [1440, 1080],
      [4096, 2160],
      [1000, 1000],
    ];
    for (const [width, height] of cases) {
      const target = proxyTargetWidth(width, height, 720);
      expect(target % 2).toBe(0);
      const derivedShortSide = width >= height
        ? (target * height) / width
        : target;
      expect(derivedShortSide).toBeLessThanOrEqual(720);
    }
  });

  it("源尺寸缺失时回退到上限本身", () => {
    expect(proxyTargetWidth(0, 0, 720)).toBe(720);
    expect(proxyTargetWidth(0, 1080, 720)).toBe(720);
  });
});
