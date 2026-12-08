// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ensureTimelineTextFont,
  ensureTimelineTextFonts,
  resetTimelineTextFontStateForTests,
  timelineTextFontGeneration,
  type TimelineTextFontRequest,
} from "@/features/canvas/timeline/text/font-loader";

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
    `link[data-timeline-text-font='${fontFamily}']`,
  );
  expect(link).not.toBeNull();
  link?.dispatchEvent(new Event(event));
}

afterEach(() => {
  vi.restoreAllMocks();
  resetTimelineTextFontStateForTests();
  Reflect.deleteProperty(document, "fonts");
});

describe("时间线字体就绪", () => {
  it("先等待字体 CSS 加载，再调用 document.fonts.load", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);
    const pending = ensureTimelineTextFont(REQUEST);
    expect(load).not.toHaveBeenCalled();

    dispatchStylesheet("inter", "load");
    await expect(pending).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('normal 400 32px "Inter Variable"', "Hello");
  });

  it("同一字体不同文本复用已注入的 CSS", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);
    const first = ensureTimelineTextFont(REQUEST);
    dispatchStylesheet("inter", "load");
    await expect(first).resolves.toBe(true);

    const second = ensureTimelineTextFont({ ...REQUEST, text: "World" });
    await expect(second).resolves.toBe(true);
    expect(document.querySelectorAll("link[data-timeline-text-font='inter']")).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("文本没有该字体字形时用默认字符探测 face 可用性", async () => {
    const load = installFontFaceSet(async (_spec, text) =>
      text === undefined ? [{} as FontFace] : [],
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const pending = ensureTimelineTextFont({ ...REQUEST, text: "中文字体测试" });
    dispatchStylesheet("inter", "load");
    await expect(pending).resolves.toBe(true);
    expect(load).toHaveBeenNthCalledWith(1, 'normal 400 32px "Inter Variable"', "中文字体测试");
    expect(load).toHaveBeenNthCalledWith(2, 'normal 400 32px "Inter Variable"');
    expect(warn).not.toHaveBeenCalled();
  });

  it("字体加载失败时记录一次诊断并提升 generation", async () => {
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

  it("字体 CSS 加载失败时不再调用 document.fonts.load", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const pending = ensureTimelineTextFont(REQUEST);
    dispatchStylesheet("inter", "error");
    await expect(pending).resolves.toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("timeline.textFontFallback", "inter");
  });

  it("批量等待同时覆盖字体 CSS、字形与 document.fonts.ready", async () => {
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
});
