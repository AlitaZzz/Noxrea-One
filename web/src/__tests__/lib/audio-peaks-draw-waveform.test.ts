// @vitest-environment jsdom
/** 共享波形绘制：多声道合成与边界（Spec 2A.2，2026-11-29 修复） */
import { describe, expect, it, vi } from "vitest";

import {
  drawWaveformBars,
  MAX_WAVEFORM_BACKING_PIXELS,
  MAX_WAVEFORM_CANVAS_DIMENSION,
  planWaveformTiles,
} from "@/lib/audio-peaks/draw-waveform";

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

  it("bottom 对齐使用完整高度并从底部向上绘制（OpenCut 音频片段）", () => {
    const fillRect = vi.fn();
    drawWaveformBars({
      channels: [new Float32Array(16).fill(0.5)],
      duration: 1,
      width: 30,
      height: 20,
      bucketSeconds: 0.064,
      timeAt: (fraction) => fraction,
      barWidth: 1,
      barGap: 1,
      align: "bottom",
      ctx: { fillRect } as unknown as CanvasRenderingContext2D,
    });

    const calls = fillRect.mock.calls as Array<[number, number, number, number]>;
    expect(calls.length).toBeGreaterThan(0);
    for (const [x, y, width, height] of calls) {
      expect(x % 2).toBe(0);
      expect(width).toBe(1);
      // 0.5 振幅使用 20px 全高，条带贴底：top + height === height
      expect(height).toBeCloseTo(10, 10);
      expect(y).toBeCloseTo(10, 10);
      expect(y + height).toBeCloseTo(20, 10);
    }
    // 居中模式同样振幅只有 (20-4)/2 = 8px；底部对齐使用完整 20px
    expect(Math.max(...calls.map((call) => call[3]))).toBeGreaterThan(8);
  });

  it("OpenCut 映射：fractionAt 按比例绘制，0 比例条不绘制", () => {
    const half = drawMapped({ fractionAt: () => 0.5 });
    expect(half.length).toBeGreaterThan(0);
    for (const call of half) {
      expect(call.height).toBeCloseTo(10, 10);
      expect(call.y + call.height).toBeCloseTo(20, 10);
    }
    expect(drawMapped({ fractionAt: () => 0 })).toHaveLength(0);
  });

  it("OpenCut 映射：outputGain 先乘峰值再映射", () => {
    const calls = drawMapped({ outputGain: 0.5, fractionAt: (value) => value });
    expect(calls.length).toBeGreaterThan(0);
    // (0.5 峰值 × 0.5 增益) × 20px
    expect(calls[0].height).toBeCloseTo(5, 10);
  });

  it("OpenCut 映射：output > 1 时条顶绘制 1px 燃烧色并恢复基础色", () => {
    const burned = drawMapped({ amplitude: 1.5, fractionAt: () => 1, burnColor: "orange" });
    expect(burned[0].fillStyle).toBe("");
    expect(burned[0].height).toBeCloseTo(20, 10);
    expect(burned[1].fillStyle).toBe("orange");
    expect(burned[1].y).toBe(0);
    expect(burned[1].height).toBe(1);
    expect(burned[2].fillStyle).toBe("");
    // output 恰好为 1（0 dBFS）不燃烧：每根条只有一次基础色绘制
    expect(drawMapped({ amplitude: 1, fractionAt: () => 1, burnColor: "orange" })).toHaveLength(15);
  });
});

describe("planWaveformTiles（验收 3 分段绘制）", () => {
  it("普通宽度只排一块且保留 DPR；超宽片段按 Canvas2D 上限分段", () => {
    expect(planWaveformTiles(300, 30, 2, 3)).toEqual({
      dpr: 2,
      tiles: [{ left: 0, width: 300 }],
    });

    const wide = planWaveformTiles(72_000, 31, 1, 3);
    expect(wide.dpr).toBe(1);
    expect(wide.tiles.length).toBeGreaterThan(1);
    for (const tile of wide.tiles) {
      expect(tile.width).toBeLessThanOrEqual(MAX_WAVEFORM_CANVAS_DIMENSION);
      expect(tile.width * wide.dpr).toBeLessThanOrEqual(MAX_WAVEFORM_CANVAS_DIMENSION);
    }
    // 块首尾相接、覆盖整个片段
    expect(wide.tiles[0]!.left).toBe(0);
    for (let index = 1; index < wide.tiles.length; index += 1) {
      expect(wide.tiles[index]!.left).toBe(
        wide.tiles[index - 1]!.left + wide.tiles[index - 1]!.width,
      );
    }
    const last = wide.tiles[wide.tiles.length - 1]!;
    expect(last.left + last.width).toBe(72_000);
  });

  it("除末块外块宽与起点都是条宽的整数倍，接缝相位连续", () => {
    for (const [width, dpr, step] of [
      [72_000, 1, 3],
      [72_000, 2, 3],
      [150_000, 1.5, 2],
      [65_536, 1, 1],
    ] as const) {
      const plan = planWaveformTiles(width, 40, dpr, step);
      plan.tiles.forEach((tile, index) => {
        expect(tile.left % step).toBe(0);
        if (index < plan.tiles.length - 1) expect(tile.width % step).toBe(0);
      });
    }
  });

  it("DPR 2 的整段 backing 超出像素预算时降为 1", () => {
    // 100000 × 200 × 2² = 80M 像素，超过 16Mi 预算
    const plan = planWaveformTiles(100_000, 200, 2, 3);
    expect(plan.dpr).toBe(1);
    // 宽 30000 / 高 100：30000 × 100 × 4 = 12M 未超预算，保留 DPR 2
    expect(planWaveformTiles(30_000, 100, 2, 3).dpr).toBe(2);
    expect(MAX_WAVEFORM_BACKING_PIXELS).toBe(16 * 1024 * 1024);
  });

  it("非法尺寸与条宽回退到最小合法值", () => {
    expect(planWaveformTiles(Number.NaN, 0, Number.NaN, 0)).toEqual({
      dpr: 1,
      tiles: [{ left: 0, width: 1 }],
    });
    // 条宽大于单块上限时只保证不超过画布上限
    const hugeStep = planWaveformTiles(100_000, 10, 1, 100_000);
    for (const tile of hugeStep.tiles) {
      expect(tile.width).toBeLessThanOrEqual(MAX_WAVEFORM_CANVAS_DIMENSION);
    }
  });
});

/**
 * 以身份映射（或给定映射）驱动 OpenCut 绘制路径，记录每次 fillRect 的
 * 几何与当时的 fillStyle；width 30 / step 2 共 15 根条。
 */
function drawMapped({
  amplitude = 0.5,
  outputGain = 1,
  fractionAt,
  burnColor,
}: {
  amplitude?: number;
  outputGain?: number;
  fractionAt?: (outputAmplitude: number) => number;
  burnColor?: string;
}) {
  const calls: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    fillStyle: string;
  }> = [];
  const state = { fillStyle: "" };
  const ctx = {
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(value: string) {
      state.fillStyle = value;
    },
    fillRect: vi.fn((x: number, y: number, width: number, height: number) => {
      calls.push({ x, y, width, height, fillStyle: state.fillStyle });
    }),
  };
  drawWaveformBars({
    channels: [new Float32Array(16).fill(amplitude)],
    duration: 1,
    width: 30,
    height: 20,
    bucketSeconds: 0.064,
    timeAt: (fraction) => fraction,
    barWidth: 1,
    barGap: 1,
    align: "bottom",
    outputGain,
    fractionAt,
    burnColor,
    ctx: ctx as unknown as CanvasRenderingContext2D,
  });
  return calls;
}
