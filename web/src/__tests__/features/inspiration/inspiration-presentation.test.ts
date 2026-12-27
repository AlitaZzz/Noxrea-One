import { describe, expect, it } from "vitest";

import {
  INITIAL_RESULT_PRESENTATION,
  settleResultPresentation,
} from "@/features/inspiration/components/inspiration-presentation";

describe("灵感结果区呈现登记", () => {
  it("首次加载 / 占位期间（无落定到达）保持原登记", () => {
    expect(settleResultPresentation(INITIAL_RESULT_PRESENTATION, null)).toBe(
      INITIAL_RESULT_PRESENTATION,
    );
    const arrived = settleResultPresentation(INITIAL_RESULT_PRESENTATION, {
      signature: "A",
      firstPageEntryIds: ["ent_1", "ent_2"],
      fetching: false,
    });
    expect(settleResultPresentation(arrived, null)).toBe(arrived);
  });

  it("新筛选签名首屏到达时登记入场条目并递增令牌；到达时仍有在途请求则保持未静止", () => {
    const arrived = settleResultPresentation(INITIAL_RESULT_PRESENTATION, {
      signature: "A",
      firstPageEntryIds: ["ent_1", "ent_2"],
      fetching: true,
    });
    expect(arrived.presentedSignature).toBe("A");
    expect(arrived.entranceToken).toBe(1);
    expect([...arrived.entranceEntryIds]).toEqual(["ent_1", "ent_2"]);
    expect(arrived.settled).toBe(false);
  });

  it("同一结果集观察到无在途请求后标记静止，此后后台刷新不改变入场条目与令牌", () => {
    const arrived = settleResultPresentation(INITIAL_RESULT_PRESENTATION, {
      signature: "A",
      firstPageEntryIds: ["ent_1"],
      fetching: true,
    });
    const settled = settleResultPresentation(arrived, {
      signature: "A",
      firstPageEntryIds: ["ent_1"],
      fetching: false,
    });
    expect(settled.settled).toBe(true);
    expect(settled.entranceToken).toBe(arrived.entranceToken);
    expect(settled.entranceEntryIds).toBe(arrived.entranceEntryIds);

    // 后台刷新新增首屏条目：不并入入场条目，也不递增令牌
    const refreshed = settleResultPresentation(settled, {
      signature: "A",
      firstPageEntryIds: ["ent_1", "ent_new"],
      fetching: false,
    });
    expect(refreshed).toBe(settled);
    expect(refreshed.entranceEntryIds.has("ent_new")).toBe(false);
  });

  it("切换到新签名再次到达时递增令牌并替换入场条目", () => {
    const first = settleResultPresentation(INITIAL_RESULT_PRESENTATION, {
      signature: "A",
      firstPageEntryIds: ["ent_1"],
      fetching: false,
    });
    const second = settleResultPresentation(first, {
      signature: "B",
      firstPageEntryIds: ["ent_2"],
      fetching: false,
    });
    expect(second.entranceToken).toBe(2);
    expect(second.presentedSignature).toBe("B");
    expect([...second.entranceEntryIds]).toEqual(["ent_2"]);
    expect(second.settled).toBe(true);
  });
});
