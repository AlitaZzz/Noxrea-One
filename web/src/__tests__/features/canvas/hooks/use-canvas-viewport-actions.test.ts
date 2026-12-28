// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCanvasViewportActions } from "@/features/canvas/hooks/use-canvas-viewport-actions";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { getLiveViewport } from "@/features/canvas/stores/canvas-store";

describe("useCanvasViewportActions 停止即存", () => {
  beforeEach(() => {
    vi.spyOn(saveManager, "markDirty").mockImplementation(() => {});
    vi.spyOn(saveManager, "markDirtyImmediate").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("视口实际变化后 onMoveEnd 触发 immediate；无变化或重复结束不触发", () => {
    const { result } = renderHook(() =>
      useCanvasViewportActions({
        root: createRef<HTMLDivElement>(),
        setViewport: vi.fn(),
        fitView: vi.fn(),
      }),
    );

    // 与当前视口相同：不标脏、不触发 immediate
    result.current.handleViewportChange({ ...getLiveViewport() });
    result.current.handleViewportMoveEnd();
    expect(saveManager.markDirty).not.toHaveBeenCalled();
    expect(saveManager.markDirtyImmediate).not.toHaveBeenCalled();

    const next = { x: getLiveViewport().x + 20, y: getLiveViewport().y + 10, zoom: 1.2 };
    result.current.handleViewportChange(next);
    result.current.handleViewportChange(next);
    expect(saveManager.markDirty).toHaveBeenCalledTimes(1);
    expect(saveManager.markDirtyImmediate).not.toHaveBeenCalled();

    result.current.handleViewportMoveEnd();
    expect(saveManager.markDirtyImmediate).toHaveBeenCalledTimes(1);

    // 同一轮移动已经结束：再次回调不重复触发
    result.current.handleViewportMoveEnd();
    expect(saveManager.markDirtyImmediate).toHaveBeenCalledTimes(1);
  });
});
