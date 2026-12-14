// @vitest-environment jsdom
/** 导出能力探测三态：10.25 待确认前的唯一自动化约束（探测失败不得并入 unsupported） */
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

const {
  checkTimelineExportSupport,
  checkTimelineExportSettingsSupport,
  prepareTimelineExport,
  renderTimelineExport,
} = vi.hoisted(() => ({
  checkTimelineExportSupport: vi.fn(),
  checkTimelineExportSettingsSupport: vi.fn(),
  prepareTimelineExport: vi.fn(),
  renderTimelineExport: vi.fn(),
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
  flushCanvasSave: flushAndWait,
}));
vi.mock("@/features/canvas/timeline/export/render", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/canvas/timeline/export/render")>(),
  checkTimelineExportSupport,
  checkTimelineExportSettingsSupport,
  prepareTimelineExport,
  renderTimelineExport,
}));
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import TimelineEditor from "@/features/canvas/timeline/editor/TimelineEditor";
import type { TimelineExportSupport } from "@/features/canvas/timeline/export/plan";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  type TimelineNodeData,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-export-support";
const SOURCE_KEY = "1/aa/0000000000000000000000000000000000000000000000000000000000000001";

const SUPPORT_ALL: TimelineExportSupport = {
  "1080p": ["high", "standard", "small"],
  "720p": ["high", "standard", "small"],
};
const SUPPORT_1080: TimelineExportSupport = {
  "1080p": ["high", "standard", "small"],
  "720p": [],
};
const SUPPORT_NONE: TimelineExportSupport = { "1080p": [], "720p": [] };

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
          out: 60,
          volume: 0,
          transform: createTimelineClipTransform(),
          opacity: 1,
          blendMode: "normal",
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
  checkTimelineExportSupport.mockResolvedValue(SUPPORT_NONE);
  checkTimelineExportSettingsSupport.mockReset();
  checkTimelineExportSettingsSupport.mockResolvedValue("supported");
  prepareTimelineExport.mockReset();
  renderTimelineExport.mockReset();
  flushAndWait.mockReset();
  flushAndWait.mockResolvedValue(undefined);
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
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_NONE);
    mountEditor();

    const button = await exportButton();
    await waitFor(() => expect(button.getAttribute("aria-label")).toContain("timeline.export.unsupported"));
    expect(button).toBeDisabled();
    expect(screen.getByText("timeline.export.unsupported")).toBeTruthy();
  });

  it("探测成功且有档位：导出按钮启用", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_ALL);
    mountEditor();

    const button = await exportButton();
    await waitFor(() => expect(button).not.toBeDisabled());
    expect(screen.queryByText("timeline.export.probeFailed")).toBeNull();
    expect(screen.queryByText("timeline.export.unsupported")).toBeNull();
  });
});

describe("导出前持久化", () => {
  it("先冲刷画布保存，再准备导出计划", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    const order: string[] = [];
    flushAndWait.mockClear();
    flushAndWait.mockImplementation(async () => {
      order.push("flush");
    });
    prepareTimelineExport.mockImplementation(async () => {
      order.push("prepare");
      return {
        data: timelineData(),
        width: 1080,
        height: 1920,
        duration: 2,
      };
    });
    renderTimelineExport.mockResolvedValue({ key: "export-key", size: 1 });
    mountEditor();

    const trigger = await exportButton();
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(renderTimelineExport).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["flush", "prepare"]);
  });

  it("保存冲刷期间导出入口禁用，不会再次打开设置", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    let resolveFlush!: () => void;
    flushAndWait.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveFlush = resolve; }),
    );
    prepareTimelineExport.mockResolvedValue({
      data: timelineData(),
      width: 1080,
      height: 1920,
      duration: 2,
    });
    renderTimelineExport.mockResolvedValue({ key: "export-key", size: 1 });
    mountEditor();

    fireEvent.click(await exportButton());
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(flushAndWait).toHaveBeenCalledTimes(1));

    // flush 在途 exporting 尚未置位：导出入口必须立即禁用，弹层不能再打开
    expect(screen.queryByText("timeline.export.settingsTitle")).toBeNull();
    const busyTrigger = await exportButton();
    expect(busyTrigger).toBeDisabled();
    expect(busyTrigger.getAttribute("aria-label")).toContain("timeline.editor.exporting");
    fireEvent.click(busyTrigger);
    expect(screen.queryByText("timeline.export.settingsTitle")).toBeNull();
    resolveFlush();

    await waitFor(() => expect(renderTimelineExport).toHaveBeenCalledTimes(1));
    expect(prepareTimelineExport).toHaveBeenCalledTimes(1);
    expect(flushAndWait).toHaveBeenCalledTimes(1);
  });
});

describe("编辑器只读绑定（导出期间）", () => {
  it("导出进行中检查器视觉属性禁用，导出完成后恢复可编辑", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    let resolvePrepare!: (plan: unknown) => void;
    prepareTimelineExport.mockImplementation(
      () => new Promise((resolve) => { resolvePrepare = resolve; }),
    );
    renderTimelineExport.mockResolvedValue({ key: "export-key", size: 1 });
    mountEditor();

    // 素材箱「+」添加的片段成为当前选中项，检查器进入片段编辑态
    const add = screen.getAllByRole("button")
      .find((candidate) => candidate.getAttribute("aria-label") === "timeline.bin.add");
    expect(add).toBeTruthy();
    fireEvent.click(add as HTMLElement, { detail: 1 });
    await waitFor(() => expect(document.querySelectorAll("[data-clip-id]").length).toBeGreaterThan(0));

    fireEvent.mouseDown(screen.getByRole("tab", { name: "timeline.inspector.blending" }), { button: 0 });
    const blend = await screen.findByRole("combobox", { name: "timeline.inspector.blendModeLabel" });
    expect(blend).not.toBeDisabled();

    // 导出准备挂起：exporting 保持为 true，只读绑定必须立即生效
    const trigger = await exportButton();
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(blend).toBeDisabled());
    expect(screen.getByText("timeline.inspector.visualReadonlyExporting")).toBeTruthy();
    expect(screen.queryByText("timeline.inspector.visualReadonlyPlaying")).toBeNull();

    // 导出完成后恢复可编辑
    resolvePrepare({
      data: timelineData(),
      width: 1080,
      height: 1920,
      duration: 2,
    });
    await waitFor(() => expect(blend).not.toBeDisabled());
    expect(screen.queryByText("timeline.inspector.visualReadonlyExporting")).toBeNull();
  });
});
