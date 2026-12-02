// @vitest-environment jsdom
/**
 * 可视裁剪松手后的预览定位：拖动中临时显示被拖边缘帧，提交/取消后必须回到
 * 播放头帧，不得停留在边缘帧（10.11.3.7 / 10.15.9 第 52 条）。
 */
import "@/lib/i18n/config";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

const engine = vi.hoisted(() => {
  const state: { time: number; data: unknown } = { time: 0, data: null };
  class TimelinePreviewEngine {
    setData(data: unknown, time?: number) {
      state.data = data;
      state.time = time ?? state.time;
    }
    getTime() { return state.time; }
    getDuration() { return 2; }
    seek(time: number) { state.time = time; }
    beginScrub(time: number) { state.time = time; }
    previewFrame(time: number) { state.time = time; }
    commitSeek(time: number) { state.time = time; }
    cancelScrub() {}
    isScrubActive() { return false; }
    pause() {}
    isPlaying() { return false; }
    play() { return Promise.resolve(); }
    setMasterVolume() {}
    setMasterMuted() {}
    clearImageCache() {}
    dispose() {}
  }
  return { state, TimelinePreviewEngine };
});
vi.mock("@/features/canvas/timeline/preview/engine", () => ({
  TimelinePreviewEngine: engine.TimelinePreviewEngine,
}));

const ports = vi.hoisted(() => ({
  trimPreview: null as null | ((data: unknown, seconds: number | null, commit?: boolean) => void),
  seekCommit: null as null | ((seconds: number) => void),
}));
vi.mock("@/features/canvas/timeline/editor/TimelineTracks", () => ({
  TimelineTracks: (props: {
    onTrimPreview: (data: unknown, seconds: number | null, commit?: boolean) => void;
    onSeekCommit: (seconds: number) => void;
  }) => {
    ports.trimPreview = props.onTrimPreview;
    ports.seekCommit = props.onSeekCommit;
    return null;
  },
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
  useParams: () => ({ projectId: "project-trim-preview" }),
}));
const { setTransientUnsaved, flushAndWait } = vi.hoisted(() => ({
  setTransientUnsaved: vi.fn(),
  flushAndWait: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: { setTransientUnsaved },
  flushAndWait,
}));
const { checkTimelineExportSupport } = vi.hoisted(() => ({ checkTimelineExportSupport: vi.fn() }));
vi.mock("@/features/canvas/timeline/export/render", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/canvas/timeline/export/render")>(),
  checkTimelineExportSupport,
}));

import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import TimelineEditor from "@/features/canvas/timeline/editor/TimelineEditor";
import {
  createEmptyTimelineData,
  TIMELINE_FPS,
  type TimelineNodeData,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-trim-preview";
const SOURCE_KEY = "1/aa/0000000000000000000000000000000000000000000000000000000000000001";
const DURATION_SECONDS = 2;

function timelineData(): TimelineNodeData {
  const empty = createEmptyTimelineData("裁剪预览定位测试");
  const track = empty.tracks.find((item) => item.kind === "video") as TimelineVideoTrack;
  return {
    ...empty,
    sources: [{
      id: "source-image",
      src: SOURCE_KEY,
      label: "image",
      kind: "image",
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
          out: DURATION_SECONDS,
          volume: 1,
        }],
      }
      : item),
  };
}

/** 模拟右裁剪一帧后的预览文档。 */
function trimmedPreview(data: TimelineNodeData): TimelineNodeData {
  return {
    ...data,
    tracks: data.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => ({
        ...clip,
        out: DURATION_SECONDS - 1 / TIMELINE_FPS,
      })),
    })),
  };
}

function mountEditor(): void {
  const data = timelineData();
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
}

beforeEach(() => {
  engine.state.time = 0;
  engine.state.data = null;
  ports.trimPreview = null;
  ports.seekCommit = null;
  checkTimelineExportSupport.mockReset();
  checkTimelineExportSupport.mockReturnValue(new Promise(() => {}));
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

afterEach(() => {
  cleanup();
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

describe("TimelineEditor 可视裁剪松手后的预览定位", () => {
  it("提交后回到播放头帧，不停留在拖动边缘帧", () => {
    mountEditor();
    act(() => { ports.seekCommit?.(1.2); });
    expect(engine.state.time).toBe(1.2);

    const preview = trimmedPreview(timelineData());
    act(() => { ports.trimPreview?.(preview, 1.5); });
    expect(engine.state.time).toBe(1.5);

    act(() => { ports.trimPreview?.(preview, null, true); });
    expect(engine.state.time).toBe(1.2);
    expect(engine.state.data).toEqual(preview);
  });

  it("取消后回到播放头帧", () => {
    mountEditor();
    act(() => { ports.seekCommit?.(1.2); });

    act(() => { ports.trimPreview?.(trimmedPreview(timelineData()), 1.5); });
    expect(engine.state.time).toBe(1.5);

    act(() => { ports.trimPreview?.(null, null); });
    expect(engine.state.time).toBe(1.2);
  });
});
