// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { writeGenSettings, markDirtyImmediate } = vi.hoisted(() => ({
  writeGenSettings: vi.fn(),
  markDirtyImmediate: vi.fn(),
}));

vi.mock("@/features/canvas/shared/gen-settings", () => ({ writeGenSettings }));
vi.mock("@/features/canvas/stores/canvas-store", () => ({ markDirtyImmediate }));

import { useGenPromptSave } from "@/features/canvas/panels/use-gen-prompt-save";

describe("useGenPromptSave", () => {
  beforeEach(() => {
    writeGenSettings.mockReset();
    markDirtyImmediate.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("连续输入按 debounced 写回，不直接触发 immediate", () => {
    const { result } = renderHook(() => useGenPromptSave("node-1", true));
    act(() => result.current.setPrompt("hello"));
    expect(writeGenSettings).toHaveBeenCalledWith(
      "node-1",
      { prompt: "hello" },
      { saveIntent: "debounced" },
    );
    expect(markDirtyImmediate).not.toHaveBeenCalled();
  });

  it("编辑后 flush 只触发一次 immediate；未编辑 flush 不触发", () => {
    const { result } = renderHook(() => useGenPromptSave("node-1", true));
    act(() => result.current.flushPromptSave());
    expect(markDirtyImmediate).not.toHaveBeenCalled();

    act(() => result.current.setPrompt("hello"));
    act(() => result.current.flushPromptSave());
    expect(markDirtyImmediate).toHaveBeenCalledTimes(1);

    act(() => result.current.flushPromptSave());
    expect(markDirtyImmediate).toHaveBeenCalledTimes(1);
  });

  it("面板隐藏（active=false）时自动 flush 未保存输入", () => {
    const { result, rerender } = renderHook(
      ({ active }: { active: boolean }) => useGenPromptSave("node-1", active),
      { initialProps: { active: true } },
    );
    act(() => result.current.setPrompt("hello"));
    rerender({ active: false });
    expect(markDirtyImmediate).toHaveBeenCalledTimes(1);
  });

  it("程序化同步变更（source=sync）立即保存，并清除未 flush 的编辑标记", () => {
    const { result } = renderHook(() => useGenPromptSave("node-1", true));
    act(() => result.current.setPrompt("typing"));
    act(() => result.current.setPrompt("图片已移除", "sync"));
    expect(writeGenSettings).toHaveBeenLastCalledWith(
      "node-1",
      { prompt: "图片已移除" },
      { saveIntent: "immediate" },
    );
    act(() => result.current.flushPromptSave());
    expect(markDirtyImmediate).not.toHaveBeenCalled();
  });
});
