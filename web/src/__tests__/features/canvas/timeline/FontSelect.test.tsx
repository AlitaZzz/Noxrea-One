// @vitest-environment jsdom
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TextFontSelect } from "@/features/canvas/timeline/editor/inspector/FontSelect";
import { resetTimelineTextFontAssetStateForTests } from "@/features/canvas/timeline/text/font-assets";
import { timelineTextFontGeneration } from "@/features/canvas/timeline/text/font-loader";
import { resetTimelineTextFontPreviewStateForTests } from "@/features/canvas/timeline/text/font-preview";

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];

  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly thresholds = [0];
  readonly targets = new Set<Element>();
  disconnected = false;
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.callback = callback;
    this.root = options.root ?? null;
    this.rootMargin = options.rootMargin ?? "0px";
    MockIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.disconnected = true;
    this.targets.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  emit(target: Element, isIntersecting: boolean): void {
    this.callback(
      [{
        target,
        isIntersecting,
        intersectionRatio: isIntersecting ? 1 : 0,
      } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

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

function renderFontSelect() {
  render(<TextFontSelect value="inter" disabled={false} onChange={vi.fn()} />);
}

function openFontSelect(): void {
  const trigger = screen.getByRole("combobox", { name: "字体" });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
}

async function fontPreviewObserver(): Promise<MockIntersectionObserver> {
  await waitFor(() => {
    const active = MockIntersectionObserver.instances.filter(
      (instance) => !instance.disconnected,
    );
    expect(active).toHaveLength(1);
    expect(active[0].targets.size).toBe(40);
  });
  return MockIntersectionObserver.instances.find((instance) => !instance.disconnected)!;
}

function previewLink(fontFamily: string): HTMLLinkElement | null {
  return document.querySelector<HTMLLinkElement>(
    `link[data-timeline-text-font='${fontFamily}']`,
  );
}

function loadPreviewStylesheet(fontFamily: string): void {
  const link = previewLink(fontFamily);
  expect(link).not.toBeNull();
  link?.dispatchEvent(new Event("load"));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetTimelineTextFontPreviewStateForTests();
  resetTimelineTextFontAssetStateForTests();
  MockIntersectionObserver.instances = [];
  Reflect.deleteProperty(document, "fonts");
});

describe("时间线字体选择器预览", () => {
  it("打开选择器不加载全部字体，只对进入视口的行注入预览字体", async () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    installFontFaceSet(async () => [{} as FontFace]);
    renderFontSelect();
    openFontSelect();

    expect(screen.getAllByRole("option")).toHaveLength(40);
    // SelectContent 默认 popper：菜单贴着字段弹出，而不是 item-aligned（选中项对齐触发器）。
    expect(document.querySelector('[data-slot="select-content"]')).toHaveAttribute(
      "data-align-trigger",
      "false",
    );
    expect(document.querySelectorAll("link[data-timeline-text-font]")).toHaveLength(0);

    const observer = await fontPreviewObserver();
    expect(observer.rootMargin).toBe("96px 0px");
    // 观察根取 Select 的滚动视口，预取边距才不会被祖先裁剪抵消。
    expect(observer.root).toBe(document.querySelector("[data-radix-select-viewport]"));

    const option = screen.getByRole("option", { name: "思源黑体" });
    act(() => observer.emit(option, true));

    await waitFor(() => expect(previewLink("noto-sans-sc")).not.toBeNull());
    expect(document.querySelectorAll("link[data-timeline-text-font]")).toHaveLength(1);
    expect(previewLink("lato")).toBeNull();
  });

  it("样本在字体就绪前不显示目标字体，就绪后揭示", async () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    installFontFaceSet(async () => [{} as FontFace]);
    renderFontSelect();
    openFontSelect();

    const observer = await fontPreviewObserver();
    const option = screen.getByRole("option", { name: "思源黑体" });
    const sample = option.querySelector<HTMLElement>(
      '[data-timeline-font-preview="noto-sans-sc"]',
    );
    expect(sample).toHaveAttribute("data-ready", "false");
    expect(sample?.style.fontFamily).toBe("");

    act(() => observer.emit(option, true));
    await waitFor(() => expect(previewLink("noto-sans-sc")).not.toBeNull());
    expect(sample).toHaveAttribute("data-ready", "false");

    act(() => loadPreviewStylesheet("noto-sans-sc"));
    await waitFor(() => expect(sample).toHaveAttribute("data-ready", "true"));
    expect(sample?.style.fontFamily).toContain("Noto Sans SC Variable");
    expect(sample?.style.fontWeight).toBe("400");
    expect(sample).toHaveTextContent("永");
  });

  it("预览失败保持样本隐藏，不产生文档字体诊断或缓存失效", async () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const load = installFontFaceSet(async () => []);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const generation = timelineTextFontGeneration();
    renderFontSelect();
    openFontSelect();

    const observer = await fontPreviewObserver();
    const option = screen.getByRole("option", { name: "思源黑体" });
    const sample = option.querySelector<HTMLElement>(
      '[data-timeline-font-preview="noto-sans-sc"]',
    );

    act(() => observer.emit(option, true));
    await waitFor(() => expect(previewLink("noto-sans-sc")).not.toBeNull());
    act(() => loadPreviewStylesheet("noto-sans-sc"));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    expect(sample).toHaveAttribute("data-ready", "false");
    expect(warn).not.toHaveBeenCalled();
    expect(timelineTextFontGeneration()).toBe(generation);
  });

  it("没有 IntersectionObserver 时不加载预览字体", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    installFontFaceSet(async () => [{} as FontFace]);
    renderFontSelect();
    openFontSelect();

    expect(screen.getAllByRole("option")).toHaveLength(40);
    await Promise.resolve();
    expect(document.querySelectorAll("link[data-timeline-text-font]")).toHaveLength(0);
  });
});
