// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  onItemClick: vi.fn(),
  onLogout: vi.fn(),
  copyText: vi.fn(),
  refreshStorage: vi.fn(() => Promise.resolve()),
  storage: { usedBytes: 1.5 * 1024 * 1024, quotaBytes: 5 * 1024 * 1024 } as { usedBytes: number; quotaBytes: number | null },
  feedback: { message: { success: vi.fn(), error: vi.fn() } },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => ({ id: "01900000-0000-7000-8000-000000000001", username: "admin", avatarKey: null }),
  useUserRole: () => "admin",
  useUserStorage: () => mocks.storage,
  refreshStorage: () => mocks.refreshStorage(),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({ useAppFeedback: () => mocks.feedback }));
vi.mock("@/lib/utils/text-export", () => ({ copyText: (...args: unknown[]) => mocks.copyText(...args) }));

import { UserMenuPopover } from "@/features/auth";

function MenuHarness({ showAdminEntry = true }: { showAdminEntry?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <UserMenuPopover
      open={open}
      onOpenChange={setOpen}
      side="right"
      align="end"
      showAdminEntry={showAdminEntry}
      items={[{ key: "settings", label: "账号设置" }]}
      onItemClick={mocks.onItemClick}
      onLogout={mocks.onLogout}
      trigger={<button type="button">用户</button>}
    />
  );
}

async function openMenu() {
  fireEvent.keyDown(screen.getByRole("button", { name: "用户" }), { key: "Enter" });
  return screen.findByRole("menu");
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.storage = { usedBytes: 1.5 * 1024 * 1024, quotaBytes: 5 * 1024 * 1024 };
});

describe("UserMenuPopover", () => {
  it("管理后台壳内关闭「管理后台」入口，同时保留菜单条目与退出登录", async () => {
    render(<MenuHarness showAdminEntry={false} />);
    const menu = await openMenu();

    const settings = within(menu).getByRole("menuitem", { name: "账号设置" });
    expect(settings).toBeInTheDocument();
    expect(menu.className).toContain("ring-border/40");
    expect(menu.className).not.toContain("ring-foreground/10");
    const separator = menu.querySelector('[data-slot="dropdown-menu-separator"]');
    expect(separator?.className).toContain("mx-3");
    expect(separator?.className).toContain("bg-border/40");
    expect(separator?.className).not.toContain("-mx-1");
    expect(within(menu).getByRole("menuitem", { name: "退出登录" }).querySelector("svg")).not.toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "管理后台" })).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("menuitem", { name: "账号设置" }));
    expect(mocks.onItemClick).toHaveBeenCalledWith("settings");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    const reopened = await openMenu();
    fireEvent.click(within(reopened).getByRole("menuitem", { name: "退出登录" }));
    await waitFor(() => expect(mocks.onLogout).toHaveBeenCalledTimes(1));
  });

  it("打开菜单时刷新并显示存储用量卡与进度条", async () => {
    render(<MenuHarness />);
    const menu = await openMenu();

    expect(mocks.refreshStorage).toHaveBeenCalledTimes(1);
    expect(within(menu).getByText("存储用量")).toBeInTheDocument();
    expect(within(menu).getByText("1.5 MB / 5.0 MB")).toBeInTheDocument();
    const progress = within(menu).getByRole("progressbar", { name: "存储用量" });
    expect(progress).toHaveAttribute("aria-valuenow", "30");
    expect(progress.firstElementChild).toHaveStyle({ width: "30%" });
    expect(progress.firstElementChild?.className).toContain("bg-primary");
  });

  it("不限量存储显示满宽中性进度条，不塌缩高度", async () => {
    mocks.storage = { usedBytes: 2048, quotaBytes: null };
    render(<MenuHarness />);
    const menu = await openMenu();

    expect(within(menu).getByText("2.0 KB / 不限量")).toBeInTheDocument();
    const progress = within(menu).getByRole("progressbar", { name: "存储用量" });
    expect(progress).toHaveAttribute("aria-valuenow", "100");
    expect(progress).toHaveAttribute("aria-valuetext", "2.0 KB / 不限量");
    expect(progress.firstElementChild).toHaveStyle({ width: "100%" });
    expect(progress.firstElementChild?.className).toContain("bg-foreground/25");
  });

  it("用户信息行显示 UUID 复制入口，复制成功与失败分别给出提示", async () => {
    mocks.copyText.mockResolvedValue(true);
    render(<MenuHarness />);
    const menu = await openMenu();

    const copyButton = within(menu).getByRole("button", { name: "复制 UUID" });
    expect(copyButton).toHaveAttribute("title", "01900000-0000-7000-8000-000000000001");
    expect(copyButton).toHaveTextContent("UUID");
    expect(copyButton.querySelector("svg")).not.toBeNull();

    fireEvent.click(copyButton);
    await waitFor(() =>
      expect(mocks.copyText).toHaveBeenCalledWith("01900000-0000-7000-8000-000000000001"),
    );
    await waitFor(() => expect(mocks.feedback.message.success).toHaveBeenCalledWith("已复制到剪贴板"));

    mocks.copyText.mockResolvedValue(false);
    fireEvent.click(copyButton);
    await waitFor(() => expect(mocks.feedback.message.error).toHaveBeenCalledWith("复制失败"));
  });

  it("默认方向下管理员仍可进入管理后台", async () => {
    render(<MenuHarness />);
    const menu = await openMenu();

    expect(within(menu).getByRole("menuitem", { name: "管理后台" }).querySelector("svg")).not.toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "管理后台" }));
    expect(mocks.push).toHaveBeenCalledWith("/admin");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });
});
