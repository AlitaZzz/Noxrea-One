// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  autoTimelineHeight,
  TIMELINE_SCROLLBAR_FALLBACK_HEIGHT,
} from "@/features/canvas/timeline/editor/geometry";
import { useTimelineLayout } from "@/features/canvas/timeline/editor/use-timeline-layout";

afterEach(cleanup);

describe("useTimelineLayout", () => {
  it("自动高度只按实际轨道数推导，不再预留常驻新增泳道", () => {
    const { result } = renderHook(() => useTimelineLayout(2));

    expect(result.current.height).toBe(
      autoTimelineHeight(2, TIMELINE_SCROLLBAR_FALLBACK_HEIGHT),
    );
  });

  it("提交高度进入 manual，重置回到 auto；重新挂载恢复默认", () => {
    const first = renderHook(() => useTimelineLayout(2));

    act(() => first.result.current.commitHeightResize(340));
    expect(first.result.current.height).toBe(340);

    act(() => first.result.current.resetHeightResize());
    expect(first.result.current.height).toBe(
      autoTimelineHeight(2, TIMELINE_SCROLLBAR_FALLBACK_HEIGHT),
    );

    first.unmount();

    const second = renderHook(() => useTimelineLayout(2));
    expect(second.result.current.height).toBe(
      autoTimelineHeight(2, TIMELINE_SCROLLBAR_FALLBACK_HEIGHT),
    );
  });
});
