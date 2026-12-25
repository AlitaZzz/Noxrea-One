// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type {
  AdminTaskDetail,
  AdminTaskListItem,
  AdminTaskSummary,
} from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  listTasks: vi.fn(),
  getTaskSummary: vi.fn(),
  getTask: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      listTasks: mocks.listTasks,
      getTaskSummary: mocks.getTaskSummary,
      getTask: mocks.getTask,
    },
  };
});

import { AdminTasksPage } from "@/features/admin/components/AdminTasksPage";

const TASK_COMPLETED: AdminTaskListItem = {
  id: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  username: "alice",
  type: "image",
  model: "flux-pro",
  channelName: "APIMart",
  status: "completed",
  retryCount: 0,
  promptPreview: "a red fox in snow",
  createdAt: "2026-12-17T08:00:00.000Z",
  startedAt: "2026-12-17T08:00:01.000Z",
  completedAt: "2026-12-17T08:00:11.000Z",
};

const TASK_FAILED: AdminTaskListItem = {
  id: "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  username: "bob",
  type: "video",
  model: "kling-v2",
  channelName: "Exellome",
  status: "failed",
  retryCount: 2,
  promptPreview: "city night drive",
  createdAt: "2026-12-16T08:00:00.000Z",
  startedAt: "2026-12-16T08:00:01.000Z",
  completedAt: "2026-12-16T08:00:31.000Z",
};

const TASKS = [TASK_COMPLETED, TASK_FAILED];

const SUMMARY: AdminTaskSummary = {
  generatedAt: "2026-12-17T08:30:00.000Z",
  total: 12,
  byStatus: { pending: 1, processing: 2, completed: 6, failed: 2, cancelled: 1 },
  failureCodes: [
    { errorCode: "generation.upstream_http_error", count: 2 },
    { errorCode: "generation.submission_uncertain", count: 1 },
    { errorCode: "custom.unknown_code", count: 1 },
    { errorCode: null, count: 1 },
  ],
};

const DETAIL: AdminTaskDetail = {
  id: TASK_FAILED.id,
  username: "bob",
  displayName: "Bob Li",
  nodeId: "node-9",
  type: "video",
  model: "kling-v2",
  channelName: "Exellome",
  protocol: "kling",
  prompt: "city night drive",
  config: {},
  refImages: [],
  refAudios: [],
  refVideos: [],
  resultUrls: [],
  resultText: null,
  upstreamResultUrls: [],
  upstreamResponses: [],
  status: "failed",
  error: "upstream 502",
  errorCode: "generation.upstream_http_error",
  retryCount: 2,
  upstreamMode: "async",
  upstreamTaskId: "up-1",
  nextPollAt: null,
  asyncPollRoundAttempts: 0,
  upstreamRequests: [],
  startedAt: "2026-12-16T08:00:01.000Z",
  completedAt: "2026-12-16T08:00:31.000Z",
  createdAt: "2026-12-16T08:00:00.000Z",
  updatedAt: "2026-12-16T08:00:31.000Z",
};

function defaultList() {
  return Promise.resolve({
    items: TASKS,
    total: 2,
  });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AdminTasksPage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function summaryCard(): HTMLElement {
  const heading = screen.getByText("任务统计");
  const card = heading.closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) throw new Error("summary card not found");
  return card;
}

function statText(card: HTMLElement, label: string): string {
  const labelEl = within(card).getByText(label);
  return labelEl.parentElement?.textContent ?? "";
}

function openSelect(name: string) {
  const trigger = screen.getByRole("combobox", { name });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
}

beforeEach(() => {
  mocks.listTasks.mockReset().mockImplementation(defaultList);
  mocks.getTaskSummary.mockReset().mockResolvedValue(SUMMARY);
  mocks.getTask.mockReset().mockResolvedValue(DETAIL);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminTasksPage", () => {
  it("展示列表、统计与失败分类；页面只读，点击行打开详情抽屉", async () => {
    renderPage();

    expect(await screen.findByText("a red fox in snow")).toBeInTheDocument();
    expect(mocks.listTasks.mock.calls[0]?.[0]).toEqual({
      page: 1,
      pageSize: 20,
      search: undefined,
      status: undefined,
      type: undefined,
      range: "all",
    });
    expect(mocks.getTaskSummary.mock.calls[0]?.[0]).toEqual({
      search: undefined,
      type: undefined,
      range: "all",
    });

    // 统计卡片
    const card = summaryCard();
    expect(statText(card, "任务总数")).toBe("任务总数12");
    expect(statText(card, "排队中")).toBe("排队中1");
    expect(statText(card, "生成中")).toBe("生成中2");
    expect(statText(card, "已完成")).toBe("已完成6");
    expect(statText(card, "失败")).toBe("失败2");
    expect(statText(card, "已取消")).toBe("已取消1");
    expect(within(card).getByText("服务商返回错误").parentElement).toHaveTextContent(
      "服务商返回错误2",
    );
    expect(within(card).getByText("提交结果不确定").parentElement).toHaveTextContent(
      "提交结果不确定1",
    );
    expect(within(card).getByText("custom.unknown_code").parentElement).toHaveTextContent(
      "custom.unknown_code1",
    );
    expect(within(card).getByText("未分类").parentElement).toHaveTextContent("未分类1");
    expect(within(card).getByText("失败分类（Top 10）")).toBeInTheDocument();

    // 列表
    expect(screen.getByText("共 2 条任务")).toBeInTheDocument();
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3); // 表头 + 2 行
    expect(within(rows[1]!).getByText("11111111…")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("a red fox in snow")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("图像")).toBeInTheDocument();
    expect(within(table).getByText("模型 / 渠道")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("flux-pro")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("APIMart")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("alice")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("已完成")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("10.0 s")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("22222222…")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("city night drive")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("视频")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("kling-v2")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Exellome")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("bob")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("失败")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("2")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("30.0 s")).toBeInTheDocument();
    expect(screen.getByText("第 1 / 1 页")).toBeInTheDocument();
    expect(screen.getByText("显示 1–2 条，共 2 条")).toBeInTheDocument();

    // 只读：无取消 / 重试 / 删除入口
    for (const button of screen.getAllByRole("button")) {
      expect(button.textContent ?? "").not.toMatch(/取消|重试|删除/);
      expect(button.getAttribute("aria-label") ?? "").not.toMatch(/取消|重试|删除/);
    }

    // 点击行打开详情抽屉
    fireEvent.click(rows[2]!);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("upstream 502")).toBeInTheDocument();
    await waitFor(() => expect(mocks.getTask.mock.lastCall?.[0]).toBe(TASK_FAILED.id));
    expect(dialog.style.width).toBe("min(560px, 94vw)");
  });

  it("「查看」按钮同样打开详情抽屉", async () => {
    renderPage();
    await screen.findByText("a red fox in snow");

    const viewButtons = screen.getAllByRole("button", { name: "查看" });
    expect(viewButtons).toHaveLength(2);
    fireEvent.click(viewButtons[1]!);

    await waitFor(() => expect(mocks.getTask.mock.lastCall?.[0]).toBe(TASK_FAILED.id));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("搜索 300ms 防抖后同时作用于列表与统计", async () => {
    renderPage();
    await screen.findByText("a red fox in snow");

    fireEvent.change(screen.getByLabelText("搜索生成任务"), { target: { value: "  alice  " } });
    expect(mocks.listTasks).toHaveBeenCalledTimes(1);
    expect(mocks.getTaskSummary).toHaveBeenCalledTimes(1);

    await waitFor(
      () =>
        expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
          page: 1,
          pageSize: 20,
          search: "alice",
          status: undefined,
          type: undefined,
          range: "all",
        }),
      { timeout: 1500 },
    );
    expect(mocks.getTaskSummary.mock.lastCall?.[0]).toEqual({
      search: "alice",
      type: undefined,
      range: "all",
    });
  });

  it("搜索输入限制为共享长度上限，纯空白不显示重置按钮", async () => {
    renderPage();
    await screen.findByText("a red fox in snow");
    const input = screen.getByLabelText("搜索生成任务") as HTMLInputElement;

    expect(input).toHaveAttribute("maxlength", "100");
    fireEvent.change(input, { target: { value: "a".repeat(101) } });
    expect(input.value).toHaveLength(100);

    await waitFor(
      () =>
        expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
          page: 1,
          pageSize: 20,
          search: "a".repeat(100),
          status: undefined,
          type: undefined,
          range: "all",
        }),
      { timeout: 1500 },
    );

    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    await waitFor(() => expect(input.value).toBe(""));
    fireEvent.change(input, { target: { value: "   " } });
    expect(screen.queryByRole("button", { name: "重置" })).toBeNull();
  });

  it("状态筛选只作用于列表；类型与时间范围同时作用于列表与统计；重置恢复默认", async () => {
    renderPage();
    await screen.findByText("a red fox in snow");
    expect(mocks.getTaskSummary).toHaveBeenCalledTimes(1);

    openSelect("按状态筛选");
    fireEvent.click(screen.getByRole("option", { name: "失败" }));
    await waitFor(() =>
      expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        status: "failed",
        type: undefined,
        range: "all",
      }),
    );
    // 统计请求不随状态筛选变化
    expect(mocks.getTaskSummary).toHaveBeenCalledTimes(1);

    openSelect("按类型筛选");
    fireEvent.click(screen.getByRole("option", { name: "视频" }));
    await waitFor(() =>
      expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        status: "failed",
        type: "video",
        range: "all",
      }),
    );
    await waitFor(() =>
      expect(mocks.getTaskSummary.mock.lastCall?.[0]).toEqual({
        search: undefined,
        type: "video",
        range: "all",
      }),
    );

    openSelect("按时间范围筛选");
    fireEvent.click(screen.getByRole("option", { name: "近 7 天" }));
    await waitFor(() =>
      expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        status: "failed",
        type: "video",
        range: "7",
      }),
    );
    await waitFor(() =>
      expect(mocks.getTaskSummary.mock.lastCall?.[0]).toEqual({
        search: undefined,
        type: "video",
        range: "7",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    await waitFor(() =>
      expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        status: undefined,
        type: undefined,
        range: "all",
      }),
    );
    expect(mocks.getTaskSummary.mock.lastCall?.[0]).toEqual({
      search: undefined,
      type: undefined,
      range: "all",
    });
    expect(screen.queryByRole("button", { name: "重置" })).toBeNull();
  });

  it("分页与每页条数切换由服务端执行，统计不随分页刷新", async () => {
    mocks.listTasks.mockResolvedValue({ items: TASKS, total: 25 });
    renderPage();

    expect(await screen.findByText("显示 1–20 条，共 25 条")).toBeInTheDocument();
    expect(screen.getByText("第 1 / 2 页")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
    expect(mocks.getTaskSummary).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() =>
      expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
        page: 2,
        pageSize: 20,
        search: undefined,
        status: undefined,
        type: undefined,
        range: "all",
      }),
    );
    expect(await screen.findByText("第 2 / 2 页")).toBeInTheDocument();
    expect(screen.getByText("显示 21–25 条，共 25 条")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
    expect(mocks.getTaskSummary).toHaveBeenCalledTimes(1);

    openSelect("每页条数");
    fireEvent.click(screen.getByRole("option", { name: "50 条 / 页" }));
    await waitFor(() =>
      expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 50,
        search: undefined,
        status: undefined,
        type: undefined,
        range: "all",
      }),
    );
    expect(await screen.findByText("显示 1–25 条，共 25 条")).toBeInTheDocument();
    expect(screen.getByText("第 1 / 1 页")).toBeInTheDocument();
  });

  it("数据量变化导致当前页越界时自动回退到末页", async () => {
    mocks.listTasks
      .mockResolvedValueOnce({ items: TASKS, total: 25 })
      .mockResolvedValueOnce({ items: [], total: 5 })
      .mockResolvedValue({ items: TASKS, total: 5 });
    renderPage();

    expect(await screen.findByText("第 1 / 2 页")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));

    expect(await screen.findByText("第 1 / 1 页")).toBeInTheDocument();
    expect(mocks.listTasks.mock.lastCall?.[0]).toEqual({
      page: 1,
      pageSize: 20,
      search: undefined,
      status: undefined,
      type: undefined,
      range: "all",
    });
  });

  it("空数据时展示空态与全 0 统计", async () => {
    mocks.listTasks.mockResolvedValue({ items: [], total: 0 });
    mocks.getTaskSummary.mockResolvedValue({
      generatedAt: "2026-12-17T08:30:00.000Z",
      total: 0,
      byStatus: { pending: 0, processing: 0, completed: 0, failed: 0, cancelled: 0 },
      failureCodes: [],
    });
    renderPage();

    expect(await screen.findByText("没有匹配的任务")).toBeInTheDocument();
    expect(screen.getByText("请调整搜索或筛选条件")).toBeInTheDocument();
    expect(screen.getByText("共 0 条任务")).toBeInTheDocument();
    expect(screen.getByText("显示 0–0 条，共 0 条")).toBeInTheDocument();
    const card = summaryCard();
    expect(within(card).getByText("当前范围内没有失败任务")).toBeInTheDocument();
    expect(statText(card, "任务总数")).toBe("任务总数0");
  });

  it("列表首次加载失败展示错误态并可重试", async () => {
    mocks.listTasks
      .mockRejectedValueOnce(new ApiError(500, "服务异常"))
      .mockImplementation(defaultList);
    renderPage();

    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    expect(screen.getByText("服务异常")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重试/ }));
    expect(await screen.findByText("a red fox in snow")).toBeInTheDocument();
  });

  it("统计加载失败不影响列表，并可在统计卡片内重试", async () => {
    mocks.getTaskSummary
      .mockRejectedValueOnce(new ApiError(500, "统计服务异常"))
      .mockResolvedValue(SUMMARY);
    renderPage();

    expect(await screen.findByText("a red fox in snow")).toBeInTheDocument();
    const card = summaryCard();
    expect(within(card).getByText("加载统计失败，请重试")).toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(statText(card, "任务总数")).toBe("任务总数12"));
    expect(within(card).queryByText("加载统计失败，请重试")).toBeNull();
  });

  it("刷新失败时保留旧列表数据并提示错误，可重试", async () => {
    mocks.listTasks
      .mockResolvedValueOnce({ items: TASKS, total: 2 })
      .mockRejectedValueOnce(new ApiError(503, "服务暂不可用"))
      .mockImplementation(defaultList);
    renderPage();

    expect(await screen.findByText("a red fox in snow")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));

    expect(await screen.findByText("服务暂不可用")).toBeInTheDocument();
    expect(screen.getByText("a red fox in snow")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(mocks.listTasks).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText("服务暂不可用")).toBeNull());
    expect(screen.getByText("a red fox in snow")).toBeInTheDocument();
  });
});
