import { describe, expect, it } from "vitest";

import {
  clipDbToGain,
  clipDbToLineProgress,
  clipDbToLineTop,
  clipGainToDb,
  formatClipVolumeDb,
  lineProgressToClipDb,
  lineYToClipDb,
  quantizeClipVolumeDb,
  VOLUME_LINE_HIT_AREA_PX,
  VOLUME_LINE_INSET_PX,
  waveformBarFraction,
} from "@/features/canvas/timeline/audio/volume";

describe("片段音量 dB ↔ 线性增益", () => {
  it("按 10^(dB/20) 换算，并在 [-60, 20] 边界钳制", () => {
    expect(clipDbToGain(0)).toBe(1);
    expect(clipDbToGain(20)).toBeCloseTo(10, 10);
    expect(clipDbToGain(-60)).toBeCloseTo(0.001, 12);
    // 超出范围由共享钳制兜底，不允许把 +20 dB 以外继续放大
    expect(clipDbToGain(40)).toBeCloseTo(10, 10);
    expect(clipDbToGain(-120)).toBeCloseTo(0.001, 12);
  });

  it("线性增益回算 dB：零/负增益按 -60 dB", () => {
    expect(clipGainToDb(1)).toBe(0);
    expect(clipGainToDb(10)).toBe(20);
    expect(clipGainToDb(0.001)).toBeCloseTo(-60, 10);
    expect(clipGainToDb(0)).toBe(-60);
    expect(clipGainToDb(-1)).toBe(-60);
  });

  it("按 0.1 dB 四舍五入并钳制", () => {
    expect(quantizeClipVolumeDb(0.04)).toBe(0);
    expect(quantizeClipVolumeDb(0.05)).toBe(0.1);
    expect(quantizeClipVolumeDb(-6.04)).toBe(-6);
    expect(quantizeClipVolumeDb(-6.06)).toBe(-6.1);
    expect(quantizeClipVolumeDb(20.04)).toBe(20);
    expect(quantizeClipVolumeDb(-60.06)).toBe(-60);
  });
});

describe("OpenCut 音量线几何（sqrt 曲线）", () => {
  it("进度 0 对应 -60 dB，进度 1 对应 +20 dB，0 dB 位于 sqrt 曲线位置", () => {
    expect(clipDbToLineProgress(-60)).toBe(0);
    expect(clipDbToLineProgress(20)).toBe(1);
    expect(clipDbToLineProgress(0)).toBeCloseTo(
      Math.sqrt((1 - 0.001) / (10 - 0.001)),
      10,
    );
    // 单调递增：更响的片段线更高
    expect(clipDbToLineProgress(-20)).toBeLessThan(clipDbToLineProgress(0));
    expect(clipDbToLineProgress(0)).toBeLessThan(clipDbToLineProgress(6));
  });

  it("进度反算 dB 与正向映射在 0.1 dB 量化内互逆", () => {
    for (const db of [-60, -40, -20, -10, -6, 0, 6, 10, 20]) {
      expect(lineProgressToClipDb(clipDbToLineProgress(db))).toBeCloseTo(db, 1);
    }
    expect(lineProgressToClipDb(0)).toBe(-60);
    expect(lineProgressToClipDb(1)).toBe(20);
    expect(lineProgressToClipDb(-1)).toBe(-60);
    expect(lineProgressToClipDb(2)).toBe(20);
  });

  it("线中心上下各留 7px，命中区 14px，y 反算与线位置一致", () => {
    const areaHeight = 48;
    expect(clipDbToLineTop(20, areaHeight)).toBe(VOLUME_LINE_INSET_PX);
    expect(clipDbToLineTop(-60, areaHeight)).toBe(
      VOLUME_LINE_INSET_PX + areaHeight - VOLUME_LINE_HIT_AREA_PX,
    );
    for (const db of [-60, -20, 0, 20]) {
      const top = clipDbToLineTop(db, areaHeight);
      expect(lineYToClipDb(top, areaHeight)).toBeCloseTo(db, 1);
    }
    // 指针超出上下内缩区时钳制到端点，不产生越界 dB
    expect(lineYToClipDb(-100, areaHeight)).toBe(20);
    expect(lineYToClipDb(areaHeight + 100, areaHeight)).toBe(-60);
  });

  it("tooltip 文案固定 1 位小数", () => {
    expect(formatClipVolumeDb(0)).toBe("0.0 dB");
    expect(formatClipVolumeDb(-6.02)).toBe("-6.0 dB");
    expect(formatClipVolumeDb(12.34)).toBe("12.3 dB");
  });
});

describe("OpenCut 波形幅度映射", () => {
  it("非正幅度与 -40 dB 及以下不绘制", () => {
    expect(waveformBarFraction(0)).toBe(0);
    expect(waveformBarFraction(-0.1)).toBe(0);
    expect(waveformBarFraction(10 ** (-40 / 20))).toBe(0);
    expect(waveformBarFraction(10 ** (-60 / 20))).toBe(0);
  });

  it("按 ((db + 40) / 40)^1.5 映射，0 dBFS 及以上封顶为 1", () => {
    expect(waveformBarFraction(10 ** (-20 / 20))).toBeCloseTo((20 / 40) ** 1.5, 10);
    expect(waveformBarFraction(0.5)).toBeCloseTo(
      ((20 * Math.log10(0.5) + 40) / 40) ** 1.5,
      10,
    );
    expect(waveformBarFraction(1)).toBe(1);
    expect(waveformBarFraction(2)).toBe(1);
  });

  it("输出幅度先乘片段增益：-20 dB 的 0.5 峰值明显变矮，+20 dB 封顶", () => {
    expect(waveformBarFraction(0.5 * clipDbToGain(-20))).toBeCloseTo(
      ((20 * Math.log10(0.05) + 40) / 40) ** 1.5,
      10,
    );
    expect(waveformBarFraction(0.5 * clipDbToGain(20))).toBe(1);
  });
});
