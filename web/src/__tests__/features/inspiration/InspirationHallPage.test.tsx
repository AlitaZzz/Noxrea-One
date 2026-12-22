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
  push: vi.fn(),
  savePreference: vi.fn(),
  logout: vi.fn(),
  feedback: {
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => "/inspirations",
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => mocks.feedback,
}));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => ({ username: "tester", avatarKey: null }),
  savePreference: mocks.savePreference,
  logout: mocks.logout,
}));
vi.mock("@/lib/utils/text-export", () => ({
  copyText: mocks.copyText,
}));
vi.mock("@/features/inspiration/api", () => ({
  fetchInspirationEntries: mocks.fetchEntries,
  fetchInspirationEntryDetail: mocks.fetchDetail,
}));

import { InspirationHallPage } from "@/features/inspiration";

afterEach(cleanup);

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

function FakeAccountMenu({ trigger }: { trigger?: React.ReactNode }) {
  return <div data-testid="account-menu">{trigger}</div>;
}
function FakeAccountSettings() {
  return null;
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <InspirationHallPage
        accountMenu={FakeAccountMenu}
        accountSettings={FakeAccountSettings}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.copyText.mockResolvedValue(true);
  mocks.fetchEntries.mockResolvedValue(makeResponse());
});

describe("灵感大厅列表与卡片", () => {
  it("展示卡片与来源摘要，不提前请求详情；封面加载失败显示占位且不回退上游", async () => {
    renderPage();

    expect(await screen.findByText("测试灵感标题")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /返回项目/ })).toHaveAttribute("href", "/project");
    expect(mocks.fetchDetail).not.toHaveBeenCalled();
    expect(mocks.fetchEntries).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
      expect.any(AbortSignal),
    );

    const card = screen.getByRole("button", { name: "查看灵感详情：测试灵感标题" });
    expect(within(card).getByText("灵感描述摘要")).toBeInTheDocument();
    expect(within(card).getByText("分类A")).toBeInTheDocument();
    expect(within(card).getByText("来源一")).toBeInTheDocument();
    expect(within(card).getByText("作者甲")).toBeInTheDocument();
    expect(within(card).getByText("#t1")).toBeInTheDocument();
    expect(within(card).getByText("+1")).toBeInTheDocument();
    const img = card.querySelector("img");
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute("src", "/api/inspirations/covers/ent_1?v=abc123");
    fireEvent.error(img!);
    expect(within(card).getByText("封面不可用")).toBeInTheDocument();
    expect(card.querySelector("img")).toBeNull();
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

describe("搜索、分面与空态", () => {
  it("搜索输入防抖 300ms 后带 q 查询并回到第一页", async () => {
    renderPage();
    await screen.findByText("测试灵感标题");

    const input = screen.getByRole("textbox", { name: "搜索灵感" });
    fireEvent.change(input, { target: { value: "  太空  " } });
    expect(mocks.fetchEntries).toHaveBeenCalledTimes(1);

    await waitFor(
      () => {
        const lastQuery = mocks.fetchEntries.mock.calls.at(-1)?.[0];
        expect(lastQuery).toMatchObject({ q: "太空", page: 1 });
      },
      { timeout: 1500 },
    );
    expect(mocks.fetchEntries).toHaveBeenCalledTimes(2);
  });

  it("点击来源 / 分类 / 类型分面携带参数并可从本地重置", async () => {
    renderPage();
    await screen.findByText("测试灵感标题");

    fireEvent.click(screen.getByRole("button", { name: /来源一/ }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ source: "src_1", page: 1 }),
    );

    fireEvent.click(screen.getByRole("button", { name: /分类A/ }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        source: "src_1",
        category: "分类A",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /视频/ }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        source: "src_1",
        category: "分类A",
        mode: "video",
      }),
    );

    fireEvent.click(screen.getAllByRole("button", { name: "重置筛选" })[0]);
    await waitFor(() => {
      const query = mocks.fetchEntries.mock.calls.at(-1)?.[0];
      expect(query).toMatchObject({
        q: undefined,
        source: undefined,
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
    expect(screen.queryByText("按来源筛选")).toBeNull();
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
    expect(screen.getByText("按来源筛选")).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("button", { name: /分类A/ }));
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

describe("分页", () => {
  it("服务端分页展示摘要并切换上下页，首页上一页禁用", async () => {
    const page1Items = Array.from({ length: 20 }, (_, index) =>
      makeEntry({ id: `ent_${index + 1}`, title: `灵感 ${index + 1}` }),
    );
    const page2Entry = makeEntry({ id: "ent_21", title: "灵感 21" });
    mocks.fetchEntries.mockImplementation(async (query: { page?: number }) => {
      if (query.page === 2) {
        return makeResponse({
          items: [page2Entry],
          total: 21,
          page: 2,
          facets: {
            sources: [{ id: "src_1", name: "来源一", count: 21 }],
            categories: [{ name: "分类A", count: 21 }],
            modes: { image: 21, video: 0, text: 0 },
          },
        });
      }
      return makeResponse({
        items: page1Items,
        total: 21,
        page: 1,
        facets: {
          sources: [{ id: "src_1", name: "来源一", count: 21 }],
          categories: [{ name: "分类A", count: 21 }],
          modes: { image: 21, video: 0, text: 0 },
        },
      });
    });
    renderPage();

    expect(await screen.findByText("第 1–20 条，共 21 条")).toBeInTheDocument();
    expect(screen.getByText("第 1 / 2 页")).toBeInTheDocument();
    expect(screen.getByText("共 21 条灵感 · 来自 1 个来源")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /上一页/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /下一页/ }));
    await waitFor(() =>
      expect(mocks.fetchEntries.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2, pageSize: 20 }),
    );
    expect(await screen.findByText("第 21–21 条，共 21 条")).toBeInTheDocument();
    expect(screen.getByText("第 2 / 2 页")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /下一页/ })).toBeDisabled();
  });
});
