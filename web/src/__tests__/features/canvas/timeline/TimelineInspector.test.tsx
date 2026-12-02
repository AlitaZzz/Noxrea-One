// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import {
  TimelineInspector,
  type TimelineInspectorProps,
} from "@/features/canvas/timeline/editor/TimelineInspector";
import {
  createEmptyTimelineData,
  type TimelineAudioClip,
  type TimelineAudioSource,
  type TimelineAudioTrack,
  type TimelineImageSource,
  type TimelineNodeData,
  type TimelineVideoSource,
  type TimelineVideoTrack,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";

afterEach(cleanup);

const keyOf = (index: number) => `1/aa/${index.toString(16).padStart(64, "0")}`;

function videoSource(overrides: Partial<TimelineVideoSource> = {}): TimelineVideoSource {
  return {
    id: "s-video",
    src: keyOf(1),
    label: "视频素材",
    kind: "video",
    duration: 10,
    hasAudio: true,
    channels: 2,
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

function videoTrack(clips: TimelineVisualClip[], id = "t-video"): TimelineVideoTrack {
  return { id, kind: "video", role: "primary", hidden: false, volume: 1, muted: false, clips };
}

function audioTrack(clips: TimelineAudioClip[], id = "t-audio"): TimelineAudioTrack {
  return { id, kind: "audio", volume: 1, muted: false, clips };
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
    selectedTrackId: data.tracks[0].id,
    collapsed: false,
    onCollapsedChange: vi.fn(),
    onSetTrackName: vi.fn(),
    onSetTrackVolume: vi.fn(),
    onSetTrackMuted: vi.fn(),
    onMoveTrack: vi.fn(),
    onSetClipVolume: vi.fn(),
    onSetClipMuted: vi.fn(),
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

describe("TimelineInspector 布局与可访问性", () => {
  it("展开时轨道名输入框有可访问名称，且不再包含分割/删除入口", () => {
    const data = createEmptyTimelineData();
    renderInspector({ data, selectedTrackId: data.tracks[0].id });

    const input = screen.getByRole("textbox", { name: "轨道名称" });
    expect((input as HTMLInputElement).value).toBe(data.tracks[0].name ?? "");
    expect(screen.queryByRole("button", { name: "分割" })).toBeNull();
    expect(screen.queryByRole("button", { name: "删除片段" })).toBeNull();
  });

  it("折叠时卸载内容并保留展开触发按钮", () => {
    const onCollapsedChange = vi.fn();
    renderInspector({ collapsed: true, onCollapsedChange });

    expect(screen.queryByRole("textbox", { name: "轨道名称" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开属性" }));
    expect(onCollapsedChange).toHaveBeenCalledWith(false);
  });

  it("折叠时焦点回到折叠触发按钮", () => {
    const { rerenderInspector } = renderInspector();

    screen.getByRole("textbox", { name: "轨道名称" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "收起属性" }));
    rerenderInspector({ collapsed: true });

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "展开属性" }));
  });
});

describe("TimelineInspector 音量控件（共享 Slider）", () => {
  it("片段与轨道音量分别使用 shadcn Slider，并保留 0–1 文档值", () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.6 },
    ]);
    const { rerenderInspector } = renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
      selectedTrackId: track.id,
    });

    expect(screen.getByRole("slider", { name: "片段音量" })).toHaveAttribute("aria-valuenow", "60");
    expect(document.querySelectorAll('[data-slot="slider"]')).toHaveLength(1);

    rerenderInspector({ selection: [], selectedTrackId: track.id });
    expect(screen.getByRole("slider", { name: "轨道音量" })).toHaveAttribute("aria-valuenow", "100");
    expect(document.querySelectorAll('[data-slot="slider"]')).toHaveLength(1);
  });

  it("拖动中不提交历史，交互结束时按 0–1 提交一次", () => {
    const source = videoSource();
    const track = videoTrack([
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.6 },
    ]);
    const onSetClipVolume = vi.fn();
    renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "c1" }],
      selectedTrackId: track.id,
      onSetClipVolume,
    });

    const slider = screen.getByRole("slider", { name: "片段音量" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onSetClipVolume).toHaveBeenCalledTimes(1);
    expect(onSetClipVolume).toHaveBeenCalledWith(track.id, "c1", 0.61);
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
      selectedTrackId: track.id,
    });

    const slider = screen.getByRole("slider", { name: "片段音量" });
    fireEvent.pointerDown(slider);
    fireEvent.pointerUp(slider);

    rerenderInspector({
      data: timelineData([source], [videoTrack([
        { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.9 },
      ], track.id)]),
    });
    expect(screen.getByRole("slider", { name: "片段音量" })).toHaveAttribute("aria-valuenow", "90");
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
      selectedTrackId: track.id,
      onSetClipVolume,
    });

    const slider = screen.getByRole("slider", { name: "片段音量" });
    fireEvent.pointerDown(slider);
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "61");
    expect(onSetClipVolume).toHaveBeenCalledTimes(1);

    fireEvent.pointerCancel(slider);
    expect(slider).toHaveAttribute("aria-valuenow", "60");

    rerenderInspector({
      data: timelineData([source], [videoTrack([
        { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 0.9 },
      ], track.id)]),
    });
    expect(slider).toHaveAttribute("aria-valuenow", "90");
    expect(onSetClipVolume).toHaveBeenCalledTimes(1);
  });

  it("图片片段不渲染音量 Slider，也不提交音量变更", () => {
    const source = imageSource();
    const track = videoTrack([
      { id: "i1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 1 },
    ]);
    const onSetClipVolume = vi.fn();
    renderInspector({
      data: timelineData([source], [track]),
      selection: [{ trackId: track.id, clipId: "i1" }],
      selectedTrackId: track.id,
      onSetClipVolume,
    });

    expect(screen.queryByRole("slider", { name: "片段音量" })).toBeNull();
    expect(onSetClipVolume).not.toHaveBeenCalled();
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
      selectedTrackId: track.id,
    });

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
      selectedTrackId: track.id,
    });

    const label = screen.getByText("视频素材");
    expect(label.hasAttribute("title")).toBe(false);

    fireEvent.pointerMove(label, { pointerType: "mouse" });
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("视频素材"));
  });

  it("换位后可视片段起点随数组顺序重排，不保留旧位置", () => {
    const source = videoSource();
    const clips: TimelineVisualClip[] = [
      { id: "c1", sourceId: source.id, start: 0, in: 0, out: 2, volume: 1 },
      { id: "c2", sourceId: source.id, start: 2, in: 1, out: 4, volume: 0.8 },
    ];
    const trackId = "t-video";
    const { rerenderInspector } = renderInspector({
      data: timelineData([source], [videoTrack(clips, trackId)]),
      selection: [{ trackId, clipId: "c2" }],
      selectedTrackId: trackId,
    });
    expect(screen.getByText("开始").parentElement).toHaveTextContent("00:02:00");

    // v3 起点的权威值是持久化 start：交换数组顺序不改变各片段时间
    rerenderInspector({
      data: timelineData([source], [videoTrack([
        { ...clips[1], start: 0 },
        { ...clips[0], start: 2 },
      ], trackId)]),
      selection: [{ trackId, clipId: "c2" }],
      selectedTrackId: trackId,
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
      selectedTrackId: track.id,
    });

    expect(screen.getByText("开始").parentElement).toHaveTextContent("00:04:15");
    expect(screen.getByText("时长").parentElement).toHaveTextContent("00:03:00");
  });

  it("图片片段不显示音量、静音与源内入点/出点", () => {
    const source = imageSource();
    const track = videoTrack([
      { id: "i1", sourceId: source.id, start: 0, in: 0, out: 5, volume: 1 },
    ]);
    const data = timelineData([source], [track]);
    renderInspector({
      data,
      selection: [{ trackId: track.id, clipId: "i1" }],
      selectedTrackId: track.id,
    });

    expect(screen.getByText("开始").parentElement).toHaveTextContent("00:00:00");
    expect(screen.getByText("时长").parentElement).toHaveTextContent("00:05:00");
    expect(screen.queryByText("音量")).toBeNull();
    expect(screen.queryByRole("button", { name: "静音" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "片段音量" })).toBeNull();
    expect(screen.queryByText("入点")).toBeNull();
    expect(screen.queryByText("出点")).toBeNull();
  });
});
