// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createTimelineTextStyle,
  type TimelineTextRangeStyle,
  type TimelineTextStyle,
} from "@/features/canvas/timeline/model";
import {
  ensureTimelineTextFont,
  ensureTimelineTextFonts,
  resetTimelineTextFontStateForTests,
  timelineTextFontGeneration,
  type TimelineTextFontRequest,
  timelineTextFontRequestsOf,
} from "@/features/canvas/timeline/text/font-loader";

const STYLE: TimelineTextStyle = {
  ...createTimelineTextStyle(1080),
  fontFamily: "inter",
  fontWeight: 400,
  fontStyle: "normal",
};

const REQUEST: TimelineTextFontRequest = {
  fontFamily: "inter",
  fontWeight: 400,
  fontStyle: "normal",
  fontSize: 32,
  text: "Hello",
};

function installFontFaceSet(
  loadImpl: (spec: string, text?: string) => Promise<FontFace[]>,
  ready: Promise<void> = Promise.resolve(),
): ReturnType<typeof vi.fn> {
  const load = vi.fn(loadImpl);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load, ready },
  });
  return load;
}

function dispatchStylesheet(fontFamily: string, event: "load" | "error"): void {
  const link = document.querySelector<HTMLLinkElement>(
    `link[data-font-stylesheet='${fontFamily}']`,
  );
  expect(link).not.toBeNull();
  link?.dispatchEvent(new Event(event));
}

afterEach(() => {
  vi.restoreAllMocks();
  resetTimelineTextFontStateForTests();
  Reflect.deleteProperty(document, "fonts");
});

describe("时间线字体就绪包装", () => {
  it("字体加载失败时每个字体族只记录一次诊断并提升 generation", async () => {
    installFontFaceSet(async () => []);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const before = timelineTextFontGeneration();

    const first = ensureTimelineTextFont(REQUEST);
    dispatchStylesheet("inter", "load");
    await expect(first).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("timeline.textFontFallback", "inter");
    expect(timelineTextFontGeneration()).toBe(before + 1);

    const second = ensureTimelineTextFont({ ...REQUEST, text: "World" });
    await expect(second).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(timelineTextFontGeneration()).toBe(before + 1);
  });

  it("同一字体组合首次加载成功提升 generation，重复加载不再递增", async () => {
    installFontFaceSet(async () => [{} as FontFace]);
    const before = timelineTextFontGeneration();

    const first = ensureTimelineTextFont(REQUEST);
    dispatchStylesheet("inter", "load");
    await expect(first).resolves.toBe(true);
    expect(timelineTextFontGeneration()).toBe(before + 1);

    const second = ensureTimelineTextFont({ ...REQUEST, text: "World" });
    await expect(second).resolves.toBe(true);
    expect(timelineTextFontGeneration()).toBe(before + 1);
  });

  it("字体 CSS 加载失败时记录诊断", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const pending = ensureTimelineTextFont(REQUEST);
    dispatchStylesheet("inter", "error");
    await expect(pending).resolves.toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("timeline.textFontFallback", "inter");
  });

  it("批量等待同时覆盖共享加载与 document.fonts.ready", async () => {
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const load = installFontFaceSet(async () => [{} as FontFace], ready);

    const pending = ensureTimelineTextFonts([REQUEST]);
    dispatchStylesheet("inter", "load");
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    resolveReady();
    await expect(pending).resolves.toBe(true);
  });

  it("字体请求覆盖块样式与选区叠加后的唯一字体组合", () => {
    const ranges: TimelineTextRangeStyle[] = [
      { start: 0, end: 1, style: { fontFamily: "lato" } },
      { start: 1, end: 2, style: { fontFamily: "lato" } },
      { start: 2, end: 3, style: { fontStyle: "italic" } },
      { start: 3, end: 4, style: { fontWeight: 700 } },
    ];

    expect(timelineTextFontRequestsOf({
      text: "Hello",
      style: STYLE,
      ranges,
    })).toEqual([
      {
        fontFamily: "inter",
        fontWeight: 400,
        fontStyle: "normal",
        fontSize: STYLE.fontSize,
        text: "Hello",
      },
      {
        fontFamily: "lato",
        fontWeight: 400,
        fontStyle: "normal",
        fontSize: STYLE.fontSize,
        text: "Hello",
      },
      {
        fontFamily: "inter",
        fontWeight: 400,
        fontStyle: "italic",
        fontSize: STYLE.fontSize,
        text: "Hello",
      },
      {
        fontFamily: "inter",
        fontWeight: 700,
        fontStyle: "normal",
        fontSize: STYLE.fontSize,
        text: "Hello",
      },
    ]);
  });

  it("reset 清空回退标记、generation 与共享缓存", async () => {
    installFontFaceSet(async () => []);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const first = ensureTimelineTextFont(REQUEST);
    dispatchStylesheet("inter", "load");
    await expect(first).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);

    resetTimelineTextFontStateForTests();
    expect(document.querySelectorAll("link[data-font-stylesheet]")).toHaveLength(0);

    const second = ensureTimelineTextFont(REQUEST);
    dispatchStylesheet("inter", "load");
    await expect(second).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
