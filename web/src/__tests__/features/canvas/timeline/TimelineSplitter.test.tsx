// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { firePointerDown, fireWindowPointerMove, fireWindowPointerUp } from "@/__tests__/test-utils/pointer-events";
import { TimelineSplitter } from "@/features/canvas/timeline/editor/TimelineSplitter";

afterEach(cleanup);

function renderSplitter(
  overrides: Partial<ComponentProps<typeof TimelineSplitter>> = {},
) {
  return render(
    <TimelineSplitter
      orientation="vertical"
      value={280}
      min={240}
      max={360}
      label="Resize sources panel"
      onPreview={() => {}}
      onCommit={() => {}}
      onCancel={() => {}}
      {...overrides}
    />,
  );
}

describe("TimelineSplitter", () => {
  it("禁用占位不参与布局控件标记且不可被指针命中", () => {
    const { container } = renderSplitter({ disabled: true });
    const separator = container.querySelector<HTMLElement>('[role="separator"]');
    expect(separator).not.toBeNull();
    expect(separator).not.toHaveAttribute("data-timeline-splitter");
    expect(separator).toHaveAttribute("aria-disabled", "true");
    expect(separator).toHaveAttribute("tabindex", "-1");
    expect(separator).toHaveClass("pointer-events-none");
    expect(separator).not.toHaveAttribute("aria-valuenow");
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it("启用态暴露布局控件标记、ARIA 值与键盘步进", () => {
    const onCommit = vi.fn();
    const { container } = renderSplitter({ onCommit });
    const separator = container.querySelector<HTMLElement>('[role="separator"]');
    expect(separator).not.toBeNull();
    expect(separator).toHaveAttribute("data-timeline-splitter", "true");
    expect(separator).toHaveAttribute("aria-orientation", "vertical");
    expect(separator).toHaveAttribute("aria-valuemin", "240");
    expect(separator).toHaveAttribute("aria-valuemax", "360");
    expect(separator).toHaveAttribute("aria-valuenow", "280");
    expect(separator).toHaveAttribute("tabindex", "0");
    expect(separator).not.toHaveClass("pointer-events-none");

    fireEvent.keyDown(separator!, { key: "ArrowRight" });
    expect(onCommit).toHaveBeenLastCalledWith(296);
    fireEvent.keyDown(separator!, { key: "ArrowLeft" });
    expect(onCommit).toHaveBeenLastCalledWith(264);
    fireEvent.keyDown(separator!, { key: "Home" });
    expect(onCommit).toHaveBeenLastCalledWith(240);
    fireEvent.keyDown(separator!, { key: "End" });
    expect(onCommit).toHaveBeenLastCalledWith(360);
  });

  it("聚焦时拦截时间线全局快捷键且不提交", () => {
    const onCommit = vi.fn();
    const { container } = renderSplitter({ onCommit });
    const separator = container.querySelector<HTMLElement>('[role="separator"]');
    expect(separator).not.toBeNull();
    for (const key of [" ", "Delete", "Backspace", "s", "S"]) {
      const event = createEvent.keyDown(separator!, { key });
      fireEvent(separator!, event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("拖拽中使用已提交渲染的边界与回调，不受渲染期下一个回调污染", () => {
    const initialCommit = vi.fn();
    const nextCommit = vi.fn();
    const { container, rerender } = renderSplitter({ onCommit: initialCommit });
    const separator = container.querySelector<HTMLElement>('[role="separator"]');
    if (!separator) throw new Error("分隔条未渲染");

    firePointerDown(separator, { clientX: 0 });
    rerender(
      <TimelineSplitter
        orientation="vertical"
        value={280}
        min={240}
        max={360}
        label="Resize sources panel"
        onPreview={() => {}}
        onCommit={nextCommit}
        onCancel={() => {}}
      />,
    );
    fireWindowPointerMove(100);
    fireWindowPointerUp(100);

    expect(initialCommit).not.toHaveBeenCalled();
    expect(nextCommit).toHaveBeenCalledExactlyOnceWith(360);
  });
});
