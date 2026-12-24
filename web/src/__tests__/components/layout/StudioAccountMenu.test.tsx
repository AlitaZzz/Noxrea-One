// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  savePreference: vi.fn(),
  logout: vi.fn(),
  theme: "dark" as "dark" | "light",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => ({ username: "tester", avatarKey: null, theme: mocks.theme }),
  useUserRole: () => "admin",
  logout: () => mocks.logout(),
  savePreference: (key: string, value: string) => mocks.savePreference(key, value),
}));

import StudioAccountMenu from "@/components/layout/StudioAccountMenu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UserMenuPopover } from "@/features/auth";

const FakeAccountSettings = () => null;

function renderMenu() {
  return render(
    <TooltipProvider>
      <StudioAccountMenu accountMenu={UserMenuPopover} accountSettings={FakeAccountSettings} />
    </TooltipProvider>,
  );
}

function mainMenu() {
  return document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]');
}

function themeSubmenu() {
  return document.querySelector<HTMLElement>('[data-slot="dropdown-menu-sub-content"]');
}

function openAccountMenu() {
  fireEvent.keyDown(screen.getByRole("button", { name: "账号设置" }), { key: "Enter" });
  const menu = mainMenu();
  expect(menu).not.toBeNull();
  return menu!;
}

function openThemeSubmenu(menu: HTMLElement) {
  const trigger = within(menu).getByRole("menuitem", { name: mocks.theme === "dark" ? "深色模式" : "浅色模式" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  const submenu = themeSubmenu();
  expect(submenu).not.toBeNull();
  return submenu!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.theme = "dark";
});

describe("StudioAccountMenu 主题二级菜单", () => {
  it("一级显示当前模式，展开后可切换浅色/深色并按当前值决定是否保存", async () => {
    renderMenu();
    const menu = openAccountMenu();

    expect(within(menu).getByRole("menuitem", { name: "账号设置" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "深色模式" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "浅色模式" })).not.toBeInTheDocument();

    const submenu = openThemeSubmenu(menu);
    const light = within(submenu).getByRole("menuitemradio", { name: "浅色模式" });
    const dark = within(submenu).getByRole("menuitemradio", { name: "深色模式" });
    expect(dark).toHaveAttribute("aria-checked", "true");
    expect(light).toHaveAttribute("aria-checked", "false");
    expect(light.querySelector("svg")).not.toBeNull();
    expect(dark.querySelector("svg")).not.toBeNull();

    fireEvent.click(light);
    expect(mocks.savePreference).toHaveBeenCalledWith("theme", "light");

    const reopened = openAccountMenu();
    const reopenedSubmenu = openThemeSubmenu(reopened);
    fireEvent.click(within(reopenedSubmenu).getByRole("menuitemradio", { name: "深色模式" }));
    expect(mocks.savePreference).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(themeSubmenu()).toBeNull());
  });

  it("浅色模式下一级显示浅色模式并勾选浅色项", () => {
    mocks.theme = "light";
    renderMenu();
    const menu = openAccountMenu();

    expect(within(menu).getByRole("menuitem", { name: "浅色模式" })).toBeInTheDocument();
    const submenu = openThemeSubmenu(menu);
    expect(within(submenu).getByRole("menuitemradio", { name: "浅色模式" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(submenu).getByRole("menuitemradio", { name: "深色模式" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });
});
