// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { normalizeCanvasGenSettings } = vi.hoisted(() => ({
  normalizeCanvasGenSettings: vi.fn(),
}));

vi.mock("@/features/canvas/shared/gen-settings", () => ({ normalizeCanvasGenSettings }));

import { useGenSettingsNormalization } from "@/features/canvas/hooks/use-gen-settings-normalization";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { useModelCatalogStore } from "@/lib/model-catalog-store";
import type { PublicModelCatalogEntry } from "@/lib/types/models";

/**
 * 画布级归一化的触发条件回归：连线选中态与连通关系共用 edges 数组，
 * 选中变化不能触发全画布扫描（否则每次点边都 O(节点数 × 连线数)），
 * 只有连通关系真正变化才需要重新收敛 videoMode；
 * 模型目录引用变化（目录送达 / 刷新）触发含占位框的完整归一化。
 */

function edge(id: string, source: string, target: string, selected = false) {
  return { id, source, target, selected };
}

const CATALOG: PublicModelCatalogEntry[] = [{
  code: "video-model",
  name: "视频模型",
  capability: "video",
  description: "",
  options: [{
    id: "opt-video",
    name: "默认",
    description: "",
    tags: [],
    schema: { version: 1, fields: [] },
    videoModes: { supported: ["text_to_video"], default: "text_to_video", limits: {} },
    textCapabilities: null,
  }],
}];

afterEach(() => {
  cleanup();
  normalizeCanvasGenSettings.mockReset();
  useCanvasStore.setState({ edges: [] });
  useModelCatalogStore.setState({ models: [], initialized: false, initializeFailed: false });
});

describe("useGenSettingsNormalization", () => {
  it("挂载时目录与拓扑 effect 各触发一次，目录变化触发占位框归一化，选中态变化不触发", () => {
    useCanvasStore.setState({ edges: [edge("e1", "a", "b")] });

    renderHook(() => useGenSettingsNormalization());
    // 挂载时目录 effect（placeholder: true）与拓扑 effect（placeholder: false）各执行一次
    expect(normalizeCanvasGenSettings).toHaveBeenCalledWith({ placeholder: true });
    expect(normalizeCanvasGenSettings).toHaveBeenCalledWith({ placeholder: false });
    expect(normalizeCanvasGenSettings).toHaveBeenCalledTimes(2);
    normalizeCanvasGenSettings.mockClear();

    // 仅选中态变化：edges 数组换新，连通关系不变
    act(() => {
      useCanvasStore.setState({ edges: [edge("e1", "a", "b", true)] });
    });
    expect(normalizeCanvasGenSettings).not.toHaveBeenCalled();

    // 目录送达：models 引用变化，触发含占位框的完整归一化
    act(() => {
      useModelCatalogStore.setState({ models: CATALOG });
    });
    expect(normalizeCanvasGenSettings).toHaveBeenCalledTimes(1);
    expect(normalizeCanvasGenSettings).toHaveBeenCalledWith({ placeholder: true });

    // 连通关系变化：新增连线
    act(() => {
      useCanvasStore.setState({
        edges: [edge("e1", "a", "b", true), edge("e2", "b", "c")],
      });
    });
    expect(normalizeCanvasGenSettings).toHaveBeenCalledTimes(2);
    expect(normalizeCanvasGenSettings).toHaveBeenLastCalledWith({ placeholder: false });
  });
});
