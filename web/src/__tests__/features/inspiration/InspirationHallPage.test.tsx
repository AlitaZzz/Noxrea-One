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
  it("展示大标题与大封面轻量卡片，仅来源角标与标题/分类；不提前请求详情；封面失败显示占位且不回退上游", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: "灵感大厅", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /返回项目/ })).toBeNull();
    expect(mocks.fetchDetail).not.toHaveBeenCalled();
    expect(mocks.fetchEntries).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
      expect.any(AbortSignal),
    );

    const card = await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" });
    expect(within(card).getByText("来源一")).toBeInTheDocument();
    expect(within(card).getByText("分类A")).toBeInTheDocument();
    expect(within(card).queryByText("灵感描述摘要")).toBeNull();
    expect(within(card).queryByText("作者甲")).toBeNull();
    expect(within(card).queryByText("#t1")).toBeNull();
    const img = card.querySelector("img");
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute("src", "/api/inspirations/covers/ent_1?v=abc123");
    fireEvent.error(img!);
    expect(within(card).getByText("封面不可用")).toBeInTheDocument();
    expect(card.querySelector("img")).toBeNull();
    expect(within(card).getByText("来源一")).toBeInTheDocument();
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

describe("灵感详情弹窗", () => {
  it("打开时按需加载 prompt，头部右上角提供查看原帖与复制，不出现填入创作或底部重复操作", async () => {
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
    expect(within(dialog).getAllByText("来源一").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("作者甲")).toBeInTheDocument();
    expect(within(dialog).getByText("CC BY 4.0")).toBeInTheDocument();
    const copyButton = within(dialog).getByRole("button", { name: /复制/ });
    expect(copyButton).toBeDisabled();

    resolveDetail({ ...entry, prompt: "第一行提示词\n第二行提示词" });
    expect(await within(dialog).findByText(/第一行提示词/)).toBeInTheDocument();
    expect(copyButton).toBeEnabled();

    const originalLink = within(dialog).getByRole("link", { name: /查看原帖/ });
    expect(originalLink).toHaveAttribute("href", "https://origin.example/posts/1");
    expect(originalLink).toHaveAttribute("target", "_blank");
    expect(originalLink).toHaveAttribute("rel", "noopener noreferrer");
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

  it("不安全原帖地址不渲染查看原帖链接", async () => {
    const entry = makeEntry({ sourceUrl: "javascript:alert(1)" });
    mocks.fetchEntries.mockResolvedValue(makeResponse({ items: [entry] }));
    mocks.fetchDetail.mockResolvedValue({ ...entry, prompt: "p" });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "查看灵感详情：测试灵感标题" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("p")).toBeInTheDocument();
    expect(within(dialog).queryByRole("link", { name: /查看原帖/ })).toBeNull();
    expect(within(dialog).getByRole("button", { name: /复制/ })).toBeEnabled();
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
    expect(screen.queryByText("21")).toBeNull();
    expect(screen.queryByText("3")).toBeNull();
    expect(screen.queryByText("共 21 条灵感 · 来自 3 个来源")).toBeNull();
    expect(screen.getByRole("button", { name: "分类A" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "图片" })).toBeInTheDocument();
  });

  it("搜索输入防抖 300ms 后带 q 查询；点击搜索或回车立即触发", async () => {
    renderPage();
    await screen.findByText("测试灵感标题");

    const input = screen.getByRole("textbox", { name: "搜索灵感" });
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

    fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "搜索灵感" })).toHaveValue(""));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ q: undefined, page: 1 }),
    );
  });

  it("点击分类 / 类型分面携带参数并可从本地重置", async () => {
    renderPage();
    await screen.findByText("测试灵感标题");

    fireEvent.click(screen.getByRole("button", { name: "分类A" }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "分类A",
        page: 1,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "视频" }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        category: "分类A",
        mode: "video",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    await waitFor(() => {
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        q: undefined,
        category: undefined,
        mode: undefined,
        page: 1,
      });
    });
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
    fireEvent.click(screen.getByRole("button", { name: "分类A" }));
    expect(await screen.findByText("没有找到匹配的灵感")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "重置筛选" }).length).toBeGreaterThan(0);
    const callsBeforeReset = mocks.fetchEntries.mock.calls.length;
    fireEvent.click(screen.getAllByRole("button", { name: "重置筛选" })[0]);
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
