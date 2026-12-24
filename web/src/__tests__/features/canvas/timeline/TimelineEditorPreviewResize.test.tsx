// @vitest-environment jsdom
/**
 * 预览 backing 重建不得闪空：canvas 尺寸变化会清空画布，暂停态必须在
 * resize 后同步重绘保留帧，再等待异步精确帧（对齐 OpenCut 的 resize 行为）。
 */
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

const engineState = vi.hoisted(() => ({
  present: null as null | ((frames: unknown[], target: unknown, retained: boolean) => void),
  redraw: vi.fn(),
}));

vi.mock("@/features/canvas/timeline/playback-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/canvas/timeline/playback-engine")>();
  class PlaybackEngine {
    constructor(options: { sink: { present: (frames: unknown[], target: unknown, retained: boolean) => void } }) {
      engineState.present = options.sink.present;
    }
    setDocument() {}
    getTime() { return 0; }
    getDuration() { return 2; }
    seek() { return Promise.resolve(); }
    step() { return Promise.resolve(); }
    beginScrub() { return Promise.resolve(); }
    updateScrub() { return Promise.resolve(); }
    endScrub() { return Promise.resolve(); }
    cancelScrub() {}
    pause() {}
    isPlaying() { return false; }
    play() { return Promise.resolve(); }
    setMasterGain() {}
    redraw() {
      engineState.redraw();
      compositorState.calls.push("redraw");
    }
    dispose() {}
  }
  return { ...actual, PlaybackEngine };
});

const compositorState = vi.hoisted(() => ({
  calls: [] as string[],
  rendered: [] as { width: number; height: number }[],
  budgetFits: true,
}));

vi.mock("@/features/canvas/timeline/compositor/compositor", () => ({
  TimelineCompositor: class {
    textureCapabilities = null;
    setOnContextRestored() {}
    resize() { compositorState.calls.push("resize"); }
    fitsTextureBudget() { return compositorState.budgetFits; }
    render(descriptor: { width: number; height: number }) {
      compositorState.calls.push("render");
      compositorState.rendered.push({ width: descriptor.width, height: descriptor.height });
      return { ok: true };
    }
    dispose() {}
  },
}));

vi.mock("@/features/canvas/timeline/media-session", () => ({
  MediaSessionPool: class {
    dispose() {}
  },
}));
vi.mock("@/features/canvas/timeline/source", () => ({
  SourceStore: class {},
  CacheStorageSourceCache: class {},
}));
vi.mock("@/features/canvas/timeline/editor/TimelineTracks", () => ({
  TimelineTracks: () => null,
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({
    message: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
    notification: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
  }),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ projectId: "project-preview-resize" }),
}));
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: { setTransientUnsaved: vi.fn() },
  flushAndWait: vi.fn().mockResolvedValue(undefined),
  flushCanvasSave: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/features/canvas/timeline/export/render", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/canvas/timeline/export/render")>(),
  checkTimelineExportSupport: vi.fn(() => new Promise(() => {})),
}));

import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import TimelineEditor from "@/features/canvas/timeline/editor/TimelineEditor";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  type TimelineNodeData,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-preview-resize";
const SOURCE_KEY = "01900000-0000-7000-8000-000000000001/aa/0000000000000000000000000000000000000000000000000000000000000001";

const rafQueue: FrameRequestCallback[] = [];

class CapturingResizeObserver {
  static instances: CapturingResizeObserver[] = [];
  constructor(private readonly callback: ResizeObserverCallback) {
    CapturingResizeObserver.instances.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
  emit(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

/** 逐层执行 rAF 队列；时间戳取远大于 debounce 的值，保证 backing 立即重建。 */
function flushRaf(): void {
  let guard = 0;
  let timestamp = performance.now() + 1000;
  while (rafQueue.length > 0 && guard < 20) {
    const callbacks = rafQueue.splice(0);
    timestamp += 200;
    for (const callback of callbacks) callback(timestamp);
    guard += 1;
  }
}

function mountEditor(data = createEmptyTimelineData("预览缩放重绘测试")): HTMLElement {
  act(() => {
    useCanvasStore.setState({
      nodes: [{
        id: NODE_ID,
        type: NODE_TYPE.TIMELINE,
        position: { x: 0, y: 0 },
        data,
        selected: true,
      } as never],
      timelineNodeId: NODE_ID,
    });
  });
  render(
    <TooltipProvider>
      <TimelineEditor nodeId={NODE_ID} initialData={data} onClose={vi.fn()} />
    </TooltipProvider>,
  );
  return screen.getByLabelText("timeline.preview.canvas");
}

/** 带一个竖版图片片段的文档：画布中心命中该片段。 */
function visualTimelineData(): TimelineNodeData {
  const empty = createEmptyTimelineData("预览尺寸取消手势测试");
  const track = empty.tracks.find((item) => item.kind === "video") as TimelineVideoTrack;
  return {
    ...empty,
    sources: [{
      id: "source-image",
      src: SOURCE_KEY,
      label: "image",
      kind: "image" as const,
      width: 1080,
      height: 1920,
    }],
    tracks: empty.tracks.map((item) => item === track
      ? {
        ...track,
        clips: [{
          id: "clip-image",
          sourceId: "source-image",
          start: 0,
          in: 0,
          out: 2,
          volume: 1,
          transform: createTimelineClipTransform(),
          opacity: 1,
          blendMode: "normal",
        }],
      }
      : item),
  };
}

function retainedPresent(): void {
  const target = {
    time: 0,
    frame: 0,
    quality: "exact",
    layers: [{
      sourceTime: 0,
      source: { id: "source-image", kind: "image" },
      clipId: "clip-image",
      trackId: "track-video",
      displayWidth: 1080,
      displayHeight: 1920,
      transform: createTimelineClipTransform(),
      opacity: 1,
      blendMode: "normal",
      sampleWidth: 880,
      sampleHeight: 495,
    }],
  };
  const frames = [{
    mediaId: "source-image",
    sourceTime: 0,
    quality: "exact",
    bitmap: { width: 540, height: 960 },
    width: 540,
    height: 960,
    close: vi.fn(),
  }];
  act(() => {
    engineState.present?.(frames, target, true);
  });
}

beforeEach(() => {
  // jsdom 没有 PointerEvent；用 MouseEvent 补齐 clientX/clientY/button 与 pointerId。
  class TestPointerEvent extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  (window as unknown as Record<string, unknown>).PointerEvent = TestPointerEvent;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("ResizeObserver", CapturingResizeObserver);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    rafQueue.push(callback);
    return rafQueue.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  CapturingResizeObserver.instances = [];
  rafQueue.length = 0;
  compositorState.calls.length = 0;
  compositorState.rendered.length = 0;
  compositorState.budgetFits = true;
  engineState.redraw.mockClear();
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).PointerEvent;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

describe("预览 backing 重建后的重绘顺序", () => {
  it("暂停态 resize 后先用保留帧同步重绘，再等待精确帧", () => {
    const canvas = mountEditor();
    const stage = canvas.parentElement as HTMLElement;
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 880 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 495 });

    // 建立暂停态保留帧（正常来自 scheduler 的 present 回调）。
    retainedPresent();
    compositorState.calls.length = 0;
    compositorState.rendered.length = 0;

    // 舞台尺寸变化：ResizeObserver → rAF 重测画框 → 防抖 backing 重建。
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 800 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 450 });
    act(() => {
      CapturingResizeObserver.instances.forEach((observer) => observer.emit());
      flushRaf();
    });

    // backing 清空后必须立刻重绘保留帧；engine.redraw 的精确帧是异步的。
    expect(compositorState.calls).toEqual(["resize", "render", "redraw"]);
    expect(engineState.redraw).toHaveBeenCalledTimes(1);
    // 重绘使用新画框尺寸，不是旧 backing 尺寸。
    expect(compositorState.rendered.at(-1)).toEqual({ width: 800, height: 450 });
  });

  it("容量收缩使保留帧超限时跳过重绘，等待精确帧", () => {
    const canvas = mountEditor();
    const stage = canvas.parentElement as HTMLElement;
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 880 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 495 });
    retainedPresent();
    compositorState.calls.length = 0;
    compositorState.rendered.length = 0;
    compositorState.budgetFits = false;

    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 800 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 450 });
    act(() => {
      CapturingResizeObserver.instances.forEach((observer) => observer.emit());
      flushRaf();
    });

    // 旧容量保留帧不得交给合成器；跳过重绘并请求精确帧。
    expect(compositorState.calls).toEqual(["resize", "redraw"]);
    expect(compositorState.rendered).toHaveLength(0);
    expect(engineState.redraw).toHaveBeenCalledTimes(1);
  });

  it("全屏等立即重建路径同样先重绘保留帧", () => {
    const canvas = mountEditor();
    const stage = canvas.parentElement as HTMLElement;
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 880 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 495 });

    retainedPresent();
    compositorState.calls.length = 0;
    compositorState.rendered.length = 0;

    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 1200 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 675 });
    act(() => {
      document.dispatchEvent(new Event("fullscreenchange"));
      flushRaf();
    });

    expect(compositorState.calls).toEqual(["resize", "render", "redraw"]);
    expect(compositorState.rendered.at(-1)).toEqual({ width: 1200, height: 675 });
  });

  it("悬停变换手柄与片段时显示对应光标，离开舞台复位", () => {
    const canvas = mountEditor(visualTimelineData());
    const stage = canvas.parentElement as HTMLElement;
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 880 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 495 });
    stage.setPointerCapture = () => undefined;
    stage.hasPointerCapture = () => false;
    act(() => {
      CapturingResizeObserver.instances.forEach((observer) => observer.emit());
      flushRaf();
    });

    // 点击画面中心选中竖版图片片段，覆盖层出现四角手柄。
    act(() => {
      fireEvent.pointerDown(stage, {
        button: 0,
        pointerId: 1,
        clientX: 440,
        clientY: 247.5,
        pointerType: "mouse",
      });
      fireEvent.pointerUp(stage, {
        button: 0,
        pointerId: 1,
        clientX: 440,
        clientY: 247.5,
        pointerType: "mouse",
      });
    });
    expect(screen.getByRole("img", { name: "timeline.preview.handle.nw" })).toBeTruthy();

    // 竖版图片在 1920×1080 画布中居中 contain，左上角位于 (300.78, 0)。
    act(() => {
      fireEvent.pointerMove(stage, {
        pointerId: 2,
        clientX: 301,
        clientY: 2,
        pointerType: "mouse",
      });
    });
    expect(stage.style.cursor).toBe("nwse-resize");

    // 片段主体可拖移。
    act(() => {
      fireEvent.pointerMove(stage, {
        pointerId: 2,
        clientX: 440,
        clientY: 247.5,
        pointerType: "mouse",
      });
    });
    expect(stage.style.cursor).toBe("move");

    act(() => {
      fireEvent.pointerLeave(stage);
    });
    expect(stage.style.cursor).toBe("");
  });

  it("舞台尺寸变化取消进行中的手势且不提交", () => {
    const canvas = mountEditor(visualTimelineData());
    const stage = canvas.parentElement as HTMLElement;
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 880 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 495 });
    stage.setPointerCapture = () => undefined;
    stage.hasPointerCapture = () => false;
    act(() => {
      CapturingResizeObserver.instances.forEach((observer) => observer.emit());
      flushRaf();
    });

    const zoom = screen.getByLabelText("timeline.preview.zoom") as HTMLButtonElement;
    expect(zoom.disabled).toBe(false);

    // 画布中心命中图片片段并进入移动手势；手势期间视图控件禁用。
    act(() => {
      fireEvent.pointerDown(stage, {
        button: 0,
        pointerId: 1,
        clientX: 440,
        clientY: 247.5,
        pointerType: "mouse",
      });
    });
    expect(zoom.disabled).toBe(true);

    // 舞台尺寸变化：画框几何改变，手势必须取消（不提交）并恢复控件。
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 700 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 400 });
    act(() => {
      CapturingResizeObserver.instances.forEach((observer) => observer.emit());
      flushRaf();
    });
    expect(zoom.disabled).toBe(false);
  });
});
