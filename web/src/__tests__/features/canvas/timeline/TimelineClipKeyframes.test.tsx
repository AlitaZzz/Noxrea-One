// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  firePointerDown,
  fireWindowPointerMove,
  fireWindowPointerUp,
  stubElementRect,
} from "@/__tests__/test-utils/pointer-events";
import { TimelineClipKeyframes } from "@/features/canvas/timeline/editor/TimelineClipKeyframes";
import type {
  TimelineClipAnimations,
  TimelineFrameRate,
} from "@/features/canvas/timeline/model";

afterEach(cleanup);

const FPS: TimelineFrameRate = { numerator: 30, denominator: 1 };

function setup(overrides: {
  animations?: TimelineClipAnimations;
  durationTicks?: number;
  disabled?: boolean;
} = {}) {
  const props = {
    animations: {
      opacity: [
        { id: "kf-opacity-0", time: 0, value: 0.2 },
        { id: "kf-opacity-1", time: 120_000, value: 1 },
      ],
      volume: [{ id: "kf-volume-0", time: 0, value: 0 }],
    } satisfies TimelineClipAnimations,
    durationTicks: 600_000,
    pxPerSecond: 100,
    fps: FPS,
    disabled: false,
    onSelect: vi.fn(),
    onSeek: vi.fn(),
    onMove: vi.fn(),
    onRemoveAt: vi.fn(),
    ...overrides,
  };
  const view = render(<TimelineClipKeyframes {...props} />);
  const strip = view.container.firstElementChild;
  if (!(strip instanceof HTMLElement)) throw new Error("关键帧条带未渲染");
  stubElementRect(strip, { left: 0, top: 0, width: 1000, height: 64 });
  return { ...view, props, strip, markers: screen.getAllByRole("button") };
}

describe("TimelineClipKeyframes 聚合标记（规则 4）", () => {
  it("按全部通道去重渲染标记，位置使用片段时间基", () => {
    const { markers } = setup();
    expect(markers).toHaveLength(2);
    expect(markers[0]!.style.left).toBe("0px");
    expect(markers[1]!.style.left).toBe("100px");
    expect(markers[0]!.getAttribute("aria-label")).toContain("关键帧");
  });

  it("标记位于片段垂直中线，条带覆盖片段全高（规则 4.1）", () => {
    const { strip, markers } = setup();
    expect(strip.className).toContain("inset-0");
    for (const marker of markers) {
      expect(marker.className).toContain("top-1/2");
      expect(marker.className).toContain("-translate-y-1/2");
    }
  });

  it("按下后未超过阈值即视为单击：选中片段并 seek 到该 tick", () => {
    const { props, markers } = setup();
    firePointerDown(markers[1]!, { clientX: 100 });
    fireWindowPointerUp(100);
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    expect(props.onSeek).toHaveBeenCalledWith(120_000);
    expect(props.onMove).not.toHaveBeenCalled();
  });

  it("点击标记后显示选中颜色，焦点离开标记仍保持选中态", () => {
    const { markers } = setup();
    firePointerDown(markers[1]!, { clientX: 100 });
    fireWindowPointerUp(100);
    expect(markers[1]!.getAttribute("data-keyframe-selected")).toBe("true");
    expect(markers[1]!.querySelector("span")!.className).toContain("bg-[var(--timeline-accent)]");
    // 焦点移到检查器等其它控件后，选中色不应退回未选中的白色。
    fireEvent.blur(markers[1]!);
    expect(markers[1]!.getAttribute("data-keyframe-selected")).toBe("true");
    expect(markers[1]!.querySelector("span")!.className).toContain("bg-[var(--timeline-accent)]");
  });

  it("选中态跟随最近点击的标记，同一时刻只有一个标记着色", () => {
    const { markers } = setup();
    firePointerDown(markers[0]!, { clientX: 0 });
    fireWindowPointerUp(0);
    firePointerDown(markers[1]!, { clientX: 100 });
    fireWindowPointerUp(100);
    expect(markers[0]!.getAttribute("data-keyframe-selected")).toBeNull();
    expect(markers[1]!.getAttribute("data-keyframe-selected")).toBe("true");
  });

  it("水平拖动把该 tick 的全部通道关键帧移到目标 tick 并钳制时长", () => {
    const { props, markers } = setup();
    firePointerDown(markers[0]!, { clientX: 0 });
    fireWindowPointerMove(150);
    fireWindowPointerUp(150);
    expect(props.onMove).toHaveBeenCalledWith(0, 180_000);
    expect(props.onSeek).not.toHaveBeenCalled();

    firePointerDown(markers[0]!, { clientX: 0 });
    fireWindowPointerMove(1000);
    fireWindowPointerUp(1000);
    // 目标超出片段时长：钳制到出点 tick。
    expect(props.onMove).toHaveBeenLastCalledWith(0, 600_000);
  });

  it("标记获得焦点时 Delete 只删除该 tick 的关键帧，不冒泡到全局快捷键", () => {
    const { props, markers } = setup();
    const windowKeyDown = vi.fn();
    window.addEventListener("keydown", windowKeyDown);
    fireEvent.focus(markers[0]!);
    fireEvent.keyDown(markers[0]!, { key: "Delete" });
    expect(props.onRemoveAt).toHaveBeenCalledWith(0);
    expect(windowKeyDown).not.toHaveBeenCalled();
    window.removeEventListener("keydown", windowKeyDown);
  });

  it("右键菜单只提供删除关键帧，选择后回调并关闭", async () => {
    const { props, markers } = setup();
    fireEvent.contextMenu(markers[0]!, { clientX: 80, clientY: 120 });
    const removeItem = await screen.findByRole("menuitem", { name: "删除关键帧" });
    expect(screen.queryByRole("menuitem", { name: "缓动" })).toBeNull();
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(removeItem);
    expect(props.onRemoveAt).toHaveBeenCalledWith(0);
    await waitFor(() =>
      expect(screen.queryByRole("menuitem", { name: "删除关键帧" })).toBeNull());
  });

  it("禁用时标记可见但不可交互", () => {
    const { props, markers } = setup({ disabled: true });
    expect(markers[0]).toBeDisabled();
    firePointerDown(markers[0]!, { clientX: 0 });
    fireWindowPointerUp(0);
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(props.onSeek).not.toHaveBeenCalled();
  });
});
