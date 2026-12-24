// @vitest-environment jsdom
/**
 * 焦点与键位所有权回归（快捷键 Spec 规则 2 / 规则 5）。
 *
 * 覆盖用户序列：播放按钮聚焦 → 拖动标尺播放头 → 方向键逐帧定位；
 * 四个编辑分区的指针焦点交接；动作按钮指针点击后焦点回分区、Space 归时间线，
 * 键盘聚焦按钮时 Space/Enter 仍原生；文本输入保留原生焦点；
 * 按钮上的 Enter 不进入文本就地编辑，编辑器表面的 Enter 才进入。
 */
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { firePointerDown, fireWindowPointerUp } from "@/__tests__/test-utils/pointer-events";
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
  useParams: () => ({ projectId: "project-focus-shortcut" }),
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

import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import TimelineEditor from "@/features/canvas/timeline/editor/TimelineEditor";
import { createEmptyTimelineData, type TimelineNodeData } from "@/features/canvas/timeline/model";
import { NODE_TYPE } from "@/lib/constants";

const NODE_ID = "timeline-focus-shortcut";
const SOURCE_KEY = "01900000-0000-7000-8000-000000000001/aa/0000000000000000000000000000000000000000000000000000000000000002";

function timelineData(): TimelineNodeData {
  return {
    ...createEmptyTimelineData("焦点快捷键回归"),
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

function clipCount(): number {
  return document.querySelectorAll("[data-clip-id]").length;
}

function addButton(): HTMLElement {
  const button = screen.getAllByRole("button")
    .find((candidate) => candidate.getAttribute("aria-label") === "timeline.bin.add");
  if (!button) throw new Error("add button missing");
  return button;
}

async function addImageClip(): Promise<void> {
  const button = addButton();
  act(() => { button.focus(); });
  // 指针激活：添加成功后编辑器会把焦点交回时间线（10.8.2.12）。
  fireEvent.click(button, { detail: 1 });
  await waitFor(() => expect(clipCount()).toBe(1));
}

function playButton(): HTMLButtonElement {
  return screen.getByRole("button", {
    name: "timeline.preview.play",
  }) as HTMLButtonElement;
}

/** 传输条中播放按钮右侧的时间标签由 applyPlayheadUi 直接写 textContent。 */
function timeLabel(play: HTMLButtonElement): HTMLElement {
  const label = play.nextElementSibling;
  if (!(label instanceof HTMLElement) || label.tagName !== "SPAN") {
    throw new Error("time label missing");
  }
  return label;
}

function timelineRegion(): HTMLElement {
  return screen.getByLabelText("timeline.tracks.region");
}

function previewStage(): HTMLElement {
  return screen.getByLabelText("timeline.preview.stage");
}

function pane(kind: "source" | "inspector"): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-editor-pane="${kind}"]`);
  if (!element) throw new Error(`${kind} pane missing`);
  return element;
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

describe("时间线焦点与键位所有权", () => {
  it("按钮聚焦时方向键仍驱动时间线逐帧定位", async () => {
    mountEditor();
    await addImageClip();
    const play = playButton();
    expect(play).not.toBeDisabled();
    act(() => { play.focus(); });
    expect(document.activeElement).toBe(play);

    const label = timeLabel(play);
    const before = label.textContent;
    fireEvent.keyDown(play, { key: "ArrowRight" });
    expect(label.textContent).not.toBe(before);
  });

  it("播放按钮聚焦后拖动标尺，焦点交回时间线且方向键继续生效", async () => {
    mountEditor();
    await addImageClip();
    const play = playButton();
    act(() => { play.focus(); });

    const ruler = document.querySelector("[data-timeline-ruler]");
    if (!(ruler instanceof HTMLElement)) throw new Error("ruler missing");
    // 靠左按下，避免 jsdom 零宽布局把播放头钳到片段末尾导致 ArrowRight 无位移。
    firePointerDown(ruler, { clientX: 20, clientY: 500, button: 0, pointerId: 1, isPrimary: true });
    const region = timelineRegion();
    expect(document.activeElement).toBe(region);

    fireWindowPointerUp(20, 1, 500);
    const afterSeek = timeLabel(play).textContent;
    fireEvent.keyDown(region, { key: "ArrowRight" });
    expect(timeLabel(play).textContent).not.toBe(afterSeek);
  });

  it("四个编辑分区在指针按下时接收焦点，文本输入保留原生焦点", async () => {
    mountEditor();
    await addImageClip();
    const play = playButton();
    const region = timelineRegion();
    const stage = previewStage();
    const source = pane("source");
    const inspector = pane("inspector");

    // 动作按钮：mousedown 把焦点交回所属预览分区，不保留按钮焦点。
    act(() => { play.focus(); });
    expect(document.activeElement).toBe(play);
    // jsdom 没有布局：避开 (0,0)，否则会落进 resizable 分隔条的零尺寸命中区。
    firePointerDown(play, { clientX: 700, clientY: 500, button: 0, pointerId: 1, isPrimary: true });
    fireEvent.mouseDown(play, { button: 0 });
    expect(document.activeElement).toBe(stage);
    expect(stage.hasAttribute("data-pointer-focus")).toBe(true);

    firePointerDown(source, { clientX: 700, clientY: 500, button: 0, pointerId: 2, isPrimary: true });
    expect(document.activeElement).toBe(source);

    firePointerDown(inspector, { clientX: 700, clientY: 500, button: 0, pointerId: 3, isPrimary: true });
    expect(document.activeElement).toBe(inspector);

    // 预览舞台用右键，避免开始预览变换手势。
    firePointerDown(stage, { clientX: 700, clientY: 500, button: 2, pointerId: 4, isPrimary: true });
    expect(document.activeElement).toBe(stage);

    const input = inspector.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("inspector input missing");
    act(() => { input.focus(); });
    firePointerDown(input, { clientX: 700, clientY: 500, button: 0, pointerId: 5, isPrimary: true });
    expect(document.activeElement).toBe(input);

    firePointerDown(region, { clientX: 700, clientY: 500, button: 0, pointerId: 6, isPrimary: true });
    expect(document.activeElement).toBe(region);
  });

  it("指针点击动作按钮后 Space 执行时间线播放/暂停，键盘聚焦时仍原生", async () => {
    mountEditor();
    await addImageClip();
    const play = playButton();
    const stage = previewStage();
    act(() => { play.focus(); });

    // 键盘聚焦按钮：Space 保留原生，不进入时间线映射。
    expect(fireEvent.keyDown(play, { key: " " })).toBe(true);

    firePointerDown(play, { clientX: 700, clientY: 500, button: 0, pointerId: 1, isPrimary: true });
    fireEvent.mouseDown(play, { button: 0 });
    expect(document.activeElement).toBe(stage);

    // 指针操作后焦点在预览分区：Space 走时间线播放，不再激活按钮。
    expect(fireEvent.keyDown(stage, { key: " " })).toBe(false);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "timeline.preview.pause" })).toBeTruthy();
    });
  });

  it("指针激活添加成功后焦点从素材分区交回时间线", async () => {
    mountEditor();
    const add = addButton();
    act(() => { add.focus(); });

    firePointerDown(add, { clientX: 700, clientY: 500, button: 0, pointerId: 1, isPrimary: true });
    fireEvent.mouseDown(add, { button: 0 });
    expect(document.activeElement).toBe(pane("source"));

    fireEvent.click(add, { detail: 1 });
    await waitFor(() => expect(clipCount()).toBe(1));
    expect(document.activeElement).toBe(timelineRegion());
  });

  it("编辑器头部分区外的动作按钮回退到时间线焦点", async () => {
    mountEditor();
    await addImageClip();
    const close = screen.getByRole("button", { name: "timeline.editor.close" });
    act(() => { close.focus(); });

    firePointerDown(close, { clientX: 700, clientY: 500, button: 0, pointerId: 1, isPrimary: true });
    fireEvent.mouseDown(close, { button: 0 });
    expect(document.activeElement).toBe(timelineRegion());
  });

  it("按钮上的 Enter 不进入就地文本编辑，编辑器表面的 Enter 才进入", async () => {
    mountEditor();
    // Radix Tabs 在 mouseDown 时切换页签。
    fireEvent.mouseDown(screen.getByRole("tab", { name: "timeline.bin.rail.text" }));
    const addText = screen.getByRole("button", { name: "timeline.bin.text.add" });
    act(() => { addText.focus(); });
    fireEvent.click(addText, { detail: 1 });
    await waitFor(() => expect(clipCount()).toBe(1));

    const stage = previewStage();
    expect(within(stage).queryByRole("textbox")).toBeNull();

    // 激活控件只拥有 Space/Enter：Enter 不能变成时间线的「进入文本编辑」。
    fireEvent.keyDown(addText, { key: "Enter" });
    expect(within(stage).queryByRole("textbox")).toBeNull();

    const region = timelineRegion();
    act(() => { region.focus(); });
    fireEvent.keyDown(region, { key: "Enter" });
    expect(within(stage).getByRole("textbox")).toBeTruthy();
  });
});
