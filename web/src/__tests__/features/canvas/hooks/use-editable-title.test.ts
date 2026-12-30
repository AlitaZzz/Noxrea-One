// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateNodeVisual } = vi.hoisted(() => ({ updateNodeVisual: vi.fn() }));

vi.mock("@/features/canvas/stores/canvas-store", () => ({
  useCanvasStore: { getState: () => ({ updateNodeVisual }) },
}));

import { useEditableTitle } from "@/features/canvas/hooks/use-editable-title";

beforeEach(() => updateNodeVisual.mockClear());
afterEach(cleanup);

describe("useEditableTitle 标题规范化", () => {
  it("保存前按领域约束规范化，再写入节点数据", () => {
    const { result } = renderHook(() =>
      useEditableTitle("node-1", "旧标题", (value) => value.slice(0, 5)),
    );

    act(() => result.current.startEdit());
    act(() => result.current.setDraft("这是一个很长的标题"));
    act(() => result.current.handleSave());

    expect(updateNodeVisual).toHaveBeenCalledWith("node-1", {
      data: { label: "这是一个很" },
      history: { kind: "step" },
      saveIntent: "immediate",
    });
  });

  it("规范化结果与当前标题一致时不产生历史步骤", () => {
    const { result } = renderHook(() =>
      useEditableTitle("node-1", "旧标题", () => "旧标题"),
    );

    act(() => result.current.startEdit());
    act(() => result.current.setDraft("新标题"));
    act(() => result.current.handleSave());

    expect(updateNodeVisual).not.toHaveBeenCalled();
  });
});
