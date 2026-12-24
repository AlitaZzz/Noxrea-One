// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  onItemClick: vi.fn(),
  onLogout: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => ({ id: "01900000-0000-7000-8000-000000000001", username: "admin", avatarKey: null }),
  useUserRole: () => "admin",
}));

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
});

describe("UserMenuPopover", () => {
  it("管理后台壳内关闭「管理后台」入口，同时保留菜单条目与退出登录", async () => {
    render(<MenuHarness showAdminEntry={false} />);
    const menu = await openMenu();

    const settings = within(menu).getByRole("menuitem", { name: "账号设置" });
    expect(settings).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "退出登录" }).querySelector("svg")).not.toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "管理后台" })).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("menuitem", { name: "账号设置" }));
    expect(mocks.onItemClick).toHaveBeenCalledWith("settings");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    const reopened = await openMenu();
    fireEvent.click(within(reopened).getByRole("menuitem", { name: "退出登录" }));
    await waitFor(() => expect(mocks.onLogout).toHaveBeenCalledTimes(1));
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
