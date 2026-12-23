// @vitest-environment jsdom
import "@/lib/i18n/config";

import type {
  InspirationAdminEntryRecord,
  InspirationSourceRecord,
  InspirationSyncRunRecord,
  InspirationTestFetchResult,
} from "@leosa/shared/inspirations";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  listSources: vi.fn(),
  createSource: vi.fn(),
  updateSource: vi.fn(),
  deleteSource: vi.fn(),
  startSync: vi.fn(),
  testFetch: vi.fn(),
  listRuns: vi.fn(),
  listEntries: vi.fn(),
  feedback: {
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  },
}));

vi.mock("@/components/ui/use-app-feedback", () => ({ useAppFeedback: () => mocks.feedback }));
vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      listInspirationSources: mocks.listSources,
      createInspirationSource: mocks.createSource,
      updateInspirationSource: mocks.updateSource,
      deleteInspirationSource: mocks.deleteSource,
      startInspirationSourceSync: mocks.startSync,
      testFetchInspirationSource: mocks.testFetch,
      listInspirationSourceRuns: mocks.listRuns,
      listInspirationEntries: mocks.listEntries,
    },
  };
});

import { AdminInspirationsPage } from "@/features/admin";

afterEach(cleanup);

function makeRun(overrides: Partial<InspirationSyncRunRecord> = {}): InspirationSyncRunRecord {
  return {
    id: "run_1",
    sourceId: "src_1",
    trigger: "schedule",
    status: "success",
    startedAt: "2026-12-20T00:00:00.000Z",
    finishedAt: "2026-12-20T00:00:01.000Z",
    durationMs: 1000,
    created: 2,
    updated: 0,
    skipped: 1,
    absent: 0,
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeSource(overrides: Partial<InspirationSourceRecord> = {}): InspirationSourceRecord {
  return {
    id: "src_1",
    name: "来源一",
    kind: "json_feed",
    config: { feedUrl: "https://feed.example/feed.json" },
    enabled: true,
    intervalMinutes: 360,
    defaults: { mode: "image", category: "摄影", tags: ["标签"], credit: "", license: "" },
    lastAttemptAt: "2026-12-20T00:00:00.000Z",
    lastSuccessAt: "2026-12-20T00:00:00.000Z",
    nextSyncAt: "2026-12-20T06:00:00.000Z",
    lastError: null,
    entryCount: 3,
    lastRun: makeRun(),
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
    ...overrides,
  };
}

function makeEntry(
  overrides: Partial<InspirationAdminEntryRecord> = {},
): InspirationAdminEntryRecord {
  return {
    id: "ent_1",
    sourceId: "src_1",
    sourceName: "来源一",
    mode: "image",
    title: "管理端条目",
    category: "摄影",
    tags: ["a", "b", "c", "d"],
    ratio: null,
    credit: "作者乙",
    license: "CC BY 4.0",
    sourceUrl: "https://origin.example/entry/1",
    coverStatus: "ready",
    coverAttempts: 0,
    coverUrl: "/api/inspirations/covers/ent_1?v=abc",
    publishedAt: "2026-12-18T00:00:00.000Z",
    firstSeenAt: "2026-12-19T00:00:00.000Z",
    lastSeenAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AdminInspirationsPage />
    </QueryClientProvider>,
  );
}

function sourceRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest("tr");
  if (!row) throw new Error(`row for ${name} not found`);
  return row;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.listSources.mockResolvedValue({ sources: [makeSource()] });
  mocks.listRuns.mockResolvedValue({ items: [makeRun()], total: 1, page: 1, pageSize: 20 });
  mocks.listEntries.mockResolvedValue({ items: [makeEntry()], total: 1, page: 1, pageSize: 20 });
});

describe("来源列表与操作", () => {
  it("展示来源、禁用的同步按钮与活跃运行的同步态；立即同步提交后刷新列表", async () => {
    const disabled = makeSource({ id: "src_2", name: "来源二", enabled: false, entryCount: 2 });
    const busy = makeSource({
      id: "src_3",
      name: "来源三",
      entryCount: 0,
      lastRun: makeRun({ id: "run_busy", sourceId: "src_3", status: "running" }),
    });
    mocks.listSources.mockResolvedValue({ sources: [makeSource(), disabled, busy] });
    mocks.startSync.mockResolvedValue({ runId: "run_new" });
    renderPage();

    expect(await screen.findByText("来源一")).toBeInTheDocument();
    expect(screen.getByText(/3 个来源 · 5 条条目/)).toBeInTheDocument();
    expect(within(sourceRow("来源一")).queryByText("src_1")).not.toBeInTheDocument();

    const enabledSync = within(sourceRow("来源一")).getByRole("button", { name: "立即同步" });
    expect(enabledSync).toBeEnabled();
    expect(
      within(sourceRow("来源二")).getByRole("button", { name: "立即同步" }),
    ).toBeDisabled();
    const busySync = within(sourceRow("来源三")).getByRole("button", { name: /同步中/ });
    expect(busySync).toBeDisabled();

    const callsBefore = mocks.listSources.mock.calls.length;
    fireEvent.click(enabledSync);
    await waitFor(() => expect(mocks.startSync).toHaveBeenCalledWith("src_1"));
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已提交「来源一」的手动同步任务"),
    );
    await waitFor(() => expect(mocks.listSources.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(mocks.startSync).toHaveBeenCalledTimes(1);
  });

  it("手动同步返回 409 时通知错误并刷新列表，不自动重试", async () => {
    mocks.startSync.mockRejectedValueOnce(
      new ApiError(409, "该来源已有同步任务在排队或执行中", {
        error: "inspiration.source_busy",
      }),
    );
    renderPage();
    await screen.findByText("来源一");
    const callsBefore = mocks.listSources.mock.calls.length;

    fireEvent.click(within(sourceRow("来源一")).getByRole("button", { name: "立即同步" }));
    await waitFor(() => expect(mocks.feedback.notification.error).toHaveBeenCalled());
    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith(
        expect.objectContaining({ description: "该来源已有同步任务在排队或执行中" }),
      ),
    );
    expect(mocks.startSync).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mocks.listSources.mock.calls.length).toBeGreaterThanOrEqual(callsBefore + 1),
    );
  });

  it("删除需二次确认，提示移除条目数与前台不再展示，确认后调用删除并提示结果", async () => {
    mocks.deleteSource.mockResolvedValue({ id: "src_1", removedEntries: 3 });
    renderPage();
    await screen.findByText("来源一");

    fireEvent.click(within(sourceRow("来源一")).getByRole("button", { name: "删除" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("删除灵感来源「来源一」？")).toBeInTheDocument();
    expect(within(dialog).getByText(/将移除该来源的 3 条条目/)).toBeInTheDocument();
    expect(within(dialog).getByText(/前台灵感大厅将不再展示该来源内容/)).toBeInTheDocument();
    expect(mocks.deleteSource).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "删除来源" }));
    await waitFor(() => expect(mocks.deleteSource).toHaveBeenCalledWith("src_1"));
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith(
        "已删除灵感来源「来源一」，移除 3 条条目",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("运行记录抽屉展示运行状态与错误摘要", async () => {
    mocks.listRuns.mockResolvedValue({
      items: [
        makeRun({ id: "run_ok" }),
        makeRun({
          id: "run_fail",
          status: "failed",
          errorCode: "fetch_timeout",
          errorMessage: "Upstream request timed out",
        }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    });
    renderPage();
    await screen.findByText("来源一");

    fireEvent.click(within(sourceRow("来源一")).getByRole("button", { name: /运行记录/ }));
    await waitFor(() =>
      expect(mocks.listRuns).toHaveBeenCalledWith(
        "src_1",
        { page: 1, pageSize: 20 },
        expect.any(AbortSignal),
      ),
    );
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("运行记录 · 来源一")).toBeInTheDocument();
    expect(within(sheet).getByText("成功")).toBeInTheDocument();
    expect(within(sheet).getByText("失败")).toBeInTheDocument();
    expect(within(sheet).getByText("抓取超时，请检查来源地址或稍后重试")).toBeInTheDocument();
  });
});

describe("新建、编辑与试抓取", () => {
  it("新建抽屉本地校验字段级错误显示在标题下，切换类型显示对应配置，试抓取只读展示摘要与预览", async () => {
    renderPage();
    await screen.findByText("来源一");

    fireEvent.click(screen.getAllByRole("button", { name: "新建来源" })[0]);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("新建灵感来源")).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    expect(mocks.createSource).not.toHaveBeenCalled();
    expect(within(sheet).getByText(/请修正以下字段/)).toBeInTheDocument();
    expect(within(sheet).getAllByText("请输入来源名称").length).toBeGreaterThan(0);
    expect(within(sheet).getAllByText("请输入案例列表地址").length).toBeGreaterThan(0);
    expect(within(sheet).getAllByText("请输入分类表地址").length).toBeGreaterThan(0);
    expect(within(sheet).getByLabelText(/^名称/)).toHaveAttribute("aria-invalid", "true");

    const kindTrigger = within(sheet).getByRole("combobox", { name: /来源类型/ });
    fireEvent.pointerDown(kindTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(kindTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "JSON Feed" }));
    expect(within(sheet).queryByLabelText("案例列表地址")).toBeNull();
    const feedInput = within(sheet).getByLabelText(/^订阅源地址/);

    fireEvent.change(within(sheet).getByLabelText(/^名称/), { target: { value: "我的来源" } });
    fireEvent.change(feedInput, {
      target: { value: "https://user:pw@feed.example/feed.json" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    expect(mocks.createSource).not.toHaveBeenCalled();
    expect(within(sheet).getAllByText("请输入不含凭据的 http/https 地址").length).toBeGreaterThan(0);

    fireEvent.change(feedInput, { target: { value: "https://feed.example/feed.json" } });
    const testResult: InspirationTestFetchResult = {
      kind: "json_feed",
      total: 3,
      accepted: 2,
      skipped: 1,
      truncated: true,
      previews: [
        {
          externalId: "ext-1",
          title: "预览标题",
          mode: "image",
          category: "分类B",
          tags: ["x", "y"],
          credit: "作者丙",
          sourceUrl: "https://origin.example/p/1",
          hasCover: true,
        },
      ],
      first: {
        externalId: "ext-1",
        mode: "image",
        title: "预览标题",
        description: "描述",
        prompt: "提示词正文",
        originalImageUrl: "https://img.example/1.jpg",
        category: "分类B",
        tags: ["x", "y"],
        ratio: null,
        credit: "作者丙",
        license: null,
        sourceUrl: "https://origin.example/p/1",
        publishedAt: null,
      },
    };
    mocks.testFetch.mockResolvedValue(testResult);
    fireEvent.click(within(sheet).getByRole("button", { name: "试抓取" }));
    await waitFor(() =>
      expect(mocks.testFetch).toHaveBeenCalledWith({
        name: "我的来源",
        kind: "json_feed",
        config: { feedUrl: "https://feed.example/feed.json" },
        enabled: true,
        intervalMinutes: 360,
        defaults: { mode: "image", category: "", tags: [], credit: "", license: "" },
      }),
    );
    expect(await within(sheet).findByText("共 3 条 · 有效 2 条 · 跳过 1 条")).toBeInTheDocument();
    expect(
      within(sheet).getByText("条目超过上限，本次仅保留前 500 条"),
    ).toBeInTheDocument();
    expect(within(sheet).getByText("预览标题")).toBeInTheDocument();
    expect(within(sheet).getByText("含封面")).toBeInTheDocument();
    expect(within(sheet).getByText(/提示词正文/)).toBeInTheDocument();
    expect(mocks.createSource).not.toHaveBeenCalled();

    mocks.createSource.mockResolvedValue(
      makeSource({ id: "src_new", name: "我的来源", kind: "json_feed" }),
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    await waitFor(() =>
      expect(mocks.createSource).toHaveBeenCalledWith({
        name: "我的来源",
        kind: "json_feed",
        config: { feedUrl: "https://feed.example/feed.json" },
        enabled: true,
        intervalMinutes: 360,
        defaults: { mode: "image", category: "", tags: [], credit: "", license: "" },
      }),
    );
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已创建灵感来源「我的来源」"),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("新建好好学 AI 来源：切换类型显示页面地址、本地校验必填并提交 pageUrl 配置", async () => {
    renderPage();
    await screen.findByText("来源一");

    fireEvent.click(screen.getAllByRole("button", { name: "新建来源" })[0]);
    const sheet = await screen.findByRole("dialog");
    const kindTrigger = within(sheet).getByRole("combobox", { name: /来源类型/ });
    fireEvent.pointerDown(kindTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(kindTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "好好学 AI 提示词" }));

    expect(within(sheet).queryByLabelText("订阅源地址")).toBeNull();
    expect(within(sheet).queryByLabelText("案例列表地址")).toBeNull();
    const pageInput = within(sheet).getByLabelText(/^页面地址/);
    expect(pageInput).toHaveAttribute("placeholder", "https://www.haohaoxue.com/prompts/");
    expect(within(sheet).getByText(/站点内容权利归原作者/)).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    expect(mocks.createSource).not.toHaveBeenCalled();
    expect(within(sheet).getAllByText("请输入来源名称").length).toBeGreaterThan(0);
    expect(within(sheet).getAllByText("请输入页面地址").length).toBeGreaterThan(0);

    fireEvent.change(within(sheet).getByLabelText(/^名称/), { target: { value: "好好学" } });
    fireEvent.change(pageInput, {
      target: { value: "https://www.haohaoxue.com/prompts/" },
    });
    mocks.createSource.mockResolvedValue(
      makeSource({
        id: "src_hhx",
        name: "好好学",
        kind: "haohaoxue_prompts",
        config: { pageUrl: "https://www.haohaoxue.com/prompts/" },
      }),
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    await waitFor(() =>
      expect(mocks.createSource).toHaveBeenCalledWith({
        name: "好好学",
        kind: "haohaoxue_prompts",
        config: { pageUrl: "https://www.haohaoxue.com/prompts/" },
        enabled: true,
        intervalMinutes: 360,
        defaults: { mode: "image", category: "", tags: [], credit: "", license: "" },
      }),
    );
  });

  it("新建 YouMind 来源：多行 README 地址逐行提交、校验必填与上限 5 个", async () => {
    renderPage();
    await screen.findByText("来源一");

    fireEvent.click(screen.getAllByRole("button", { name: "新建来源" })[0]);
    const sheet = await screen.findByRole("dialog");
    const kindTrigger = within(sheet).getByRole("combobox", { name: /来源类型/ });
    fireEvent.pointerDown(kindTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(kindTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "YouMind 提示词库" }));

    expect(within(sheet).queryByLabelText("订阅源地址")).toBeNull();
    expect(within(sheet).getByText(/最多 5 个/)).toBeInTheDocument();
    const readmeInput = within(sheet).getByLabelText(/^README 地址/);
    fireEvent.change(within(sheet).getByLabelText(/^名称/), { target: { value: "YouMind" } });

    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    expect(mocks.createSource).not.toHaveBeenCalled();
    expect(within(sheet).getAllByText("请输入至少一个 README 地址").length).toBeGreaterThan(0);

    const sixUrls = Array.from({ length: 6 }, (_, i) => `https://raw.example/${i}/README_zh.md`);
    fireEvent.change(readmeInput, { target: { value: sixUrls.join("\n") } });
    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    expect(mocks.createSource).not.toHaveBeenCalled();
    expect(within(sheet).getAllByText("README 地址不能超过 5 个").length).toBeGreaterThan(0);

    const urlA = "https://raw.example/a/README_zh.md";
    const urlB = "https://raw.example/b/README_zh.md";
    fireEvent.change(readmeInput, { target: { value: `  ${urlA}  \n\n ${urlB} ` } });
    mocks.createSource.mockResolvedValue(
      makeSource({
        id: "src_ym",
        name: "YouMind",
        kind: "youmind_readmes",
        config: { readmeUrls: [urlA, urlB] },
      }),
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));
    await waitFor(() =>
      expect(mocks.createSource).toHaveBeenCalledWith({
        name: "YouMind",
        kind: "youmind_readmes",
        config: { readmeUrls: [urlA, urlB] },
        enabled: true,
        intervalMinutes: 360,
        defaults: { mode: "image", category: "", tags: [], credit: "", license: "" },
      }),
    );
  });

  it("编辑扩展来源回填配置字段并按当前类型保存", async () => {
    mocks.listSources.mockResolvedValue({
      sources: [
        makeSource({
          id: "src_ym",
          name: "YouMind 库",
          kind: "youmind_readmes",
          config: {
            readmeUrls: ["https://raw.example/a/README_zh.md", "https://raw.example/b/README_zh.md"],
          },
        }),
      ],
    });
    mocks.updateSource.mockResolvedValue(
      makeSource({
        id: "src_ym",
        name: "YouMind 库",
        kind: "youmind_readmes",
        config: {
          readmeUrls: ["https://raw.example/a/README_zh.md", "https://raw.example/b/README_zh.md"],
        },
      }),
    );
    renderPage();
    await screen.findByText("YouMind 库");

    fireEvent.click(within(sourceRow("YouMind 库")).getByRole("button", { name: "编辑" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText(/^README 地址/)).toHaveValue(
      "https://raw.example/a/README_zh.md\nhttps://raw.example/b/README_zh.md",
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(mocks.updateSource).toHaveBeenCalledWith(
        "src_ym",
        expect.objectContaining({
          kind: "youmind_readmes",
          config: {
            readmeUrls: ["https://raw.example/a/README_zh.md", "https://raw.example/b/README_zh.md"],
          },
        }),
      ),
    );
  });

  it("服务端 422 字段错误映射到对应字段并保持抽屉打开", async () => {
    mocks.createSource.mockRejectedValueOnce(
      new ApiError(422, "字段校验失败", {
        error: "inspiration.validation_failed",
        ctx: { fields: ["config.feedUrl:url_invalid"] },
      }),
    );
    renderPage();
    await screen.findByText("来源一");

    fireEvent.click(screen.getAllByRole("button", { name: "新建来源" })[0]);
    const sheet = await screen.findByRole("dialog");
    const kindTrigger = within(sheet).getByRole("combobox", { name: /来源类型/ });
    fireEvent.pointerDown(kindTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(kindTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "JSON Feed" }));
    fireEvent.change(within(sheet).getByLabelText(/^名称/), { target: { value: "校验来源" } });
    fireEvent.change(within(sheet).getByLabelText(/^订阅源地址/), {
      target: { value: "https://feed.example/feed.json" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: "创建来源" }));

    await waitFor(() => expect(mocks.createSource).toHaveBeenCalledTimes(1));
    expect(
      (await within(sheet).findAllByText(/请输入不含凭据的 http\/https 地址/)).length,
    ).toBeGreaterThan(0);
    expect(within(sheet).getByLabelText(/^订阅源地址/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mocks.feedback.message.success).not.toHaveBeenCalled();
  });

  it("编辑来源保存调用更新接口并提示已保存", async () => {
    mocks.updateSource.mockResolvedValue(makeSource({ name: "改名来源" }));
    renderPage();
    await screen.findByText("来源一");

    fireEvent.click(within(sourceRow("来源一")).getByRole("button", { name: "编辑" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("heading", { name: /来源一/ })).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText(/^名称/), { target: { value: "改名来源" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(mocks.updateSource).toHaveBeenCalledWith(
        "src_1",
        expect.objectContaining({
          name: "改名来源",
          kind: "json_feed",
          config: { feedUrl: "https://feed.example/feed.json" },
          enabled: true,
          intervalMinutes: 360,
        }),
      ),
    );
    await waitFor(() =>
      expect(mocks.feedback.message.success).toHaveBeenCalledWith("已保存灵感来源「改名来源」"),
    );
  });
});

describe("只读条目视图", () => {
  it("切换条目页签加载列表并支持筛选，只读无写操作，原帖仅安全地址可点", async () => {
    mocks.listEntries.mockResolvedValue({
      items: [
        makeEntry(),
        makeEntry({
          id: "ent_2",
          title: "不安全原帖条目",
          sourceUrl: "javascript:alert(1)",
          coverStatus: "failed",
          coverAttempts: 3,
          coverUrl: null,
          tags: ["a"],
        }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    });
    renderPage();
    await screen.findByText("来源一");

    const entriesTab = screen.getByRole("tab", { name: "条目" });
    fireEvent.mouseDown(entriesTab, { button: 0 });
    fireEvent.click(entriesTab);

    await waitFor(() =>
      expect(mocks.listEntries).toHaveBeenCalledWith(
        {
          page: 1,
          pageSize: 20,
          source: undefined,
          mode: undefined,
          coverStatus: undefined,
        },
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByText("管理端条目")).toBeInTheDocument();
    expect(screen.getByText("不安全原帖条目")).toBeInTheDocument();
    expect(screen.queryByText("ent_1")).not.toBeInTheDocument();
    expect(screen.getByText(/条目视图为只读/)).toBeInTheDocument();
    expect(screen.getByText("失败 3 次")).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();

    const readOnlyCard = screen.getByText(/条目视图为只读/).closest<HTMLElement>('[data-slot="card"]');
    expect(readOnlyCard).not.toBeNull();
    expect(within(readOnlyCard!).queryByRole("button", { name: "编辑" })).toBeNull();
    expect(within(readOnlyCard!).queryByRole("button", { name: "删除" })).toBeNull();

    const links = screen.getAllByRole("link", { name: "查看原帖" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://origin.example/entry/1");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");

    const modeTrigger = screen.getByRole("combobox", { name: "按类型筛选" });
    fireEvent.pointerDown(modeTrigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(modeTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "视频" }));
    await waitFor(() =>
      expect(mocks.listEntries.mock.calls.at(-1)?.[0]).toMatchObject({
        page: 1,
        mode: "video",
        source: undefined,
        coverStatus: undefined,
      }),
    );
    expect(screen.getByRole("button", { name: /重置/ })).toBeInTheDocument();
  });
});
