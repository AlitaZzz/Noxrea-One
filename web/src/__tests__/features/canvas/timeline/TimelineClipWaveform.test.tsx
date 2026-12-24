// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThemeModeProvider } from "@/components/ui/theme-mode";
import { clipDbToGain, waveformBarFraction } from "@/features/canvas/timeline/audio/volume";
import { createClipVolumePreviewStore } from "@/features/canvas/timeline/editor/clip-volume-preview";
import {
  TimelineProxySourceProvider,
  type TimelineProxySources,
} from "@/features/canvas/timeline/editor/timeline-proxy-sources";
import {
  type TimelineWaveformSource,
  TimelineWaveformSourceProvider,
} from "@/features/canvas/timeline/editor/timeline-waveform-source";
import { TimelineClipWaveform } from "@/features/canvas/timeline/editor/TimelineClipWaveform";

const audioPeaks = vi.hoisted(() => ({
  peaks: null as unknown,
  status: "ready" as "loading" | "ready" | "unavailable",
}));
vi.mock("@/lib/audio-peaks/use-audio-peaks", () => ({
  useAudioPeaks: () => ({
    peaks: audioPeaks.status === "ready" ? audioPeaks.peaks : null,
    duration: null,
    status: audioPeaks.status,
  }),
}));

/** 记录每次 fillRect 的几何与当时的 fillStyle（燃烧色共用同一 canvas 上下文） */
function stubCanvas() {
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
    globalAlpha: 1,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn((x: number, y: number, width: number, height: number) => {
      calls.push({ x, y, width, height, fillStyle: state.fillStyle });
    }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  audioPeaks.peaks = null;
  audioPeaks.status = "ready";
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

  it("超过 Canvas2D 单边上限的超宽片段分段绘制，块首尾相接且全部画布都参与绘制", () => {
    audioPeaks.peaks = {
      duration: 10,
      channels: [new Float32Array(625).fill(0.5)],
    };
    // 70000px / step 2：单块上限 65535 → 65534 + 4466 两块
    const painted = new Map<HTMLCanvasElement, number>();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      function (this: HTMLCanvasElement) {
        painted.set(this, (painted.get(this) ?? 0) + 1);
        return {
          setTransform: vi.fn(),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
        } as unknown as CanvasRenderingContext2D;
      },
    );

    const { container } = render(
      <ThemeModeProvider theme="dark">
        <TimelineClipWaveform
          src="audio.mp3"
          inPoint={0}
          outPoint={10}
          sourceDuration={10}
          width={70_000}
          height={28}
          align="bottom"
          opacity={1}
          barWidth={1}
          barGap={1}
        />
      </ThemeModeProvider>,
    );

    const canvases = Array.from(container.querySelectorAll("canvas"));
    expect(canvases).toHaveLength(2);
    expect(canvases[0]!.style.left).toBe("0px");
    expect(canvases[0]!.style.width).toBe("65534px");
    expect(canvases[1]!.style.left).toBe("65534px");
    expect(canvases[1]!.style.width).toBe("4466px");
    for (const canvas of canvases) {
      expect(Number.parseFloat(canvas.style.width)).toBeLessThanOrEqual(65_535);
      expect(painted.get(canvas) ?? 0).toBeGreaterThan(0);
    }
  });

  it("音频轨片段使用固定波形色、20px 名称条下方的完整高度与底部对齐 1px 条", () => {
    audioPeaks.peaks = {
      duration: 2,
      channels: [new Float32Array(32).fill(0.5)],
    };
    const calls = stubCanvas();

    const { container } = render(
      <ThemeModeProvider theme="dark">
        <TimelineClipWaveform
          src="audio.mp3"
          inPoint={0}
          outPoint={2}
          sourceDuration={2}
          width={20}
          height={28}
          top={20}
          align="bottom"
          className="text-[var(--timeline-audio-waveform)]"
          opacity={1}
          barWidth={1}
          barGap={1}
        />
      </ThemeModeProvider>,
    );

    const canvas = container.querySelector("canvas");
    if (!canvas) throw new Error("波形 canvas 未渲染");
    expect(canvas.style.top).toBe("20px");
    expect(canvas.style.height).toBe("28px");
    expect(canvas.className).toContain("text-[var(--timeline-audio-waveform)]");
    expect(calls.length).toBeGreaterThan(0);
    const expectedHeight = Math.max(1, waveformBarFraction(0.5) * 28);
    for (const { x, y, width, height } of calls) {
      expect(x % 2).toBe(0);
      expect(width).toBe(1);
      // 0.5 峰值按 OpenCut -40 dB 对数映射，条带贴底
      expect(height).toBeCloseTo(expectedHeight, 10);
      expect(y + height).toBeCloseTo(28, 10);
    }
  });

  it("音量线拖动预览只重绘匹配片段，并按预览 dB 缩放波形", () => {
    audioPeaks.peaks = {
      duration: 2,
      channels: [new Float32Array(32).fill(0.5)],
    };
    const calls = stubCanvas();
    const store = createClipVolumePreviewStore();
    const initialHeight = Math.max(1, waveformBarFraction(0.5) * 28);

    render(
      <ThemeModeProvider theme="dark">
        <TimelineClipWaveform
          src="audio.mp3"
          inPoint={0}
          outPoint={2}
          sourceDuration={2}
          width={20}
          height={28}
          top={20}
          align="bottom"
          opacity={1}
          barWidth={1}
          barGap={1}
          volumeDb={0}
          trackId="track-1"
          clipId="clip-1"
          volumePreviewStore={store}
        />
      </ThemeModeProvider>,
    );

    expect(calls[0].height).toBeCloseTo(initialHeight, 10);

    calls.length = 0;
    act(() => store.set({ trackId: "track-1", clipId: "clip-1", db: -20 }));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0].height).toBeCloseTo(
      Math.max(1, waveformBarFraction(0.5 * clipDbToGain(-20)) * 28),
      10,
    );

    // 提交/取消：store 置空后按文档 dB 回绘
    calls.length = 0;
    act(() => store.set(null));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0].height).toBeCloseTo(initialHeight, 10);

    // 其他片段的预览不触发本片段重绘
    calls.length = 0;
    act(() => store.set({ trackId: "track-1", clipId: "clip-2", db: 20 }));
    expect(calls).toHaveLength(0);
  });

  it("片段静音时波形为空", () => {
    audioPeaks.peaks = {
      duration: 2,
      channels: [new Float32Array(32).fill(0.5)],
    };
    const calls = stubCanvas();

    render(
      <ThemeModeProvider theme="dark">
        <TimelineClipWaveform
          src="audio.mp3"
          inPoint={0}
          outPoint={2}
          sourceDuration={2}
          width={20}
          height={28}
          top={20}
          align="bottom"
          opacity={1}
          barWidth={1}
          barGap={1}
          muted
        />
      </ThemeModeProvider>,
    );

    expect(calls).toHaveLength(0);
  });

  it("输出过 0 dBFS 时条顶绘制燃烧色", () => {
    audioPeaks.peaks = {
      duration: 2,
      channels: [new Float32Array(32).fill(0.5)],
    };
    const calls = stubCanvas();
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      color: "rgb(255, 255, 255)",
      getPropertyValue: (name: string) =>
        name === "--timeline-audio-waveform-burn" ? "rgba(255, 110, 20, 0.9)" : "",
    } as CSSStyleDeclaration);

    render(
      <ThemeModeProvider theme="dark">
        <TimelineClipWaveform
          src="audio.mp3"
          inPoint={0}
          outPoint={2}
          sourceDuration={2}
          width={20}
          height={28}
          top={20}
          align="bottom"
          opacity={1}
          barWidth={1}
          barGap={1}
          volumeDb={20}
        />
      </ThemeModeProvider>,
    );

    expect(calls[0].fillStyle).toBe("rgb(255, 255, 255)");
    expect(calls[0].height).toBeCloseTo(28, 10);
    expect(
      calls.some((call) => call.fillStyle === "rgba(255, 110, 20, 0.9)" && call.height === 1),
    ).toBe(true);
  });

  it("代理解码失败时标记该代理失败并显示占位，不回退原源（规则 3.4）", async () => {
    audioPeaks.peaks = {
      duration: 10,
      channels: [new Float32Array(32).fill(0.5)],
    };
    stubCanvas();
    const proxyUrl = "/api/files/_renditions/proxy/a.mp4";
    const resolver = vi.fn(async (): Promise<TimelineWaveformSource> => ({
      kind: "range",
      source: { url: proxyUrl, credentials: "omit" },
      proxyUrl,
    }));
    const proxySources = {
      retainRequest: vi.fn(() => () => undefined),
      noteWaveformProxy: vi.fn(),
      reportSourceFailure: vi.fn(),
      subscribeChanges: vi.fn(() => () => undefined),
      getChangeVersion: vi.fn(() => 0),
    };

    const tree = () => (
      <ThemeModeProvider theme="dark">
        <TimelineProxySourceProvider value={proxySources as unknown as TimelineProxySources}>
          <TimelineWaveformSourceProvider value={resolver}>
            <TimelineClipWaveform
              src="01900000-0000-7000-8000-000000000001/aa/a.mp4"
              sourceKind="video"
              inPoint={0}
              outPoint={10}
              sourceDuration={10}
              width={100}
              height={20}
            />
          </TimelineWaveformSourceProvider>
        </TimelineProxySourceProvider>
      </ThemeModeProvider>
    );
    const { rerender } = render(tree());
    await waitFor(() => expect(proxySources.noteWaveformProxy).toHaveBeenCalledWith(true));

    // 代理变体扫描失败 → 标记代理失败并保持占位，不重新扫描原源。
    audioPeaks.status = "unavailable";
    audioPeaks.peaks = null;
    rerender(tree());

    await waitFor(() => expect(proxySources.reportSourceFailure).toHaveBeenCalledWith(proxyUrl));
    expect(resolver).toHaveBeenCalledTimes(1);

    // 同一组件实例对同一代理只上报一次。
    rerender(tree());
    await waitFor(() => expect(proxySources.reportSourceFailure).toHaveBeenCalledTimes(1));
  });

  it("波形占位不计原源消费，手动降级读取原源才计入", async () => {
    stubCanvas();
    const proxySources = {
      retainRequest: vi.fn(() => () => undefined),
      noteWaveformProxy: vi.fn(),
      reportSourceFailure: vi.fn(),
      subscribeChanges: vi.fn(() => () => undefined),
      getChangeVersion: vi.fn(() => 0),
    };
    const tree = (resolver: () => Promise<TimelineWaveformSource>) => (
      <ThemeModeProvider theme="dark">
        <TimelineProxySourceProvider value={proxySources as unknown as TimelineProxySources}>
          <TimelineWaveformSourceProvider value={resolver}>
            <TimelineClipWaveform
              src="01900000-0000-7000-8000-000000000001/aa/a.mp4"
              sourceKind="video"
              inPoint={0}
              outPoint={10}
              sourceDuration={10}
              width={100}
              height={20}
            />
          </TimelineWaveformSourceProvider>
        </TimelineProxySourceProvider>
      </ThemeModeProvider>
    );

    const unavailable = vi.fn(async (): Promise<TimelineWaveformSource> => ({ kind: "unavailable" }));
    const placeholder = render(tree(unavailable));
    await waitFor(() => expect(unavailable).toHaveBeenCalled());
    expect(proxySources.noteWaveformProxy).not.toHaveBeenCalled();
    placeholder.unmount();

    const original = vi.fn(async (): Promise<TimelineWaveformSource> => ({
      kind: "range",
      source: { url: "https://media.invalid/original.mp4", credentials: "omit" },
    }));
    render(tree(original));
    await waitFor(() => expect(proxySources.noteWaveformProxy).toHaveBeenCalledWith(false));
  });
});
