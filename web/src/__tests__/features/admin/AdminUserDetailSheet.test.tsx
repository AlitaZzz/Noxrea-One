// @vitest-environment jsdom
import "@/lib/i18n/config";

import { MAX_QUOTA_MB } from "@leosa/shared/quota";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AdminUserDetail } from "@/features/admin/types";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  setUserQuota: vi.fn(),
  setUserActive: vi.fn(),
  setUserRole: vi.fn(),
  revokeUserSessions: vi.fn(),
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
      getUser: mocks.getUser,
      setUserQuota: mocks.setUserQuota,
      setUserActive: mocks.setUserActive,
      setUserRole: mocks.setUserRole,
      revokeUserSessions: mocks.revokeUserSessions,
    },
  };
});

import { AdminUserDetailSheet } from "@/features/admin/components/AdminUserDetailSheet";

const USER_ID = "01900000-0000-7000-8000-000000000017";
const OTHER_USER_ID = "01900000-0000-7000-8000-000000000016";
const QUOTA_INVALID_TEXT = `配额需为 0–${MAX_QUOTA_MB} 的整数（单位 MB，0 表示不限量）`;

function detailWithQuota(
  quotaBytes: number | null,
  overrides: Partial<AdminUserDetail> = {},
): AdminUserDetail {
  return {
    id: USER_ID,
    username: "walkuser01",
    displayName: "巡检用户一",
    email: null,
    role: "user",
    isActive: true,
    quotaOverrideBytes: quotaBytes,
    effectiveQuotaBytes: quotaBytes,
    quotaSource: quotaBytes !== null ? "override" : "global",
    usedBytes: 0,
    projectCount: 0,
    taskCount: 0,
    lastLoginAt: null,
    createdAt: "2026-12-17T00:00:00.000Z",
    globalQuotaMb: 0,
    fileCount: 0,
    completedTaskCount: 0,
    ...overrides,
  };
}

function renderSheet(
  currentUserId: string = OTHER_USER_ID,
  options: {
    queryClient?: QueryClient;
    onChanged?: (detail: AdminUserDetail) => Promise<void> | void;
  } = {},
) {
  const queryClient =
    options.queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onChanged = vi.fn(
    options.onChanged ??
      (async (detail: AdminUserDetail) => {
        queryClient.setQueryData(["admin", "user", detail.id], detail);
      }),
  );
  render(
    <QueryClientProvider client={queryClient}>
      <AdminUserDetailSheet
        userId={USER_ID}
        currentUserId={currentUserId}
        onClose={vi.fn()}
        onChanged={onChanged}
      />
    </QueryClientProvider>,
  );
  return { onChanged, queryClient };
}

function openSelect(name: string) {
  const trigger = screen.getByRole("combobox", { name });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
}

beforeEach(() => {
  mocks.getUser.mockReset();
  mocks.setUserQuota.mockReset();
  mocks.setUserActive.mockReset();
  mocks.setUserRole.mockReset();
  mocks.revokeUserSessions.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminUserDetailSheet", () => {
  it("清除专属配额后丢弃旧草稿，输入框回到跟随全局默认而不是复活历史输入", async () => {
    mocks.getUser.mockResolvedValue(detailWithQuota(null));
    mocks.setUserQuota
      .mockResolvedValueOnce(detailWithQuota(15 * 1024 * 1024))
      .mockResolvedValueOnce(detailWithQuota(null));

    renderSheet();
    const input = (await screen.findByLabelText("专属存储配额（MB）")) as HTMLInputElement;
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: "15" } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    await waitFor(() => expect(input.value).toBe("15"));
    expect(mocks.setUserQuota).toHaveBeenCalledWith(USER_ID, 15);
    expect(screen.getByRole("button", { name: "恢复跟随" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "恢复跟随" }));
    await waitFor(() => expect(input.value).toBe(""));
    expect(mocks.setUserQuota).toHaveBeenLastCalledWith(USER_ID, null);
    expect(screen.getByText(/配额跟随全局默认/)).toBeInTheDocument();
    expect(screen.queryByText("不限量", { exact: true })).toBeNull();
  });

  it("配额输入使用共享 NumberInput：非数字立即展示行内错误，失焦后恢复基线值", async () => {
    mocks.getUser.mockResolvedValue(detailWithQuota(15 * 1024 * 1024));
    renderSheet();
    const input = (await screen.findByLabelText("专属存储配额（MB）")) as HTMLInputElement;
    expect(input).toHaveAttribute("role", "spinbutton");
    expect(input.value).toBe("15");

    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("abc");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(QUOTA_INVALID_TEXT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "设置" })).toBeDisabled();

    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("15"));
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(QUOTA_INVALID_TEXT)).toBeNull();

    fireEvent.change(input, { target: { value: "12.5" } });
    expect(input.value).toBe("12");
  });

  it("配额上限纳入前端校验，合法或非法草稿按 Escape 均恢复基线且不提交", async () => {
    mocks.getUser.mockResolvedValue(detailWithQuota(15 * 1024 * 1024));
    renderSheet();
    const input = (await screen.findByLabelText("专属存储配额（MB）")) as HTMLInputElement;

    fireEvent.change(input, { target: { value: String(MAX_QUOTA_MB) } });
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(QUOTA_INVALID_TEXT)).toBeNull();

    fireEvent.change(input, { target: { value: String(MAX_QUOTA_MB + 1) } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(QUOTA_INVALID_TEXT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "设置" })).toBeDisabled();

    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(input.value).toBe("15"));
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(QUOTA_INVALID_TEXT)).toBeNull();

    fireEvent.change(input, { target: { value: "20" } });
    expect(input.value).toBe("20");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(input.value).toBe("15"));
    expect(mocks.setUserQuota).not.toHaveBeenCalled();
  });

  it("自身账号的禁用开关与角色选择被禁用并展示提示", async () => {
    mocks.getUser.mockResolvedValue(detailWithQuota(15 * 1024 * 1024, { role: "admin" }));
    renderSheet(USER_ID);

    const statusSwitch = await screen.findByRole("switch", { name: "账号状态" });
    expect(statusSwitch).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "角色" })).toBeDisabled();
    expect(screen.getByText("当前登录的管理员账号不能禁用或降级自己")).toBeInTheDocument();
  });

  it("禁用非自身账号需二次确认，成功后更新详情并提示", async () => {
    const detail = detailWithQuota(15 * 1024 * 1024);
    const disabled = detailWithQuota(15 * 1024 * 1024, { isActive: false });
    mocks.getUser.mockResolvedValue(detail);
    mocks.setUserActive.mockResolvedValue(disabled);
    const { onChanged } = renderSheet();

    const statusSwitch = await screen.findByRole("switch", { name: "账号状态" });
    expect(statusSwitch).toHaveAttribute("data-state", "checked");
    fireEvent.click(statusSwitch);

    expect(await screen.findByText("禁用用户 @walkuser01？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "禁用用户" }));

    await waitFor(() => expect(mocks.setUserActive).toHaveBeenCalledWith(USER_ID, false));
    expect(onChanged).toHaveBeenCalledWith(disabled);
    expect(mocks.feedback.message.success).toHaveBeenCalledWith("已禁用 @walkuser01，会话已立即失效");
    await waitFor(() => expect(statusSwitch).toHaveAttribute("data-state", "unchecked"));
  });

  it("启用非自身账号直接调用接口并提示", async () => {
    const disabled = detailWithQuota(15 * 1024 * 1024, { isActive: false });
    const enabled = detailWithQuota(15 * 1024 * 1024, { isActive: true });
    mocks.getUser.mockResolvedValue(disabled);
    mocks.setUserActive.mockResolvedValue(enabled);
    const { onChanged } = renderSheet();

    const statusSwitch = await screen.findByRole("switch", { name: "账号状态" });
    fireEvent.click(statusSwitch);

    await waitFor(() => expect(mocks.setUserActive).toHaveBeenCalledWith(USER_ID, true));
    expect(onChanged).toHaveBeenCalledWith(enabled);
    expect(mocks.feedback.message.success).toHaveBeenCalledWith("已启用 @walkuser01");
    expect(screen.queryByText("禁用用户 @walkuser01？")).toBeNull();
  });

  it("修改角色调用接口并以本地化角色名提示", async () => {
    const detail = detailWithQuota(15 * 1024 * 1024);
    const promoted = detailWithQuota(15 * 1024 * 1024, { role: "admin" });
    mocks.getUser.mockResolvedValue(detail);
    mocks.setUserRole.mockResolvedValue(promoted);
    const { onChanged } = renderSheet();

    await screen.findByRole("switch", { name: "账号状态" });
    openSelect("角色");
    fireEvent.click(screen.getByRole("option", { name: "管理员" }));

    await waitFor(() => expect(mocks.setUserRole).toHaveBeenCalledWith(USER_ID, "admin"));
    expect(onChanged).toHaveBeenCalledWith(promoted);
    expect(mocks.feedback.message.success).toHaveBeenCalledWith("已将 @walkuser01 设为管理员");
  });

  it("吊销会话需在确认弹窗确认后调用并提示", async () => {
    const detail = detailWithQuota(15 * 1024 * 1024);
    mocks.getUser.mockResolvedValue(detail);
    mocks.revokeUserSessions.mockResolvedValue(detail);
    const { onChanged } = renderSheet();

    fireEvent.click(await screen.findByRole("button", { name: "吊销会话" }));
    const confirmDialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "吊销会话" }));

    await waitFor(() => expect(mocks.revokeUserSessions).toHaveBeenCalledWith(USER_ID));
    expect(onChanged).toHaveBeenCalledWith(detail);
    expect(mocks.feedback.message.success).toHaveBeenCalledWith("已吊销 @walkuser01 的全部会话");
  });

  it("基本信息按两列字段展示，日期时间包含年份", async () => {
    mocks.getUser.mockResolvedValue({
      ...detailWithQuota(null),
      lastLoginAt: "2026-12-16T08:52:00.000Z",
    });
    renderSheet();
    const heading = await screen.findByText("基本信息");
    const dialog = screen.getByRole("dialog") as HTMLElement;
    expect(dialog.style.width).toBe("min(560px, 94vw)");
    const basicSection = heading.closest("section");
    expect(basicSection).not.toBeNull();
    const list = basicSection?.querySelector("dl");
    expect(list?.className).toContain("sm:grid-cols-2");
    const content = within(basicSection as HTMLElement);
    expect(content.getByText("注册时间")).toBeInTheDocument();
    expect(content.getByText("最后登录")).toBeInTheDocument();
    expect(content.getAllByText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)).toHaveLength(2);
  });

  it("详情请求携带 AbortSignal；已有数据刷新失败时保留详情并提示刷新失败，可重试", async () => {
    mocks.getUser
      .mockResolvedValueOnce(detailWithQuota(15 * 1024 * 1024))
      .mockRejectedValueOnce(new ApiError(503, "详情服务异常"))
      .mockResolvedValueOnce(detailWithQuota(20 * 1024 * 1024));
    const { queryClient } = renderSheet();

    const input = (await screen.findByLabelText("专属存储配额（MB）")) as HTMLInputElement;
    expect(input.value).toBe("15");
    expect(mocks.getUser.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["admin", "user", USER_ID] });
    });

    expect(
      await screen.findByText("刷新用户详情失败，当前显示上次获取的数据，请重试"),
    ).toBeInTheDocument();
    expect(screen.getByText("详情服务异常")).toBeInTheDocument();
    expect(input.value).toBe("15");

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(input.value).toBe("20"));
    await waitFor(() =>
      expect(
        screen.queryByText("刷新用户详情失败，当前显示上次获取的数据，请重试"),
      ).toBeNull(),
    );
  });

  it("操作失败后以服务端状态重新拉取详情；重新拉取也失败时提示加载失败并保留旧数据", async () => {
    mocks.getUser
      .mockResolvedValueOnce(detailWithQuota(15 * 1024 * 1024))
      .mockRejectedValueOnce(new ApiError(503, "详情刷新异常"));
    mocks.setUserActive.mockRejectedValueOnce(new ApiError(500, "写入失败"));
    renderSheet();

    const statusSwitch = await screen.findByRole("switch", { name: "账号状态" });
    expect(statusSwitch).toHaveAttribute("data-state", "checked");
    fireEvent.click(statusSwitch);
    fireEvent.click(await screen.findByRole("button", { name: "禁用用户" }));

    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith(
        expect.objectContaining({ title: "操作失败", description: "写入失败" }),
      ),
    );
    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith(
        expect.objectContaining({ title: "加载失败", description: "详情刷新异常" }),
      ),
    );
    await waitFor(() => expect(mocks.getUser).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText("刷新用户详情失败，当前显示上次获取的数据，请重试"),
    ).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "账号状态" })).toHaveAttribute(
      "data-state",
      "checked",
    );
  });

  it("写操作成功但列表同步回调失败时提示加载失败，仍保留成功提示", async () => {
    const disabled = detailWithQuota(15 * 1024 * 1024, { isActive: false });
    const enabled = detailWithQuota(15 * 1024 * 1024, { isActive: true });
    mocks.getUser.mockResolvedValue(disabled);
    mocks.setUserActive.mockResolvedValue(enabled);
    const onChanged = vi.fn(async () => {
      throw new ApiError(503, "列表刷新失败");
    });
    renderSheet(OTHER_USER_ID, { onChanged });

    fireEvent.click(await screen.findByRole("switch", { name: "账号状态" }));

    await waitFor(() => expect(mocks.setUserActive).toHaveBeenCalledWith(USER_ID, true));
    expect(mocks.feedback.message.success).toHaveBeenCalledWith("已启用 @walkuser01");
    await waitFor(() =>
      expect(mocks.feedback.notification.error).toHaveBeenCalledWith(
        expect.objectContaining({ title: "加载失败", description: "列表刷新失败" }),
      ),
    );
  });
});
