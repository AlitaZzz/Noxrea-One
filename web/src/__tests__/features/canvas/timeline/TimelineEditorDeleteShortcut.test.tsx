// @vitest-environment jsdom
/**
 * 素材箱「+」添加后的 Delete 快捷键回归：添加按钮是原生 button，点击后焦点留在
 * 按钮上；Delete/Backspace 属选区级命令，不得被交互目标守卫吞掉（10.8.3.7）。
 */
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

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
  useParams: () => ({ projectId: "project-delete-shortcut" }),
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
import { createEmptyTimelineData, type TimelineNodeData } from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-delete-shortcut";
const SOURCE_KEY = "1/aa/0000000000000000000000000000000000000000000000000000000000000001";

function timelineData(): TimelineNodeData {
  return {
    ...createEmptyTimelineData("删除快捷键回归"),
    sources: [{
      id: "source-image",
      src: SOURCE_KEY,
      label: "image",
      kind: "image",
      width: 1080,
      height: 1920,
    }],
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

function addButton(): HTMLElement {
  const button = screen.getAllByRole("button")
    .find((candidate) => candidate.getAttribute("aria-label") === "timeline.bin.add");
  if (!button) throw new Error("add button missing");
  return button;
}

function clipCount(): number {
  return document.querySelectorAll("[data-clip-id]").length;
}

beforeEach(() => {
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

describe("素材箱添加后的焦点与 Delete 快捷键", () => {
  it("键盘激活后焦点留在添加按钮上，Delete 仍删除选中片段", async () => {
    mountEditor();
    const button = addButton();
    act(() => { button.focus(); });
    // detail === 0 表示键盘/辅助技术激活，焦点应保留在按钮上（10.8.2.12）。
    fireEvent.click(button, { detail: 0 });
    await waitFor(() => expect(clipCount()).toBe(1));
    expect(document.activeElement).toBe(button);

    fireEvent.keyDown(button, { key: "Delete" });
    await waitFor(() => expect(clipCount()).toBe(0));
  });

  it("指针激活添加成功后焦点交回时间线区域，Delete 直接作用于时间线", async () => {
    mountEditor();
    const button = addButton();
    // Chrome/Windows 指针点击原生按钮后焦点留在按钮上，这里显式还原该状态。
    act(() => { button.focus(); });
    fireEvent.click(button, { detail: 1 });
    await waitFor(() => expect(clipCount()).toBe(1));

    const active = document.activeElement as HTMLElement | null;
    expect(active?.getAttribute("aria-label")).toBe("timeline.tracks.region");
    expect(active).not.toBe(button);

    fireEvent.keyDown(active as HTMLElement, { key: "Delete" });
    await waitFor(() => expect(clipCount()).toBe(0));
  });
});
