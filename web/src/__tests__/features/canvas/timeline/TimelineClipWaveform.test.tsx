// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThemeModeProvider } from "@/components/ui/theme-mode";
import { TimelineClipWaveform } from "@/features/canvas/timeline/editor/TimelineClipWaveform";

const audioPeaks = vi.hoisted(() => ({ peaks: null as unknown }));
vi.mock("@/lib/audio-peaks/use-audio-peaks", () => ({
  useAudioPeaks: () => ({ peaks: audioPeaks.peaks, duration: null, status: "ready" }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  audioPeaks.peaks = null;
});

describe("TimelineClipWaveform", () => {
  it("用素材探测时长定位片段，再按峰值解码时长取桶，避免尾部被钳制", () => {
    // 探测时长 10s，解码峰值时长 8s：片段 [8,10) 必须取到峰值尾部。
    audioPeaks.peaks = {
      duration: 8,
      channels: [new Float32Array(125).fill(0.875)],
    };
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect,
    } as unknown as CanvasRenderingContext2D);

    render(
      <ThemeModeProvider theme="dark">
        <TimelineClipWaveform
          src="audio.mp3"
          inPoint={8}
          outPoint={10}
          sourceDuration={10}
          width={30}
          height={20}
        />
      </ThemeModeProvider>,
    );

    expect(fillRect).toHaveBeenCalled();
    expect(fillRect.mock.calls.some((call) => call[3] > 1)).toBe(true);
  });
});
