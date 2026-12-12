// @vitest-environment jsdom
/**
 * 预览舞台裁剪与传输条隔离（10.31 第 5、6 条）：
 * 舞台必须是 relative + overflow-hidden 的裁剪视口，画布绝对定位；
 * 传输条是舞台的兄弟，不在裁剪容器内。
 */
import "@/lib/i18n/config";

import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/features/canvas/timeline/playback-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/canvas/timeline/playback-engine")>();
  class PlaybackEngine {
    setDocument() {}
    getTime() { return 0; }
    getDuration() { return 0; }
    seek() { return Promise.resolve(); }
    step() { return Promise.resolve(); }
    cancelPreRoll() {}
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
  useParams: () => ({ projectId: "project-preview-layout" }),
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
import { createEmptyTimelineData } from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-preview-layout";

function mountEditor(): void {
  const data = createEmptyTimelineData("预览布局测试");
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
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useCanvasStore.setState({ timelineNodeId: null, timelineSyncState: { status: "unknown", nodeId: null } });
  useCanvasStore.setState({ nodes: [] });
});

describe("TimelineEditor 预览舞台与传输条结构", () => {
  it("舞台裁剪画布，传输条是舞台兄弟且不在裁剪容器内", () => {
    mountEditor();

    const canvas = screen.getByLabelText("timeline.preview.canvas");
    const stage = canvas.parentElement;
    expect(stage).not.toBeNull();
    expect(stage?.className).toContain("relative");
    expect(stage?.className).toContain("overflow-hidden");
    expect(canvas.className).toContain("absolute");

    const transport = stage?.nextElementSibling as HTMLElement | null;
    expect(transport).not.toBeNull();
    const play = within(transport as HTMLElement).getByRole("button", {
      name: "timeline.preview.play",
    });
    expect(stage?.contains(play)).toBe(false);
  });
});
