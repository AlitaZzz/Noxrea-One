// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { AccountSettingsProps, UserMenuProps } from "@/types/user-menu";

const mocks = vi.hoisted(() => ({
  pathname: "/admin",
  push: vi.fn(),
  logout: vi.fn(() => Promise.resolve()),
  savePreference: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onClick,
    ...rest
  }: { href: string; children?: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      href={href}
      {...rest}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/entities/user", () => ({
  savePreference: mocks.savePreference,
  logout: mocks.logout,
  useCurrentUser: () => ({ id: "01900000-0000-7000-8000-000000000001", username: "admin", avatarKey: null, theme: "dark", language: "zh" }),
}));

import { AdminShell } from "@/features/admin/components/AdminShell";

const STORAGE_KEY = "noxrea-admin-sidebar-collapsed";

function FakeAccountMenu(props: UserMenuProps) {
  const themeItem = props.items.find((item) => item.type !== "divider" && item.key === "theme");
  return (
    <div
      data-testid="account-menu"
      data-side={props.side}
      data-align={props.align}
      data-show-admin-entry={String(props.showAdminEntry)}
    >
      {props.trigger}
      <span data-testid="account-menu-items">
        {props.items.map((item) => item.type === "divider" ? "" : item.label).join("|")}
      </span>
      <span data-testid="account-menu-theme-extra">
        {themeItem && themeItem.type !== "divider" ? themeItem.extra : null}
      </span>
      <button type="button" onClick={() => props.onItemClick("settings")}>fake-settings</button>
      <button type="button" onClick={() => props.onItemClick("theme")}>fake-theme</button>
      <button type="button" onClick={() => props.onItemClick("studio")}>fake-studio</button>
      <button type="button" onClick={props.onLogout}>fake-logout</button>
    </div>
  );
}

function FakeAccountSettings({ open, onClose }: AccountSettingsProps) {
  return open ? (
    <div data-testid="account-settings">
      设置弹窗
      <button type="button" onClick={onClose}>close-settings</button>
    </div>
  ) : null;
}

function renderShell() {
  return render(
    <TooltipProvider>
      <AdminShell accountMenu={FakeAccountMenu} accountSettings={FakeAccountSettings}>
        <div>内容</div>
      </AdminShell>
    </TooltipProvider>,
  );
}

function desktopSidebar(container: HTMLElement): HTMLElement {
  const sidebar = container.querySelector<HTMLElement>('div[data-slot="sidebar"][data-state]');
  if (!sidebar) throw new Error("desktop sidebar not found");
  return sidebar;
}

function headerTrigger(container: HTMLElement): HTMLElement {
  const trigger = container.querySelector<HTMLElement>('header [data-slot="sidebar-trigger"]');
  if (!trigger) throw new Error("header sidebar trigger not found");
  return trigger;
}

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(STORAGE_KEY);
  mocks.pathname = "/admin";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("AdminShell", () => {
  it("服务端渲染固定输出展开侧栏，不读取本地折叠偏好（避免水合不一致）", () => {
    window.localStorage.setItem(STORAGE_KEY, "1");
    const html = renderToString(
      <TooltipProvider>
        <AdminShell accountMenu={FakeAccountMenu} accountSettings={FakeAccountSettings}>
          <div>内容</div>
        </AdminShell>
      </TooltipProvider>,
    );
    expect(html).toContain('data-slot="sidebar"');
    expect(html).toContain('data-state="expanded"');
    expect(html).not.toContain('data-state="collapsed"');
    expect(html).toContain('data-slot="sidebar-menu"');
  });

  it("客户端读取本地折叠偏好并经顶栏按钮切换，切换后写回 localStorage", () => {
    window.localStorage.setItem(STORAGE_KEY, "1");
    const { container } = renderShell();
    expect(desktopSidebar(container)).toHaveAttribute("data-state", "collapsed");
    expect(desktopSidebar(container)).toHaveAttribute("data-collapsible", "icon");
    expect(headerTrigger(container)).toHaveAccessibleName("展开侧栏");

    fireEvent.click(headerTrigger(container));
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("0");
    expect(desktopSidebar(container)).toHaveAttribute("data-state", "expanded");
    expect(desktopSidebar(container)).toHaveAttribute("data-collapsible", "");
    expect(headerTrigger(container)).toHaveAccessibleName("收起侧栏");
  });

  it.each([
    ["/admin", "运营", "概览"],
    ["/admin/audit-logs", "运营", "审计日志"],
    ["/admin/health", "运营", "系统健康"],
    ["/admin/users", "资源", "用户管理"],
    ["/admin/users/42", "资源", "用户管理"],
    ["/admin/tasks", "资源", "生成任务"],
    ["/admin/storage", "资源", "存储与文件"],
    ["/admin/settings", "配置", "系统设置"],
    ["/admin/channels", "配置", "渠道与模型"],
    ["/admin/prompt-templates", "配置", "提示词模板"],
    ["/admin/inspirations", "配置", "灵感来源"],
  ])("顶栏面包屑在 %s 显示分组 %s 与当前页 %s", (pathname, group, page) => {
    mocks.pathname = pathname;
    const { container } = renderShell();
    const header = container.querySelector("header");
    expect(header).not.toBeNull();
    const breadcrumb = within(header!).getByRole("navigation", { name: "面包屑导航" });
    expect(within(breadcrumb).getByText(group)).toBeInTheDocument();
    expect(within(breadcrumb).getByText(page)).toHaveAttribute("aria-current", "page");
    expect(breadcrumb).not.toHaveTextContent("管理后台");
  });

  it("未知后台路由不渲染面包屑，仅保留顶栏侧栏触发器", () => {
    mocks.pathname = "/admin/unknown";
    const { container } = renderShell();
    const header = container.querySelector("header");
    expect(header).not.toBeNull();
    expect(within(header!).queryByRole("navigation")).not.toBeInTheDocument();
    expect(within(header!).getByRole("button", { name: "收起侧栏" })).toBeInTheDocument();
  });

  it("导航选中态只改变背景与前景色，不改变字重", () => {
    const { container } = renderShell();
    expect(container.querySelector('[data-slot="sidebar"]')).toBeInTheDocument();
    expect(container.querySelector('[data-slot="sidebar-menu"]')).toBeInTheDocument();
    const activeLink = screen.getByRole("link", { name: "概览" });
    const inactiveLink = screen.getByRole("link", { name: "用户管理" });
    expect(screen.getByRole("link", { name: "审计日志" })).toHaveAttribute("href", "/admin/audit-logs");
    expect(screen.getByRole("link", { name: "系统健康" })).toHaveAttribute("href", "/admin/health");
    expect(screen.getByRole("link", { name: "生成任务" })).toHaveAttribute("href", "/admin/tasks");
    expect(screen.getByRole("link", { name: "存储与文件" })).toHaveAttribute(
      "href",
      "/admin/storage",
    );
    const settingsLink = screen.getByRole("link", { name: "系统设置" });
    const channelsLink = screen.getByRole("link", { name: "渠道与模型" });
    const promptTemplatesLink = screen.getByRole("link", { name: "提示词模板" });
    const inspirationsLink = screen.getByRole("link", { name: "灵感来源" });
    expect(settingsLink).toHaveAttribute("href", "/admin/settings");
    expect(channelsLink).toHaveAttribute("href", "/admin/channels");
    expect(promptTemplatesLink).toHaveAttribute("href", "/admin/prompt-templates");
    expect(inspirationsLink).toHaveAttribute("href", "/admin/inspirations");
    expect(screen.queryByRole("link", { name: "自定义参数" })).not.toBeInTheDocument();
    expect(
      settingsLink.compareDocumentPosition(channelsLink) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      channelsLink.compareDocumentPosition(promptTemplatesLink) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      promptTemplatesLink.compareDocumentPosition(inspirationsLink) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(activeLink).toHaveAttribute("aria-current", "page");
    expect(activeLink).toHaveAttribute("data-active", "true");
    expect(activeLink.className).toContain("bg-sidebar-accent");
    expect(activeLink.className).not.toMatch(/\bfont-(medium|semibold|bold)\b/);
    expect(inactiveLink.className).not.toMatch(/\bfont-(medium|semibold|bold)\b/);
    // 侧栏导航横向留白由共享 Sidebar 默认样式提供（与创作台侧栏一致）
    const group = activeLink.closest('[data-slot="sidebar-group"]');
    expect(group?.className).toContain("px-3");
    expect(group?.className).toContain("group-data-[collapsible=icon]:px-2");
    expect(activeLink.className).toContain("gap-3");
    expect(activeLink.className).toContain("px-3");
  });

  it("提示词模板路由高亮对应导航项", () => {
    mocks.pathname = "/admin/prompt-templates";
    renderShell();
    const link = screen.getByRole("link", { name: "提示词模板" });
    expect(link).toHaveAttribute("aria-current", "page");
    expect(link).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("link", { name: "系统设置" })).not.toHaveAttribute("aria-current");
  });

  it("已移除的全局自定义参数路由按未知路由处理，不渲染面包屑与导航项", () => {
    mocks.pathname = "/admin/custom-param-fields";
    const { container } = renderShell();
    const header = container.querySelector("header");
    expect(header).not.toBeNull();
    expect(within(header!).queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "自定义参数" })).not.toBeInTheDocument();
  });

  it("仅折叠导航显示 Tooltip，侧栏与账号按钮不额外添加提示且无原生 title", async () => {
    window.localStorage.setItem(STORAGE_KEY, "1");
    const { container } = renderShell();
    expect(container.querySelectorAll("[title]")).toHaveLength(0);

    fireEvent.pointerMove(screen.getByRole("link", { name: "概览" }), {
      pointerType: "mouse",
    });
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("概览"));

    const header = container.querySelector("header");
    expect(header).not.toBeNull();
    expect(within(header!).getAllByRole("button")).toHaveLength(1);
    expect(headerTrigger(container)).not.toHaveAttribute("data-slot", "tooltip-trigger");
    expect(screen.getByRole("button", { name: "账号菜单" })).not.toHaveAttribute(
      "data-slot",
      "tooltip-trigger",
    );
  });

  it("左下角账号菜单提供账号设置、明暗切换、返回创作台与退出登录，顶栏不再重复展示身份或主题控件", async () => {
    const { container } = renderShell();
    const header = container.querySelector("header");
    expect(header).not.toBeNull();
    expect(header).not.toHaveTextContent("admin");
    expect(header).not.toHaveTextContent("管理员");
    expect(within(header!).queryByRole("button", { name: "切换明暗主题" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "账号菜单" })).toBeInTheDocument();
    expect(within(container.querySelector('[data-slot="sidebar-footer"]')!).getByText("admin")).toBeInTheDocument();

    const footerMenu = screen.getByTestId("account-menu");
    expect(footerMenu).toHaveAttribute("data-side", "right");
    expect(footerMenu).toHaveAttribute("data-align", "end");
    expect(footerMenu).toHaveAttribute("data-show-admin-entry", "false");
    expect(screen.getByTestId("account-menu-items")).toHaveTextContent(
      "账号设置|切换明暗主题|返回创作台",
    );
    expect(screen.getByTestId("account-menu-theme-extra")).toHaveTextContent("深色模式");

    fireEvent.click(screen.getByRole("button", { name: "fake-settings" }));
    expect(screen.getByTestId("account-settings")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "close-settings" }));
    expect(screen.queryByTestId("account-settings")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "fake-theme" }));
    expect(mocks.savePreference).toHaveBeenCalledWith("theme", "light");

    fireEvent.click(screen.getByRole("button", { name: "fake-studio" }));
    expect(mocks.push).toHaveBeenCalledWith("/project");

    fireEvent.click(screen.getByRole("button", { name: "fake-logout" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/inspirations"));
    expect(mocks.logout).toHaveBeenCalledTimes(1);
  });

  it("移动端使用 Sidebar 自带 Sheet 抽屉，菜单在上方弹出，选择后关闭抽屉且设置弹窗保留", async () => {
    vi.stubGlobal("innerWidth", 500);
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query === "(max-width: 767px)",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );

    renderShell();
    const trigger = await screen.findByRole("button", { name: "打开导航" });
    expect(screen.queryByRole("link", { name: "概览" })).not.toBeInTheDocument();

    fireEvent.click(trigger);
    const mobileSidebar = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        '[data-slot="sidebar"][data-mobile="true"]',
      );
      if (!element) throw new Error("mobile sidebar not open");
      return element;
    });
    expect(within(mobileSidebar).getByRole("link", { name: "概览" })).toBeInTheDocument();
    expect(within(mobileSidebar).getByTestId("account-menu")).toHaveAttribute("data-side", "top");
    expect(within(mobileSidebar).getByTestId("account-menu")).toHaveAttribute("data-align", "start");

    fireEvent.click(within(mobileSidebar).getByRole("button", { name: "fake-settings" }));
    await waitFor(() =>
      expect(document.querySelector('[data-slot="sidebar"][data-mobile="true"]')).toBeNull(),
    );
    expect(screen.getByTestId("account-settings")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "close-settings" }));

    fireEvent.click(screen.getByRole("button", { name: "打开导航" }));
    const reopenedSidebar = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        '[data-slot="sidebar"][data-mobile="true"]',
      );
      if (!element) throw new Error("mobile sidebar not reopened");
      return element;
    });
    fireEvent.click(within(reopenedSidebar).getByRole("link", { name: "用户管理" }));
    await waitFor(() =>
      expect(document.querySelector('[data-slot="sidebar"][data-mobile="true"]')).toBeNull(),
    );
  });
});
