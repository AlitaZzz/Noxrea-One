// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { AdminUserDetail, AdminUserListItem } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  listUsers: vi.fn(),
  getUser: vi.fn(),
  setUserActive: vi.fn(),
  sessionUser: { id: "01900000-0000-7000-8000-000000000001", username: "admin" } as { id: string; username: string } | null,
  feedback: {
    message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
    notification: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  },
}));

vi.mock("@/components/ui/use-app-feedback", () => ({ useAppFeedback: () => mocks.feedback }));
vi.mock("@/entities/user", () => ({
  useSessionUser: () => mocks.sessionUser,
}));
vi.mock("@/features/admin/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/admin/api")>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      listUsers: mocks.listUsers,
      getUser: mocks.getUser,
      setUserActive: mocks.setUserActive,
    },
  };
});

import { AdminUsersPage } from "@/features/admin/components/AdminUsersPage";

const MB = 1024 * 1024;

const ADMIN_USER: AdminUserListItem = {
  id: "01900000-0000-7000-8000-000000000001",
  username: "admin",
  displayName: "管理员A",
  email: "admin@example.com",
  role: "admin",
  isActive: true,
  quotaOverrideBytes: null,
  effectiveQuotaBytes: 500 * MB,
  quotaSource: "global",
  usedBytes: 1024,
  projectCount: 2,
  taskCount: 3,
  lastLoginAt: "2026-12-16T08:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const BOB: AdminUserListItem = {
  id: "01900000-0000-7000-8000-000000000002",
  username: "bob",
  displayName: "Bob",
  email: "bob@example.com",
  role: "user",
  isActive: true,
  quotaOverrideBytes: 15 * MB,
  effectiveQuotaBytes: 15 * MB,
  quotaSource: "override",
  usedBytes: 300,
  projectCount: 1,
  taskCount: 1,
  lastLoginAt: null,
  createdAt: "2026-01-02T00:00:00.000Z",
};

const CHARLIE: AdminUserListItem = {
  id: "01900000-0000-7000-8000-000000000003",
  username: "charlie",
  displayName: "Charlie",
  email: null,
  role: "user",
  isActive: false,
  quotaOverrideBytes: 0,
  effectiveQuotaBytes: null,
  quotaSource: "override",
  usedBytes: 0,
  projectCount: 0,
  taskCount: 0,
  lastLoginAt: null,
  createdAt: "2026-01-03T00:00:00.000Z",
};

const USERS = [ADMIN_USER, BOB, CHARLIE];

function detailOf(user: AdminUserListItem): AdminUserDetail {
  return {
    ...user,
    globalQuotaMb: 500,
    fileCount: 2,
    completedTaskCount: 1,
  };
}

function defaultList() {
  return Promise.resolve({ items: USERS, total: USERS.length });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AdminUsersPage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { queryClient, ...result };
}

function rowOf(username: string): HTMLElement {
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  const row = rows.find((item) => item.textContent?.includes(`@${username}`));
  if (!row) throw new Error(`row not found: ${username}`);
  return row;
}

function openSelect(name: string) {
  const trigger = screen.getByRole("combobox", { name });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
}

beforeEach(() => {
  mocks.listUsers.mockReset().mockImplementation(defaultList);
  mocks.getUser.mockReset();
  mocks.setUserActive.mockReset();
  mocks.sessionUser = { id: ADMIN_USER.id, username: ADMIN_USER.username };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminUsersPage", () => {
  it("展示用户列表、统计摘要与行操作；当前登录管理员的禁用按钮不可用", async () => {
    renderPage();

    expect(await screen.findByText(/@bob/)).toBeInTheDocument();
    expect(mocks.listUsers.mock.calls[0]?.[0]).toEqual({
      page: 1,
      pageSize: 20,
      search: undefined,
      role: undefined,
      status: undefined,
    });
    expect(screen.getByText("共 3 位用户")).toBeInTheDocument();
    expect(screen.getByText("显示 1–3 条，共 3 条")).toBeInTheDocument();
    expect(screen.getByText("第 1 / 1 页")).toBeInTheDocument();

    expect(within(rowOf("admin")).getByRole("button", { name: "禁用" })).toBeDisabled();
    expect(within(rowOf("bob")).getByRole("button", { name: "禁用" })).toBeEnabled();
    expect(within(rowOf("charlie")).getByRole("button", { name: "启用" })).toBeEnabled();
  });

  it("点击用户行打开详情抽屉并传入当前用户身份", async () => {
    mocks.getUser.mockResolvedValue(detailOf(ADMIN_USER));
    renderPage();
    await screen.findByText(/@bob/);

    fireEvent.click(rowOf("admin"));

    await waitFor(() => expect(mocks.getUser.mock.calls[0]?.[0]).toBe(ADMIN_USER.id));
    expect(await screen.findByRole("switch", { name: "账号状态" })).toBeDisabled();
    expect(screen.getByText("当前登录的管理员账号不能禁用或降级自己")).toBeInTheDocument();
  });

  it("搜索输入限制在共享上限内，空白输入不显示重置，防抖提交并回到第一页", async () => {
    mocks.listUsers.mockResolvedValue({ items: USERS, total: 25 });
    renderPage();
    expect(await screen.findByText("显示 1–20 条，共 25 条")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() =>
      expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
        page: 2,
        pageSize: 20,
        search: undefined,
        role: undefined,
        status: undefined,
      }),
    );

    const input = screen.getByLabelText("搜索用户") as HTMLInputElement;
    expect(input).toHaveAttribute("maxlength", "100");

    fireEvent.change(input, { target: { value: "   " } });
    expect(screen.queryByRole("button", { name: "重置" })).toBeNull();

    fireEvent.change(input, { target: { value: "a".repeat(101) } });
    expect(input.value).toHaveLength(100);
    await waitFor(
      () =>
        expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
          page: 1,
          pageSize: 20,
          search: "a".repeat(100),
          role: undefined,
          status: undefined,
        }),
      { timeout: 1500 },
    );

    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    await waitFor(() =>
      expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        role: undefined,
        status: undefined,
      }),
    );
    expect(input.value).toBe("");
    expect(screen.queryByRole("button", { name: "重置" })).toBeNull();

    fireEvent.change(input, { target: { value: "  bob  " } });
    await waitFor(
      () =>
        expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
          page: 1,
          pageSize: 20,
          search: "bob",
          role: undefined,
          status: undefined,
        }),
      { timeout: 1500 },
    );
    expect(screen.getByRole("button", { name: "重置" })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "   " } });
    await waitFor(
      () =>
        expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
          page: 1,
          pageSize: 20,
          search: undefined,
          role: undefined,
          status: undefined,
        }),
      { timeout: 1500 },
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "重置" })).toBeNull());
  });

  it("角色与状态筛选、重置以及分页和每页条数切换", async () => {
    mocks.listUsers.mockResolvedValue({ items: USERS, total: 25 });
    renderPage();
    expect(await screen.findByText("显示 1–20 条，共 25 条")).toBeInTheDocument();

    openSelect("按角色筛选");
    fireEvent.click(screen.getByRole("option", { name: "管理员" }));
    await waitFor(() =>
      expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        role: "admin",
        status: undefined,
      }),
    );

    openSelect("按状态筛选");
    fireEvent.click(screen.getByRole("option", { name: "已禁用" }));
    await waitFor(() =>
      expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        role: "admin",
        status: "disabled",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    await waitFor(() =>
      expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 20,
        search: undefined,
        role: undefined,
        status: undefined,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() =>
      expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
        page: 2,
        pageSize: 20,
        search: undefined,
        role: undefined,
        status: undefined,
      }),
    );

    openSelect("每页条数");
    fireEvent.click(screen.getByRole("option", { name: "50 条 / 页" }));
    await waitFor(() =>
      expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
        page: 1,
        pageSize: 50,
        search: undefined,
        role: undefined,
        status: undefined,
      }),
    );
    expect(await screen.findByText("显示 1–25 条，共 25 条")).toBeInTheDocument();
  });

  it("禁用用户经二次确认后更新列表并提示", async () => {
    const disabledBob = { ...BOB, isActive: false };
    const updatedUsers = USERS.map((user) => (user.id === BOB.id ? disabledBob : user));
    mocks.listUsers
      .mockImplementationOnce(defaultList)
      .mockResolvedValue({ items: updatedUsers, total: updatedUsers.length });
    mocks.setUserActive.mockResolvedValue(detailOf(disabledBob));
    renderPage();
    await screen.findByText(/@bob/);

    fireEvent.click(within(rowOf("bob")).getByRole("button", { name: "禁用" }));
    expect(await screen.findByText("禁用用户 @bob？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "禁用用户" }));

    await waitFor(() => expect(mocks.setUserActive).toHaveBeenCalledWith(BOB.id, false));
    expect(mocks.feedback.message.success).toHaveBeenCalledWith("已禁用 @bob，会话已立即失效");
    await waitFor(() =>
      expect(within(rowOf("bob")).getByRole("button", { name: "启用" })).toBeInTheDocument(),
    );
    expect(screen.queryByText("禁用用户 @bob？")).toBeNull();
  });

  it("启用用户直接调用接口，成功后更新列表并提示", async () => {
    const enabledCharlie = { ...CHARLIE, isActive: true };
    const updatedUsers = USERS.map((user) => (user.id === CHARLIE.id ? enabledCharlie : user));
    mocks.listUsers
      .mockImplementationOnce(defaultList)
      .mockResolvedValue({ items: updatedUsers, total: updatedUsers.length });
    mocks.setUserActive.mockResolvedValue(detailOf(enabledCharlie));
    renderPage();
    await screen.findByText(/@charlie/);

    fireEvent.click(within(rowOf("charlie")).getByRole("button", { name: "启用" }));

    await waitFor(() => expect(mocks.setUserActive).toHaveBeenCalledWith(CHARLIE.id, true));
    expect(mocks.feedback.message.success).toHaveBeenCalledWith("已启用 @charlie");
    expect(screen.queryByText("禁用用户 @charlie？")).toBeNull();
    await waitFor(() =>
      expect(within(rowOf("charlie")).getByRole("button", { name: "禁用" })).toBeEnabled(),
    );
  });

  it("禁用失败时提示错误、关闭确认框并重新拉取列表", async () => {
    mocks.setUserActive.mockRejectedValueOnce(new ApiError(409, "服务端拒绝操作"));
    renderPage();
    await screen.findByText(/@bob/);

    fireEvent.click(within(rowOf("bob")).getByRole("button", { name: "禁用" }));
    await screen.findByText("禁用用户 @bob？");
    fireEvent.click(screen.getByRole("button", { name: "禁用用户" }));

    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith(
        expect.objectContaining({ title: "操作失败", description: "服务端拒绝操作" }),
      ),
    );
    expect(screen.queryByText("禁用用户 @bob？")).toBeNull();
    await waitFor(() => expect(mocks.listUsers).toHaveBeenCalledTimes(2));
  });

  it("首次加载失败展示错误态并可重试恢复列表", async () => {
    mocks.listUsers.mockRejectedValueOnce(new ApiError(500, "服务异常")).mockImplementation(defaultList);
    renderPage();

    expect(await screen.findByText("加载失败")).toBeInTheDocument();
    expect(screen.getByText("服务异常")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /重试/ }));
    expect(await screen.findByText(/@bob/)).toBeInTheDocument();
  });

  it("列表请求携带 AbortSignal；已有数据刷新失败时保留旧列表并提示错误，可重试", async () => {
    mocks.listUsers
      .mockResolvedValueOnce({ items: USERS, total: USERS.length })
      .mockRejectedValueOnce(new ApiError(503, "列表服务异常"))
      .mockImplementation(defaultList);
    renderPage();

    expect(await screen.findByText(/@bob/)).toBeInTheDocument();
    expect(mocks.listUsers.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));

    expect(await screen.findByText("列表服务异常")).toBeInTheDocument();
    expect(screen.getByText(/@bob/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(screen.queryByText("列表服务异常")).toBeNull());
    expect(screen.getByText(/@bob/)).toBeInTheDocument();
  });

  it("数据量变化导致当前页越界时自动回退到末页", async () => {
    mocks.listUsers
      .mockResolvedValueOnce({ items: USERS, total: 25 })
      .mockResolvedValueOnce({ items: [], total: 5 })
      .mockResolvedValue({ items: USERS, total: 5 });
    renderPage();

    expect(await screen.findByText("第 1 / 2 页")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));

    expect(await screen.findByText("第 1 / 1 页")).toBeInTheDocument();
    expect(mocks.listUsers.mock.lastCall?.[0]).toEqual({
      page: 1,
      pageSize: 20,
      search: undefined,
      role: undefined,
      status: undefined,
    });
  });
});
