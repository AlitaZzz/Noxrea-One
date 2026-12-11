// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  firePointerDown,
  fireWindowBlur,
  fireWindowPointerCancel,
  fireWindowPointerMove,
  fireWindowPointerUp,
  stubElementRect,
} from "@/__tests__/test-utils/pointer-events";
import { clipDbToLineTop } from "@/features/canvas/timeline/audio/volume";
import {
  TimelineClipVolumeCurve,
  TimelineClipVolumeLine,
  type TimelineClipVolumeLineProps,
} from "@/features/canvas/timeline/editor/TimelineClipVolumeLine";

afterEach(cleanup);

const AREA_HEIGHT = 48;

function renderLine(overrides: Partial<TimelineClipVolumeLineProps> = {}) {
  const props: TimelineClipVolumeLineProps = {
    trackId: "t-audio",
    clipId: "a1",
    volume: 0,
    label: "音频素材",
    areaHeight: AREA_HEIGHT,
    top: 20,
    onSelect: vi.fn(),
    onPreview: vi.fn(),
    onCommit: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  const view = render(<TimelineClipVolumeLine {...props} />);
  const area = view.container.firstElementChild;
  if (!(area instanceof HTMLElement)) throw new Error("音量线容器未渲染");
  stubElementRect(area, { left: 0, top: 0, width: 200, height: AREA_HEIGHT });
  const slider = screen.getByRole("slider", { name: "调整 音频素材 的片段音量" });
  return { ...view, props, slider, area };
}

function pointerDownAtLineTop(slider: HTMLElement, db: number, clientX = 0): void {
  firePointerDown(slider, {
    clientX,
    clientY: clipDbToLineTop(db, AREA_HEIGHT),
    pointerId: 1,
    button: 0,
    isPrimary: true,
  });
}

describe("TimelineClipVolumeLine 指针交互", () => {
  it("按下只选中片段；移动合并为预览，松手按最终位置提交一次", () => {
    const { props, slider } = renderLine();
    pointerDownAtLineTop(slider, 0);
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    expect(props.onPreview).not.toHaveBeenCalled();
    expect(props.onCommit).not.toHaveBeenCalled();

    // 移到 +20 dB 线位置
    fireWindowPointerMove(0, 1, clipDbToLineTop(20, AREA_HEIGHT));
    expect(props.onPreview).toHaveBeenLastCalledWith("t-audio", "a1", 20);
    const previewCount = vi.mocked(props.onPreview).mock.calls.length;

    fireWindowPointerUp(0, 1, clipDbToLineTop(20, AREA_HEIGHT));
    expect(props.onCommit).toHaveBeenCalledTimes(1);
    expect(props.onCommit).toHaveBeenCalledWith("t-audio", "a1", 20);
    // 松手位置与最后一次移动相同：不重复预览
    expect(vi.mocked(props.onPreview).mock.calls).toHaveLength(previewCount);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("松手位置与最后一次移动不同时，先用最终位置更新预览再提交", () => {
    const { props, slider } = renderLine({ volume: -6 });
    pointerDownAtLineTop(slider, -6);
    fireWindowPointerMove(0, 1, clipDbToLineTop(0, AREA_HEIGHT));
    fireWindowPointerUp(0, 1, clipDbToLineTop(20, AREA_HEIGHT));
    expect(props.onPreview).toHaveBeenLastCalledWith("t-audio", "a1", 20);
    expect(props.onCommit).toHaveBeenCalledWith("t-audio", "a1", 20);
  });

  it("dB 标签只在拖动期间显示，松手后即使命中区仍有焦点也隐藏", () => {
    const { slider } = renderLine({ volume: -6 });
    const label = screen.getByText("-6.0 dB");
    expect(label).toHaveClass("opacity-0");
    // 不能靠悬停保活，否则鼠标仍停在片段上时标签不会消失
    expect(label.className).not.toContain("group-hover/volume:opacity-100");

    pointerDownAtLineTop(slider, -6);
    expect(document.activeElement).toBe(slider);
    expect(screen.getByText("-6.0 dB")).toHaveClass("opacity-100");

    fireWindowPointerMove(0, 1, clipDbToLineTop(0, AREA_HEIGHT));
    expect(screen.getByText("0.0 dB")).toHaveClass("opacity-100");

    fireWindowPointerUp(0, 1, clipDbToLineTop(0, AREA_HEIGHT));
    // 命中区保留焦点（父级提交后由 aria-valuetext 提供键盘反馈）
    expect(document.activeElement).toBe(slider);
    expect(screen.getByText("-6.0 dB")).toHaveClass("opacity-0");
  });

  it("dB 标签跟随指针右上方，右缘翻到指针左侧，松手原地淡出不回中心", () => {
    const { slider } = renderLine({ volume: -6 });
    const label = screen.getByText("-6.0 dB");
    // 未拖动时隐藏并保持居中占位
    expect(label.style.left).toBe("50%");

    pointerDownAtLineTop(slider, -6, 48);
    const afterDown = Number.parseFloat(screen.getByText("-6.0 dB").style.left);
    // 位于指针右侧，鼠标图标不遮挡标签
    expect(afterDown).toBeGreaterThan(48);

    // dB 不变，纯横向移动也要跟随
    fireWindowPointerMove(132, 1, clipDbToLineTop(-6, AREA_HEIGHT));
    const afterHorizontalOnly = Number.parseFloat(screen.getByText("-6.0 dB").style.left);
    expect(afterHorizontalOnly).toBeGreaterThan(afterDown);

    // 模拟 40px 宽标签后改变 dB 触发重新测量
    Object.defineProperty(label, "offsetWidth", { configurable: true, value: 40 });
    fireWindowPointerMove(150, 1, clipDbToLineTop(0, AREA_HEIGHT));
    const afterWide = Number.parseFloat(screen.getByText("0.0 dB").style.left);
    expect(afterWide).toBeGreaterThan(150);

    // 右缘放不下时翻到指针左侧，且标签完整留在片段内
    fireWindowPointerMove(198, 1, clipDbToLineTop(0, AREA_HEIGHT));
    const afterFlip = Number.parseFloat(screen.getByText("0.0 dB").style.left);
    expect(afterFlip).toBeLessThan(198);
    expect(afterFlip + 40).toBeLessThanOrEqual(200);

    // 指针移出片段：夹到片段边界；左缘同理
    fireWindowPointerMove(500, 1, clipDbToLineTop(0, AREA_HEIGHT));
    expect(screen.getByText("0.0 dB").style.left).toBe("160px");
    fireWindowPointerMove(-40, 1, clipDbToLineTop(0, AREA_HEIGHT));
    expect(screen.getByText("0.0 dB").style.left).toBe("0px");

    // 松手后标签在最后一次指针位置淡出，不跳回中间闪一下
    fireWindowPointerUp(-40, 1, clipDbToLineTop(0, AREA_HEIGHT));
    expect(screen.getByText("-6.0 dB")).toHaveClass("opacity-0");
    expect(screen.getByText("-6.0 dB").style.left).toBe("0px");
  });

  it("Escape、pointercancel 与窗口失焦按取消收尾，不提交历史", () => {
    for (const finish of [
      () => fireEvent.keyDown(window, { key: "Escape" }),
      () => fireWindowPointerCancel(1),
      () => fireWindowBlur(),
    ]) {
      vi.clearAllMocks();
      const { props, slider } = renderLine();
      pointerDownAtLineTop(slider, 0);
      fireWindowPointerMove(0, 1, clipDbToLineTop(20, AREA_HEIGHT));
      finish();
      expect(props.onCancel).toHaveBeenCalledWith("t-audio", "a1");
      expect(props.onCommit).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("非主指针或右键不进入拖动会话", () => {
    const { props, slider } = renderLine();
    firePointerDown(slider, { clientY: 30, button: 0, isPrimary: false });
    firePointerDown(slider, { clientY: 30, button: 2, isPrimary: true });
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(props.onPreview).not.toHaveBeenCalled();
    expect(props.onCommit).not.toHaveBeenCalled();
  });

  it("禁用时不聚焦、不响应指针与键盘", () => {
    const { props, slider } = renderLine({ disabled: true });
    expect(slider).toHaveAttribute("aria-disabled", "true");
    expect(slider).toHaveAttribute("tabindex", "-1");
    firePointerDown(slider, { clientY: 30 });
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(props.onCommit).not.toHaveBeenCalled();
  });
});

describe("TimelineClipVolumeLine 键盘与可访问性", () => {
  it("方向键按 0.1 dB、Shift 按 1 dB 提交，Home/End 到边界", () => {
    const { props, slider } = renderLine({ volume: -6 });
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(props.onCommit).toHaveBeenLastCalledWith("t-audio", "a1", -5.9);
    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(props.onCommit).toHaveBeenLastCalledWith("t-audio", "a1", -6.1);
    fireEvent.keyDown(slider, { key: "ArrowUp", shiftKey: true });
    expect(props.onCommit).toHaveBeenLastCalledWith("t-audio", "a1", -5);
    fireEvent.keyDown(slider, { key: "Home" });
    expect(props.onCommit).toHaveBeenLastCalledWith("t-audio", "a1", -60);
    fireEvent.keyDown(slider, { key: "End" });
    expect(props.onCommit).toHaveBeenLastCalledWith("t-audio", "a1", 20);
  });

  it("键盘事件不冒泡到时间线全局快捷键", () => {
    const { slider } = renderLine();
    const windowKeyDown = vi.fn();
    window.addEventListener("keydown", windowKeyDown);
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(windowKeyDown).not.toHaveBeenCalled();
    window.removeEventListener("keydown", windowKeyDown);
  });

  it("暴露垂直 slider 语义与 dB 文本；挂载位置对齐名称条下方的波形区", () => {
    const { slider, area } = renderLine({ volume: -6.02 });
    expect(slider).toHaveAttribute("aria-orientation", "vertical");
    expect(slider).toHaveAttribute("aria-valuemin", "-60");
    expect(slider).toHaveAttribute("aria-valuemax", "20");
    expect(slider).toHaveAttribute("aria-valuenow", "-6.02");
    expect(slider).toHaveAttribute("aria-valuetext", "-6.0 dB");
    expect(area.style.top).toBe("20px");
    expect(area.style.height).toBe(`${AREA_HEIGHT}px`);
    expect(screen.getByText("-6.0 dB")).toBeTruthy();
  });
});

describe("TimelineClipVolumeCurve 只读音量曲线（规则 4.8）", () => {
  it("按片段音量自动化求值绘制整段折线，端点对应首末关键帧", () => {
    const view = render(
      <TimelineClipVolumeCurve
        keyframes={[
          { id: "kf-0", time: 0, value: 0 },
          { id: "kf-1", time: 120_000, value: -20 },
        ]}
        width={200}
        durationTicks={120_000}
        areaHeight={AREA_HEIGHT}
        top={20}
      />,
    );
    const strip = view.container.querySelector("[data-clip-volume-curve]");
    expect(strip).not.toBeNull();
    const polyline = strip!.querySelector("polyline");
    expect(polyline).not.toBeNull();
    const points = polyline!.getAttribute("points")!.trim().split(" ");
    // 采样步长 2px：200px 宽约 101 个点。
    expect(points.length).toBeGreaterThanOrEqual(100);
    const first = points[0]!.split(",").map(Number);
    const last = points.at(-1)!.split(",").map(Number);
    expect(first[0]).toBeCloseTo(0);
    expect(first[1]).toBeCloseTo(clipDbToLineTop(0, AREA_HEIGHT));
    expect(last[0]).toBeCloseTo(200);
    expect(last[1]).toBeCloseTo(clipDbToLineTop(-20, AREA_HEIGHT));
  });

  it("曲线层不拦截指针事件", () => {
    const view = render(
      <TimelineClipVolumeCurve
        keyframes={[{ id: "kf-0", time: 0, value: -6 }]}
        width={80}
        durationTicks={120_000}
        areaHeight={AREA_HEIGHT}
        top={20}
      />,
    );
    const strip = view.container.querySelector("[data-clip-volume-curve]");
    expect(strip).toHaveClass("pointer-events-none");
    expect(strip).toHaveAttribute("aria-hidden", "true");
  });
});
