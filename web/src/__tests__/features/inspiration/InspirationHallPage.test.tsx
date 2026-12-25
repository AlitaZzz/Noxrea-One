// @vitest-environment jsdom
import "@/lib/i18n/config";

import type {
  InspirationEntriesResponse,
  InspirationPublicEntry,
  InspirationPublicEntryDetail,
} from "@leosa/shared/inspirations";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchEntries: vi.fn(),
  fetchDetail: vi.fn(),
  copyText: vi.fn(),
  feedback: {
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  },
}));

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => mocks.feedback,
}));
vi.mock("@/lib/utils/text-export", () => ({
  copyText: mocks.copyText,
}));
vi.mock("@/features/inspiration/api", () => ({
  fetchInspirationEntries: mocks.fetchEntries,
  fetchInspirationEntryDetail: mocks.fetchDetail,
}));

import { InspirationHallPage } from "@/features/inspiration";

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly callback: IntersectionObserverCallback;
  readonly options?: IntersectionObserverInit;
  disconnected = false;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback;
    this.options = options;
    FakeIntersectionObserver.instances.push(this);
  }

  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = () => {
    this.disconnected = true;
  };
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(isIntersecting = true) {
    const target = this.observe.mock.calls[0]?.[0] as Element;
    this.callback(
      [{ isIntersecting, target } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  FakeIntersectionObserver.instances = [];
});

function makeEntry(overrides: Partial<InspirationPublicEntry> = {}): InspirationPublicEntry {
  return {
    id: "ent_1",
    mode: "image",
    title: "测试灵感标题",
    description: "灵感描述摘要",
    category: "分类A",
    tags: ["t1", "t2", "t3", "t4"],
    ratio: null,
    credit: "作者甲",
    license: "CC BY 4.0",
    sourceId: "src_1",
    sourceName: "来源一",
    sourceUrl: "https://origin.example/posts/1",
    publishedAt: "2026-12-01T00:00:00.000Z",
    firstSeenAt: "2026-12-02T00:00:00.000Z",
    coverUrl: "/api/inspirations/covers/ent_1?v=abc123",
    coverWidth: 640,
    coverHeight: 360,
    ...overrides,
  };
}

function makeResponse(
  overrides: Partial<InspirationEntriesResponse> = {},
): InspirationEntriesResponse {
  const items = overrides.items ?? [makeEntry()];
  return {
    items,
    total: items.length,
    sourceCount: 1,
    page: 1,
    pageSize: 20,
    facets: {
      sources: [{ id: "src_1", name: "来源一", count: items.length }],
      categories: [{ name: "分类A", count: items.length }],
      modes: { image: items.length, video: 0, text: 0 },
    },
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <InspirationHallPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  mocks.copyText.mockResolvedValue(true);
  mocks.fetchEntries.mockResolvedValue(makeResponse());
});

describe("灵感大厅列表与卡片", () => {
  it("展示纯封面卡片与左上角标题角标，不显示来源/分类/描述/署名/标签；不提前请求详情；封面失败显示占位且不回退上游", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: "灵感大厅", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /返回项目/ })).toBeNull();
    expect(mocks.fetchDetail).not.toHaveBeenCalled();
    expect(mocks.fetchEntries).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
      expect.any(AbortSignal),
    );

    const card = await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" });
    const titleBadge = within(card).getByText("测试灵感标题");
    expect(titleBadge).toHaveClass("absolute", "bg-black/60", "text-white", "truncate");
    expect(within(card).queryByText("来源一")).toBeNull();
    expect(within(card).queryByText("分类A")).toBeNull();
    expect(within(card).queryByText("灵感描述摘要")).toBeNull();
    expect(within(card).queryByText("作者甲")).toBeNull();
    expect(within(card).queryByText("#t1")).toBeNull();
    expect(card.querySelector(".h-\\[44px\\]")).toBeNull();
    const img = card.querySelector("img");
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute("src", "/api/inspirations/covers/ent_1?v=abc123");
    fireEvent.error(img!);
    expect(within(card).getByText("封面不可用")).toBeInTheDocument();
    expect(card.querySelector("img")).toBeNull();
    expect(within(card).getByText("测试灵感标题")).toBeInTheDocument();
  });

  it("不自行设置内容容器宽度与内边距，由 StudioSidebar 壳统一提供；副标题为前台文案", () => {
    const { container } = renderPage();

    const root = container.firstElementChild as HTMLElement;
    expect(root.tagName).toBe("DIV");
    expect(root.className).toBe("text-foreground");
    expect(screen.getByText("浏览图片、视频与文本创作灵感")).toBeTruthy();
  });

  it("无封面条目使用无图布局", async () => {
    mocks.fetchEntries.mockResolvedValue(
      makeResponse({ items: [makeEntry({ id: "ent_2", coverUrl: null })] }),
    );
    renderPage();
    const card = await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" });
    expect(card.querySelector("img")).toBeNull();
    expect(within(card).queryByText("封面不可用")).toBeNull();
  });
});

describe("瀑布流卡片与骨架", () => {
  it("视频条目封面右上角显示播放标识，图片条目无此标识", async () => {
    mocks.fetchEntries.mockResolvedValue(
      makeResponse({
        items: [
          makeEntry({ id: "ent_video", mode: "video", title: "视频灵感" }),
          makeEntry({ id: "ent_image", mode: "image", title: "图片灵感" }),
        ],
      }),
    );
    renderPage();
    const videoCard = await screen.findByRole("button", { name: "查看灵感详情：视频灵感" });
    const imageCard = screen.getByRole("button", { name: "查看灵感详情：图片灵感" });
    const videoIndicator = videoCard.querySelector("span.absolute.right-2\\.5");
    expect(videoIndicator).not.toBeNull();
    expect(videoIndicator).toHaveClass("top-2.5", "right-2.5", "bg-black/60", "text-white");
    expect(videoIndicator).toHaveAttribute("aria-hidden", "true");
    expect(videoIndicator?.querySelector("svg")).not.toBeNull();
    expect(videoCard.querySelector("img")).not.toBeNull();
    expect(within(videoCard).getByText("视频灵感")).toHaveClass("max-w-[calc(100%-56px)]");
    expect(within(imageCard).getByText("图片灵感")).toHaveClass("max-w-[calc(100%-20px)]");
    expect(imageCard.querySelector("span.absolute.right-2\\.5")).toBeNull();
    expect(imageCard.querySelector("svg")).toBeNull();
  });

  it("封面按真实比例完整展示（不裁剪）；无封面 / 宽高缺失 / 加载失败按 4:3 占位", async () => {
    mocks.fetchEntries.mockResolvedValue(
      makeResponse({
        items: [
          makeEntry({ id: "ent_wide", title: "超宽图", coverWidth: 1600, coverHeight: 600 }),
          makeEntry({ id: "ent_tall", title: "9:16 竖图", coverWidth: 360, coverHeight: 640 }),
          makeEntry({ id: "ent_plain", title: "缺比例", coverWidth: null, coverHeight: null }),
          makeEntry({ id: "ent_noimg", title: "无封面", coverUrl: null }),
        ],
      }),
    );
    renderPage();
    await screen.findByRole("button", { name: "查看灵感详情：超宽图" });
    const coverOf = (title: string) =>
      screen.getByRole("button", { name: `查看灵感详情：${title}` }).firstElementChild as HTMLElement;

    expect(coverOf("超宽图").style.aspectRatio).toBe(String(1600 / 600));
    expect(coverOf("9:16 竖图").style.aspectRatio).toBe(String(360 / 640));
    expect(coverOf("缺比例").style.aspectRatio).toBe(String(4 / 3));
    expect(coverOf("无封面").style.aspectRatio).toBe(String(4 / 3));
    expect(coverOf("超宽图")).not.toHaveClass("h-[246px]");
    expect(screen.getByRole("button", { name: "查看灵感详情：超宽图" })).not.toHaveClass(
      "h-[290px]",
    );

    // 封面加载失败后回落 4:3 占位
    const wideImg = coverOf("超宽图").querySelector("img")!;
    fireEvent.error(wideImg);
    expect(coverOf("超宽图").style.aspectRatio).toBe(String(4 / 3));
    expect(within(coverOf("超宽图") as HTMLElement).getByText("封面不可用")).toBeInTheDocument();
  });

  it("首次加载展示 8 张不等高纯封面骨架卡，采用响应式 CSS 网格（SSR 首屏列数即与最终一致）且筛选带立即可见", () => {
    mocks.fetchEntries.mockImplementation(() => new Promise<InspirationEntriesResponse>(() => {}));
    const { container } = renderPage();
    const skeletons = document.querySelectorAll('[aria-hidden="true"] .animate-pulse');
    expect(skeletons.length).toBeGreaterThan(0);
    const skeletonCovers = Array.from(
      container.querySelectorAll<HTMLElement>('[data-slot="skeleton"]'),
    ).filter((element) => element.style.aspectRatio !== "");
    expect(skeletonCovers).toHaveLength(8);
    const ratios = new Set(skeletonCovers.map((element) => element.style.aspectRatio));
    expect(ratios.size).toBe(4);
    // 不依赖客户端测量：SSR HTML 即包含按视口断点分列的网格
    const grid = skeletonCovers[0].closest(".grid");
    expect(grid).toHaveClass(
      "grid-cols-1",
      "min-[900px]:grid-cols-2",
      "min-[1200px]:grid-cols-3",
      "min-[1560px]:grid-cols-4",
      "min-[2064px]:grid-cols-5",
      "justify-items-center",
      "gap-4",
      "mx-auto",
      "max-w-[2064px]",
    );
    expect(skeletonCovers[0].parentElement).toHaveClass("w-full", "max-w-[400px]");
    // 数据未返回时工具条即渲染，不等待加载完成
    expect(screen.getByRole("radiogroup", { name: "按类型筛选" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "按分类筛选" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "搜索灵感" })).toBeInTheDocument();
  });

  it("按视口断点分列并按最矮列分配条目", async () => {
    const originalInnerWidth = window.innerWidth;
    const originalDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1300 });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 1200,
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      mocks.fetchEntries.mockResolvedValue(
        makeResponse({
          items: [
            makeEntry({ id: "ent_a", title: "综合 A", coverWidth: 640, coverHeight: 360 }),
            makeEntry({ id: "ent_b", title: "竖图 B", coverWidth: 360, coverHeight: 640 }),
            makeEntry({ id: "ent_c", title: "方图 C", coverWidth: 640, coverHeight: 640 }),
            makeEntry({ id: "ent_d", title: "综合 D", coverWidth: 640, coverHeight: 360 }),
          ],
        }),
      );
      renderPage();
      await screen.findByText("综合 A");

      const grid = document.querySelector<HTMLElement>(".mx-auto.grid");
      expect(grid).not.toBeNull();
      expect(grid!.style.gridTemplateColumns).toBe("repeat(3, minmax(0, 400px))");
      expect(grid!.style.justifyContent).toBe("center");
      expect(grid!.children).toHaveLength(3);
      expect(within(grid!.children[0] as HTMLElement).getByText("综合 A")).toBeInTheDocument();
      expect(within(grid!.children[0] as HTMLElement).getByText("综合 D")).toBeInTheDocument();
      expect(within(grid!.children[1] as HTMLElement).getByText("竖图 B")).toBeInTheDocument();
      expect(within(grid!.children[2] as HTMLElement).getByText("方图 C")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
      if (originalDescriptor) {
        Object.defineProperty(HTMLElement.prototype, "clientWidth", originalDescriptor);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
      }
    }
  });
});

describe("灵感详情弹窗", () => {
  it("两栏详情按需加载 prompt，提示词标题行同行提供查看原帖与复制提示词，不出现填入创作或重复按钮", async () => {
    const entry = makeEntry();
    let resolveDetail!: (value: InspirationPublicEntryDetail) => void;
    mocks.fetchDetail.mockReturnValue(
      new Promise<InspirationPublicEntryDetail>((resolve) => {
        resolveDetail = resolve;
      }),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" }));
    const dialog = await screen.findByRole("dialog");
    expect(mocks.fetchDetail).toHaveBeenCalledWith("ent_1", expect.any(AbortSignal));
    expect(within(dialog).getByText("正在加载提示词…")).toBeInTheDocument();
    expect(within(dialog).getAllByText("来源一")).toHaveLength(1);
    expect(within(dialog).getAllByText("分类A")).toHaveLength(1);
    expect(within(dialog).getByText("2026-12-01")).toBeInTheDocument();
    expect(within(dialog).queryByText("灵感描述摘要")).toBeNull();
    expect(within(dialog).queryByText("作者甲")).toBeNull();
    expect(within(dialog).queryByText("CC BY 4.0")).toBeNull();
    expect(within(dialog).queryByText("#t1")).toBeNull();
    const copyButton = within(dialog).getByRole("button", { name: "复制提示词" });
    expect(copyButton).toBeDisabled();

    resolveDetail({ ...entry, prompt: "第一行提示词\n第二行提示词" });
    expect(await within(dialog).findByText(/第一行提示词/)).toBeInTheDocument();
    expect(copyButton).toBeEnabled();

    const originalLink = within(dialog).getByRole("link", { name: /查看原帖/ });
    expect(originalLink).toHaveAttribute("href", "https://origin.example/posts/1");
    expect(originalLink).toHaveAttribute("target", "_blank");
    expect(originalLink).toHaveAttribute("rel", "noopener noreferrer");
    expect(originalLink.parentElement).toBe(copyButton.parentElement);
    expect(within(dialog).queryByText(/填入创作/)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "填入创作" })).toBeNull();
    expect(within(dialog).getAllByRole("button", { name: /复制/ })).toHaveLength(1);

    fireEvent.click(copyButton);
    await waitFor(() =>
      expect(mocks.copyText).toHaveBeenCalledWith("第一行提示词\n第二行提示词"),
    );
    await waitFor(() => expect(mocks.feedback.message.success).toHaveBeenCalledWith("已复制提示词"));

    mocks.copyText.mockResolvedValueOnce(false);
    fireEvent.click(copyButton);
    await waitFor(() =>
      expect(mocks.feedback.message.error).toHaveBeenCalledWith("复制失败，请手动选择提示词复制"),
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("「更多」Popover 按需展示描述、标签、署名与许可，四项全空时不渲染触发按钮", async () => {
    const entry = makeEntry();
    mocks.fetchEntries.mockResolvedValue(makeResponse({ items: [entry] }));
    mocks.fetchDetail.mockResolvedValue({ ...entry, prompt: "p" });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "更多" }));
    const moreTitle = await screen.findByText("更多信息");
    const popover = moreTitle.parentElement!;
    expect(within(popover).getByText("灵感描述摘要")).toBeInTheDocument();
    for (const tag of entry.tags) {
      expect(within(popover).getByText(`#${tag}`)).toBeInTheDocument();
    }
    expect(within(popover).getByText("作者甲")).toBeInTheDocument();
    expect(within(popover).getByText("CC BY 4.0")).toBeInTheDocument();
    expect(within(popover).queryByText("来源一")).toBeNull();
    expect(within(popover).queryByText("分类A")).toBeNull();
  });

  it("无描述、标签、署名、许可时详情不渲染「更多」按钮", async () => {
    const entry = makeEntry({
      description: "",
      tags: [],
      credit: null,
      license: null,
    });
    mocks.fetchEntries.mockResolvedValue(makeResponse({ items: [entry] }));
    mocks.fetchDetail.mockResolvedValue({ ...entry, prompt: "p" });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("p")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "更多" })).toBeNull();
  });

  it("无封面条目详情使用无图布局，不渲染封面图片", async () => {
    const entry = makeEntry({ mode: "text", coverUrl: null, coverWidth: null, coverHeight: null });
    mocks.fetchEntries.mockResolvedValue(makeResponse({ items: [entry] }));
    mocks.fetchDetail.mockResolvedValue({ ...entry, prompt: "p" });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("p")).toBeInTheDocument();
    expect(dialog.querySelector("img")).toBeNull();
    expect(within(dialog).getByText("文本")).toBeInTheDocument();
  });

  it("不安全原帖地址不渲染查看原帖链接", async () => {
    const entry = makeEntry({ sourceUrl: "javascript:alert(1)" });
    mocks.fetchEntries.mockResolvedValue(makeResponse({ items: [entry] }));
    mocks.fetchDetail.mockResolvedValue({ ...entry, prompt: "p" });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("p")).toBeInTheDocument();
    expect(within(dialog).queryByRole("link", { name: /查看原帖/ })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "复制提示词" })).toBeEnabled();
  });
});

describe("搜索、分类与类型筛选", () => {
  it("仅展示分类与类型筛选，不显示来源筛选与任何计数数字", async () => {
    mocks.fetchEntries.mockResolvedValue(
      makeResponse({
        total: 21,
        sourceCount: 3,
        facets: {
          sources: [
            { id: "src_1", name: "来源一", count: 10 },
            { id: "src_2", name: "来源二", count: 11 },
          ],
          categories: [{ name: "分类A", count: 21 }],
          modes: { image: 21, video: 0, text: 0 },
        },
      }),
    );
    renderPage();
    await screen.findByText("测试灵感标题");

    expect(screen.queryByRole("button", { name: /来源一/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /来源一/ })).toBeNull();
    expect(screen.queryByText("21")).toBeNull();
    expect(screen.queryByText("3")).toBeNull();
    expect(screen.queryByText("共 21 条灵感 · 来自 3 个来源")).toBeNull();
    expect(screen.queryByText("按类型筛选")).toBeNull();
    expect(screen.queryByText("按分类筛选")).toBeNull();

    const typeGroup = screen.getByRole("radiogroup", { name: "按类型筛选" });
    expect(within(typeGroup).getByRole("radio", { name: "全部" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(typeGroup).getByRole("radio", { name: "图片" })).toBeInTheDocument();
    expect(within(typeGroup).getByRole("radio", { name: "视频" })).toBeInTheDocument();
    expect(within(typeGroup).getByRole("radio", { name: "文本" })).toBeInTheDocument();
    expect(within(typeGroup).getByRole("radio", { name: "图片" })).toHaveAttribute(
      "data-variant",
      "chip",
    );

    const categoryGroup = screen.getByRole("radiogroup", { name: "按分类筛选" });
    expect(within(categoryGroup).getByRole("radio", { name: "全部" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(categoryGroup).getByRole("radio", { name: "分类A" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(categoryGroup).toHaveClass("grid", "grid-cols-[auto_minmax(0,1fr)]", "items-start");
    const categoryList = categoryGroup.children[1];
    expect(categoryList).toHaveClass("flex", "min-w-0", "flex-wrap", "items-center", "gap-2");
    expect(within(categoryGroup).getByRole("radio", { name: "全部" }).parentElement).toBe(
      categoryGroup,
    );
    expect(categoryList).toContainElement(
      within(categoryGroup).getByRole("radio", { name: "分类A" }),
    );

    const toolbar = typeGroup.closest(".mt-6");
    expect(toolbar).toHaveClass("grid", "md:grid-cols-[auto_minmax(0,1fr)]");
    expect(typeGroup).toHaveClass("md:col-start-1", "md:row-start-1");
    expect(categoryGroup.parentElement).toHaveClass(
      "md:col-span-2",
      "md:row-start-2",
    );
    expect(screen.getByRole("textbox", { name: "搜索灵感" }).parentElement).toHaveClass(
      "md:col-start-2",
      "md:row-start-1",
      "md:justify-self-end",
    );
  });

  it("分类最多占两行，超出项收进更多菜单，选择隐藏分类后仍保持可见", async () => {
    const names = ["未分类", "A", "B", "C", "D", "E", "F", "G"];
    mocks.fetchEntries.mockResolvedValue(
      makeResponse({
        facets: {
          sources: [{ id: "src_1", name: "来源一", count: 1 }],
          categories: names.map((name) => ({ name, count: 1 })),
          modes: { image: 1, video: 0, text: 0 },
        },
      }),
    );
    renderPage();
    await screen.findByText("测试灵感标题");

    const categoryGroup = screen.getByRole("radiogroup", { name: "按分类筛选" });
    const categoryList = categoryGroup.children[1] as HTMLElement;
    Object.defineProperty(categoryList, "clientWidth", { configurable: true, value: 300 });
    document
      .querySelectorAll<HTMLElement>('[data-measure="category"]')
      .forEach((element) => {
        vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ width: 80 } as DOMRect);
      });
    const moreMeasure = document.querySelector<HTMLElement>('[data-measure="more"]');
    expect(moreMeasure).not.toBeNull();
    vi.spyOn(moreMeasure!, "getBoundingClientRect").mockReturnValue({ width: 50 } as DOMRect);

    fireEvent(window, new Event("resize"));
    const moreButton = await screen.findByRole("button", { name: "更多" });
    expect(within(categoryGroup).queryByRole("radio", { name: "E" })).toBeNull();
    expect(within(categoryGroup).queryByRole("radio", { name: "F" })).toBeNull();
    expect(within(categoryGroup).queryByRole("radio", { name: "G" })).toBeNull();

    fireEvent.keyDown(moreButton, { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "E" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "F" }));

    await waitFor(() =>
      expect(within(categoryGroup).getByRole("radio", { name: "F" })).toHaveAttribute(
        "aria-checked",
        "true",
      ),
    );
    expect(within(categoryGroup).getByRole("button", { name: "更多" })).toBeInTheDocument();
  });

  it("切换分类加载期间保留全部分类选项与选中态，不闪回未分类", async () => {
    const categories = [
      { name: "未分类", count: 1 },
      { name: "分类A", count: 1 },
      { name: "分类B", count: 1 },
    ];
    const facets = {
      sources: [{ id: "src_1", name: "来源一", count: 1 }],
      categories,
      modes: { image: 1, video: 0, text: 0 },
    };
    let resolveNext!: (value: InspirationEntriesResponse) => void;
    mocks.fetchEntries
      .mockResolvedValueOnce(makeResponse({ facets }))
      .mockImplementationOnce(
        () =>
          new Promise<InspirationEntriesResponse>((resolve) => {
            resolveNext = resolve;
          }),
      );
    renderPage();
    await screen.findByText("测试灵感标题");

    const categoryGroup = screen.getByRole("radiogroup", { name: "按分类筛选" });
    expect(within(categoryGroup).getByRole("radio", { name: "未分类" })).toBeInTheDocument();
    fireEvent.click(within(categoryGroup).getByRole("radio", { name: "分类A" }));
    await waitFor(() => expect(mocks.fetchEntries).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("测试灵感标题")).toBeNull();
    expect(document.querySelectorAll('[aria-hidden="true"] .animate-pulse').length).toBeGreaterThan(
      0,
    );

    expect(within(categoryGroup).getByRole("radio", { name: "分类A" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(categoryGroup).getByRole("radio", { name: "未分类" })).toBeInTheDocument();
    expect(within(categoryGroup).getByRole("radio", { name: "分类B" })).toBeInTheDocument();
    expect(
      within(categoryGroup)
        .getAllByRole("radio")
        .filter((radio) => radio.getAttribute("aria-checked") === "true")
        .map((radio) => radio.textContent),
    ).toEqual(["分类A"]);

    resolveNext(makeResponse({ facets }));
    await waitFor(() =>
      expect(within(categoryGroup).getByRole("radio", { name: "分类A" })).toHaveAttribute(
        "aria-checked",
        "true",
      ),
    );
    expect(within(categoryGroup).getByRole("radio", { name: "未分类" })).toBeInTheDocument();
    expect(await screen.findByText("测试灵感标题")).toBeInTheDocument();
  });

  it("搜索输入防抖 300ms 后带 q 查询；回车或搜索按钮立即触发，清空立即重置", async () => {
    renderPage();
    await screen.findByText("测试灵感标题");

    const input = screen.getByRole("textbox", { name: "搜索灵感" });
    expect(input.parentElement).toHaveAttribute("data-slot", "input-group");
    expect(input.parentElement?.firstElementChild).toHaveAttribute(
      "data-align",
      "inline-start",
    );
    const searchButton = screen.getByRole("button", { name: "搜索" });
    expect(searchButton).toHaveAttribute("data-variant", "secondary");
    expect(searchButton).toHaveTextContent("搜索");
    fireEvent.change(input, { target: { value: "  太空  " } });
    expect(mocks.fetchEntries).toHaveBeenCalledTimes(1);

    await waitFor(
      () => {
        expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ q: "太空", page: 1 });
      },
      { timeout: 1500 },
    );
    expect(mocks.fetchEntries).toHaveBeenCalledTimes(2);

    fireEvent.change(input, { target: { value: "建筑" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ q: "建筑", page: 1 }),
    );

    fireEvent.change(input, { target: { value: "人物" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ q: "人物", page: 1 }),
    );

    fireEvent.click(screen.getByRole("button", { name: "清除输入" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "搜索灵感" })).toHaveValue(""));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ q: undefined, page: 1 }),
    );
  });

  it("点击分类 / 类型分面携带参数并保留有效组合，不展示独立重置入口", async () => {
    mocks.fetchEntries.mockResolvedValue(
      makeResponse({
        facets: {
          sources: [{ id: "src_1", name: "来源一", count: 1 }],
          categories: [{ name: "分类A", count: 1 }],
          modes: { image: 1, video: 1, text: 0 },
        },
      }),
    );
    renderPage();
    await screen.findByText("测试灵感标题");
    const typeOption = (name: string) =>
      within(screen.getByRole("radiogroup", { name: "按类型筛选" })).getByRole("radio", { name });
    const categoryOption = (name: string) =>
      within(screen.getByRole("radiogroup", { name: "按分类筛选" })).getByRole("radio", { name });

    fireEvent.click(categoryOption("分类A"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "分类A",
        page: 1,
      }),
    );

    fireEvent.click(typeOption("视频"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "分类A",
        mode: "video",
      }),
    );
    expect(typeOption("视频")).toHaveAttribute("aria-checked", "true");
    expect(categoryOption("分类A")).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("button", { name: "重置筛选" })).not.toBeInTheDocument();
  });

  it("再次点击已选类型或分类回到全部", async () => {
    renderPage();
    await screen.findByText("测试灵感标题");
    const typeOption = (name: string) =>
      within(screen.getByRole("radiogroup", { name: "按类型筛选" })).getByRole("radio", { name });
    const categoryOption = (name: string) =>
      within(screen.getByRole("radiogroup", { name: "按分类筛选" })).getByRole("radio", { name });

    fireEvent.click(typeOption("视频"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        mode: "video",
        page: 1,
      }),
    );
    expect(typeOption("视频")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(typeOption("视频"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        mode: undefined,
        page: 1,
      }),
    );
    expect(typeOption("全部")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(typeOption("文本"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        mode: "text",
        page: 1,
      }),
    );
    fireEvent.click(typeOption("文本"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        mode: undefined,
        page: 1,
      }),
    );
    expect(typeOption("全部")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(categoryOption("分类A"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "分类A",
        page: 1,
      }),
    );
    expect(categoryOption("分类A")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(categoryOption("分类A"));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: undefined,
        page: 1,
      }),
    );
    expect(categoryOption("全部")).toHaveAttribute("aria-checked", "true");
  });

  it("切换类型后当前分类在新类型中不存在时清除分类并回到全部", async () => {
    const imageEntry = makeEntry({
      id: "ent_image",
      mode: "image",
      title: "图片灵感",
      category: "奇幻科幻",
    });
    const textEntry = makeEntry({
      id: "ent_text",
      mode: "text",
      title: "文本灵感",
      category: "文案",
    });
    const sources = [{ id: "src_1", name: "来源一", count: 2 }];
    const allCategories = [
      { name: "奇幻科幻", count: 1 },
      { name: "文案", count: 1 },
    ];
    mocks.fetchEntries.mockImplementation(async (params: { category?: string; mode?: string }) => {
      if (params.category === "奇幻科幻") {
        return makeResponse({
          items: [imageEntry],
          facets: {
            sources,
            categories: allCategories,
            modes: { image: 1, video: 0, text: 0 },
          },
        });
      }
      if (params.mode === "text") {
        return makeResponse({
          items: [textEntry],
          facets: {
            sources,
            categories: [{ name: "文案", count: 1 }],
            modes: { image: 1, video: 0, text: 1 },
          },
        });
      }
      return makeResponse({
        items: [imageEntry, textEntry],
        facets: {
          sources,
          categories: allCategories,
          modes: { image: 1, video: 0, text: 1 },
        },
      });
    });
    renderPage();
    await screen.findByText("图片灵感");

    const typeGroup = screen.getByRole("radiogroup", { name: "按类型筛选" });
    const categoryGroup = screen.getByRole("radiogroup", { name: "按分类筛选" });
    fireEvent.click(within(categoryGroup).getByRole("radio", { name: "奇幻科幻" }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "奇幻科幻",
        page: 1,
      }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('[aria-hidden="true"] .animate-pulse')).toHaveLength(0),
    );

    fireEvent.click(within(typeGroup).getByRole("radio", { name: "文本" }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        mode: "text",
        category: undefined,
        page: 1,
      }),
    );
    expect(
      mocks.fetchEntries.mock.calls.some(
        (call) => call[0]?.category === "奇幻科幻" && call[0]?.mode === "text",
      ),
    ).toBe(false);
    expect(await screen.findByText("文本灵感")).toBeInTheDocument();
    expect(within(typeGroup).getByRole("radio", { name: "文本" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(categoryGroup).getByRole("radio", { name: "全部" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(categoryGroup).queryByRole("radio", { name: "奇幻科幻" })).toBeNull();
    expect(within(categoryGroup).getByRole("radio", { name: "文案" })).toBeInTheDocument();
  });

  it("分类加载中切换类型时，响应表明该类型无此分类后自动清除分类并补拉结果", async () => {
    const imageEntry = makeEntry({
      id: "ent_image",
      mode: "image",
      title: "图片灵感",
      category: "奇幻科幻",
    });
    const textEntry = makeEntry({
      id: "ent_text",
      mode: "text",
      title: "文本灵感",
      category: "文案",
    });
    const sources = [{ id: "src_1", name: "来源一", count: 2 }];
    let resolveInvalid!: (value: InspirationEntriesResponse) => void;
    let resolveText!: (value: InspirationEntriesResponse) => void;
    mocks.fetchEntries.mockImplementation((params: { category?: string; mode?: string }) => {
      if (params.category === "奇幻科幻" && params.mode === "text") {
        return new Promise<InspirationEntriesResponse>((resolve) => {
          resolveInvalid = resolve;
        });
      }
      if (params.mode === "text") {
        return new Promise<InspirationEntriesResponse>((resolve) => {
          resolveText = resolve;
        });
      }
      if (params.category === "奇幻科幻") {
        return new Promise<InspirationEntriesResponse>(() => {});
      }
      return Promise.resolve(
        makeResponse({
          items: [imageEntry, textEntry],
          facets: {
            sources,
            categories: [
              { name: "奇幻科幻", count: 1 },
              { name: "文案", count: 1 },
            ],
            modes: { image: 1, video: 0, text: 1 },
          },
        }),
      );
    });
    renderPage();
    await screen.findByText("图片灵感");

    const typeGroup = screen.getByRole("radiogroup", { name: "按类型筛选" });
    const categoryGroup = screen.getByRole("radiogroup", { name: "按分类筛选" });
    fireEvent.click(within(categoryGroup).getByRole("radio", { name: "奇幻科幻" }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "奇幻科幻",
      }),
    );
    fireEvent.click(within(typeGroup).getByRole("radio", { name: "文本" }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "奇幻科幻",
        mode: "text",
      }),
    );

    resolveInvalid(
      makeResponse({
        items: [],
        total: 0,
        facets: {
          sources,
          categories: [
            { name: "文案", count: 1 },
            { name: "奇幻科幻", count: 0 },
          ],
          modes: { image: 1, video: 0, text: 0 },
        },
      }),
    );
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        mode: "text",
        category: undefined,
        page: 1,
      }),
    );
    expect(resolveText).toBeTypeOf("function");
    resolveText(
      makeResponse({
        items: [textEntry],
        facets: {
          sources,
          categories: [{ name: "文案", count: 1 }],
          modes: { image: 1, video: 0, text: 1 },
        },
      }),
    );

    expect(await screen.findByText("文本灵感")).toBeInTheDocument();
    expect(within(categoryGroup).getByRole("radio", { name: "全部" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(categoryGroup).queryByRole("radio", { name: "奇幻科幻" })).toBeNull();
    expect(within(categoryGroup).getByRole("radio", { name: "文案" })).toBeInTheDocument();
  });

  it("三种空态：无启用来源 / 已启用但暂无内容 / 筛选无结果可重置", async () => {
    mocks.fetchEntries.mockResolvedValueOnce(
      makeResponse({
        items: [],
        total: 0,
        sourceCount: 0,
        facets: { sources: [], categories: [], modes: { image: 0, video: 0, text: 0 } },
      }),
    );
    const first = renderPage();
    expect(await screen.findByText("暂无灵感来源")).toBeInTheDocument();
    first.unmount();

    mocks.fetchEntries.mockResolvedValueOnce(
      makeResponse({
        items: [],
        total: 0,
        sourceCount: 1,
        facets: {
          sources: [{ id: "src_1", name: "来源一", count: 0 }],
          categories: [],
          modes: { image: 0, video: 0, text: 0 },
        },
      }),
    );
    const second = renderPage();
    expect(await screen.findByText("暂时还没有灵感内容")).toBeInTheDocument();
    second.unmount();

    mocks.fetchEntries
      .mockResolvedValueOnce(makeResponse())
      .mockResolvedValueOnce(
        makeResponse({
          items: [],
          total: 0,
          sourceCount: 0,
          facets: { sources: [], categories: [], modes: { image: 0, video: 0, text: 0 } },
        }),
      )
      .mockResolvedValue(makeResponse());
    renderPage();
    await screen.findByText("测试灵感标题");
    fireEvent.click(screen.getByRole("radio", { name: "分类A" }));
    expect(await screen.findByText("没有找到符合条件的作品")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重置筛选" })).not.toBeInTheDocument();
    const resetButton = screen.getByRole("button", { name: "清除筛选" });
    expect(resetButton).toHaveAttribute("data-variant", "secondary");
    const callsBeforeReset = mocks.fetchEntries.mock.calls.length;
    fireEvent.click(resetButton);
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.length).toBeGreaterThan(callsBeforeReset),
    );
    expect(await screen.findByText("测试灵感标题")).toBeInTheDocument();
  });
});

describe("向下滚动懒加载与骨架", () => {
  it("首次加载展示 8 张骨架卡，滚动到底部追加下一页并展示 4 张追加骨架卡", async () => {
    const page1Items = Array.from({ length: 20 }, (_, index) =>
      makeEntry({ id: `ent_${index + 1}`, title: `灵感 ${index + 1}` }),
    );
    const page2Entry = makeEntry({ id: "ent_21", title: "灵感 21" });
    let resolvePage2!: (value: InspirationEntriesResponse) => void;
    mocks.fetchEntries
      .mockResolvedValueOnce(makeResponse({ items: page1Items, total: 21 }))
      .mockImplementationOnce(
        () =>
          new Promise<InspirationEntriesResponse>((resolve) => {
            resolvePage2 = resolve;
          }),
      );

    renderPage();
    expect(document.querySelectorAll('[aria-hidden="true"] .animate-pulse').length).toBeGreaterThan(0);
    expect(await screen.findByText("灵感 1")).toBeInTheDocument();

    const observer = FakeIntersectionObserver.instances.at(-1)!;
    expect(observer.options?.rootMargin).toBe("400px");
    observer.trigger(true);

    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2, pageSize: 20 }),
    );
    expect(screen.getByText("灵感 1")).toBeInTheDocument();
    expect(screen.queryByText("灵感 21")).toBeNull();
    expect(observer.disconnected).toBe(true);

    resolvePage2(makeResponse({ items: [page2Entry], total: 21, page: 2 }));
    expect(await screen.findByText("灵感 21")).toBeInTheDocument();
    expect(screen.getByText("已经到底了")).toBeInTheDocument();
    expect(FakeIntersectionObserver.instances.every((instance) => instance.disconnected)).toBe(true);
  });

  it("下一页请求失败保留已加载卡片并提供重试", async () => {
    const page1Items = Array.from({ length: 20 }, (_, index) =>
      makeEntry({ id: `ent_${index + 1}`, title: `灵感 ${index + 1}` }),
    );
    mocks.fetchEntries
      .mockResolvedValueOnce(makeResponse({ items: page1Items, total: 21 }))
      .mockRejectedValueOnce(new Error("网络异常"))
      .mockResolvedValueOnce(
        makeResponse({
          items: [makeEntry({ id: "ent_21", title: "灵感 21" })],
          total: 21,
          page: 2,
        }),
      );

    renderPage();
    expect(await screen.findByText("灵感 1")).toBeInTheDocument();
    FakeIntersectionObserver.instances.at(-1)!.trigger(true);

    expect(await screen.findByText("网络异常")).toBeInTheDocument();
    expect(screen.getByText("灵感 1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重试/ }));
    expect(await screen.findByText("灵感 21")).toBeInTheDocument();
  });

  it("无 IntersectionObserver 时不自动加载下一页", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const page1Items = Array.from({ length: 20 }, (_, index) =>
      makeEntry({ id: `ent_${index + 1}`, title: `灵感 ${index + 1}` }),
    );
    mocks.fetchEntries.mockResolvedValue(makeResponse({ items: page1Items, total: 21 }));

    renderPage();
    expect(await screen.findByText("灵感 1")).toBeInTheDocument();
    expect(mocks.fetchEntries).toHaveBeenCalledTimes(1);
  });
});
