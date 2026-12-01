// @vitest-environment jsdom
/** 共享波形绘制：多声道合成与边界（Spec 2A.2，2026-11-29 修复） */
import { describe, expect, it, vi } from "vitest";

import { drawWaveformBars } from "@/lib/audio-peaks/draw-waveform";

function draw(channels: Float32Array[], duration = 1) {
  const fillRect = vi.fn();
  drawWaveformBars({
    channels,
    duration,
    width: 30,
    height: 20,
    bucketSeconds: 0.064,
    timeAt: (fraction) => fraction * duration,
    barWidth: 2,
    barGap: 1,
    ctx: { fillRect } as unknown as CanvasRenderingContext2D,
  });
  return fillRect;
}

describe("drawWaveformBars", () => {
  it("右声道独奏（左声道全零）仍绘制波形", () => {
    const fillRect = draw([
      new Float32Array(16).fill(0),
      new Float32Array(16).fill(0.8),
    ]);
    expect(fillRect).toHaveBeenCalled();
    expect(fillRect.mock.calls.some((call) => call[3] > 1)).toBe(true);
  });

  it("同一时间点按声道最大值合成，不逐声道叠加高度", () => {
    const fillRect = draw([
      new Float32Array(16).fill(0.5),
      new Float32Array(16).fill(0.5),
    ]);
    const heights = fillRect.mock.calls.map((call) => call[3]);
    expect(Math.max(...heights)).toBeLessThanOrEqual(20 - 4);
    expect(Math.max(...heights)).toBeCloseTo(0.5 * 16, 5);
  });

  it("空声道 / 非正时长不绘制", () => {
    expect(draw([])).not.toHaveBeenCalled();
    expect(draw([new Float32Array(0)])).not.toHaveBeenCalled();
    expect(draw([new Float32Array(16)], 0)).not.toHaveBeenCalled();
  });
});
