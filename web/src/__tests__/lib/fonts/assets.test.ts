// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  ensureFontStylesheet,
  fontStylesheetUrl,
  resetFontAssetStateForTests,
} from "@/lib/fonts/assets";

afterEach(() => {
  resetFontAssetStateForTests();
});

describe("共享字体 CSS 按需加载", () => {
  it("同源路径按 token 生成", () => {
    expect(fontStylesheetUrl("noto-sans-sc")).toBe(
      "/fonts/noto-sans-sc/index.css",
    );
  });

  it("注入 link 并等待 load，同一 token 只注入一次", async () => {
    const first = ensureFontStylesheet("inter");
    const second = ensureFontStylesheet("inter");
    const links = document.querySelectorAll<HTMLLinkElement>("link[data-font-stylesheet]");
    expect(links).toHaveLength(1);
    expect(links[0].rel).toBe("stylesheet");
    expect(links[0].getAttribute("href")).toBe("/fonts/inter/index.css");
    expect(second).toBe(first);

    links[0].dispatchEvent(new Event("load"));
    await expect(first).resolves.toBe(true);
    expect(document.querySelectorAll("link[data-font-stylesheet]")).toHaveLength(1);
  });

  it("load 失败返回 false 并缓存失败结果", async () => {
    const first = ensureFontStylesheet("lato");
    const link = document.querySelector<HTMLLinkElement>("link[data-font-stylesheet='lato']");
    expect(link).not.toBeNull();
    link?.dispatchEvent(new Event("error"));
    await expect(first).resolves.toBe(false);
    await expect(ensureFontStylesheet("lato")).resolves.toBe(false);
    expect(document.querySelectorAll("link[data-font-stylesheet='lato']")).toHaveLength(1);
  });

  it("reset 清空缓存与已注入 link", async () => {
    const pending = ensureFontStylesheet("roboto");
    const link = document.querySelector<HTMLLinkElement>("link[data-font-stylesheet='roboto']");
    link?.dispatchEvent(new Event("load"));
    await pending;
    resetFontAssetStateForTests();
    expect(document.querySelectorAll("link[data-font-stylesheet]")).toHaveLength(0);

    const again = ensureFontStylesheet("roboto");
    expect(document.querySelectorAll("link[data-font-stylesheet='roboto']")).toHaveLength(1);
    document
      .querySelector<HTMLLinkElement>("link[data-font-stylesheet='roboto']")
      ?.dispatchEvent(new Event("load"));
    await again;
  });
});
