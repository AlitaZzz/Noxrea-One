// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PreviewEditOverlay } from "@/features/canvas/timeline/editor/preview-edit/PreviewEditOverlay";
import {
  createPreviewOverlayStore,
  EMPTY_PREVIEW_OVERLAY,
  type PreviewOverlayState,
} from "@/features/canvas/timeline/editor/preview-edit/store";

afterEach(cleanup);

function overlayState(overrides: Partial<PreviewOverlayState> = {}): PreviewOverlayState {
  return {
    documentWidth: 1920,
    documentHeight: 1080,
    spaceScale: 0.5,
    outlines: [{
      trackId: "t",
      clipId: "c",
      quad: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
    }],
    handles: [
      { kind: "corner-nw", point: { x: 0, y: 0 } },
      { kind: "corner-ne", point: { x: 100, y: 0 } },
      { kind: "rotate", point: { x: 50, y: -48 } },
    ],
    textHandleAxis: null,
    guides: [{ axis: "x", position: 960 }],
    ...overrides,
  };
}

describe("预览编辑覆盖层", () => {
  it("store 初始为空，订阅在每次 set 后通知并可退订", () => {
    const store = createPreviewOverlayStore();
    expect(store.get()).toBe(EMPTY_PREVIEW_OVERLAY);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    const next = overlayState();
    store.set(next);
    expect(store.get()).toBe(next);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    store.set(overlayState({ spaceScale: 1 }));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("渲染选择轮廓、变换手柄与吸附参考线", () => {
    const store = createPreviewOverlayStore();
    store.set(overlayState());
    const { container } = render(<PreviewEditOverlay store={store} />);

    expect(screen.getByRole("group", { name: "预览编辑覆盖层" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "左上角缩放" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "右上角缩放" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "旋转" })).toBeTruthy();
    // 每条轮廓由黑色衬底与白色描边两层多边形组成
    expect(container.querySelectorAll("polygon")).toHaveLength(2);
    // 旋转手柄连接线 + 一条吸附参考线；参考线使用时间线强调色
    const lines = [...container.querySelectorAll("line")];
    expect(lines).toHaveLength(2);
    expect(lines.some((line) =>
      line.getAttribute("class")?.includes("stroke-[var(--timeline-accent)]"))).toBe(true);
    expect(container.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 1920 1080");
  });

  it("文本盒尺寸手柄使用宽度/高度文案并提供双击复位提示，图片/视频仍为缩放", () => {
    const store = createPreviewOverlayStore();
    store.set(overlayState({
      textHandleAxis: "width",
      handles: [
        { kind: "edge-left", point: { x: 0, y: 50 } },
        { kind: "edge-right", point: { x: 100, y: 50 } },
      ],
    }));
    const { container } = render(<PreviewEditOverlay store={store} />);
    const widthHandles = screen.getAllByRole("img", { name: "调整文本宽度" });
    expect(widthHandles).toHaveLength(2);
    expect(widthHandles[0]!.querySelector("title")?.textContent).toBe("双击恢复自动文本框");
    expect(screen.queryByRole("img", { name: "左边缩放" })).toBeNull();

    cleanup();
    store.set(overlayState({
      textHandleAxis: "height",
      handles: [
        { kind: "edge-top", point: { x: 50, y: 0 } },
        { kind: "edge-bottom", point: { x: 50, y: 100 } },
      ],
    }));
    render(<PreviewEditOverlay store={store} />);
    expect(screen.getAllByRole("img", { name: "调整文本框高度" })).toHaveLength(2);
    expect(screen.queryByRole("img", { name: "底边缩放" })).toBeNull();

    cleanup();
    store.set(overlayState({
      handles: [{ kind: "edge-left", point: { x: 0, y: 50 } }],
    }));
    render(<PreviewEditOverlay store={store} />);
    expect(screen.getByRole("img", { name: "左边缩放" })).toBeTruthy();
    expect(container.querySelectorAll("title")).toHaveLength(0);
  });

  it("文档尺寸未就绪时渲染隐藏占位，不输出手柄与参考线", () => {
    const store = createPreviewOverlayStore();
    store.set(overlayState({ documentWidth: 0, documentHeight: 0 }));
    const { container } = render(<PreviewEditOverlay store={store} />);

    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll("polygon")).toHaveLength(0);
    expect(container.querySelectorAll("line")).toHaveLength(0);
  });
});
