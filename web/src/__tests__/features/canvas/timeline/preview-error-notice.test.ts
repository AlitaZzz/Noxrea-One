import { describe, expect, it } from "vitest";

import {
  clearCommitPreviewError,
  commitPreviewError,
  resourcePreviewError,
} from "@/features/canvas/timeline/editor/preview-error-notice";

describe("时间线预览错误横幅身份", () => {
  it("同代同提交 id 的成功只清除对应提交横幅", () => {
    const notice = commitPreviewError(1, 1, "素材无法预览");
    expect(clearCommitPreviewError(notice, 1, 1)).toBeNull();
  });

  it("提交成功不会清除资源错误", () => {
    const notice = resourcePreviewError("素材无法预览");
    expect(clearCommitPreviewError(notice, 1, 1)).toBe(notice);
  });

  it("引擎重建后旧提交 id 不再匹配新引擎的成功", () => {
    const notice = commitPreviewError(1, 1, "素材无法预览");
    expect(clearCommitPreviewError(notice, 2, 1)).toBe(notice);
  });

  it("不同提交 id 不会误清横幅", () => {
    const notice = commitPreviewError(1, 7, "素材无法预览");
    expect(clearCommitPreviewError(notice, 1, 8)).toBe(notice);
  });

  it("资源错误只携带文案，不在身份上分配递增 id", () => {
    expect(resourcePreviewError("素材无法预览")).toEqual({
      kind: "resource",
      message: "素材无法预览",
    });
  });
});
