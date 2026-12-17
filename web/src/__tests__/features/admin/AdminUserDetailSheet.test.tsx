// @vitest-environment jsdom
import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdminUserDetail } from "@/features/admin/types";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  setUserQuota: vi.fn(),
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
    },
  };
});

import { AdminUserDetailSheet } from "@/features/admin/components/AdminUserDetailSheet";

function detailWithQuota(quotaBytes: number | null): AdminUserDetail {
  return {
    id: 23,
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
    updatedAt: "2026-12-17T00:00:00.000Z",
    globalQuotaMb: 0,
    fileCount: 0,
    completedTaskCount: 0,
  };
}

function renderSheet() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onChanged = vi.fn(async (detail: AdminUserDetail) => {
    queryClient.setQueryData(["admin", "user", detail.id], detail);
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AdminUserDetailSheet
        userId={23}
        currentUserId={22}
        onClose={vi.fn()}
        onChanged={onChanged}
      />
    </QueryClientProvider>,
  );
  return { onChanged };
}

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
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    await waitFor(() => expect(input.value).toBe("15"));
    expect(mocks.setUserQuota).toHaveBeenCalledWith(23, 15);
    expect(screen.getByRole("button", { name: "恢复跟随" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "恢复跟随" }));
    await waitFor(() => expect(input.value).toBe(""));
    expect(mocks.setUserQuota).toHaveBeenLastCalledWith(23, null);
    expect(screen.getByText(/配额跟随全局默认/)).toBeInTheDocument();
    expect(screen.queryByText("不限量", { exact: true })).toBeNull();
  });

  it("配额输入使用共享 NumberInput：限制为非负整数，非数字失焦后恢复基线值", async () => {
    mocks.getUser.mockResolvedValue(detailWithQuota(15 * 1024 * 1024));
    renderSheet();
    const input = (await screen.findByLabelText("专属存储配额（MB）")) as HTMLInputElement;
    expect(input).toHaveAttribute("role", "spinbutton");
    expect(input.value).toBe("15");

    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("abc");
    expect(input).toHaveAttribute("aria-invalid", "true");

    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("15"));
    expect(input).not.toHaveAttribute("aria-invalid", "true");

    fireEvent.change(input, { target: { value: "12.5" } });
    expect(input.value).toBe("12");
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
});
