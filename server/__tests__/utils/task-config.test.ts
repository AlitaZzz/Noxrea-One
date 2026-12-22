/**
 * 任务 config 对外投影（specs/platform/admin-channels-models.md 规则 13/14）：
 * 只返回用户参数，剥离历史内部 providerId / model 字段；空对象、非对象、数组返回 undefined。
 */
import { describe, expect, it } from "vitest";

import { publicTaskConfig } from "@server/utils/task-config";

describe("publicTaskConfig", () => {
  it("剥离散落的 providerId / model，保留用户参数与 videoMode", () => {
    expect(
      publicTaskConfig({
        providerId: "p1",
        model: "m1",
        quality: "high",
        resolution: "1k",
        videoMode: "image_to_video",
        n: 1,
      }),
    ).toEqual({ quality: "high", resolution: "1k", videoMode: "image_to_video", n: 1 });
  });

  it("只含内部键或空对象返回 undefined", () => {
    expect(publicTaskConfig({ providerId: "p1", model: "m1" })).toBeUndefined();
    expect(publicTaskConfig({})).toBeUndefined();
  });

  it("非对象与数组返回 undefined", () => {
    expect(publicTaskConfig(null)).toBeUndefined();
    expect(publicTaskConfig(undefined)).toBeUndefined();
    expect(publicTaskConfig("x")).toBeUndefined();
    expect(publicTaskConfig(1)).toBeUndefined();
    expect(publicTaskConfig(["a"])).toBeUndefined();
  });
});
