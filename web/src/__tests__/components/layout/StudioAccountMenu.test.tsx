// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import i18n from "i18next";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  savePreference: vi.fn(),
  logout: vi.fn(),
  openLogin: vi.fn(),
  hasUser: true,
  theme: "dark" as "dark" | "light",
  language: "zh" as "zh" | "en",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: { success: vi.fn(), error: vi.fn() } }),
}));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => (mocks.hasUser ? {
    id: "01900000-0000-7000-8000-000000000001",
    username: "tester",
    avatarKey: null,
    theme: mocks.theme,
    language: mocks.language,
  } : null),
  useUserRole: () => "admin",
  useUserStorage: () => ({ usedBytes: 1024 * 1024, quotaBytes: 4 * 1024 * 1024 }),
  refreshStorage: () => Promise.resolve(),
  logout: () => mocks.logout(),
  savePreference: (key: string, value: string) => mocks.savePreference(key, value),
}));
vi.mock("@/providers/LoginDialogProvider", () => ({
  useLoginDialog: () => ({ openLogin: mocks.openLogin }),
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

function submenuAt(index: number) {
  return document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-sub-content"]')[index];
}

function openAccountMenu() {
  fireEvent.keyDown(screen.getByRole("button", { name: /Account Settings|账号设置/ }), {
    key: "Enter",
  });
  const menu = mainMenu();
  expect(menu).not.toBeNull();
  return menu!;
}

function openSubmenu(menu: HTMLElement, label: string) {
  const trigger = within(menu).getByRole("menuitem", { name: new RegExp(label) });
  fireEvent.keyDown(trigger, { key: "Enter" });
  const submenu = submenuAt(0);
  expect(submenu).not.toBeNull();
  return submenu!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.savePreference.mockReset();
  mocks.theme = "dark";
  mocks.language = "zh";
  mocks.hasUser = true;
  void i18n.changeLanguage("zh");
});

describe("StudioAccountMenu 游客态", () => {
  it("未登录时右上角显示登录按钮并打开登录弹窗，hover 使用表面无关叠加 token", () => {
    mocks.hasUser = false;
    renderMenu();

    const button = screen.getByRole("button", { name: i18n.t("auth.login.signIn") });
    expect(button.className).toContain("hover:bg-hover-overlay");
    expect(button.className).not.toContain("dark:hover:bg-muted");
    expect(button.className).not.toContain("hover:bg-muted");
    expect(button.className).toContain("bg-card/70");
    expect(button.className).toContain("backdrop-blur-[10px]");
    fireEvent.click(button);
    expect(mocks.openLogin).toHaveBeenCalledWith();
  });
});

describe("StudioAccountMenu 主题与语言二级菜单", () => {
  it("创作台账号菜单弹层与后台菜单同宽规则，用户信息行显示 UUID 复制入口与存储用量卡", () => {
    renderMenu();
    const trigger = screen.getByRole("button", { name: /Account Settings|账号设置/ });
    expect(trigger.className).toContain("hover:bg-hover-overlay");
    expect(trigger.className).not.toContain("dark:hover:bg-muted");
    expect(trigger.className).not.toContain("hover:bg-muted");
    expect(trigger.className).toContain("bg-card/70");
    expect(trigger.className).toContain("backdrop-blur-[10px]");
    const menu = openAccountMenu();
    expect(menu.className).toContain("w-(--radix-dropdown-menu-trigger-width)");
    expect(menu.className).toContain("min-w-56");
    expect(menu.className).toContain("rounded-lg");
    expect(menu.className).not.toContain("w-80");
    expect(within(menu).getByRole("button", { name: "复制 UUID" })).toHaveTextContent("UUID");
    expect(within(menu).getByText("存储用量")).toBeInTheDocument();
    expect(within(menu).getByText("1.0 MB / 4.0 MB")).toBeInTheDocument();
  });

  it("一级显示当前模式，展开后可切换浅色/深色并按当前值决定是否保存", async () => {
    renderMenu();
    const menu = openAccountMenu();

    expect(within(menu).getByRole("menuitem", { name: "账号设置" }).querySelector("svg")).not.toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "深色模式" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "浅色模式" })).not.toBeInTheDocument();

    const submenu = openSubmenu(menu, "深色模式");
    const light = within(submenu).getByRole("menuitemradio", { name: "浅色模式" });
    const dark = within(submenu).getByRole("menuitemradio", { name: "深色模式" });
    expect(dark).toHaveAttribute("aria-checked", "true");
    expect(light).toHaveAttribute("aria-checked", "false");
    expect(light.querySelector("svg")).not.toBeNull();
    expect(dark.querySelector("svg")).not.toBeNull();

    fireEvent.click(light);
    expect(mocks.savePreference).toHaveBeenCalledWith("theme", "light");

    const reopened = openAccountMenu();
    const reopenedSubmenu = openSubmenu(reopened, "深色模式");
    fireEvent.click(within(reopenedSubmenu).getByRole("menuitemradio", { name: "深色模式" }));
    expect(mocks.savePreference).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(submenuAt(0)).toBeUndefined());
  });

  it("浅色模式下一级显示浅色模式并勾选浅色项", () => {
    mocks.theme = "light";
    renderMenu();
    const menu = openAccountMenu();

    expect(within(menu).getByRole("menuitem", { name: "浅色模式" })).toBeInTheDocument();
    const submenu = openSubmenu(menu, "浅色模式");
    expect(within(submenu).getByRole("menuitemradio", { name: "浅色模式" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(submenu).getByRole("menuitemradio", { name: "深色模式" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("语言一级显示当前语言与地球图标，二级保留 CN/EN 缩写，展开后可切换并按当前值决定是否保存", async () => {
    mocks.language = "zh";
    renderMenu();
    const menu = openAccountMenu();

    const langTrigger = within(menu).getByRole("menuitem", { name: "简体中文" });
    expect(langTrigger).toHaveTextContent("简体中文");
    expect(langTrigger).not.toHaveTextContent("CN");
    expect(langTrigger.querySelector("svg")).not.toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "深色模式" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "管理后台" }).querySelector("svg")).not.toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "退出登录" }).querySelector("svg")).not.toBeNull();

    const submenu = openSubmenu(menu, "简体中文");
    const zh = within(submenu).getByRole("menuitemradio", { name: "CN 简体中文" });
    const en = within(submenu).getByRole("menuitemradio", { name: "EN English" });
    expect(zh).toHaveAttribute("aria-checked", "true");
    expect(en).toHaveAttribute("aria-checked", "false");
    expect(zh).toHaveTextContent("CN");
    expect(en).toHaveTextContent("EN");

    // 点击当前语言不重复保存（Radix 选中后关闭菜单，需重新打开才能继续操作）
    fireEvent.click(zh);
    expect(mocks.savePreference).not.toHaveBeenCalled();
    await waitFor(() => expect(submenuAt(0)).toBeUndefined());

    // user store 订阅在语言偏好保存成功后同步 i18n，菜单语言与选中态随之切换
    mocks.savePreference.mockImplementation((key: string, value: string) => {
      if (key === "language") void i18n.changeLanguage(value);
    });
    const reopened = openAccountMenu();
    const enItem = within(openSubmenu(reopened, "简体中文")).getByRole("menuitemradio", {
      name: "EN English",
    });
    fireEvent.click(enItem);
    expect(mocks.savePreference).toHaveBeenCalledWith("language", "en");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Account Settings" })).toBeInTheDocument(),
    );
    await waitFor(() => expect(mainMenu()).toBeNull());

    const enMenu = openAccountMenu();
    expect(within(enMenu).getByRole("menuitem", { name: "English" })).toBeInTheDocument();
    expect(within(enMenu).getByRole("menuitem", { name: "Dark Mode" })).toBeInTheDocument();
    const enSubmenu = openSubmenu(enMenu, "English");
    expect(within(enSubmenu).getByRole("menuitemradio", { name: "EN English" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(within(enSubmenu).getByRole("menuitemradio", { name: "EN English" }));
    expect(mocks.savePreference).toHaveBeenCalledTimes(1);
  });

  it("renders page-injected extra items and routes their clicks", () => {
    const onExtraItemClick = vi.fn();
    render(
      <TooltipProvider>
        <StudioAccountMenu
          accountMenu={UserMenuPopover}
          accountSettings={FakeAccountSettings}
          extraItems={[{ key: "shortcuts", icon: <svg data-testid="shortcut-icon" />, label: "快捷键" }]}
          onExtraItemClick={onExtraItemClick}
        />
      </TooltipProvider>,
    );
    const menu = openAccountMenu();
    const item = within(menu).getByRole("menuitem", { name: "快捷键" });

    expect(item.querySelector("[data-testid='shortcut-icon']")).not.toBeNull();
    fireEvent.click(item);
    expect(onExtraItemClick).toHaveBeenCalledWith("shortcuts");
  });

  it("英文界面下一级显示 English + 地球图标，二级保留 EN 缩写", () => {
    mocks.language = "en";
    void i18n.changeLanguage("en");
    renderMenu();
    const menu = openAccountMenu();

    const langTrigger = within(menu).getByRole("menuitem", { name: "English" });
    expect(langTrigger).toHaveTextContent("English");
    expect(langTrigger).not.toHaveTextContent("EN");
    expect(langTrigger.querySelector("svg")).not.toBeNull();
    const submenu = openSubmenu(menu, "English");
    expect(within(submenu).getByRole("menuitemradio", { name: "EN English" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(submenu).getByRole("menuitemradio", { name: "CN 简体中文" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });
});
