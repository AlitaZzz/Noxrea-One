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
  it("自动高度只按实际轨道推导，不再预留常驻新增泳道", () => {
    const { result } = renderHook(() => useTimelineLayout(["video", "audio"]));

    expect(result.current.height).toBe(
      autoTimelineHeight(["video", "audio"], TIMELINE_SCROLLBAR_FALLBACK_HEIGHT),
    );
  });

  it("文本轨使用较矮的行盒，自动高度按轨道类型累加", () => {
    const withText = renderHook(() =>
      useTimelineLayout(["video", "video", "video", "text"]));
    const withoutText = renderHook(() =>
      useTimelineLayout(["video", "video", "video", "video"]));

    expect(withText.result.current.height).toBe(
      autoTimelineHeight(
        ["video", "video", "video", "text"],
        TIMELINE_SCROLLBAR_FALLBACK_HEIGHT,
      ),
    );
    expect(withoutText.result.current.height - withText.result.current.height).toBe(39);
  });

  it("提交高度进入 manual，重置回到 auto；重新挂载恢复默认", () => {
    const first = renderHook(() => useTimelineLayout(["video", "audio"]));

    act(() => first.result.current.commitHeightResize(340));
    expect(first.result.current.height).toBe(340);

    act(() => first.result.current.resetHeightResize());
    expect(first.result.current.height).toBe(
      autoTimelineHeight(["video", "audio"], TIMELINE_SCROLLBAR_FALLBACK_HEIGHT),
    );

    first.unmount();

    const second = renderHook(() => useTimelineLayout(["video", "audio"]));
    expect(second.result.current.height).toBe(
      autoTimelineHeight(["video", "audio"], TIMELINE_SCROLLBAR_FALLBACK_HEIGHT),
    );
  });
});
