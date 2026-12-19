/**
 * shared/media-preview 视频预览轮询契约回归测试：
 * 服务端建议间隔归一化、区间夹取与指数退避 + ±15% 抖动。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clampMediaPreviewPollMs,
  MEDIA_PREVIEW_POLL_DEFAULT_MS,
  MEDIA_PREVIEW_POLL_MAX_MS,
  MEDIA_PREVIEW_POLL_MIN_MS,
  mediaPreviewPollDelay,
  normalizeMediaPreviewRetryAfterMs,
} from "@leosa/shared/media-preview";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("轮询间隔契约", () => {
  it("默认值 1500ms，区间 [1000, 5000]", () => {
    expect(MEDIA_PREVIEW_POLL_DEFAULT_MS).toBe(1500);
    expect(MEDIA_PREVIEW_POLL_MIN_MS).toBe(1000);
    expect(MEDIA_PREVIEW_POLL_MAX_MS).toBe(5000);
  });

  it("clampMediaPreviewPollMs 夹取到区间边界", () => {
    expect(clampMediaPreviewPollMs(0)).toBe(1000);
    expect(clampMediaPreviewPollMs(999)).toBe(1000);
    expect(clampMediaPreviewPollMs(1000)).toBe(1000);
    expect(clampMediaPreviewPollMs(2500)).toBe(2500);
    expect(clampMediaPreviewPollMs(5000)).toBe(5000);
    expect(clampMediaPreviewPollMs(5001)).toBe(5000);
  });

  it("normalizeMediaPreviewRetryAfterMs 非法值回落默认，合法值夹取", () => {
    expect(normalizeMediaPreviewRetryAfterMs(Number.NaN)).toBe(1500);
    expect(normalizeMediaPreviewRetryAfterMs(Number.POSITIVE_INFINITY)).toBe(1500);
    expect(normalizeMediaPreviewRetryAfterMs(-1)).toBe(1500);
    expect(normalizeMediaPreviewRetryAfterMs(0)).toBe(1500);
    expect(normalizeMediaPreviewRetryAfterMs(500)).toBe(1000);
    expect(normalizeMediaPreviewRetryAfterMs(2500)).toBe(2500);
    expect(normalizeMediaPreviewRetryAfterMs(9000)).toBe(5000);
  });
});

describe("mediaPreviewPollDelay", () => {
  it("抖动系数 1.0 时按 1.5^n 退避并在 attempt 4 封顶（继续被区间钳制）", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);

    expect(mediaPreviewPollDelay(1500, 0)).toBe(1500);
    expect(mediaPreviewPollDelay(1500, 1)).toBe(2250);
    expect(mediaPreviewPollDelay(1500, 2)).toBe(3375);
    expect(mediaPreviewPollDelay(1500, 3)).toBe(5000);
    expect(mediaPreviewPollDelay(1500, 4)).toBe(5000);
    expect(mediaPreviewPollDelay(1500, 99)).toBe(5000);

    // 1000 在 attempt 4 恰好 5062.5 → 钳到 5000；attempt 5+ 不再指数增长
    expect(mediaPreviewPollDelay(1000, 4)).toBe(5000);
    expect(mediaPreviewPollDelay(1000, 8)).toBe(5000);
  });

  it("抖动落在 ±15%：random=0 → 0.85×，random≈1 → 1.15×，四舍五入", () => {
    const random = vi.spyOn(Math, "random");

    random.mockReturnValue(0);
    expect(mediaPreviewPollDelay(2000, 0)).toBe(1700);

    random.mockReturnValue(0.999999);
    expect(mediaPreviewPollDelay(2000, 0)).toBe(2300);
  });

  it("抖动后的结果同样夹取到 [MIN, MAX]", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    // 0.85 × 1000 = 850 → 下限 1000
    expect(mediaPreviewPollDelay(1000, 0)).toBe(1000);

    vi.spyOn(Math, "random").mockReturnValue(0.999999);
    // 1.15 × 4500 = 5175 → 上限 5000
    expect(mediaPreviewPollDelay(3000, 1)).toBe(5000);
  });
});
