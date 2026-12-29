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
  notificationSuccess,
} = vi.hoisted(() => ({
  checkTimelineExportSupport: vi.fn(),
  checkTimelineExportSettingsSupport: vi.fn(),
  prepareTimelineExport: vi.fn(),
  renderTimelineExport: vi.fn(),
  notificationSuccess: vi.fn(),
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
    notification: { error: vi.fn(), info: vi.fn(), success: notificationSuccess, warning: vi.fn() },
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
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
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
const SOURCE_KEY = "01900000-0000-7000-8000-000000000001/aa/0000000000000000000000000000000000000000000000000000000000000001";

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

function mountEditor(onClose: () => void = vi.fn()): ReturnType<typeof render> {
  const data = timelineData();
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
  return render(
    <TooltipProvider>
      <TimelineEditor nodeId={NODE_ID} initialData={data} onClose={onClose} />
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

/** 探测落定会切换触发器外层结构（Tooltip → PopoverTrigger），点击前必须按当前 DOM 重新查询。 */
async function clickExportWhenEnabled(): Promise<void> {
  await exportButton();
  await waitFor(() => expect(
    screen.getByRole("button", { name: /timeline.editor.export/ }),
  ).not.toBeDisabled());
  fireEvent.click(screen.getByRole("button", { name: /timeline.editor.export/ }));
}

beforeEach(() => {
  checkTimelineExportSupport.mockReset();
  checkTimelineExportSupport.mockResolvedValue(SUPPORT_NONE);
  checkTimelineExportSettingsSupport.mockReset();
  checkTimelineExportSettingsSupport.mockResolvedValue("supported");
  prepareTimelineExport.mockReset();
  renderTimelineExport.mockReset();
  notificationSuccess.mockReset();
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

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(renderTimelineExport).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["flush", "prepare"]);
  });

  it("保存冲刷期间即进入导出态：设置控件隐藏挂载、顶栏切换取消导出", async () => {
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

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(flushAndWait).toHaveBeenCalledTimes(1));

    // flush 在途已进入导出态：弹层关闭，设置控件隐藏挂载但仍禁用，顶栏切到取消导出
    expect(screen.queryByText("timeline.export.settingsTitle")).toBeNull();
    expect(screen.queryByRole("button", { name: /timeline.editor.export/ })).toBeNull();
    const hiddenTrigger = document.querySelector<HTMLButtonElement>(
      'button[aria-label*="timeline.editor.export"]',
    );
    if (!hiddenTrigger) throw new Error("hidden export trigger missing");
    expect(hiddenTrigger.closest("[hidden]")).toBeTruthy();
    expect(hiddenTrigger).toBeDisabled();
    expect(hiddenTrigger.getAttribute("aria-label")).toContain("timeline.editor.exporting");
    fireEvent.click(hiddenTrigger);
    expect(screen.queryByText("timeline.export.settingsTitle")).toBeNull();
    expect(screen.getByRole("button", { name: /timeline.editor.cancelExport/ })).toHaveTextContent("0%");
    resolveFlush();

    await waitFor(() => expect(renderTimelineExport).toHaveBeenCalledTimes(1));
    expect(prepareTimelineExport).toHaveBeenCalledTimes(1);
    expect(flushAndWait).toHaveBeenCalledTimes(1);
  });

  it("保存冲刷期间禁止关闭与编辑，取消导出后不进入渲染并恢复可编辑", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    let resolveFlush!: () => void;
    flushAndWait.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveFlush = resolve; }),
    );
    const onClose = vi.fn();
    mountEditor(onClose);
    // 先选中一个片段，确保导出期间 Escape 的专用守卫也覆盖「不清除选区」路径
    const add = screen.getAllByRole("button")
      .find((candidate) => candidate.getAttribute("aria-label") === "timeline.bin.add");
    expect(add).toBeTruthy();
    fireEvent.click(add as HTMLElement, { detail: 1 });
    await waitFor(() => expect(
      document.querySelectorAll("[data-clip-id].border-primary").length,
    ).toBeGreaterThan(0));
    const selectedClip = (): HTMLElement | null =>
      document.querySelector<HTMLElement>("[data-clip-id].border-primary");

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(flushAndWait).toHaveBeenCalledTimes(1));

    // flush 在途同样锁定关闭、添加与预览控制
    const close = screen.getByRole("button", { name: "timeline.editor.close" });
    expect(close).toBeDisabled();
    fireEvent.click(close);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(selectedClip()).not.toBeNull();
    expect(screen.getByRole("button", { name: /timeline.bin.add/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "timeline.preview.play" })).toBeDisabled();

    // flush 等待期间可取消：中止立即结束等待并恢复编辑能力，不等 flush 返回
    fireEvent.click(screen.getByRole("button", { name: /timeline.editor.cancelExport/ }));
    await waitFor(() => expect(
      screen.getByRole("button", { name: /timeline.editor.export/ }),
    ).not.toBeDisabled());
    expect(prepareTimelineExport).not.toHaveBeenCalled();
    expect(renderTimelineExport).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /timeline.editor.cancelExport/ })).toBeNull();
    expect(screen.getByRole("button", { name: "timeline.editor.close" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /timeline.bin.add/ })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "timeline.preview.play" })).not.toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();

    // flush 随后完成也不得进入准备/渲染
    resolveFlush();
    await act(async () => { await Promise.resolve(); });
    expect(prepareTimelineExport).not.toHaveBeenCalled();
    expect(renderTimelineExport).not.toHaveBeenCalled();
  });

  it("保存冲刷已结算但取消先于续段时仍不进入准备", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    let resolveFlush!: () => void;
    flushAndWait.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveFlush = resolve; }),
    );
    mountEditor();

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(flushAndWait).toHaveBeenCalledTimes(1));
    const cancel = screen.getByRole("button", { name: /timeline.editor.cancelExport/ });

    // raceAbort 先结算冲刷等待，取消在 editor 续段前同步发生：await 返回后仍须退出
    resolveFlush();
    await Promise.resolve();
    fireEvent.click(cancel);
    await waitFor(() => expect(
      screen.getByRole("button", { name: /timeline.editor.export/ }),
    ).not.toBeDisabled());
    expect(prepareTimelineExport).not.toHaveBeenCalled();
    expect(renderTimelineExport).not.toHaveBeenCalled();
  });

  it("准备在取消后晚到成功仍不进入渲染", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    let resolvePrepare!: (plan: {
      data: TimelineNodeData;
      width: number;
      height: number;
      duration: number;
    }) => void;
    prepareTimelineExport.mockImplementation(
      () => new Promise((resolve) => { resolvePrepare = resolve; }),
    );
    mountEditor();

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(prepareTimelineExport).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: /timeline.editor.cancelExport/ }));
    resolvePrepare({ data: timelineData(), width: 1080, height: 1920, duration: 2 });
    await waitFor(() => expect(
      screen.getByRole("button", { name: /timeline.editor.export/ }),
    ).not.toBeDisabled());
    expect(renderTimelineExport).not.toHaveBeenCalled();
    expect(notificationSuccess).not.toHaveBeenCalled();
  });

  it("准备阶段取消导出立即恢复编辑且不进入渲染", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    prepareTimelineExport.mockImplementation(
      (_data: unknown, _settings: unknown, signal?: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("export cancelled", "AbortError")),
            { once: true },
          );
        }),
    );
    const onClose = vi.fn();
    mountEditor(onClose);

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(prepareTimelineExport).toHaveBeenCalledTimes(1));
    expect(prepareTimelineExport.mock.calls[0][2]).toBeInstanceOf(AbortSignal);

    fireEvent.click(screen.getByRole("button", { name: /timeline.editor.cancelExport/ }));
    await waitFor(() => expect(
      screen.getByRole("button", { name: /timeline.editor.export/ }),
    ).not.toBeDisabled());
    expect(renderTimelineExport).not.toHaveBeenCalled();
    expect(notificationSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /timeline.bin.add/ })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "timeline.preview.play" })).not.toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("渲染返回时导出已取消则不提交输出节点", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    prepareTimelineExport.mockResolvedValue({
      data: timelineData(),
      width: 1080,
      height: 1920,
      duration: 2,
    });
    let resolveRender!: (result: { key: string; size: number }) => void;
    renderTimelineExport.mockImplementation(
      () => new Promise<{ key: string; size: number }>((resolve) => { resolveRender = resolve; }),
    );
    mountEditor();

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(renderTimelineExport).toHaveBeenCalledTimes(1));

    // 渲染在上传末段可能不再观察取消而晚到成功：已取消则不得提交输出节点
    fireEvent.click(screen.getByRole("button", { name: /timeline.editor.cancelExport/ }));
    resolveRender({ key: "export-key", size: 1 });
    await waitFor(() => expect(
      screen.getByRole("button", { name: /timeline.editor.export/ }),
    ).not.toBeDisabled());
    expect(notificationSuccess).not.toHaveBeenCalled();
    expect(
      useCanvasStore.getState().nodes.filter((node) => node.type === NODE_TYPE.VIDEO),
    ).toHaveLength(0);
  });

  it("编辑器卸载中止在途导出且晚到结果不提交输出节点", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    prepareTimelineExport.mockResolvedValue({
      data: timelineData(),
      width: 1080,
      height: 1920,
      duration: 2,
    });
    let exportSignal: AbortSignal | undefined;
    let resolveRender!: (result: { key: string; size: number }) => void;
    renderTimelineExport.mockImplementation(
      (_plan: unknown, options: { signal?: AbortSignal }) => {
        exportSignal = options.signal;
        return new Promise<{ key: string; size: number }>((resolve) => { resolveRender = resolve; });
      },
    );
    const mounted = mountEditor();

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(renderTimelineExport).toHaveBeenCalledTimes(1));

    mounted.unmount();
    expect(exportSignal?.aborted).toBe(true);
    resolveRender({ key: "export-key", size: 1 });
    await act(async () => { await Promise.resolve(); });
    expect(notificationSuccess).not.toHaveBeenCalled();
    expect(
      useCanvasStore.getState().nodes.filter((node) => node.type === NODE_TYPE.VIDEO),
    ).toHaveLength(0);
  });

  it("编辑器卸载后旧通知定位直接选中输出节点，不触发旧关闭", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    prepareTimelineExport.mockResolvedValue({
      data: timelineData(),
      width: 1080,
      height: 1920,
      duration: 2,
    });
    renderTimelineExport.mockResolvedValue({ key: "export-key", size: 1 });
    const onClose = vi.fn();
    const mounted = mountEditor(onClose);

    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(notificationSuccess).toHaveBeenCalledTimes(1));
    const description = notificationSuccess.mock.calls[0][0].description;
    const locate = render(description).getByRole("button", { name: "timeline.export.locate" });

    // 宿主因节点删除/数据失效卸载编辑器（未走 finishClose）后，旧通知仍可定位输出节点
    mounted.unmount();
    fireEvent.click(locate);
    expect(onClose).not.toHaveBeenCalled();
    const selected = useCanvasStore.getState().nodes
      .filter((node) => useCanvasRuntimeStore.getState().selectedNodeIds.has(node.id))
      .map((node) => node.id);
    expect(selected).toHaveLength(1);
    expect(selected[0]).not.toBe(NODE_ID);
    expect(
      useCanvasStore.getState().nodes.find((node) => node.id === selected[0])?.type,
    ).toBe(NODE_TYPE.VIDEO);
  });

  it("成功通知的旧定位闭包不得在另一次导出期间关闭编辑器", async () => {
    checkTimelineExportSupport.mockResolvedValue(SUPPORT_1080);
    prepareTimelineExport.mockResolvedValue({
      data: timelineData(),
      width: 1080,
      height: 1920,
      duration: 2,
    });
    renderTimelineExport.mockResolvedValue({ key: "export-key", size: 1 });
    const onClose = vi.fn();
    mountEditor(onClose);

    // 第一次导出成功：保留成功通知里的「定位」按钮（闭包来自导出开始前的渲染）。
    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(notificationSuccess).toHaveBeenCalledTimes(1));
    const description = notificationSuccess.mock.calls[0][0].description;
    const locate = render(description).getByRole("button", { name: "timeline.export.locate" });

    // 第二次导出停在 flush 等待
    let resolveFlush!: () => void;
    flushAndWait.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveFlush = resolve; }),
    );
    await clickExportWhenEnabled();
    fireEvent.click(await screen.findByText("common.confirm"));
    await waitFor(() => expect(flushAndWait).toHaveBeenCalledTimes(2));

    // 旧通知的定位不能绕过导出闸门关闭编辑器
    fireEvent.click(locate);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /timeline.editor.cancelExport/ })).toBeTruthy();

    resolveFlush();
    await waitFor(() => expect(renderTimelineExport).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(notificationSuccess).toHaveBeenCalledTimes(2));
    expect(onClose).not.toHaveBeenCalled();

    // 被拒绝的定位意向不得遗留到之后的正常关闭：关闭后仍选中时间线节点
    const close = screen.getByRole("button", { name: "timeline.editor.close" });
    await waitFor(() => expect(close).not.toBeDisabled());
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(
      useCanvasStore.getState().nodes
        .filter((node) => useCanvasRuntimeStore.getState().selectedNodeIds.has(node.id))
        .map((node) => node.id),
    ).toEqual([NODE_ID]);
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
    await clickExportWhenEnabled();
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
