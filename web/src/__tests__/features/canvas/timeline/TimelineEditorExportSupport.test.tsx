// @vitest-environment jsdom
/** 导出能力探测三态：10.25 待确认前的唯一自动化约束（探测失败不得并入 unsupported） */
import "@/lib/i18n/config";

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

const { checkTimelineExportSupport } = vi.hoisted(() => ({
  checkTimelineExportSupport: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, options?: { action?: string; reason?: string }) => {
    if (key === "timeline.actions.disabledReason") {
      return `${options?.action ?? ""} disabled: ${options?.reason ?? ""}`;
    }
    return key;
  } }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({
    message: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
    notification: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
  }),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ projectId: "project-export-support" }),
}));
const { setTransientUnsaved } = vi.hoisted(() => ({ setTransientUnsaved: vi.fn() }));
const { flushAndWait } = vi.hoisted(() => ({ flushAndWait: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: { setTransientUnsaved },
  flushAndWait,
}));
vi.mock("@/features/canvas/timeline/export/render", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/canvas/timeline/export/render")>(),
  checkTimelineExportSupport,
}));
vi.mock("@/features/canvas/timeline/preview/engine", () => ({
  TimelinePreviewEngine: class {
    dispose() {}
    clearImageCache() {}
    setData() {}
    getDuration() { return 2; }
    getTime() { return 0; }
    seek() {}
    beginScrub() {}
    previewFrame() {}
    commitSeek() {}
    cancelScrub() {}
    isScrubActive() { return false; }
    pause() {}
    isPlaying() { return false; }
    play() { return Promise.resolve(); }
    setMasterVolume() {}
    setMasterMuted() {}
  },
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

const NODE_ID = "timeline-export-support";
const SOURCE_KEY = "1/aa/0000000000000000000000000000000000000000000000000000000000000001";

function timelineData(): TimelineNodeData {
  const empty = createEmptyTimelineData("导出探测测试");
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
          out: 2 * TIMELINE_FPS,
          volume: 1,
        }],
      }
      : item),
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

async function exportButton(): Promise<HTMLElement> {
  await waitFor(() => expect(checkTimelineExportSupport).toHaveBeenCalled());
  const buttons = screen.getAllByRole("button");
  const button = buttons.find((candidate) => candidate.getAttribute("aria-label")?.includes("timeline.editor.export"));
  expect(button).toBeTruthy();
  return button as HTMLElement;
}

beforeEach(() => {
  checkTimelineExportSupport.mockReset();
  checkTimelineExportSupport.mockResolvedValue(false);
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

afterEach(() => {
  cleanup();
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

describe("TimelineEditor 自动写回与离开护栏", () => {
  it("编辑器挂载后同步状态为已同步，不触发 transient unsaved", () => {
    checkTimelineExportSupport.mockReturnValue(new Promise(() => {}));
    mountEditor();
    expect(useCanvasStore.getState().timelineSyncState).toEqual({ status: "synced", nodeId: NODE_ID });
    expect(setTransientUnsaved).toHaveBeenCalledWith(false);
  });

  it("同步状态未同步时接入 SaveManager 的单一 beforeunload 谓词", () => {
    checkTimelineExportSupport.mockReturnValue(new Promise(() => {}));
    mountEditor();
    act(() => {
      useCanvasStore.getState().setTimelineSyncState({ status: "unsynced", nodeId: NODE_ID });
    });
    expect(setTransientUnsaved).toHaveBeenCalledWith(true);
    act(() => {
      useCanvasStore.getState().setTimelineSyncState({ status: "synced", nodeId: NODE_ID });
    });
    expect(setTransientUnsaved).toHaveBeenLastCalledWith(false);
  });
});

describe("TimelineEditor 导出能力探测三态（10.25，实现先行待用户确认）", () => {
  it("探测拒绝：独立 probeFailed 文案，不并入 unsupported", async () => {
    checkTimelineExportSupport.mockRejectedValue(new Error("module load failed"));
    mountEditor();

    const button = await exportButton();
    await waitFor(() => expect(button.getAttribute("aria-label")).toContain("timeline.export.probeFailed"));
    expect(button).toBeDisabled();
    expect(screen.getByText("timeline.export.probeFailed")).toBeTruthy();
  });

  it("探测成功但无档位：unsupported 文案", async () => {
    checkTimelineExportSupport.mockResolvedValue([]);
    mountEditor();

    const button = await exportButton();
    await waitFor(() => expect(button.getAttribute("aria-label")).toContain("timeline.export.unsupported"));
    expect(button).toBeDisabled();
    expect(screen.getByText("timeline.export.unsupported")).toBeTruthy();
  });

  it("探测成功且有档位：导出按钮启用", async () => {
    checkTimelineExportSupport.mockResolvedValue(["1080p", "720p"]);
    mountEditor();

    const button = await exportButton();
    await waitFor(() => expect(button).not.toBeDisabled());
    expect(screen.queryByText("timeline.export.probeFailed")).toBeNull();
    expect(screen.queryByText("timeline.export.unsupported")).toBeNull();
  });
});
