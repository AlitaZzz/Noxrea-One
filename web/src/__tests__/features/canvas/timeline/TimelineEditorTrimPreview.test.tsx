// @vitest-environment jsdom
/**
 * 可视裁剪松手后的预览定位：视频/图片拖动中临时显示被拖边缘帧，提交/取消后
 * 必须回到播放头帧，不得停留在边缘帧；文本裁剪只更新预览文档，画面始终停在
 * 播放头帧（10.11.3.7 / 10.15.9 第 52 条）。
 */
import "@/lib/i18n/config";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

const player = vi.hoisted(() => {
  const state: {
    time: number;
    data: unknown;
    sink: { setPlayhead(time: number): void } | null;
  } = { time: 0, data: null, sink: null };
  class PlaybackEngine {
    constructor(options?: { sink?: { setPlayhead(time: number): void } }) {
      state.sink = options?.sink ?? null;
    }
    setDocument(data: unknown) { state.data = data; }
    getTime() { return state.time; }
    getDuration() { return 2; }
    // 与真实引擎一致：seek/step 在开始时同步回写播放头，裁剪预览必须能抑制它。
    seek(time: number) {
      state.time = time;
      state.sink?.setPlayhead(time);
      return Promise.resolve();
    }
    step(time: number) {
      state.time = time;
      state.sink?.setPlayhead(time);
      return Promise.resolve();
    }
    beginScrub(time: number) { state.time = time; return Promise.resolve(); }
    updateScrub(time: number) { state.time = time; return Promise.resolve(); }
    endScrub(time: number) { state.time = time; return Promise.resolve(); }
    cancelScrub() {}
    pause() {}
    isPlaying() { return false; }
    play() { return Promise.resolve(); }
    setMasterGain() {}
    dispose() {}
  }
  return { state, PlaybackEngine };
});
vi.mock("@/features/canvas/timeline/playback-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/canvas/timeline/playback-engine")>();
  return {
    ...actual,
    PlaybackEngine: player.PlaybackEngine,
  };
});
vi.mock("@/features/canvas/timeline/media-session", () => ({
  MediaSessionPool: class {
    dispose() {}
  },
}));
vi.mock("@/features/canvas/timeline/source", () => ({
  SourceStore: class {},
  CacheStorageSourceCache: class {},
}));

const ports = vi.hoisted(() => ({
  trimPreview: null as null | ((
    data: unknown,
    seconds: number | null,
    commit?: boolean,
    seekToEdge?: boolean,
  ) => void),
  seekCommit: null as null | ((seconds: number) => void),
  setTrackMuted: null as null | ((trackId: string, muted: boolean) => void),
}));
vi.mock("@/features/canvas/timeline/editor/TimelineTracks", () => ({
  TimelineTracks: (props: {
    onTrimPreview: (
      data: unknown,
      seconds: number | null,
      commit?: boolean,
      seekToEdge?: boolean,
    ) => void;
    onSeekCommit: (seconds: number) => void;
    onSetTrackMuted: (trackId: string, muted: boolean) => void;
  }) => {
    ports.trimPreview = props.onTrimPreview;
    ports.seekCommit = props.onSeekCommit;
    ports.setTrackMuted = props.onSetTrackMuted;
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
  flushCanvasSave: flushAndWait,
}));
const { checkTimelineExportSupport } = vi.hoisted(() => ({ checkTimelineExportSupport: vi.fn() }));
vi.mock("@/features/canvas/timeline/export/render", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/canvas/timeline/export/render")>(),
  checkTimelineExportSupport,
}));

import { subscribeCanvasSaveIntent } from "@/features/canvas/persistence/save-intent";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import TimelineEditor from "@/features/canvas/timeline/editor/TimelineEditor";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  type TimelineNodeData,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-trim-preview";
const SOURCE_KEY = "01900000-0000-7000-8000-000000000001/aa/0000000000000000000000000000000000000000000000000000000000000001";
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
          transform: createTimelineClipTransform(),
          opacity: 1,
          blendMode: "normal",
        }],
      }
      : item),
  };
}

/** 模拟右裁剪一帧后的预览文档。 */
function trimmedPreview(data: TimelineNodeData): TimelineNodeData {
  return {
    ...data,
    tracks: data.tracks.map((track) => track.kind === "video"
      ? {
          ...track,
          clips: track.clips.map((clip) => ({
            ...clip,
            out: DURATION_SECONDS - 1 / 30,
          })),
        }
      : track),
  };
}

function mountEditor(data: TimelineNodeData = timelineData()): void {
  act(() => {
    useCanvasStore.setState({
      nodes: [{
        id: NODE_ID,
        type: NODE_TYPE.TIMELINE,
        position: { x: 0, y: 0 },
        data,
      } as never],
      timelineNodeId: NODE_ID,
    });
    useCanvasRuntimeStore.getState().setSelectedNodeIds([NODE_ID]);
  });
  render(
    <TooltipProvider>
      <TimelineEditor nodeId={NODE_ID} initialData={data} onClose={vi.fn()} />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  player.state.time = 0;
  player.state.data = null;
  ports.trimPreview = null;
  ports.seekCommit = null;
  ports.setTrackMuted = null;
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
    expect(player.state.time).toBe(1.2);

    const preview = trimmedPreview(timelineData());
    act(() => { ports.trimPreview?.(preview, 1.5); });
    expect(player.state.time).toBe(1.5);

    act(() => { ports.trimPreview?.(preview, null, true); });
    expect(player.state.time).toBe(1.2);
    expect(player.state.data).toMatchObject({ duration: DURATION_SECONDS - 1 / 30 });
  });

  it("取消后回到播放头帧", () => {
    mountEditor();
    act(() => { ports.seekCommit?.(1.2); });

    act(() => { ports.trimPreview?.(trimmedPreview(timelineData()), 1.5); });
    expect(player.state.time).toBe(1.5);

    act(() => { ports.trimPreview?.(null, null); });
    expect(player.state.time).toBe(1.2);
  });

  it("合法提交写回节点时触发立即保存意图", () => {
    const intents: string[] = [];
    const unsubscribe = subscribeCanvasSaveIntent((intent) => intents.push(intent.kind));
    try {
      mountEditor(createEmptyTimelineData("保存意图测试"));
      const trackId = (useCanvasStore.getState().nodes[0]!.data as TimelineNodeData).tracks[0]!.id;
      act(() => { ports.setTrackMuted?.(trackId, true); });
      expect(useCanvasStore.getState().timelineSyncState).toEqual({
        status: "synced",
        nodeId: NODE_ID,
      });
      expect(intents).toContain("immediate");
    } finally {
      unsubscribe();
    }
  });

  it("文本裁剪只更新预览文档，画面保持在播放头帧", () => {
    mountEditor();
    act(() => { ports.seekCommit?.(1.2); });
    expect(player.state.time).toBe(1.2);

    const preview = trimmedPreview(timelineData());
    act(() => { ports.trimPreview?.(preview, 1.5, undefined, false); });
    // 不 seek 到拖动边缘：引擎时间仍为播放头，预览文档已换成待提交裁剪结果
    expect(player.state.time).toBe(1.2);
    expect(player.state.data).toMatchObject({ duration: DURATION_SECONDS - 1 / 30 });

    act(() => { ports.trimPreview?.(preview, null, true, false); });
    expect(player.state.time).toBe(1.2);
    expect(player.state.data).toMatchObject({ duration: DURATION_SECONDS - 1 / 30 });
  });
});
