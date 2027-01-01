// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type {
  AdminAuditLogDetail,
  AdminAuditLogListItem,
} from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";
import i18n from "@/lib/i18n/config";

const mocks = vi.hoisted(() => ({
  listAuditLogs: vi.fn(),
  getAuditLog: vi.fn(),
}));

vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      listAuditLogs: mocks.listAuditLogs,
      getAuditLog: mocks.getAuditLog,
    },
  };
});

import { AdminAuditLogsPage } from "@/features/admin/components/AdminAuditLogsPage";

const ITEM: AdminAuditLogListItem = {
  id: 17,
  operatorId: "01900000-0000-7000-8000-000000000007",
  operatorUsername: "alice",
  action: "user.disable",
  targetType: "user",
  targetId: "42",
  ip: "203.0.113.10",
  createdAt: "2026-12-19T10:00:00.000Z",
};

const DETAIL: AdminAuditLogDetail = {
  ...ITEM,
  before: { isActive: true },
  after: { isActive: false },
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AdminAuditLogsPage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  i18n.changeLanguage("zh");
  mocks.listAuditLogs.mockReset().mockResolvedValue({ items: [ITEM], total: 1 });
  mocks.getAuditLog.mockReset().mockResolvedValue(DETAIL);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminAuditLogsPage", () => {
  it("展示只读列表、UTC 时间并打开详情抽屉", async () => {
    renderPage();

    expect(await screen.findByText("@alice")).toBeInTheDocument();
    expect(mocks.listAuditLogs.mock.calls[0]?.[0]).toEqual({
      page: 1,
      pageSize: 20,
      search: undefined,
      action: undefined,
      targetType: undefined,
      from: undefined,
      to: undefined,
    });
    expect(screen.getByText("共 1 条记录")).toBeInTheDocument();
    expect(screen.getByText("禁用用户")).toBeInTheDocument();
    expect(screen.getByText("用户")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("203.0.113.10")).toBeInTheDocument();
    expect(screen.getByText("2026-12-19 10:00")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "查看" })[0]!);
    expect(await screen.findByText("审计记录 #17")).toBeInTheDocument();
    expect(await screen.findByText(/"isActive": true/)).toBeInTheDocument();
    expect(screen.getByText(/"isActive": false/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "导出" })).not.toBeInTheDocument();
  });

  it("关闭详情后恢复触发按钮焦点，重新打开仍加载正确记录", async () => {
    renderPage();
    expect(await screen.findByText("@alice")).toBeInTheDocument();

    const trigger = screen.getAllByRole("button", { name: "查看" })[0]!;
    trigger.focus();
    fireEvent.click(trigger);
    expect(await screen.findByText("审计记录 #17")).toBeInTheDocument();
    expect(document.activeElement).not.toBe(trigger);

    const closeButton = document.querySelector<HTMLButtonElement>(
      '[data-slot="sheet-content"] button[data-slot="sheet-close"]',
    )!;
    fireEvent.click(closeButton);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(await screen.findByText("审计记录 #17")).toBeInTheDocument();
    expect(mocks.getAuditLog).toHaveBeenCalledWith(17, expect.any(AbortSignal));
  });

  it("日期范围选择提交到服务端，重置恢复默认", async () => {
    renderPage();
    await screen.findByText("@alice");

    const now = new Date();
    const year = now.getFullYear();
    const monthIndex = now.getMonth();
    const yearMonth = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    const utcMidnight = (day: number) =>
      new Date(Date.UTC(year, monthIndex, day)).toISOString();

    fireEvent.click(screen.getByRole("button", { name: "日期范围（UTC）" }));
    await waitFor(() => expect(screen.getAllByRole("grid")).toHaveLength(2));
    fireEvent.click(within(screen.getAllByRole("grid")[0]!).getByText("10", { selector: "button" }));

    // 首次点击选择单日：from 为当日零点，to 为次日零点（结束日期含当天）。
    await waitFor(() => {
      const last = mocks.listAuditLogs.mock.calls.at(-1)?.[0];
      expect(last?.from).toBe(utcMidnight(10));
      expect(last?.to).toBe(utcMidnight(11));
    });
    expect(screen.getByRole("button", { name: "日期范围（UTC）" })).toHaveTextContent(
      `${yearMonth}-10`,
    );
    expect(screen.getByRole("button", { name: "日期范围（UTC）" })).not.toHaveTextContent(
      "日期范围（UTC）",
    );

    // React Query 更新会替换日历节点，需在状态稳定后重新同步查询再点击。
    fireEvent.click(within(screen.getAllByRole("grid")[0]!).getByText("15", { selector: "button" }));
    await waitFor(() => {
      const last = mocks.listAuditLogs.mock.calls.at(-1)?.[0];
      expect(last?.from).toBe(utcMidnight(10));
      expect(last?.to).toBe(utcMidnight(16));
    });
    expect(screen.getByRole("button", { name: "日期范围（UTC）" })).toHaveTextContent(
      `${yearMonth}-10 – ${yearMonth}-15`,
    );

    // 完整范围内点击较晚日期调整结束日，保留开始日。
    fireEvent.click(within(screen.getAllByRole("grid")[0]!).getByText("12", { selector: "button" }));
    await waitFor(() => {
      const last = mocks.listAuditLogs.mock.calls.at(-1)?.[0];
      expect(last?.from).toBe(utcMidnight(10));
      expect(last?.to).toBe(utcMidnight(13));
    });
    expect(screen.getByRole("button", { name: "日期范围（UTC）" })).toHaveTextContent(
      `${yearMonth}-10 – ${yearMonth}-12`,
    );

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    await waitFor(() => {
      const last = mocks.listAuditLogs.mock.calls.at(-1)?.[0];
      expect(last?.from).toBeUndefined();
      expect(last?.to).toBeUndefined();
    });
    expect(screen.getByRole("button", { name: "日期范围（UTC）" })).toHaveTextContent("日期范围（UTC）");
  });

  it("弹层清空同时清除日期范围并禁用清空按钮", async () => {
    renderPage();
    await screen.findByText("@alice");

    const now = new Date();
    const year = now.getFullYear();
    const monthIndex = now.getMonth();

    fireEvent.click(screen.getByRole("button", { name: "日期范围（UTC）" }));
    await waitFor(() => expect(screen.getAllByRole("grid")).toHaveLength(2));
    fireEvent.click(within(screen.getAllByRole("grid")[0]!).getByText("10", { selector: "button" }));
    await waitFor(() => {
      const last = mocks.listAuditLogs.mock.calls.at(-1)?.[0];
      expect(last?.from).toBe(new Date(Date.UTC(year, monthIndex, 10)).toISOString());
    });

    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    await waitFor(() => {
      const last = mocks.listAuditLogs.mock.calls.at(-1)?.[0];
      expect(last?.from).toBeUndefined();
      expect(last?.to).toBeUndefined();
    });
    expect(screen.getByRole("button", { name: "日期范围（UTC）" })).toHaveTextContent("日期范围（UTC）");
    expect(screen.getByRole("button", { name: "清空" })).toBeDisabled();
  });

  it("月末选择结束日期时 to 为下月一日零点", async () => {
    renderPage();
    await screen.findByText("@alice");

    const now = new Date();
    const year = now.getFullYear();
    const monthIndex = now.getMonth();
    const lastDay = new Date(year, monthIndex + 1, 0).getDate();
    const nextMonth = new Date(year, monthIndex + 1, 1);
    const expectedTo = new Date(
      Date.UTC(nextMonth.getFullYear(), nextMonth.getMonth(), 1),
    ).toISOString();

    fireEvent.click(screen.getByRole("button", { name: "日期范围（UTC）" }));
    await waitFor(() => expect(screen.getAllByRole("grid")).toHaveLength(2));
    const targetDay = `${year}/${monthIndex + 1}/${lastDay}`;
    const dayButton = within(screen.getAllByRole("grid")[0]!)
      .getAllByRole("button")
      .find((button) => button.getAttribute("data-day") === targetDay);
    expect(dayButton).toBeDefined();
    fireEvent.click(dayButton!);
    await waitFor(() => {
      const last = mocks.listAuditLogs.mock.calls.at(-1)?.[0];
      expect(last?.from).toBe(new Date(Date.UTC(year, monthIndex, lastDay)).toISOString());
      expect(last?.to).toBe(expectedTo);
    });
  });

  it("动作和目标类型按界面语言显示，详情保留机器码", async () => {
    i18n.changeLanguage("en");
    renderPage();
    expect(await screen.findByText("Disable user")).toBeInTheDocument();
    expect(screen.getByText("User")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Date range (UTC)" })).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "View" })[0]!);
    expect(await screen.findByText("Audit record #17")).toBeInTheDocument();
    expect(await screen.findByText("user.disable")).toBeInTheDocument();
    expect(screen.getByText("user", { selector: ".font-mono" })).toBeInTheDocument();
    expect(screen.getAllByText("42")).toHaveLength(2);
  });

  it("不渲染独立操作者 ID 输入框，数字搜索由统一搜索框承担", async () => {
    renderPage();
    await screen.findByText("@alice");

    expect(screen.queryByRole("textbox", { name: "按操作者 ID 筛选" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "搜索审计日志" }), {
      target: { value: "7" },
    });
    await waitFor(() => {
      expect(mocks.listAuditLogs.mock.calls.at(-1)?.[0]?.search).toBe("7");
    });
  });

  it("空态与首次错误态完整", async () => {
    mocks.listAuditLogs.mockResolvedValueOnce({ items: [], total: 0 });
    const { unmount } = renderPage();
    expect(await screen.findByText("没有匹配的审计记录")).toBeInTheDocument();
    unmount();

    mocks.listAuditLogs.mockRejectedValueOnce(new ApiError(422, "请求参数不合法"));
    renderPage();
    expect(await screen.findByText("请求参数不合法")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });

  it("刷新失败保留旧数据并显示重试", async () => {
    renderPage();
    expect(await screen.findByText("@alice")).toBeInTheDocument();

    mocks.listAuditLogs.mockRejectedValueOnce(new ApiError(500, "服务端内部错误"));
    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));

    expect(await screen.findByText("服务端内部错误")).toBeInTheDocument();
    expect(screen.getByText("@alice")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("禁用用户")).toBeInTheDocument();
  });
});
