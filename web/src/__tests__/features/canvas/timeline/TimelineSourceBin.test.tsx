// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { TimelineSourceCandidate } from "@/features/canvas/timeline/editor/source-candidates";
import { getTimelineDragPayload } from "@/features/canvas/timeline/editor/timeline-drag";
import {
  TimelineSourceBin,
  type TimelineSourceBinProps,
} from "@/features/canvas/timeline/editor/TimelineSourceBin";
import {
  createEmptyTimelineData,
  TIMELINE_MAX_CLIPS,
  type TimelineNodeData,
} from "@/features/canvas/timeline/model";
import {
  addClip,
  createTimelineSource,
  ensureTimelineSource,
  placeSourceClip,
} from "@/features/canvas/timeline/operations";

vi.mock("@/components/media/ResolvedMedia", () => ({
  ResolvedImage: () => <span data-testid="resolved-image" />,
}));

const hoverPreviews: Array<{
  name: string;
  mediaType: string;
  fileKey?: string;
  enabled: boolean;
  dismissed: boolean;
  children: ReactNode;
}> = [];

vi.mock("@/components/media/MediaHoverPreview", () => ({
  MediaHoverPreview: (props: {
    name: string;
    mediaType: string;
    fileKey?: string;
    enabled?: boolean;
    dismissed?: boolean;
    children: ReactNode;
  }) => {
    hoverPreviews.push({
      name: props.name,
      mediaType: props.mediaType,
      fileKey: props.fileKey,
      enabled: props.enabled ?? true,
      dismissed: props.dismissed ?? false,
      children: props.children,
    });
    return <div data-testid="media-hover-preview">{props.children}</div>;
  },
}));

const staticWaveforms: Array<{ src: string }> = [];

vi.mock("@/components/media/StaticAudioWaveform", () => ({
  StaticAudioWaveform: (props: { src: string; className?: string }) => {
    staticWaveforms.push({ src: props.src });
    return <span data-testid="static-audio-waveform" />;
  },
}));

function hasAncestor(element: Element | null, testId: string): boolean {
  let current = element;
  while (current) {
    if (current.getAttribute("data-testid") === testId) return true;
    current = current.parentElement;
  }
  return false;
}

afterEach(() => {
  cleanup();
  hoverPreviews.length = 0;
  staticWaveforms.length = 0;
});

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function setup(): {
  data: TimelineNodeData;
  candidates: TimelineSourceCandidate[];
} {
  const ensured = ensureTimelineSource(
    createEmptyTimelineData(),
    createTimelineSource(
      keyOf(1),
      { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
      "已有素材",
    ),
  );
  if (!ensured.ok) throw new Error("setup failed");
  return {
    data: ensured.data,
    candidates: [
      { nodeId: "node-added", kind: "video", src: keyOf(1), label: "已有素材" },
      { nodeId: "node-new", kind: "video", src: keyOf(2), label: "新素材" },
    ],
  };
}

function baseProps(overrides: Partial<TimelineSourceBinProps> = {}): TimelineSourceBinProps {
  return {
    ...setup(),
    probingKeys: new Set<string>(),
    failedSourceIds: new Set<string>(),
    uploading: false,
    interactionDisabled: false,
    revealSignal: 0,
    onAddSource: vi.fn(() => false),
    onAddCandidate: vi.fn(async () => false),
    onAddText: vi.fn(() => false),
    onRequestRemoveSource: vi.fn(),
    onUploadFiles: vi.fn(),
    onFocusTimeline: vi.fn(),
    ...overrides,
  };
}

function switchTab(name: string) {
  // Radix Tabs 在 mouseDown 时激活标签，click 不会切换。
  fireEvent.mouseDown(screen.getByRole("tab", { name }));
}

function renderBin(overrides: Partial<TimelineSourceBinProps> = {}) {
  const props = baseProps(overrides);
  const element = (next: TimelineSourceBinProps) => (
    <TooltipProvider>
      <TimelineSourceBin {...next} />
    </TooltipProvider>
  );
  const view = render(element(props));
  return { ...view, props, rerenderBin: (next: Partial<TimelineSourceBinProps>) =>
    view.rerender(element({ ...props, ...next })) };
}

describe("TimelineSourceBin 标签与筛选", () => {
  it("默认已导入标签，无独立头部、标题与计数，面板移除 Card 默认内边距", () => {
    const { container } = renderBin();

    expect(screen.getByRole("tab", { name: "已导入", selected: true })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "画布资产" })).toBeTruthy();
    expect(container.querySelector(".h-10")).toBeNull();
    expect(screen.queryByText("素材")).toBeNull();
    expect(screen.queryByText("1")).toBeNull();
    expect(screen.getByRole("button", { name: "添加 已有素材" })).toBeTruthy();
    expect(screen.queryByText("已添加")).toBeNull();
    expect(document.querySelectorAll(".sr-only")).toHaveLength(2);

    const card = container.querySelector<HTMLElement>("[data-slot='card']");
    expect(card?.className).toContain("gap-0");
    expect(card?.className).toContain("py-0");
    expect(card?.className).toContain("overflow-hidden");
  });

  it("左侧竖向页签在媒体与文本间切换，文本页不提供新建文本轨", () => {
    renderBin();

    const rail = screen.getByRole("tablist", { name: "素材面板页签" });
    const mediaTab = screen.getByRole("tab", { name: "媒体" });
    const textTab = screen.getByRole("tab", { name: "文本" });
    expect(rail.contains(mediaTab)).toBe(true);
    expect(rail.contains(textTab)).toBe(true);
    expect(mediaTab.getAttribute("aria-selected")).toBe("true");
    // 图标在上、文字在下：两个独立子元素，文字不在图标内。
    expect(mediaTab.querySelectorAll("svg")).toHaveLength(1);
    expect(mediaTab.textContent).toBe("媒体");
    // 媒体页签下才是二级「已导入 / 画布资产」页签。
    expect(screen.getByRole("tab", { name: "已导入" })).toBeTruthy();

    switchTab("文本");
    expect(textTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("tab", { name: "已导入" })).toBeNull();
    expect(screen.getByRole("button", { name: "添加默认文本" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "新建文本轨" })).toBeNull();

    switchTab("媒体");
    expect(screen.getByRole("tab", { name: "已导入", selected: true })).toBeTruthy();
  });

  it("上传按钮位于标签行右侧", () => {
    renderBin();

    const tablist = screen.getByRole("tablist", { name: "素材来源" });
    const upload = screen.getByRole("button", { name: "上传" });
    expect(tablist.parentElement?.contains(upload)).toBe(true);
    expect(upload.className).toContain("size-6");
  });

  it("已导入卡片不提供「添加到新轨」操作", () => {
    const { props } = renderBin();

    expect(
      screen.queryByRole("button", {
        name: `添加 ${props.data.sources[0].label} 到新轨`,
      }),
    ).toBeNull();
  });

  it("已导入仅在素材已放到轨道时显示已添加角标", () => {
    const fixture = setup();
    const placed = placeSourceClip(fixture.data, fixture.data.sources[0].id, 0, null);
    if (!placed.ok) throw new Error("place failed");
    renderBin({ data: placed.data, candidates: [] });

    const badge = screen.getByText("已添加");
    expect(badge.getAttribute("data-slot")).toBe("badge");
    expect(badge.className).toContain("left-1");
    expect(badge.className).toContain("top-1");
    expect(hasAncestor(badge, "media-hover-preview")).toBe(true);
  });

  it("画布资产展示已加入项并禁用添加，未加入项可添加", () => {
    const onAddCandidate = vi.fn(async () => false);
    renderBin({ onAddCandidate });

    switchTab("画布资产");

    expect(screen.getByText("已添加")).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加 新素材" })).toBeTruthy();

    const addedButton = screen.getByRole("button", { name: "添加 已有素材：已添加" });
    expect((addedButton as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "添加 新素材" }));
    expect(onAddCandidate).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: "node-new" }),
    );
  });

  it("筛选作用于当前标签，无结果时显示筛选空态", () => {
    renderBin();

    fireEvent.click(screen.getByRole("radio", { name: "音频" }));
    expect(screen.getByText("没有符合筛选条件的素材。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "添加 已有素材" })).toBeNull();

    switchTab("画布资产");
    expect(screen.getByText("没有符合筛选条件的素材。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "添加 新素材" })).toBeNull();
  });

  it("上传成功信号切回已导入并重置筛选", () => {
    const { rerenderBin } = renderBin();
    switchTab("画布资产");
    fireEvent.click(screen.getByRole("radio", { name: "视频" }));

    rerenderBin({ revealSignal: 1 });

    expect(screen.getByRole("tab", { name: "已导入", selected: true })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "全部", checked: true })).toBeTruthy();
  });

  it("失效素材在已导入与画布资产都标记缺失并禁用添加", async () => {
    const fixture = setup();
    const failedId = fixture.data.sources[0].id;
    const placed = placeSourceClip(fixture.data, failedId, 0, null);
    if (!placed.ok) throw new Error("place failed");
    const onAddSource = vi.fn();
    renderBin({
      data: placed.data,
      candidates: fixture.candidates,
      failedSourceIds: new Set([failedId]),
      onAddSource,
    });

    expect(screen.getByRole("button", { name: "添加 已有素材：素材缺失" }).hasAttribute("title")).toBe(false);

    const added = screen.getByText("已添加");
    expect(added.className).toContain("left-1");
    expect(added.className).toContain("top-1");
    const warning = screen.getByRole("img", { name: "素材缺失" });
    expect(warning.hasAttribute("title")).toBe(false);
    expect(warning.className).toContain("left-1");
    expect(warning.className).toContain("top-9");
    fireEvent.pointerMove(warning, { pointerType: "mouse" });
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("素材缺失"));

    const binAdd = screen.getByRole("button", { name: "添加 已有素材：素材缺失" });
    expect((binAdd as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(binAdd);
    expect(onAddSource).not.toHaveBeenCalled();

    switchTab("画布资产");
    expect(screen.getByRole("img", { name: "素材缺失" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "添加 已有素材：素材缺失" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("上传入口在上传中给出可读状态，且不因素材数量达到 50 而禁用", async () => {
    const { unmount } = renderBin({ uploading: true });
    const uploading = screen.getByRole("button", { name: "上传中" });
    fireEvent.pointerMove(uploading, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    unmount();

    let data = createEmptyTimelineData();
    for (let index = 0; index < 50; index += 1) {
      const ensured = ensureTimelineSource(
        data,
        createTimelineSource(
          keyOf(index + 10),
          { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
          `素材${index}`,
        ),
      );
      if (!ensured.ok) throw new Error("failed to fill sources");
      data = ensured.data;
    }
    renderBin({ data });
    const upload = screen.getByRole("button", { name: "上传" });
    expect((upload as HTMLButtonElement).disabled).toBe(false);
  });

  it("片段达到上限时禁用上传入口并在可访问名称中说明原因", () => {
    const ensured = ensureTimelineSource(
      createEmptyTimelineData(),
      createTimelineSource(
        keyOf(1),
        { kind: "video", duration: 2, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        "素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup failed");
    let data = ensured.data;
    const trackId = data.tracks[0].id;
    let afterClipId: string | undefined;
    for (let index = 0; index < TIMELINE_MAX_CLIPS; index += 1) {
      const added = addClip(data, ensured.sourceId, trackId, 0, afterClipId);
      if (!added.ok) throw new Error("failed to fill clips");
      data = added.data;
      afterClipId = added.clipId;
    }

    renderBin({ data });
    const upload = screen.getByRole("button", {
      name: `上传：片段数量已达上限（${TIMELINE_MAX_CLIPS}）。`,
    });
    expect((upload as HTMLButtonElement).disabled).toBe(true);
  });

});

describe("TimelineSourceBin 素材卡片悬浮预览", () => {
  it("图片与视频缩略图接入共享预览，音频不接入", () => {
    const data = createEmptyTimelineData();
    let ensured = ensureTimelineSource(
      data,
      createTimelineSource(
        keyOf(31),
        { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 },
        "视频素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup video failed");
    ensured = ensureTimelineSource(
      ensured.data,
      createTimelineSource(
        keyOf(32),
        { kind: "image", width: 1920, height: 1080 },
        "图片素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup image failed");
    ensured = ensureTimelineSource(
      ensured.data,
      createTimelineSource(
        keyOf(33),
        { kind: "audio", duration: 8, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup audio failed");

    renderBin({ data: ensured.data, candidates: [] });

    expect(hoverPreviews).toHaveLength(2);
    expect(hoverPreviews).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "视频素材", mediaType: "video", fileKey: keyOf(31), enabled: true }),
        expect.objectContaining({ name: "图片素材", mediaType: "image", fileKey: keyOf(32), enabled: true }),
      ]),
    );
    expect(hoverPreviews.some((preview) => preview.name === "音频素材")).toBe(false);
    expect(screen.getAllByTestId("media-hover-preview")).toHaveLength(2);
  });

  it("使用全出血 shadcn Card、mm:ss 与统一无边框圆形操作按钮，操作按钮不在 hover 预览触发层内", () => {
    renderBin();

    const cards = [...document.querySelectorAll('[data-slot="card"]')];
    const sourceCard = cards.find((card) => card.className.includes("aspect-video"));
    expect(sourceCard).toBeTruthy();
    expect(sourceCard?.className).toContain("cursor-pointer");
    expect(sourceCard?.className).toContain("overflow-hidden");
    expect(sourceCard?.className).toContain("p-0");

    const addButton = screen.getByRole("button", { name: "添加 已有素材" });
    const removeButton = screen.getByRole("button", { name: "移除 已有素材" });
    expect(addButton.querySelector('[data-slot="card-action-disc"]')).toBeNull();
    expect(removeButton.querySelector('[data-slot="card-action-disc"]')).toBeNull();
    for (const button of [addButton, removeButton]) {
      expect(button.className).toContain("size-5");
      expect(button.className).not.toContain("size-6");
      expect(button.className).toContain("rounded-full");
      expect(button.className).toContain("border-0");
      expect(button.className).toContain("bg-black/40");
      expect(button.className).not.toContain("bg-white");
      expect(button.className).toContain("hover:bg-black/60");
      expect(button.className).toContain("hover:text-white");
      expect(button.className).toContain("dark:hover:bg-black/60");
      expect(button.className).not.toContain("hover:bg-muted");
      expect(button.className).not.toContain("dark:hover:bg-muted/50");
      expect(button.className).not.toContain("hover:text-foreground");
      expect(button.className).toContain("focus-visible:bg-black/60");
      expect(button.className).toContain("focus-visible:ring-2");
      expect(button.className).toContain("focus-visible:ring-inset");
      expect(button.className).toContain("focus-visible:ring-white/90");
      expect(button.className).toContain("disabled:bg-black/30");
      expect(button.className).toContain("disabled:text-white/45");
      expect(button.className).toContain("disabled:opacity-100");
      expect(button.className).not.toContain("disabled:opacity-50");
      expect(button.className).toContain("after:absolute");
      expect(button.className).toContain("after:-inset-0.5");
      expect(button.className).toContain("after:content-['']");
      const icon = button.querySelector("svg");
      expect(icon?.getAttribute("class")).toContain("size-3.5");
      expect(icon?.getAttribute("class")).toContain("drop-shadow-");
      expect(icon?.getAttribute("class")).not.toContain("size-2.5");
    }
    expect(removeButton.className).toBe(addButton.className);

    const actionBar = addButton.parentElement;
    expect(actionBar?.className).toContain("inset-x-0");
    expect(actionBar?.className).toContain("bottom-0");
    expect(actionBar?.className).toContain("bg-gradient-to-t");
    expect(actionBar?.className).toContain("from-black/55");
    expect(actionBar?.className).toContain("to-transparent");
    expect(actionBar?.className).toContain("h-[30%]");
    expect(actionBar?.className).toContain("min-h-6");
    expect(actionBar?.className).toContain("gap-1.5");
    expect(actionBar?.className).toContain("pr-1");
    expect(actionBar?.className).toContain("opacity-0");
    expect(actionBar?.className).toContain("pointer-events-none");
    expect(actionBar?.className).toContain("group-hover:pointer-events-auto");
    expect(actionBar?.className).toContain("group-hover:opacity-100");
    expect(actionBar?.className).toContain("group-focus-within:pointer-events-auto");
    expect(actionBar?.className).toContain("group-focus-within:opacity-100");
    expect(hasAncestor(addButton, "media-hover-preview")).toBe(false);
    expect(hasAncestor(removeButton, "media-hover-preview")).toBe(false);
    expect(hasAncestor(actionBar, "media-hover-preview")).toBe(false);

    const durationBadge = screen.getByText("00:10");
    expect(durationBadge.getAttribute("data-slot")).toBe("badge");
    expect(durationBadge.textContent).toBe("00:10");
    // 媒体叠层固定黑底白字与等宽数字（10.22.3）；不得被透明背景覆盖
    expect(durationBadge.className).toContain("bg-black/55");
    expect(durationBadge.className).toContain("text-white");
    expect(durationBadge.className).toContain("tabular-nums");
    expect(durationBadge.className).not.toContain("bg-transparent");
    expect(hasAncestor(durationBadge, "media-hover-preview")).toBe(true);
  });

  it("音频卡使用静态峰值波形与 mm:ss，不接入 hover 预览", () => {
    const data = createEmptyTimelineData();
    const ensured = ensureTimelineSource(
      data,
      createTimelineSource(
        keyOf(41),
        { kind: "audio", duration: 6, hasAudio: true, channels: 2 },
        "音频素材",
      ),
    );
    if (!ensured.ok) throw new Error("setup audio failed");

    renderBin({ data: ensured.data, candidates: [] });

    expect(staticWaveforms).toEqual([{ src: keyOf(41) }]);
    expect(screen.getByTestId("static-audio-waveform")).toBeTruthy();
    expect(screen.getByText("00:06")).toBeTruthy();
    expect(hoverPreviews).toHaveLength(0);
  });

  it("缺失源不接入预览，已添加角标与操作按钮仍保持可见", () => {
    const fixture = setup();
    const failedId = fixture.data.sources[0].id;
    renderBin({
      data: fixture.data,
      candidates: fixture.candidates,
      failedSourceIds: new Set([failedId]),
    });

    expect(hoverPreviews).toHaveLength(0);
    expect(screen.getByRole("img", { name: "素材缺失" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "添加 已有素材：素材缺失" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    switchTab("画布资产");
    const addedBadge = screen.getByText("已添加");
    expect(addedBadge.className).toContain("left-1");
    expect(addedBadge.className).toContain("top-1");
    expect(hasAncestor(addedBadge, "media-hover-preview")).toBe(false);
    expect(hoverPreviews).toHaveLength(1);
    expect(hoverPreviews[0]).toEqual(
      expect.objectContaining({ name: "新素材", mediaType: "video", fileKey: keyOf(2), enabled: true }),
    );
    expect(screen.getByRole("button", { name: "添加 新素材" })).toBeTruthy();
  });
});

function draggableThumbnails(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".relative.size-full"))
    .filter((node) => node.draggable);
}

function dragTransfer() {
  const values: Record<string, string> = {};
  const transfer = {
    types: [] as string[],
    effectAllowed: "none",
    setData: vi.fn((type: string, value: string) => {
      transfer.types.push(type);
      values[type] = value;
    }),
  };
  return { transfer, values };
}

function twoSourceData(): TimelineNodeData {
  let data = createEmptyTimelineData();
  for (const [src, label] of [[keyOf(51), "素材甲"], [keyOf(52), "素材乙"]] as const) {
    const ensured = ensureTimelineSource(
      data,
      createTimelineSource(src, { kind: "video", duration: 10, hasAudio: false, channels: 0, displayWidth: 1920, displayHeight: 1080 }, label),
    );
    if (!ensured.ok) throw new Error("setup failed");
    data = ensured.data;
  }
  return data;
}

describe("TimelineSourceBin 已导入拖放源（10.23）", () => {
  it("已导入有效卡片写入时间线专用载荷，画布资产标签不起拖", () => {
    const { props } = renderBin();
    const { transfer, values } = dragTransfer();

    const thumbnails = document.querySelectorAll<HTMLElement>(".relative.size-full");
    const sourceThumb = Array.from(thumbnails).find((node) => node.draggable);
    if (!sourceThumb) throw new Error("已导入缩略图未渲染为可拖拽");
    fireEvent.dragStart(sourceThumb, { dataTransfer: transfer });

    expect(transfer.effectAllowed).toBe("copy");
    expect(values["application/x-leosa-timeline-source"]).toBe(props.data.sources[0].id);
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toEqual({
      kind: "source",
      sourceId: props.data.sources[0].id,
    });

    fireEvent.dragEnd(sourceThumb, { dataTransfer: transfer });
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toBeNull();

    switchTab("画布资产");
    const canvasThumbnails = Array.from(document.querySelectorAll<HTMLElement>(".relative.size-full"));
    expect(canvasThumbnails.some((node) => node.draggable)).toBe(false);
  });

  it("失效源不可作为拖放源", () => {
    const props = baseProps();
    const failedId = props.data.sources[0].id;
    const audioSource = createTimelineSource(
      keyOf(4),
      { kind: "audio", duration: 10, hasAudio: true, channels: 2 },
      "失效音频",
    );
    const ensured = ensureTimelineSource(props.data, audioSource);
    if (!ensured.ok) throw new Error("setup failed");
    renderBin({ data: ensured.data, failedSourceIds: new Set([failedId, ensured.sourceId]) });
    expect(Array.from(document.querySelectorAll<HTMLElement>(".relative.size-full"))
      .some((node) => node.draggable)).toBe(false);
  });

  it("拖拽期间压制悬浮预览，结束后恢复", () => {
    const { props } = renderBin();
    const label = props.data.sources[0].label;
    const latestPreview = () => [...hoverPreviews].reverse().find((preview) => preview.name === label);
    const thumb = draggableThumbnails()[0];
    if (!thumb) throw new Error("已导入缩略图未渲染为可拖拽");
    const { transfer } = dragTransfer();

    expect(latestPreview()?.dismissed).toBe(false);
    fireEvent.dragStart(thumb, { dataTransfer: transfer });
    expect(latestPreview()?.dismissed).toBe(true);
    fireEvent.dragEnd(thumb, { dataTransfer: transfer });
    expect(latestPreview()?.dismissed).toBe(false);
  });

  it("操作按钮不启动拖拽", () => {
    renderBin();
    const { transfer } = dragTransfer();

    fireEvent.dragStart(screen.getByRole("button", { name: "添加 已有素材" }), {
      dataTransfer: transfer,
    });
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toBeNull();
    expect(transfer.types).toEqual([]);
  });

  it("其它卡片失效或卸载不清理进行中的拖拽会话", () => {
    const data = twoSourceData();
    const { rerenderBin } = renderBin({ data, candidates: [] });
    const thumbs = draggableThumbnails();
    if (thumbs.length !== 2) throw new Error("两张卡片都应可拖拽");
    const { transfer } = dragTransfer();
    fireEvent.dragStart(thumbs[0], { dataTransfer: transfer });
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toEqual({
      kind: "source",
      sourceId: data.sources[0].id,
    });

    // 另一张卡片失效：其起拖能力被移除并执行 effect 清理
    rerenderBin({ failedSourceIds: new Set([data.sources[1].id]) });
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toEqual({
      kind: "source",
      sourceId: data.sources[0].id,
    });

    // 另一张卡片卸载：卸载清理同样不得清理他人会话
    rerenderBin({ data: { ...data, sources: [data.sources[0]] } });
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toEqual({
      kind: "source",
      sourceId: data.sources[0].id,
    });

    fireEvent.dragEnd(thumbs[0], { dataTransfer: transfer });
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toBeNull();
  });

  it("默认文本写入独立拖放载荷，拖拽结束清理会话", () => {
    const { props } = renderBin();
    switchTab("文本");
    const { transfer, values } = dragTransfer();
    const textTile = screen.getByRole("button", { name: "添加默认文本" });
    expect(textTile.draggable).toBe(true);

    fireEvent.dragStart(textTile, { dataTransfer: transfer });
    expect(values["application/x-leosa-timeline-text"]).toBe("default");
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toEqual({ kind: "text" });

    fireEvent.dragEnd(textTile, { dataTransfer: transfer });
    expect(getTimelineDragPayload({ dataTransfer: transfer } as never)).toBeNull();
    expect(props.onAddText).not.toHaveBeenCalled();
  });
});

describe("TimelineSourceBin 导出中禁用编辑（10.23）", () => {
  it("上传、添加、移除、起拖与画布资产添加入口全部禁用", () => {
    const onAddSource = vi.fn(() => false);
    const onRequestRemoveSource = vi.fn();
    const onAddCandidate = vi.fn(async () => false);
    renderBin({
      interactionDisabled: true,
      onAddSource,
      onRequestRemoveSource,
      onAddCandidate,
    });

    const upload = screen.getByRole("button", { name: "上传：导出中不可编辑" });
    const add = screen.getByRole("button", { name: "添加 已有素材：导出中不可编辑" });
    const remove = screen.getByRole("button", { name: "移除 已有素材：导出中不可编辑" });
    for (const button of [upload, add, remove]) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    expect(draggableThumbnails()).toHaveLength(0);

    fireEvent.click(add);
    fireEvent.click(remove);
    expect(onAddSource).not.toHaveBeenCalled();
    expect(onRequestRemoveSource).not.toHaveBeenCalled();

    switchTab("画布资产");
    const candidateAdd = screen.getByRole("button", { name: "添加 新素材：导出中不可编辑" });
    expect((candidateAdd as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(candidateAdd);
    expect(onAddCandidate).not.toHaveBeenCalled();
  });

  it("上传的文件输入不会触发上传回调", () => {
    const onUploadFiles = vi.fn();
    const { container } = renderBin({ interactionDisabled: true, onUploadFiles });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("文件输入未渲染");
    const file = new File(["x"], "a.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onUploadFiles).not.toHaveBeenCalled();
  });
});

describe("TimelineSourceBin 添加后的焦点交接（10.8.2.12）", () => {
  it("指针添加成功且焦点仍在按钮上时交回时间线", () => {
    const onAddSource = vi.fn(() => true);
    const onFocusTimeline = vi.fn();
    renderBin({ onAddSource, onFocusTimeline });

    const add = screen.getByRole("button", { name: "添加 已有素材" }) as HTMLButtonElement;
    add.focus();
    fireEvent.click(add, { detail: 1 });

    expect(onAddSource).toHaveBeenCalledTimes(1);
    expect(onFocusTimeline).toHaveBeenCalledTimes(1);
  });

  it("键盘激活保留焦点，不交回时间线", () => {
    const onAddSource = vi.fn(() => true);
    const onFocusTimeline = vi.fn();
    renderBin({ onAddSource, onFocusTimeline });

    const add = screen.getByRole("button", { name: "添加 已有素材" }) as HTMLButtonElement;
    add.focus();
    fireEvent.click(add, { detail: 0 });

    expect(onAddSource).toHaveBeenCalledTimes(1);
    expect(onFocusTimeline).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(add);
  });

  it("添加失败时不交回时间线", () => {
    const onAddSource = vi.fn(() => false);
    const onFocusTimeline = vi.fn();
    renderBin({ onAddSource, onFocusTimeline });

    const add = screen.getByRole("button", { name: "添加 已有素材" }) as HTMLButtonElement;
    add.focus();
    fireEvent.click(add, { detail: 1 });

    expect(onFocusTimeline).not.toHaveBeenCalled();
  });

  it("异步画布资产添加成功后按同一输入方式规则交接", async () => {
    const onAddCandidate = vi.fn(async () => true);
    const onFocusTimeline = vi.fn();
    renderBin({ onAddCandidate, onFocusTimeline });

    switchTab("画布资产");
    const add = screen.getByRole("button", { name: "添加 新素材" }) as HTMLButtonElement;
    add.focus();
    fireEvent.click(add, { detail: 1 });

    await waitFor(() => expect(onFocusTimeline).toHaveBeenCalledTimes(1));
  });
});
