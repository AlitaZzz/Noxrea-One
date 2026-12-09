// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { ensureFont, ensureFonts, type FontRequest } from "@/lib/fonts";
import { resetFontAssetStateForTests } from "@/lib/fonts/assets";
import { resetFontLoaderStateForTests } from "@/lib/fonts/loader";

const REQUEST: FontRequest = {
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
  resetFontLoaderStateForTests();
  resetFontAssetStateForTests();
  Reflect.deleteProperty(document, "fonts");
});

describe("共享字体就绪", () => {
  it("先等待字体 CSS 加载，再调用 document.fonts.load", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);
    const pending = ensureFont(REQUEST);
    expect(load).not.toHaveBeenCalled();

    dispatchStylesheet("inter", "load");
    await expect(pending).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('normal 400 32px "Inter Variable"', "Hello");
  });

  it("同一字体不同文本复用已注入的 CSS", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);
    const first = ensureFont(REQUEST);
    dispatchStylesheet("inter", "load");
    await expect(first).resolves.toBe(true);

    const second = ensureFont({ ...REQUEST, text: "World" });
    await expect(second).resolves.toBe(true);
    expect(document.querySelectorAll("link[data-font-stylesheet='inter']")).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("文本没有该字体字形时用默认字符探测 face 可用性", async () => {
    const load = installFontFaceSet(async (_spec, text) =>
      text === undefined ? [{} as FontFace] : [],
    );

    const pending = ensureFont({ ...REQUEST, text: "中文字体测试" });
    dispatchStylesheet("inter", "load");
    await expect(pending).resolves.toBe(true);
    expect(load).toHaveBeenNthCalledWith(1, 'normal 400 32px "Inter Variable"', "中文字体测试");
    expect(load).toHaveBeenNthCalledWith(2, 'normal 400 32px "Inter Variable"');
  });

  it("字体加载失败返回 false 并缓存失败结果", async () => {
    const load = installFontFaceSet(async () => []);

    const first = ensureFont(REQUEST);
    dispatchStylesheet("inter", "load");
    await expect(first).resolves.toBe(false);
    await expect(ensureFont(REQUEST)).resolves.toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("字体 CSS 加载失败时不再调用 document.fonts.load", async () => {
    const load = installFontFaceSet(async () => [{} as FontFace]);

    const pending = ensureFont(REQUEST);
    dispatchStylesheet("inter", "error");
    await expect(pending).resolves.toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("批量等待同时覆盖字体 CSS、字形与 document.fonts.ready", async () => {
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const load = installFontFaceSet(async () => [{} as FontFace], ready);

    const pending = ensureFonts([REQUEST]);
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

  it("没有 document/FontFaceSet 时无需等待", async () => {
    Reflect.deleteProperty(document, "fonts");
    await expect(ensureFont(REQUEST)).resolves.toBe(true);
    await expect(ensureFonts([REQUEST])).resolves.toBe(true);
    expect(document.querySelectorAll("link[data-font-stylesheet]")).toHaveLength(0);
  });
});
