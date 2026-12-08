// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  ensureTimelineTextFontStylesheet,
  resetTimelineTextFontAssetStateForTests,
  timelineTextFontStylesheetUrl,
} from "@/features/canvas/timeline/text/font-assets";

afterEach(() => {
  resetTimelineTextFontAssetStateForTests();
});

describe("时间线字体 CSS 按需加载", () => {
  it("同源路径按 token 生成", () => {
    expect(timelineTextFontStylesheetUrl("noto-sans-sc")).toBe(
      "/fonts/timeline/noto-sans-sc/index.css",
    );
  });

  it("注入 link 并等待 load，同一 token 只注入一次", async () => {
    const first = ensureTimelineTextFontStylesheet("inter");
    const second = ensureTimelineTextFontStylesheet("inter");
    const links = document.querySelectorAll<HTMLLinkElement>("link[data-timeline-text-font]");
    expect(links).toHaveLength(1);
    expect(links[0].rel).toBe("stylesheet");
    expect(links[0].getAttribute("href")).toBe("/fonts/timeline/inter/index.css");
    expect(second).toBe(first);

    links[0].dispatchEvent(new Event("load"));
    await expect(first).resolves.toBe(true);
    expect(document.querySelectorAll("link[data-timeline-text-font]")).toHaveLength(1);
  });

  it("load 失败返回 false 并缓存失败结果", async () => {
    const first = ensureTimelineTextFontStylesheet("lato");
    const link = document.querySelector<HTMLLinkElement>("link[data-timeline-text-font='lato']");
    expect(link).not.toBeNull();
    link?.dispatchEvent(new Event("error"));
    await expect(first).resolves.toBe(false);
    await expect(ensureTimelineTextFontStylesheet("lato")).resolves.toBe(false);
    expect(document.querySelectorAll("link[data-timeline-text-font='lato']")).toHaveLength(1);
  });

  it("reset 清空缓存与已注入 link", async () => {
    const pending = ensureTimelineTextFontStylesheet("roboto");
    const link = document.querySelector<HTMLLinkElement>("link[data-timeline-text-font='roboto']");
    link?.dispatchEvent(new Event("load"));
    await pending;
    resetTimelineTextFontAssetStateForTests();
    expect(document.querySelectorAll("link[data-timeline-text-font]")).toHaveLength(0);

    const again = ensureTimelineTextFontStylesheet("roboto");
    expect(document.querySelectorAll("link[data-timeline-text-font='roboto']")).toHaveLength(1);
    document
      .querySelector<HTMLLinkElement>("link[data-timeline-text-font='roboto']")
      ?.dispatchEvent(new Event("load"));
    await again;
  });
});
