// @vitest-environment jsdom
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import {
  TimelineInspector,
  type TimelineInspectorProps,
} from "@/features/canvas/timeline/editor/TimelineInspector";
import {
  createEmptyTimelineData,
  createTimelineClipTransform,
  createTimelineTextStyle,
  type TimelineAudioClip,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineClipTransform,
  type TimelineImageSource,
  type TimelineNodeData,
  type TimelineTextClip,
  type TimelineTextTrack,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";

afterEach(cleanup);

const keyOf = (index: number) => `01900000-0000-7000-8000-000000000001/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(overrides: Partial<TimelineVideoSource> = {}): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "视频素材",
    kind: "video",
    duration: 10,
    hasAudio: true,
    channels: 2,
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

function audioSource(overrides: Partial<TimelineAudioSource> = {}): TimelineAudioSource {
  return {
    id: "s-audio",
    src: keyOf(2),
    label: "音频素材",
    kind: "audio",
    duration: 10,
    hasAudio: true,
    channels: 2,
    ...overrides,
  };
}

function imageSource(overrides: Partial<TimelineImageSource> = {}): TimelineImageSource {
  return {
    id: "s-image",
    src: keyOf(3),
    label: "图片素材",
    kind: "image",
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

type VisualClipFixture = Omit<TimelineVisualClip, "transform" | "opacity" | "blendMode"> &
  Partial<Pick<TimelineVisualClip, "transform" | "opacity" | "blendMode">>;

function videoTrack(clips: VisualClipFixture[], id = "t-video"): TimelineVideoTrack {
  return {
    id,
    kind: "video",
    role: "primary",
    hidden: false,
    volume: 1,
    muted: false,
    clips: clips.map((clip) => ({
      transform: createTimelineClipTransform(),
      opacity: 1,
      blendMode: "normal",
      ...clip,
    })),
  };
}

function audioTrack(clips: TimelineAudioClip[], id = "t-audio"): TimelineAudioTrack {
  return { id, kind: "audio", volume: 1, muted: false, clips };
}

function textTrack(clips: TimelineTextClip[], id = "t-text"): TimelineTextTrack {
  return { id, kind: "text", hidden: false, clips };
}

function textClipFixture(overrides: Partial<TimelineTextClip> = {}): TimelineTextClip {
  return {
    id: "tc1",
    start: 0,
    duration: 2,
    text: "标题",
    style: createTimelineTextStyle(1080),
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function timelineData(
  sources: TimelineNodeData["sources"],
  tracks: TimelineNodeData["tracks"],
): TimelineNodeData {
  return { ...createEmptyTimelineData(), sources, tracks };
}

function baseProps(overrides: Partial<TimelineInspectorProps> = {}): TimelineInspectorProps {
  const data: TimelineNodeData = createEmptyTimelineData();
  return {
    data,
    selection: [],
    playhead: 0,
    onSetClipKeyframe: vi.fn(),
    onRemoveClipKeyframe: vi.fn(),
    volumePreviewStore: {
      get: () => null,
      set: () => undefined,
      subscribe: () => () => undefined,
    },
    getSourceAudioCommand: () => null,
    onSourceAudio: vi.fn(),
    visualEditing: "enabled",
    onPreviewVisual: vi.fn(),
    onCommitVisual: vi.fn(),
    onCancelVisual: vi.fn(),
    onSetClipVolume: vi.fn(),
    onSetClipMuted: vi.fn(),
    textSelection: null,
    onSetTextContent: vi.fn(),
    onSetTextStyle: vi.fn(),
    onSetTextRangeStyle: vi.fn(),
    onSetClipRetime: vi.fn(),
    ...overrides,
  };
}

function renderInspector(overrides: Partial<TimelineInspectorProps> = {}) {
  const props = baseProps(overrides);
  const element = (next: TimelineInspectorProps) => (
    <TooltipProvider>
      <TimelineInspector {...next} />
    </TooltipProvider>
  );
  const view = render(element(props));
  return {
    ...view,
    props,
    rerenderInspector: (next: Partial<TimelineInspectorProps>) =>
      view.rerender(element({ ...props, ...next })),
  };
}

/** 页签触发器只有图标，通过 aria-label 定位；Radix 在 mouseDown 时激活页签。 */
function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}

// jsdom 未实现 PointerEvent；用同名 MouseEvent 派发指针事件以携带 clientX/button。
function firePointer(
  target: Document | Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  init: { clientX?: number; button?: number } = {},
) {
  fireEvent(target, new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    button: init.button ?? 0,
  }));
}

describe("TimelineInspector 布局与可访问性", () => {
  it("无片段选区时只显示空态，不渲染轨道属性", () => {
    const data = createEmptyTimelineData();
    const { container } = renderInspector({ data });

    expect(screen.getByText("暂无选中项")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "轨道名称" })).toBeNull();
    expect(screen.queryByText("图层顺序")).toBeNull();
    expect(screen.queryByText("危险操作")).toBeNull();
    expect(container.querySelector('[data-slot="accordion"]')).toBeNull();
  });
});

describe("TimelineInspector 页签结构与记忆", () => {
  function tabbedFixture() {
    const video = videoSource();
    const image = imageSource();
    const audio = audioSource();
    const vTrack = videoTrack([
      { id: "v1", sourceId: video.id, start: 0, in: 0, out: 2, volume: 1 },
      { id: "i1", sourceId: image.id, start: 2, in: 0, out: 2, volume: 0 },
    ]);
    const aTrack = audioTrack([
      { id: "a1", sourceId: audio.id, in: 0, out: 2, start: 0, volume: 0.6 },
    ]);
    const data = timelineData([video, image, audio], [vTrack, aTrack]);
    return { data, vTrack, aTrack };
  }

  const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"));

  it("按对象类型提供页签集合与默认页签", () => {
    const { data, vTrack } = tabbedFixture();
    const { rerenderInspector } = renderInspector({
      data,
      selection: [{ trackId: vTrack.id, clipId: "v1" }],
    });

    expect(tabNames()).toEqual(["变换", "混合", "变速", "音频", "信息"]);
    expect(screen.getByRole("tab", { name: "变换" })).toHaveAttribute("aria-selected", "true");

    rerenderInspector({ selection: [{ trackId: vTrack.id, clipId: "i1" }] });
    expect(tabNames()).toEqual(["变换", "混合", "信息"]);
    expect(screen.getByRole("tab", { name: "变换" })).toHaveAttribute("aria-selected", "true");

    rerenderInspector({
      selection: [{ trackId: "t-audio", clipId: "a1" }],
    });
    expect(tabNames()).toEqual(["变速", "音频", "信息"]);
    expect(screen.getByRole("tab", { name: "音频" })).toHaveAttribute("aria-selected", "true");

    rerenderInspector({ selection: [] });
    expect(screen.getByText("暂无选中项")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("页签为垂直 tablist，方向键切换并保留 active 状态", async () => {
    const { data, vTrack } = tabbedFixture();
    renderInspector({
      data,
      selection: [{ trackId: vTrack.id, clipId: "v1" }],
    });

    expect(screen.getByRole("tablist", { name: "属性页签" }))
      .toHaveAttribute("aria-orientation", "vertical");
    const transform = screen.getByRole("tab", { name: "变换" });
    expect(transform).toHaveAttribute("data-state", "active");

    act(() => transform.focus());
    fireEvent.keyDown(transform, { key: "ArrowDown" });

    // RovingFocusGroup 在 setTimeout 中移动焦点，聚焦后才会触发页签切换。
    const blending = screen.getByRole("tab", { name: "混合" });
    await waitFor(() => expect(blending).toHaveAttribute("aria-selected", "true"));
    expect(blending).toHaveAttribute("data-state", "active");
    expect(blending).toHaveFocus();
  });

  it("页签 Tooltip 在悬停时显示名称且不覆盖 active 状态", async () => {
    const { data, vTrack } = tabbedFixture();
    renderInspector({
      data,
      selection: [{ trackId: vTrack.id, clipId: "v1" }],
    });

    fireEvent.pointerMove(screen.getByRole("tab", { name: "音频" }), { pointerType: "mouse" });
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("音频"));
    expect(screen.getByRole("tab", { name: "变换" })).toHaveAttribute("data-state", "active");
  });

  it("按片段类型记忆最近页签，关闭重开恢复默认", () => {
    const { data, vTrack } = tabbedFixture();
    const { rerenderInspector, unmount } = renderInspector({
      data,
      selection: [{ trackId: vTrack.id, clipId: "v1" }],
    });

    openTab("音频");
    expect(screen.getByRole("tab", { name: "音频" })).toHaveAttribute("aria-selected", "true");

    rerenderInspector({ selection: [{ trackId: vTrack.id, clipId: "i1" }] });
    expect(screen.getByRole("tab", { name: "变换" })).toHaveAttribute("aria-selected", "true");

    rerenderInspector({ selection: [{ trackId: vTrack.id, clipId: "v1" }] });
    expect(screen.getByRole("tab", { name: "音频" })).toHaveAttribute("aria-selected", "true");

    rerenderInspector({ selection: [] });
    expect(screen.getByText("暂无选中项")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();

    unmount();
    renderInspector({
      data,
      selection: [{ trackId: vTrack.id, clipId: "v1" }],
    });
    expect(screen.getByRole("tab", { name: "变换" })).toHaveAttribute("aria-selected", "true");
  });

  it("无选区显示空态，多选显示摘要且不渲染页签", () => {
    const { data, vTrack } = tabbedFixture();
    const { rerenderInspector } = renderInspector({
      data,
      selection: [],
    });
    expect(screen.getByText("暂无选中项")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();

    rerenderInspector({
      selection: [
        { trackId: vTrack.id, clipId: "v1" },
        { trackId: vTrack.id, clipId: "i1" },
      ],
    });
    expect(screen.getByText("已选择 2 个片段")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
  });
});

describe("TimelineInspector 音量控件（共享 Slider）", () => {
  it("片段音量使用 dB 滑杆（-60–20，0.1 dB 步进），空选区不渲染音量控件", () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.6 },
    ]);
    const { rerenderInspector } = renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
    });
    openTab("音频");

    expect(screen.getByRole("slider", { name: "片段音量" })).toHaveAttribute("aria-valuenow", "0.6");
    expect(screen.getByText("0.6 dB")).toBeTruthy();
    expect(document.querySelectorAll('[data-slot="slider"]')).toHaveLength(1);

    rerenderInspector({ selection: [] });
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText("100%")).toBeNull();
    expect(document.querySelectorAll('[data-slot="slider"]')).toHaveLength(0);
  });

  it("拖动中不提交历史，交互结束时按 0.1 dB 提交一次", () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.6 },
    ]);
    const onSetClipVolume = vi.fn();
    renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
      onSetClipVolume,
    });
    openTab("音频");

    const slider = screen.getByRole("slider", { name: "片段音量" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onSetClipVolume).toHaveBeenCalledTimes(1);
    expect(onSetClipVolume).toHaveBeenCalledWith(track.id, "c1", 0.7);
  });

  it("外部值变化会同步 Slider，无变化点击不会卡住同步", () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.6 },
    ]);
    const data = timelineData([source], [track]);
    const { rerenderInspector } = renderInspector({
      data,
      selection: [{ trackId: track.id, clipId: "c1" }],
    });
    openTab("音频");

    const slider = screen.getByRole("slider", { name: "片段音量" });
    fireEvent.pointerDown(slider);
    fireEvent.pointerUp(slider);

    rerenderInspector({
      data: timelineData([source], [videoTrack([
        { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.9 },
      ], track.id)]),
    });
    expect(screen.getByRole("slider", { name: "片段音量" })).toHaveAttribute("aria-valuenow", "0.9");
  });

  it("pointercancel 回滚草稿并恢复外部值同步", () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.6 },
    ]);
    const onSetClipVolume = vi.fn();
    const { rerenderInspector } = renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
      onSetClipVolume,
    });
    openTab("音频");

    const slider = screen.getByRole("slider", { name: "片段音量" });
    fireEvent.pointerDown(slider);
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "0.7");
    expect(onSetClipVolume).toHaveBeenCalledTimes(1);

    fireEvent.pointerCancel(slider);
    expect(slider).toHaveAttribute("aria-valuenow", "0.6");

    rerenderInspector({
      data: timelineData([source], [videoTrack([
        { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.9 },
      ], track.id)]),
    });
    expect(slider).toHaveAttribute("aria-valuenow", "0.9");
    expect(onSetClipVolume).toHaveBeenCalledTimes(1);
  });

  it("图片片段不渲染音量 Slider，也不提交音量变更", () => {
    const source = imageSource();
    const track = videoTrack([
      { id: "i1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0 },
    ]);
    const onSetClipVolume = vi.fn();
    renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "i1" }],
      onSetClipVolume,
    });

    expect(screen.queryByRole("tab", { name: "音频" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "片段音量" })).toBeNull();
    expect(onSetClipVolume).not.toHaveBeenCalled();
  });
});

describe("TimelineInspector 原声分离/恢复入口", () => {
  function renderClip(
    source: TimelineVideoSource,
    clip: VisualClipFixture,
    command: ReturnType<TimelineInspectorProps["getSourceAudioCommand"]>,
    onSourceAudio = vi.fn(),
  ) {
    const track = videoTrack([clip]);
    const view = renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: clip.id }],
      getSourceAudioCommand: () => command,
      onSourceAudio,
    });
    openTab("音频");
    return view;
  }

  it("可分离时显示「分离音频」，点击携带片段引用", () => {
    const source = videoSource();
    const onSourceAudio = vi.fn();
    renderClip(
      source,
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0 },
      { kind: "detach", disabledReason: null },
      onSourceAudio,
    );

    expect(screen.getByText("原声")).toBeTruthy();
    const button = screen.getByRole("button", { name: "分离音频" });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onSourceAudio).toHaveBeenCalledWith("t-video", "c1");
  });

  it("命令禁用时按钮不可点，并展示禁用原因", () => {
    const source = videoSource();
    const onSourceAudio = vi.fn();
    renderClip(
      source,
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0 },
      { kind: "detach", disabledReason: "同源音频片段与片段区间重叠" },
      onSourceAudio,
    );

    const button = screen.getByRole("button", { name: "分离音频" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onSourceAudio).not.toHaveBeenCalled();
    expect(screen.getByText("同源音频片段与片段区间重叠")).toBeTruthy();
  });

  it("已分离时显示状态标记与「恢复原声」", () => {
    const source = videoSource();
    const onSourceAudio = vi.fn();
    renderClip(
      source,
      {
        id: "c1",
        sourceId: source.id,
        start: 0,
        in: 0,
        out: 2,
        volume: 0,
        sourceAudioEnabled: false,
      },
      { kind: "restore", disabledReason: null },
      onSourceAudio,
    );

    expect(screen.getByText("原声已分离")).toBeTruthy();
    const button = screen.getByRole("button", { name: "恢复原声" });
    fireEvent.click(button);
    expect(onSourceAudio).toHaveBeenCalledWith("t-video", "c1");
  });

  it("无音轨视频源显示说明而不是按钮", () => {
    const source = videoSource({ hasAudio: false, channels: 0 });
    renderClip(
      source,
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0 },
      null,
      vi.fn(),
    );

    expect(screen.getByText("该素材没有音轨")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /分离音频|恢复原声/ })).toBeNull();
  });

  it("音频轨上的视频源片段不显示原声入口，只标注视频原声类型", () => {
    const source = videoSource();
    const track = audioTrack([
      { id: "a1", sourceId: source.id, in: 0, out: 2, start: 0, volume: 0 },
    ]);
    const getSourceAudioCommand = vi.fn(() => ({ kind: "detach" as const, disabledReason: null }));
    renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "a1" }],
      getSourceAudioCommand,
    });
    openTab("信息");

    expect(screen.getByText("视频原声")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /分离音频|恢复原声/ })).toBeNull();
    expect(getSourceAudioCommand).not.toHaveBeenCalled();
  });
});

describe("TimelineInspector 视觉变换字段（预览编辑 Spec §3.3）", () => {
  function visualSetup(
    overrides: Partial<TimelineInspectorProps> = {},
    transformOverrides: Partial<TimelineClipTransform> = {},
  ) {
    const source = videoSource();
    const track = videoTrack([{
      id: "c1",
      sourceId: source.id,
      start: 0,
      in: 0,
      out: 2,
      volume: 0,
      transform: {
        positionX: 12.34,
        positionY: -5,
        scaleX: 1.25,
        scaleY: 0.75,
        rotate: 30,
        ...transformOverrides,
      },
      opacity: 0.5,
    }]);
    const onPreviewVisual = vi.fn();
    const onCommitVisual = vi.fn();
    const onCancelVisual = vi.fn();
    const view = renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
      onPreviewVisual,
      onCommitVisual,
      onCancelVisual,
      ...overrides,
    });
    return { ...view, track, onPreviewVisual, onCommitVisual, onCancelVisual };
  }

  it("变换页显示位置/缩放/旋转，混合页显示不透明度", () => {
    visualSetup();
    const positionX = screen.getByRole("spinbutton", { name: "位置 X" }) as HTMLInputElement;
    expect(positionX.value).toBe("12.34");
    expect(screen.getByRole("slider", { name: "缩放 (%)滑杆" }))
      .toHaveAttribute("aria-valuenow", "125");
    expect((screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement).value)
      .toBe("125");
    expect((screen.getByRole("spinbutton", { name: "旋转 (°)" }) as HTMLInputElement).value)
      .toBe("30");
    expect(screen.queryByRole("spinbutton", { name: "不透明度 (%)" })).toBeNull();

    openTab("混合");
    expect((screen.getByRole("spinbutton", { name: "不透明度 (%)" }) as HTMLInputElement).value)
      .toBe("50");
  });

  it("缩放以整数百分比显示，文档倍率 1 显示为 100", () => {
    visualSetup({}, { scaleX: 1, scaleY: 1 });
    const input = screen.getByRole("spinbutton", { name: "缩放 (%)" });
    expect((input as HTMLInputElement).value).toBe("100");
    expect(input).toHaveAttribute("aria-valuemin", "1");
    expect(input).toHaveAttribute("aria-valuemax", "500");
  });

  it("带小数的缩放按整数百分比四舍五入显示，文档保留原值", () => {
    const { onPreviewVisual, onCommitVisual } = visualSetup({}, { scaleX: 1.2345, scaleY: 0.1234 });
    expect((screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement).value)
      .toBe("123");
    expect(onPreviewVisual).not.toHaveBeenCalled();
    expect(onCommitVisual).not.toHaveBeenCalled();
  });

  it("等比开启显示滑杆与紧凑数字框，关闭后恢复两列独立输入", () => {
    visualSetup();

    expect(screen.getByRole("slider", { name: "缩放 (%)滑杆" })).toBeTruthy();
    expect(screen.getAllByRole("spinbutton", { name: "缩放 (%)" })).toHaveLength(1);
    expect(screen.queryByRole("spinbutton", { name: "缩放 Y" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "等比缩放联动" }));

    expect(screen.queryByRole("slider", { name: "缩放 (%)滑杆" })).toBeNull();
    const scaleX = screen.getByRole("spinbutton", { name: "缩放 X" });
    const scaleY = screen.getByRole("spinbutton", { name: "缩放 Y" });
    expect(scaleX.closest(".grid")?.className).toContain("grid-cols-2");
    expect(scaleY.closest(".grid")?.className).toContain("grid-cols-2");
    expect(screen.getByRole("spinbutton", { name: "旋转 (°)" }).closest(".grid")).toBeNull();
  });

  it("等比联动默认开启，滑杆与数字框按当前比例联动另一轴并只提交一步", () => {
    const { track, onPreviewVisual, onCommitVisual } = visualSetup();
    const toggle = screen.getByRole("button", { name: "等比缩放联动" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    const scaleInput = screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement;
    fireEvent.change(scaleInput, { target: { value: "250" } });
    expect(onPreviewVisual).toHaveBeenCalledTimes(1);
    expect(onPreviewVisual).toHaveBeenLastCalledWith(track.id, "c1", {
      positionX: 12.34,
      positionY: -5,
      scaleX: 2.5,
      scaleY: 1.5,
      rotate: 30,
    }, 0.5, "normal");
    expect(screen.getByRole("slider", { name: "缩放 (%)滑杆" }))
      .toHaveAttribute("aria-valuenow", "250");

    fireEvent.blur(scaleInput);
    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 12.34,
      positionY: -5,
      scaleX: 2.5,
      scaleY: 1.5,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("等比滑杆键盘调整即时预览并逐步提交", () => {
    const { track, onPreviewVisual, onCommitVisual } = visualSetup();
    const slider = screen.getByRole("slider", { name: "缩放 (%)滑杆" });
    expect(slider).toHaveAttribute("aria-valuemin", "1");
    expect(slider).toHaveAttribute("aria-valuemax", "500");

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onPreviewVisual).toHaveBeenLastCalledWith(track.id, "c1", expect.objectContaining({
      scaleX: 1.26,
      scaleY: 0.76,
    }), 0.5, "normal");
    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenLastCalledWith(track.id, "c1", expect.objectContaining({
      scaleX: 1.26,
      scaleY: 0.76,
    }), 0.5, "normal");

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect((screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement).value)
      .toBe("127");
    expect(onCommitVisual).toHaveBeenCalledTimes(2);
    expect(onCommitVisual).toHaveBeenLastCalledWith(track.id, "c1", expect.objectContaining({
      scaleX: 1.27,
      scaleY: 0.76,
    }), 0.5, "normal");
  });

  it("等比控件 Escape 恢复文档值并取消瞬态", () => {
    const { onPreviewVisual, onCancelVisual } = visualSetup();
    const scaleInput = screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement;
    fireEvent.change(scaleInput, { target: { value: "250" } });
    expect(onPreviewVisual).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(scaleInput, { key: "Escape" });
    expect(onCancelVisual).toHaveBeenCalledTimes(1);
    expect(scaleInput.value).toBe("125");
  });

  it("联动关闭时缩放只写单轴", () => {
    const { track, onPreviewVisual } = visualSetup();
    const toggle = screen.getByRole("button", { name: "等比缩放联动" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    const scaleX = screen.getByRole("spinbutton", { name: "缩放 X" }) as HTMLInputElement;
    fireEvent.change(scaleX, { target: { value: "250" } });
    expect(onPreviewVisual).toHaveBeenLastCalledWith(track.id, "c1", {
      positionX: 12.34,
      positionY: -5,
      scaleX: 2.5,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("联动结果触边时钳制另一轴到合法范围", () => {
    const { track, onPreviewVisual } = visualSetup({}, { scaleX: 0.01, scaleY: 5 });

    const scaleInput = screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement;
    fireEvent.change(scaleInput, { target: { value: "2" } });
    expect(onPreviewVisual).toHaveBeenLastCalledWith(track.id, "c1", expect.objectContaining({
      scaleX: 0.02,
      scaleY: 5,
    }), 0.5, "normal");
  });

  it("联动开启时重置同时恢复两轴并只提交一步", () => {
    const { track, onCommitVisual } = visualSetup();
    expect(screen.getByRole("button", { name: "重置缩放 (%)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重置缩放 (%)" }));

    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 12.34,
      positionY: -5,
      scaleX: 1,
      scaleY: 1,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("联动关闭时缩放重置只恢复自身轴", () => {
    const { track, onCommitVisual } = visualSetup();
    fireEvent.click(screen.getByRole("button", { name: "等比缩放联动" }));

    fireEvent.click(screen.getByRole("button", { name: "重置缩放 X" }));

    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 12.34,
      positionY: -5,
      scaleX: 1,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("位置重置为逐字段：点击 X 只提交 X 为 0，Y 保持不变", () => {
    const { track, onCommitVisual } = visualSetup();
    expect(screen.getByRole("button", { name: "重置位置 X" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "重置位置 Y" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重置位置 X" }));

    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 0,
      positionY: -5,
      scaleX: 1.25,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("字段处于默认值时不显示对应重置按钮", () => {
    visualSetup({}, { positionX: 0, positionY: -5, scaleX: 1, scaleY: 1 });
    // 位置 X 默认、Y 非默认：只有 Y 显示重置；缩放两轴均为默认：都不显示
    expect(screen.queryByRole("button", { name: "重置位置 X" })).toBeNull();
    expect(screen.getByRole("button", { name: "重置位置 Y" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重置缩放 (%)" })).toBeNull();
  });

  it("只读时联动开关禁用，恢复编辑后保留会话内的开关状态", () => {
    const { rerenderInspector } = visualSetup();
    fireEvent.click(screen.getByRole("button", { name: "等比缩放联动" }));
    expect(screen.getByRole("button", { name: "等比缩放联动" }))
      .toHaveAttribute("aria-pressed", "false");

    rerenderInspector({ visualEditing: "playing" });
    expect(screen.getByRole("button", { name: "等比缩放联动" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重置位置 X" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重置缩放 X" })).toBeDisabled();
    expect(screen.getByRole("spinbutton", { name: "缩放 X" })).toBeDisabled();

    rerenderInspector({ visualEditing: "enabled" });
    const restored = screen.getByRole("button", { name: "等比缩放联动" });
    expect(restored).not.toBeDisabled();
    expect(restored).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "重置位置 X" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "重置缩放 X" })).not.toBeDisabled();
    expect(screen.getByRole("spinbutton", { name: "缩放 X" })).not.toBeDisabled();
    expect(screen.getByRole("spinbutton", { name: "缩放 Y" })).not.toBeDisabled();
  });

  it("联动状态在会话内跨页签与选区保留", () => {
    const { track, rerenderInspector } = visualSetup();
    fireEvent.click(screen.getByRole("button", { name: "等比缩放联动" }));

    openTab("混合");
    openTab("变换");
    expect(screen.getByRole("button", { name: "等比缩放联动" }))
      .toHaveAttribute("aria-pressed", "false");

    rerenderInspector({ selection: [] });
    rerenderInspector({ selection: [{ trackId: track.id, clipId: "c1" }] });
    expect(screen.getByRole("button", { name: "等比缩放联动" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("混合页列出 OpenCut 对齐的 17 种混合模式并在选择后提交", () => {
    const { onCommitVisual } = visualSetup();
    openTab("混合");

    const trigger = screen.getByRole("combobox", { name: "混合模式" });
    expect(trigger).toHaveTextContent("正常");
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(trigger);
    expect(screen.getAllByRole("option")).toHaveLength(17);
    fireEvent.click(screen.getByRole("option", { name: "滤色" }));

    expect(onCommitVisual).toHaveBeenCalledWith(
      "t-video",
      "c1",
      expect.objectContaining({ positionX: 12.34, rotate: 30 }),
      0.5,
      "screen",
    );
  });

  it("播放中混合模式选择禁用", () => {
    visualSetup({ visualEditing: "playing" });
    openTab("混合");
    expect(screen.getByRole("combobox", { name: "混合模式" })).toBeDisabled();
  });

  it("合法修改实时预览并在失焦提交", () => {
    const { track, onPreviewVisual, onCommitVisual } = visualSetup();
    const positionX = screen.getByRole("spinbutton", { name: "位置 X" }) as HTMLInputElement;

    fireEvent.change(positionX, { target: { value: "20" } });
    expect(onPreviewVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 20,
      positionY: -5,
      scaleX: 1.25,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");

    fireEvent.blur(positionX);
    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 20,
      positionY: -5,
      scaleX: 1.25,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("非法输入不预览，失焦恢复文档值并取消瞬态", () => {
    const { onPreviewVisual, onCommitVisual, onCancelVisual } = visualSetup();
    const scaleInput = screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement;

    fireEvent.change(scaleInput, { target: { value: "0" } });
    expect(scaleInput).toHaveAttribute("aria-invalid", "true");
    expect(onPreviewVisual).not.toHaveBeenCalled();

    fireEvent.blur(scaleInput);
    expect(onCommitVisual).not.toHaveBeenCalled();
    expect(onCancelVisual).toHaveBeenCalled();
    expect(scaleInput.value).toBe("125");
  });

  it("缩放输入超过 500% 视为非法并恢复文档值", () => {
    const { onPreviewVisual, onCommitVisual } = visualSetup();
    const scaleInput = screen.getByRole("spinbutton", { name: "缩放 (%)" }) as HTMLInputElement;

    fireEvent.change(scaleInput, { target: { value: "600" } });
    expect(scaleInput).toHaveAttribute("aria-invalid", "true");
    expect(onPreviewVisual).not.toHaveBeenCalled();

    fireEvent.blur(scaleInput);
    expect(onCommitVisual).not.toHaveBeenCalled();
    expect(scaleInput.value).toBe("125");
  });

  it("Escape 恢复文档值并取消瞬态", () => {
    const { onCancelVisual } = visualSetup();
    const positionY = screen.getByRole("spinbutton", { name: "位置 Y" }) as HTMLInputElement;

    fireEvent.change(positionY, { target: { value: "99" } });
    expect(positionY.value).toBe("99");
    fireEvent.keyDown(positionY, { key: "Escape" });

    expect(onCancelVisual).toHaveBeenCalled();
    expect(positionY.value).toBe("-5");
  });

  it("只读时字段禁用，并按禁用原因展示对应说明", () => {
    const { rerenderInspector } = visualSetup({ visualEditing: "playing" });
    expect(screen.getByRole("spinbutton", { name: "位置 X" })).toBeDisabled();
    expect(screen.getByText("播放中片段属性只读，暂停后可编辑。")).toBeTruthy();

    openTab("混合");
    expect(screen.getByRole("spinbutton", { name: "不透明度 (%)" })).toBeDisabled();
    expect(screen.getByText("播放中片段属性只读，暂停后可编辑。")).toBeTruthy();

    rerenderInspector({ visualEditing: "exporting" });
    expect(screen.getByText("导出中片段属性只读，导出完成后可编辑。")).toBeTruthy();
    expect(screen.queryByText("播放中片段属性只读，暂停后可编辑。")).toBeNull();

    rerenderInspector({ visualEditing: "gesture" });
    expect(screen.getByText("预览调整中片段属性只读。")).toBeTruthy();
    expect(screen.queryByText("导出中片段属性只读，导出完成后可编辑。")).toBeNull();

    rerenderInspector({ visualEditing: "enabled" });
    expect(screen.getByRole("spinbutton", { name: "不透明度 (%)" })).not.toBeDisabled();
    expect(screen.queryByText("预览调整中片段属性只读。")).toBeNull();
  });

  it("旋转整行字段的字段内重置只提交自身默认值", () => {
    const { track, onCommitVisual } = visualSetup();
    const reset = screen.getByRole("button", { name: "重置旋转 (°)" });

    fireEvent.click(reset);
    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 12.34,
      positionY: -5,
      scaleX: 1.25,
      scaleY: 0.75,
      rotate: 0,
    }, 0.5, "normal");
  });

  it("拖拽手柄连续预览并在松手时提交一次", () => {
    const { track, onPreviewVisual, onCommitVisual } = visualSetup();
    const handle = screen.getByRole("button", { name: "拖动调整位置 X" });

    firePointer(handle, "pointerdown", { button: 0, clientX: 100 });
    firePointer(document, "pointermove", { clientX: 110 });
    expect(onPreviewVisual).toHaveBeenLastCalledWith(track.id, "c1", {
      positionX: 22.34,
      positionY: -5,
      scaleX: 1.25,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");

    firePointer(document, "pointermove", { clientX: 120 });
    expect(onCommitVisual).not.toHaveBeenCalled();
    firePointer(document, "pointerup");

    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 32.34,
      positionY: -5,
      scaleX: 1.25,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("拖动取消恢复文档值且不提交", () => {
    const { onCommitVisual, onCancelVisual } = visualSetup();
    const handle = screen.getByRole("button", { name: "拖动调整位置 X" });
    const input = screen.getByRole("spinbutton", { name: "位置 X" }) as HTMLInputElement;

    firePointer(handle, "pointerdown", { button: 0, clientX: 100 });
    firePointer(document, "pointermove", { clientX: 130 });
    expect(input.value).toBe("42.34");

    firePointer(document, "pointercancel");
    expect(onCommitVisual).not.toHaveBeenCalled();
    expect(onCancelVisual).toHaveBeenCalled();
    expect(input.value).toBe("12.34");
  });

  it("切换页签先按失焦语义提交输入草稿", () => {
    const { track, onCommitVisual } = visualSetup();
    const positionX = screen.getByRole("spinbutton", { name: "位置 X" }) as HTMLInputElement;

    positionX.focus();
    fireEvent.change(positionX, { target: { value: "20" } });
    openTab("音频");

    expect(onCommitVisual).toHaveBeenCalledTimes(1);
    expect(onCommitVisual).toHaveBeenCalledWith(track.id, "c1", {
      positionX: 20,
      positionY: -5,
      scaleX: 1.25,
      scaleY: 0.75,
      rotate: 30,
    }, 0.5, "normal");
  });

  it("播放开始取消未提交草稿且不提交", () => {
    const { rerenderInspector, onCommitVisual, onCancelVisual } = visualSetup();
    const positionX = screen.getByRole("spinbutton", { name: "位置 X" }) as HTMLInputElement;

    positionX.focus();
    fireEvent.change(positionX, { target: { value: "20" } });
    rerenderInspector({ visualEditing: "playing" });

    expect(onCancelVisual).toHaveBeenCalled();
    expect(onCommitVisual).not.toHaveBeenCalled();
    expect(screen.getByRole("spinbutton", { name: "位置 X" })).toBeDisabled();
    expect((screen.getByRole("spinbutton", { name: "位置 X" }) as HTMLInputElement).value)
      .toBe("12.34");
  });

  it("选区变化取消未提交草稿且不提交", () => {
    const { rerenderInspector, onCommitVisual, onCancelVisual } = visualSetup();
    const positionX = screen.getByRole("spinbutton", { name: "位置 X" }) as HTMLInputElement;

    fireEvent.change(positionX, { target: { value: "20" } });
    expect(onCancelVisual).not.toHaveBeenCalled();

    rerenderInspector({ selection: [] });
    expect(onCancelVisual).toHaveBeenCalled();
    expect(onCommitVisual).not.toHaveBeenCalled();
  });
});

describe("TimelineInspector 变速页（canvas-timeline-clip-speed）", () => {
  function speedSetup(
    rate?: number,
    visualEditing: TimelineInspectorProps["visualEditing"] = "enabled",
    maintainPitch?: boolean,
  ) {
    const source = videoSource();
    const track = videoTrack([{
      id: "c1",
      sourceId: source.id,
      start: 0,
      in: 0,
      out: 10,
      volume: 0,
      ...(rate !== undefined
        ? { retime: { rate, ...(maintainPitch === false ? { maintainPitch: false } : {}) } }
        : {}),
    }]);
    const onSetClipRetime = vi.fn();
    const view = renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
      visualEditing,
      onSetClipRetime,
    });
    openTab("变速");
    return { ...view, track, onSetClipRetime };
  }

  it("显示两位小数、0.01–5.00 范围，失焦提交一次", () => {
    const { track, onSetClipRetime } = speedSetup(2);
    const input = screen.getByRole("spinbutton", { name: "速度" }) as HTMLInputElement;
    expect(input.value).toBe("2.00");
    expect(input).toHaveAttribute("aria-valuemin", "0.01");
    expect(input).toHaveAttribute("aria-valuemax", "5");

    fireEvent.change(input, { target: { value: "2.5" } });
    expect(onSetClipRetime).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onSetClipRetime).toHaveBeenCalledTimes(1);
    expect(onSetClipRetime).toHaveBeenCalledWith(track.id, "c1", 2.5, true);
  });

  it("非默认速率提供字段内重置，点击提交 1；默认速率不显示重置", () => {
    const { track, onSetClipRetime, rerenderInspector } = speedSetup(2);
    fireEvent.click(screen.getByRole("button", { name: "重置速度" }));
    expect(onSetClipRetime).toHaveBeenCalledTimes(1);
    expect(onSetClipRetime).toHaveBeenCalledWith(track.id, "c1", 1, true);

    const source = videoSource();
    rerenderInspector({
      data: timelineData([source], [videoTrack([{
        id: "c1",
        sourceId: source.id,
        start: 0,
        in: 0,
        out: 10,
        volume: 0,
      }])]),
    });
    expect((screen.getByRole("spinbutton", { name: "速度" }) as HTMLInputElement).value)
      .toBe("1.00");
    expect(screen.queryByRole("button", { name: "重置速度" })).toBeNull();
  });

  it("音频片段同样有变速页，提交携带音频轨 id", () => {
    const source = audioSource();
    const track = audioTrack([
      { id: "a1", sourceId: source.id, in: 0, out: 10, start: 0, volume: 0, retime: { rate: 0.5 } },
    ]);
    const onSetClipRetime = vi.fn();
    renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "a1" }],
      onSetClipRetime,
    });
    openTab("变速");

    const input = screen.getByRole("spinbutton", { name: "速度" }) as HTMLInputElement;
    expect(input.value).toBe("0.50");
    fireEvent.change(input, { target: { value: "0.25" } });
    fireEvent.blur(input);
    expect(onSetClipRetime).toHaveBeenCalledWith(track.id, "a1", 0.25, true);
  });

  it("拖动手柄按 0.01 灵敏度预览，松手只提交一次", () => {
    const { track, onSetClipRetime } = speedSetup(2);
    const handle = screen.getByRole("button", { name: "拖动调整速度" });

    firePointer(handle, "pointerdown", { button: 0, clientX: 100 });
    firePointer(document, "pointermove", { clientX: 150 });
    expect(onSetClipRetime).not.toHaveBeenCalled();
    firePointer(document, "pointerup");

    expect(onSetClipRetime).toHaveBeenCalledTimes(1);
    expect(onSetClipRetime).toHaveBeenCalledWith(track.id, "c1", 2.5, true);
  });

  it("声音变调开关默认关闭，切换提交 maintainPitch=false 并保留当前速率", () => {
    const { track, onSetClipRetime } = speedSetup(2);
    const toggle = screen.getByRole("switch", { name: "声音变调" });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    fireEvent.click(toggle);
    expect(onSetClipRetime).toHaveBeenCalledTimes(1);
    expect(onSetClipRetime).toHaveBeenCalledWith(track.id, "c1", 2, false);
  });

  it("声音变调已开启时开关为选中，关闭提交 maintainPitch=true", () => {
    const { track, onSetClipRetime } = speedSetup(2, "enabled", false);
    const toggle = screen.getByRole("switch", { name: "声音变调" });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    fireEvent.click(toggle);
    expect(onSetClipRetime).toHaveBeenCalledWith(track.id, "c1", 2, true);
  });

  it("播放/导出时字段、重置与声音变调开关禁用，并显示片段属性只读提示", () => {
    const { rerenderInspector } = speedSetup(2, "playing");
    expect(screen.getByRole("spinbutton", { name: "速度" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "拖动调整速度" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重置速度" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "声音变调" })).toBeDisabled();
    expect(screen.getByText("播放中片段属性只读，暂停后可编辑。")).toBeTruthy();

    rerenderInspector({ visualEditing: "enabled" });
    expect(screen.getByRole("spinbutton", { name: "速度" })).not.toBeDisabled();
    expect(screen.getByRole("switch", { name: "声音变调" })).not.toBeDisabled();
  });
});

describe("TimelineInspector 片段时间显示（规则 10.11.5）", () => {
  it("可视片段显示布局派生起点与派生时长，起点只读", () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 1 },
      { id: "c2", sourceId: source.id, start: 2, in: 1, out: 4, volume: 0.8 },
    ]);
    // v3 夹具的 start 为保留字段，检查器展示的值仍由布局派生（2 秒）

    const data = timelineData([source], [track]);
    renderInspector({
      data,
      selection: [{ trackId: track.id, clipId: "c2" }],
    });
    openTab("信息");

    const startRow = screen.getByText("开始").parentElement;
    expect(startRow).toHaveTextContent("00:02:00");
    expect(startRow?.querySelector("input")).toBeNull();

    expect(screen.getByText("时长").parentElement).toHaveTextContent("00:03:00");
    expect(screen.getByText("入点").parentElement).toHaveTextContent("00:01:00");
    expect(screen.getByText("出点").parentElement).toHaveTextContent("00:04:00");
  });

  it("片段来源名称经 Tooltip 提供完整文案，不输出原生 title（规则 10.19）", async () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 1 },
    ]);
    renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
    });
    openTab("信息");

    const label = screen.getByText("视频素材");
    expect(label.hasAttribute("title")).toBe(false);

    fireEvent.pointerMove(label, { pointerType: "mouse" });
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("视频素材"));
  });

  it("换位后可视片段起点随数组顺序重排，不保留旧位置", () => {
    const source = videoSource();
    const clips: VisualClipFixture[] = [
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 1 },
      { id: "c2", sourceId: source.id, start: 2, in: 1, out: 4, volume: 0.8 },
    ];
    const trackId = "t-video";
    const { rerenderInspector } = renderInspector({
      data: timelineData([source], [videoTrack(clips, trackId)]),
      selection: [{ trackId, clipId: "c2" }],
    });
    openTab("信息");
    expect(screen.getByText("开始").parentElement).toHaveTextContent("00:02:00");

    // v3 起点的权威值是持久化 start：交换数组顺序不改变各片段时间
    rerenderInspector({
      data: timelineData([source], [videoTrack([
        { ...clips[1], start: 0 },
        { ...clips[0], start: 2 },
      ], trackId)]),
      selection: [{ trackId, clipId: "c2" }],
    });
    expect(screen.getByText("开始").parentElement).toHaveTextContent("00:00:00");
    expect(screen.getByText("时长").parentElement).toHaveTextContent("00:03:00");
  });

  it("音频片段显示存储的 start", () => {
    const source = audioSource();
    const track = audioTrack([
      { id: "a1", sourceId: source.id, in: 1, out: 4, start: 4.5, volume: 0.6 },
    ]);
    const data = timelineData([source], [track]);
    renderInspector({
      data,
      selection: [{ trackId: track.id, clipId: "a1" }],
    });
    openTab("信息");

    expect(screen.getByText("开始").parentElement).toHaveTextContent("00:04:15");
    expect(screen.getByText("时长").parentElement).toHaveTextContent("00:03:00");
  });

  it("图片片段不显示音量、静音与源内入点/出点", () => {
    const source = imageSource();
    const track = videoTrack([
      { id: "i1", sourceId: source.id, start: 0, in: 0, out: 5, volume: 0 },
    ]);
    const data = timelineData([source], [track]);
    renderInspector({
      data,
      selection: [{ trackId: track.id, clipId: "i1" }],
    });
    openTab("信息");

    expect(screen.getByText("开始").parentElement).toHaveTextContent("00:00:00");
    expect(screen.getByText("时长").parentElement).toHaveTextContent("00:05:00");
    expect(screen.queryByText("音量")).toBeNull();
    expect(screen.queryByRole("button", { name: "静音" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "片段音量" })).toBeNull();
    expect(screen.queryByText("入点")).toBeNull();
    expect(screen.queryByText("出点")).toBeNull();
  });
});

describe("TimelineInspector 文本盒尺寸与对齐", () => {
  function renderTextClip(
    clip: TimelineTextClip,
    overrides: Partial<TimelineInspectorProps> = {},
  ) {
    const track = textTrack([clip]);
    const onSetTextStyle = vi.fn();
    const onSetTextRangeStyle = vi.fn();
    const view = renderInspector({
      data: timelineData([], [track]),
      selection: [{ trackId: track.id, clipId: clip.id }],
      onSetTextStyle,
      onSetTextRangeStyle,
      ...overrides,
    });
    return {
      ...view,
      track,
      onSetTextStyle,
      onSetTextRangeStyle,
    };
  }

  async function openTypography(): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: /^排版/ }));
    await waitFor(() => expect(screen.getByText("字体")).toBeTruthy());
  }

  it("检查器不再提供文本宽度/高度字段与文本框子块", () => {
    renderTextClip(textClipFixture({ boxWidth: 640, boxHeight: 320 }));

    expect(screen.queryByRole("spinbutton", { name: "文本宽度" })).toBeNull();
    expect(screen.queryByRole("spinbutton", { name: "文本高度" })).toBeNull();
    expect(screen.queryByText("文本框")).toBeNull();
    expect(screen.queryByRole("button", { name: "恢复自动宽度" })).toBeNull();
    expect(screen.queryByRole("button", { name: "恢复自动高度" })).toBeNull();
  });

  it("对齐方式为单一六选一，点击写入块级书写方向/对齐且不写选区覆盖", async () => {
    const { track, onSetTextStyle, onSetTextRangeStyle } = renderTextClip(
      textClipFixture(),
      { textSelection: { trackId: "t-text", clipId: "tc1", start: 0, end: 1, draftText: "标题" } },
    );
    await openTypography();

    const group = within(screen.getByRole("group", { name: "对齐方式" }));
    for (const name of ["左对齐", "居中", "右对齐", "竖排顶部", "竖排居中", "竖排底部"]) {
      expect(group.getByRole("button", { name }), name).toBeTruthy();
    }
    // 恰有一个选中：水平居中默认选中，竖排三项在水平模式下均未选中。
    expect(group.getByRole("button", { name: "居中" })).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    expect(group.getByRole("button", { name: "竖排居中" })).toHaveAttribute(
      "data-variant",
      "ghost",
    );
    expect(group.getByRole("button", { name: "竖排顶部" })).toBeEnabled();
    expect(screen.queryByRole("group", { name: "垂直对齐" })).toBeNull();

    fireEvent.click(group.getByRole("button", { name: "右对齐" }));
    fireEvent.click(group.getByRole("button", { name: "竖排顶部" }));
    expect(onSetTextStyle).toHaveBeenCalledTimes(2);
    expect(onSetTextStyle).toHaveBeenNthCalledWith(
      1,
      track.id,
      "tc1",
      expect.objectContaining({
        writingMode: "horizontal",
        textAlign: "right",
        verticalAlign: "middle",
      }),
    );
    expect(onSetTextStyle).toHaveBeenNthCalledWith(
      2,
      track.id,
      "tc1",
      expect.objectContaining({
        writingMode: "vertical",
        verticalAlign: "top",
        textAlign: "center",
      }),
    );
    expect(onSetTextRangeStyle).not.toHaveBeenCalled();
  });

  it("竖排样式的片段只有对应竖排项选中，水平项全部未选中", async () => {
    renderTextClip(
      textClipFixture({
        style: {
          ...textClipFixture().style,
          writingMode: "vertical",
          textAlign: "center",
          verticalAlign: "bottom",
        },
      }),
    );
    await openTypography();
    const group = within(screen.getByRole("group", { name: "对齐方式" }));
    expect(group.getByRole("button", { name: "竖排底部" })).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    expect(group.getByRole("button", { name: "居中" })).toHaveAttribute(
      "data-variant",
      "ghost",
    );
  });
});

describe("TimelineInspector 文本检查器易用性", () => {
  function renderText(
    overrides: Partial<TimelineInspectorProps> = {},
    clipOverrides: Partial<TimelineTextClip> = {},
  ) {
    const clip = textClipFixture(clipOverrides);
    const track = textTrack([clip]);
    const view = renderInspector({
      data: timelineData([], [track]),
      selection: [{ trackId: track.id, clipId: clip.id }],
      ...overrides,
    });
    return { ...view, clip, track };
  }

  async function openGroup(name: RegExp | string): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(screen.getByText("字体")).toBeTruthy());
  }

  it("作用域提示按当前片段选区切换", () => {
    const { rerenderInspector } = renderText();
    expect(screen.getByText("未选择文字 · 样式修改作用于整段；盒尺寸在预览中调整。")).toBeTruthy();

    rerenderInspector({
      textSelection: {
        trackId: "t-text",
        clipId: "tc1",
        start: 0,
        end: 1,
        draftText: "标",
      },
    });
    expect(screen.getByText(/正在编辑选区/)).toBeTruthy();

    rerenderInspector({
      textSelection: {
        trackId: "t-text",
        clipId: "tc-other",
        start: 0,
        end: 1,
        draftText: "标",
      },
    });
    expect(screen.getByText("未选择文字 · 样式修改作用于整段；盒尺寸在预览中调整。")).toBeTruthy();
  });

  it("内容组不再包含文本框子块，第四组为外观且含背景/描边/阴影开关", async () => {
    renderText();
    expect(screen.queryByText("文本框")).toBeNull();
    expect(screen.queryByRole("spinbutton", { name: "文本宽度" })).toBeNull();
    expect(screen.queryByRole("spinbutton", { name: "文本高度" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "外观" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "背景" })).toBeTruthy());
    expect(screen.getByRole("switch", { name: "描边" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "阴影" })).toBeTruthy();
  });

  it("对齐组保留六个按钮并显示水平/竖排行标签", async () => {
    renderText();
    fireEvent.click(screen.getByRole("button", { name: /^排版/ }));
    await waitFor(() => expect(screen.getByText("字体")).toBeTruthy());

    const group = screen.getByRole("group", { name: "对齐方式" });
    expect(within(group).getByText("水平")).toBeTruthy();
    expect(within(group).getByText("竖排")).toBeTruthy();
    expect(within(group).getAllByRole("button")).toHaveLength(6);
  });

  it("字重选项显示数值与本地化名称", async () => {
    renderText();
    await openGroup(/^排版/);

    const trigger = screen.getByRole("combobox", { name: "字重" });
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(trigger);
    expect(screen.getByRole("option", { name: "400 · 常规" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "700 · 粗体" })).toBeTruthy();
  });

  it("字体不支持斜体时保持禁用语义并提供原因", async () => {
    const onSetTextStyle = vi.fn();
    renderText(
      { onSetTextStyle },
      {
        style: {
          ...createTimelineTextStyle(1080),
          fontFamily: "noto-sans-sc",
        },
      },
    );
    await openGroup(/^排版/);

    const italic = screen.getByRole("button", { name: "斜体" });
    expect(italic).toHaveAttribute("aria-disabled", "true");
    expect(italic).not.toBeDisabled();
    fireEvent.keyDown(window, { key: "Tab" });
    act(() => italic.focus());
    expect(italic).toHaveFocus();
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("当前字体不支持斜体"),
    );

    fireEvent.click(italic);
    expect(onSetTextStyle).not.toHaveBeenCalled();
  });

  it("装饰线「无」使用图标按钮且保留可访问名称", async () => {
    renderText();
    await openGroup(/^排版/);

    const none = screen.getByRole("button", { name: "无装饰" });
    expect(none.querySelector("svg")).toBeTruthy();
    expect(none.textContent).toBe("");
  });

  it("描边/阴影开关按渲染条件派生，关闭写 0 并保留颜色", async () => {
    const onSetTextStyle = vi.fn();
    renderText({ onSetTextStyle });
    fireEvent.click(screen.getByRole("button", { name: "外观" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "描边" })).toBeTruthy());

    expect(screen.getByRole("switch", { name: "描边" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.queryByRole("spinbutton", { name: "描边宽度" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "描边" }));
    expect(onSetTextStyle).toHaveBeenCalledTimes(1);
    expect(onSetTextStyle.mock.calls[0][2]).toMatchObject({
      strokeWidth: 1,
      strokeColor: "#000000",
    });

    cleanup();
    const enabledStroke = {
      ...createTimelineTextStyle(1080),
      strokeWidth: 2,
      strokeColor: "#ff0000",
    };
    const enabledShadow = vi.fn();
    renderText({ onSetTextStyle: enabledShadow }, { style: enabledStroke });
    fireEvent.click(screen.getByRole("button", { name: /^外观/ }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "描边" })).toBeTruthy());
    expect(screen.getByRole("switch", { name: "描边" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("spinbutton", { name: "描边宽度" })).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "描边" }));
    expect(enabledShadow.mock.calls[0][2]).toMatchObject({
      strokeWidth: 0,
      strokeColor: "#ff0000",
    });

    cleanup();
    const shadowOff = vi.fn();
    renderText({ onSetTextStyle: shadowOff });
    fireEvent.click(screen.getByRole("button", { name: "外观" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "阴影" })).toBeTruthy());
    expect(screen.getByRole("switch", { name: "阴影" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.queryByRole("spinbutton", { name: "模糊" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "阴影" }));
    expect(shadowOff.mock.calls[0][2]).toMatchObject({
      shadowBlur: 4,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
    });

    cleanup();
    const shadowOn = vi.fn();
    renderText(
      { onSetTextStyle: shadowOn },
      {
        style: {
          ...createTimelineTextStyle(1080),
          shadowBlur: 6,
          shadowOffsetX: 2,
          shadowOffsetY: -3,
          shadowColor: "#00ff00",
        },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: /^外观/ }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "阴影" })).toBeTruthy());
    expect(screen.getByRole("switch", { name: "阴影" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("spinbutton", { name: "模糊" })).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "阴影" }));
    expect(shadowOn.mock.calls[0][2]).toMatchObject({
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      shadowColor: "#00ff00",
    });
  });

  it("折叠分组头不因显式文本盒显示内容圆点，选区覆盖与非默认字段仍显示已修改圆点", () => {
    renderText();
    expect(screen.getByRole("button", { name: "内容" })).not.toHaveTextContent("已修改");
    cleanup();

    renderText({}, { boxWidth: 640, boxHeight: 320 });
    expect(screen.getByRole("button", { name: /^内容/ })).not.toHaveTextContent("已修改");
    cleanup();

    renderText({}, { ranges: [{ start: 0, end: 1, style: { color: "#ff0000" } }] });
    expect(screen.getByRole("button", { name: /^排版/ })).toHaveTextContent("已修改");
    expect(screen.getByRole("button", { name: "间距" })).not.toHaveTextContent("已修改");
    cleanup();

    renderText(
      {},
      { style: { ...createTimelineTextStyle(1080), strokeWidth: 1 } },
    );
    expect(screen.getByRole("button", { name: /^外观/ })).toHaveTextContent("已修改");
  });
});

describe("TimelineInspector 分区折叠", () => {
  const sectionTitles = () =>
    [...document.querySelectorAll('[data-slot="accordion-trigger"]')]
      .map((node) => node.textContent?.trim());

  function renderTextSections(overrides: Partial<TimelineInspectorProps> = {}) {
    const clip = textClipFixture();
    const track = textTrack([clip]);
    return renderInspector({
      data: timelineData([], [track]),
      selection: [{ trackId: track.id, clipId: clip.id }],
      ...overrides,
    });
  }

  it("文本页四个分组按顺序渲染，默认仅内容展开", () => {
    renderTextSections();

    expect(sectionTitles()).toEqual(["内容", "排版", "间距", "外观"]);
    expect(screen.getByRole("button", { name: "内容" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "排版" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("textbox", { name: "内容" })).toBeTruthy();
    expect(screen.queryByRole("spinbutton", { name: "文本宽度" })).toBeNull();
    expect(screen.queryByText("字体")).toBeNull();
    expect(screen.queryByText("行高")).toBeNull();
    expect(screen.queryByText("描边")).toBeNull();
  });

  it("展开分组显示对应字段、收起后卸载，且不产生提交", async () => {
    const onSetTextContent = vi.fn();
    const onSetTextStyle = vi.fn();
    const onSetTextRangeStyle = vi.fn();
    renderTextSections({
      onSetTextContent,
      onSetTextStyle,
      onSetTextRangeStyle,
    });

    fireEvent.click(screen.getByRole("button", { name: "排版" }));
    await waitFor(() => expect(screen.getByText("字体")).toBeTruthy());
    expect(screen.getByRole("button", { name: "排版" })).toHaveAttribute("aria-expanded", "true");
    expect(onSetTextContent).not.toHaveBeenCalled();
    expect(onSetTextStyle).not.toHaveBeenCalled();
    expect(onSetTextRangeStyle).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "排版" }));
    await waitFor(() => expect(screen.queryByText("字体")).toBeNull());
    expect(screen.getByRole("button", { name: "排版" })).toHaveAttribute("aria-expanded", "false");
    expect(onSetTextContent).not.toHaveBeenCalled();
    expect(onSetTextStyle).not.toHaveBeenCalled();
    expect(onSetTextRangeStyle).not.toHaveBeenCalled();
  });

  it("重置样式与隐藏/只读提示始终可见", async () => {
    const clip = textClipFixture();
    const track = textTrack([clip]);
    track.hidden = true;
    renderInspector({
      data: timelineData([], [track]),
      selection: [{ trackId: track.id, clipId: clip.id }],
      visualEditing: "playing",
    });

    fireEvent.click(screen.getByRole("button", { name: "内容" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "内容" })).toBeNull());
    expect(screen.getByRole("button", { name: "重置样式" })).toBeTruthy();
    expect(screen.getByText("文本轨已隐藏；显示轨道后可继续编辑。")).toBeTruthy();
    expect(screen.getByText("播放中片段属性只读，暂停后可编辑。")).toBeTruthy();
  });

  it("展开状态按页签记忆，切换片段/页签保持，重挂载恢复默认", async () => {
    const clip = textClipFixture();
    const track = textTrack([clip, textClipFixture({ id: "tc2", start: 2, text: "第二" })]);
    const { rerenderInspector, unmount } = renderInspector({
      data: timelineData([], [track]),
      selection: [{ trackId: track.id, clipId: clip.id }],
    });

    fireEvent.click(screen.getByRole("button", { name: "排版" }));
    await waitFor(() => expect(screen.getByText("字体")).toBeTruthy());

    openTab("变换");
    expect(screen.queryByRole("button", { name: "排版" })).toBeNull();
    openTab("文本");
    await waitFor(() => expect(screen.getByRole("button", { name: "排版" }))
      .toHaveAttribute("aria-expanded", "true"));

    rerenderInspector({ selection: [{ trackId: track.id, clipId: "tc2" }] });
    await waitFor(() => expect(screen.getByRole("button", { name: "排版" }))
      .toHaveAttribute("aria-expanded", "true"));
    expect(screen.getByText("字体")).toBeTruthy();

    unmount();
    renderInspector({
      data: timelineData([], [track]),
      selection: [{ trackId: track.id, clipId: clip.id }],
    });
    expect(screen.getByRole("button", { name: "排版" })).toHaveAttribute("aria-expanded", "false");
  });

  it("音频页按渲染分区数选择 Accordion 或静态分区", () => {
    const audio = audioSource();
    const aTrack = audioTrack([
      { id: "a1", sourceId: audio.id, in: 0, out: 2, start: 0, volume: 1 },
    ]);
    renderInspector({
      data: timelineData([audio], [aTrack]),
      selection: [{ trackId: aTrack.id, clipId: "a1" }],
    });
    expect(sectionTitles()).toEqual([]);
    expect(document.querySelector('[data-slot="accordion"]')).toBeNull();
    expect(screen.getByText("音量")).toBeTruthy();
    cleanup();

    const video = videoSource();
    const vTrack = videoTrack([
      { id: "v1", sourceId: video.id, start: 0, in: 0, out: 2, volume: 1 },
    ]);
    renderInspector({
      data: timelineData([video], [vTrack]),
      selection: [{ trackId: vTrack.id, clipId: "v1" }],
    });
    openTab("音频");
    expect(sectionTitles()).toEqual(["音量", "原声"]);
    expect(document.querySelector('[data-slot="accordion"]')).toBeTruthy();
    cleanup();

    const empty = createEmptyTimelineData();
    renderInspector({
      data: empty,
      selection: [],
    });
    expect(sectionTitles()).toEqual([]);
    expect(document.querySelector('[data-slot="accordion"]')).toBeNull();
    expect(screen.getByText("暂无选中项")).toBeTruthy();
  });
});
