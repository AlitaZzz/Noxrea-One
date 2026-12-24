// @vitest-environment jsdom
/**
 * 关键帧标记定位回归：关键帧 tick 可以不在项目帧网格上（标记拖动、变速都会
 * 产生这种 tick）。点击标记后播放头必须精确定位到该 tick，检查器才能显示
 * 「播放头处存在关键帧」。若沿用标尺 seek 的帧量化，播放头会偏离关键帧，
 * 开关始终停在半实心状态。
 */
import "@/lib/i18n/config";

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  firePointerDown,
  fireWindowPointerUp,
} from "@/__tests__/test-utils/pointer-events";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/features/canvas/timeline/playback-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/canvas/timeline/playback-engine")>();
  class PlaybackEngine {
    setDocument() {}
    getTime() { return 0; }
    getDuration() { return 0; }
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
    dispose() {}
  }
  return { ...actual, PlaybackEngine };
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
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({
    message: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
    notification: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
  }),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ projectId: "project-keyframe-seek" }),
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
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  createTimelineSource,
  ensureTimelineSource,
} from "@/features/canvas/timeline/operations";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-keyframe-seek";
const SOURCE_KEY = "01900000-0000-7000-8000-000000000001/aa/0000000000000000000000000000000000000000000000000000000000000001";
/** 不在 30fps 帧网格（4000 tick）上的关键帧：最近帧为 140000。 */
const OFF_GRID_KEYFRAME_TICK = 141_000;

function timelineData(): { data: ReturnType<typeof createEmptyTimelineData>; clipId: string } {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData("关键帧定位"),
    createTimelineSource(
      SOURCE_KEY,
      { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1280, displayHeight: 720 },
      "视频",
    ),
  );
  if (!ensured.ok) throw new Error("source setup failed");
  const added = addClip(ensured.data, ensured.sourceId, ensured.data.tracks[0]?.id ?? "", 0);
  if (!added.ok) throw new Error(`clip setup failed: ${added.reason}`);
  const tracks = added.data.tracks.map((track) => {
    if (track.id !== ensured.data.tracks[0]?.id || track.kind !== "video") return track;
    return {
      ...track,
      clips: track.clips.map((clip) => clip.id !== added.clipId
        ? clip
        : {
            ...clip,
            animations: {
              "transform.positionY": [{
                id: "keyframe-off-grid",
                time: OFF_GRID_KEYFRAME_TICK,
                value: 40,
              }],
            },
          }),
    } satisfies TimelineVideoTrack;
  });
  return { data: { ...added.data, tracks }, clipId: added.clipId };
}

function mountEditor(): { clipId: string } {
  const { data, clipId } = timelineData();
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
  return { clipId };
}

beforeEach(() => {
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

afterEach(() => {
  cleanup();
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

describe("关键帧标记定位与检查器同步", () => {
  it("点击不在帧网格上的关键帧标记后，检查器显示播放头处有关键帧", async () => {
    const { clipId } = mountEditor();
    const clip = document.querySelector<HTMLElement>(`[data-clip-id="${clipId}"]`);
    if (!clip) throw new Error("片段未渲染");

    // 点击片段选中，选中后才渲染聚合关键帧标记。
    firePointerDown(clip, { clientX: 100 });
    fireWindowPointerUp(100);

    const marker = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        `[data-clip-id="${clipId}"] button[aria-label$="关键帧"]`,
      );
      if (!element) throw new Error("关键帧标记未渲染");
      return element;
    });
    firePointerDown(marker, { clientX: 0 });
    fireWindowPointerUp(0);

    const toggle = await screen.findByRole("button", { name: "位置 Y关键帧" });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "true"));
  });
});
