// @vitest-environment jsdom
/**
 * 静态波形是 Canvas 绘制，不随 CSS 自动重绘：主题模式必须参与绘制依赖，
 * 主题切换后按新的 currentColor 重画（共享媒体层 Canvas 主题约定）。
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StaticAudioWaveform } from "@/components/media/StaticAudioWaveform";
import { ThemeModeProvider } from "@/components/ui/theme-mode";

const audioPeaks = vi.hoisted(() => ({ peaks: null as unknown }));
vi.mock("@/lib/audio-peaks/use-audio-peaks", () => ({
  useAudioPeaks: () => ({ peaks: audioPeaks.peaks, duration: null, status: "ready" }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  audioPeaks.peaks = null;
});

describe("StaticAudioWaveform", () => {
  it("主题切换后按新的 currentColor 重绘", () => {
    audioPeaks.peaks = {
      duration: 1,
      channels: [new Float32Array([0.5, 0.8])],
    };
    const clearRect = vi.fn();
    const fillRect = vi.fn();
    const fillStyles: string[] = [];
    const context = {
      setTransform: vi.fn(),
      clearRect,
      fillRect,
      set fillStyle(value: string) {
        fillStyles.push(value);
      },
      get fillStyle() {
        return "";
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    const color = { value: "rgb(1, 2, 3)" };
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ color: color.value }) as CSSStyleDeclaration,
    );

    const view = render(
      <ThemeModeProvider theme="dark">
        <StaticAudioWaveform src="audio.mp3" />
      </ThemeModeProvider>,
    );
    expect(clearRect).toHaveBeenCalledTimes(1);
    expect(fillRect).toHaveBeenCalled();
    expect(fillStyles.at(-1)).toBe("rgb(1, 2, 3)");

    color.value = "rgb(9, 9, 9)";
    view.rerender(
      <ThemeModeProvider theme="light">
        <StaticAudioWaveform src="audio.mp3" />
      </ThemeModeProvider>,
    );
    expect(clearRect).toHaveBeenCalledTimes(2);
    expect(fillStyles.at(-1)).toBe("rgb(9, 9, 9)");
  });

  it("峰值变为不可用时清空画布，不保留上一源的波形", () => {
    audioPeaks.peaks = {
      duration: 1,
      channels: [new Float32Array([0.5, 0.8])],
    };
    const clearRect = vi.fn();
    const fillRect = vi.fn();
    const context = {
      setTransform: vi.fn(),
      clearRect,
      fillRect,
      fillStyle: "",
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ color: "rgb(1, 2, 3)" }) as CSSStyleDeclaration,
    );

    const view = render(
      <ThemeModeProvider theme="dark">
        <StaticAudioWaveform src="audio.mp3" />
      </ThemeModeProvider>,
    );
    expect(fillRect).toHaveBeenCalled();

    fillRect.mockClear();
    audioPeaks.peaks = null;
    view.rerender(
      <ThemeModeProvider theme="dark">
        <StaticAudioWaveform src="audio.mp3" />
      </ThemeModeProvider>,
    );

    expect(clearRect).toHaveBeenCalledTimes(2);
    expect(fillRect).not.toHaveBeenCalled();
  });
});
