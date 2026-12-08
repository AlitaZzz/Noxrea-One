// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetTimelineTextFontAssetStateForTests } from "@/features/canvas/timeline/text/font-assets";
import { timelineTextFontGeneration } from "@/features/canvas/timeline/text/font-loader";
import {
  ensureTimelineTextFontPreview,
  isTimelineTextFontPreviewReady,
  resetTimelineTextFontPreviewStateForTests,
  timelineTextFontPreviewSample,
  timelineTextFontPreviewSpec,
} from "@/features/canvas/timeline/text/font-preview";

function installFontFaceSet(
  loadImpl: (spec: string, text?: string) => Promise<FontFace[]>,
): ReturnType<typeof vi.fn> {
  const load = vi.fn(loadImpl);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load, ready: Promise.resolve() },
  });
  return load;
}

function dispatchStylesheet(fontFamily: string, event: "load" | "error"): void {
  const link = document.querySelector<HTMLLinkElement>(
    `link[data-timeline-text-font='${fontFamily}']`,
  );
  expect(link).not.toBeNull();
  link?.dispatchEvent(new Event(event));
}

afterEach(() => {
  vi.restoreAllMocks();
  resetTimelineTextFontPreviewStateForTests();
  resetTimelineTextFontAssetStateForTests();
  Reflect.deleteProperty(document, "fonts");
});

describe("时间线字体选择器预览加载", () => {
  it("中文用「永」、非中文用「Aa」，统一按常规字重取预览规格", () => {
    expect(timelineTextFontPreviewSample("noto-sans-sc")).toBe("永");
    expect(timelineTextFontPreviewSample("lato")).toBe("Aa");
    expect(timelineTextFontPreviewSpec("noto-sans-sc")).toBe(
      'normal 400 16px "Noto Sans SC Variable"',
    );
    expect(timelineTextFontPreviewSpec("lato")).toBe('normal 400 16px "Lato"');
  });

  it("先等待字体 CSS，再用样本文本调用 document.fonts.load", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);

    const pending = ensureTimelineTextFontPreview("noto-sans-sc");
    expect(load).not.toHaveBeenCalled();

    dispatchStylesheet("noto-sans-sc", "load");
    await expect(pending).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(
      'normal 400 16px "Noto Sans SC Variable"',
      "永",
    );
    expect(isTimelineTextFontPreviewReady("noto-sans-sc")).toBe(true);
  });

  it("同一字体只注入一次 CSS、只加载一次样本，并复用已就绪状态", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);

    const first = ensureTimelineTextFontPreview("lato");
    const second = ensureTimelineTextFontPreview("lato");
    expect(second).toBe(first);
    dispatchStylesheet("lato", "load");
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);

    expect(document.querySelectorAll("link[data-timeline-text-font='lato']")).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("样本加载失败保持未就绪，不记录文档字体诊断、不提升 generation", async () => {
    installFontFaceSet(async () => []);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const generation = timelineTextFontGeneration();

    const pending = ensureTimelineTextFontPreview("inter");
    dispatchStylesheet("inter", "load");
    await expect(pending).resolves.toBe(false);

    expect(isTimelineTextFontPreviewReady("inter")).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(timelineTextFontGeneration()).toBe(generation);
  });

  it("字体 CSS 失败时不调用 document.fonts.load，且失败结果被缓存", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const generation = timelineTextFontGeneration();

    const pending = ensureTimelineTextFontPreview("roboto");
    dispatchStylesheet("roboto", "error");
    await expect(pending).resolves.toBe(false);
    await expect(ensureTimelineTextFontPreview("roboto")).resolves.toBe(false);

    expect(load).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(timelineTextFontGeneration()).toBe(generation);
    expect(document.querySelectorAll("link[data-timeline-text-font='roboto']")).toHaveLength(1);
  });

  it("没有 FontFaceSet 时不注入 CSS，也不显示样本", async () => {
    Reflect.deleteProperty(document, "fonts");

    await expect(ensureTimelineTextFontPreview("inter")).resolves.toBe(false);
    expect(document.querySelectorAll("link[data-timeline-text-font]")).toHaveLength(0);
  });

  it("reset 清空就绪与失败缓存", async () => {
    installFontFaceSet(async () => [{} as FontFace]);
    const first = ensureTimelineTextFontPreview("inter");
    dispatchStylesheet("inter", "load");
    await expect(first).resolves.toBe(true);
    expect(isTimelineTextFontPreviewReady("inter")).toBe(true);

    resetTimelineTextFontPreviewStateForTests();
    resetTimelineTextFontAssetStateForTests();
    expect(isTimelineTextFontPreviewReady("inter")).toBe(false);

    const again = ensureTimelineTextFontPreview("inter");
    dispatchStylesheet("inter", "load");
    await expect(again).resolves.toBe(true);
  });
});
