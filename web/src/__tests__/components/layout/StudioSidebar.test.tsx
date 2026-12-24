// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import StudioSidebar from "@/components/layout/StudioSidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

const mocks = vi.hoisted(() => ({
  pathname: "/project",
  push: vi.fn(),
  sessionStatus: "authenticated" as "unknown" | "authenticated" | "guest",
  openLogin: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => ({ username: "tester", avatarKey: null }),
  useSessionStatus: () => mocks.sessionStatus,
  logout: vi.fn(),
  savePreference: vi.fn(),
}));
vi.mock("@/providers/LoginDialogProvider", () => ({
  useLoginDialog: () => ({ openLogin: mocks.openLogin }),
}));

const FakeAccountMenu = ({ trigger }: { trigger?: React.ReactNode }) => (
  <div data-testid="account-menu">{trigger}</div>
);
const FakeAccountSettings = () => null;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = "/project";
  mocks.sessionStatus = "authenticated";
});

function renderShell() {
  return render(
    <TooltipProvider>
      <StudioSidebar
        accountMenu={FakeAccountMenu}
        accountSettings={FakeAccountSettings}
      >
        <div>main content</div>
      </StudioSidebar>
    </TooltipProvider>,
  );
}

describe("创作台侧栏导航", () => {
  it("仅显示灵感与画布两项，当前页高亮", () => {
    renderShell();

    expect(screen.getByRole("link", { name: "灵感" }).getAttribute("href")).toBe("/inspirations");
    const canvasLink = screen.getByRole("link", { name: "画布" });
    expect(canvasLink.getAttribute("href")).toBe("/project");
    expect(canvasLink.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("navigation", { name: "创作台导航" }).querySelectorAll("a")).toHaveLength(2);
    // 横向留白由共享 Sidebar 默认样式提供（对齐即梦参考）：导航组 12px 内边距、图标与文字间距 12px
    const group = canvasLink.closest('[data-slot="sidebar-group"]');
    expect(group?.className).toContain("px-3");
    expect(group?.className).toContain("group-data-[collapsible=icon]:px-2");
    expect(canvasLink.className).toContain("gap-3");
  });

  it("在灵感大厅页高亮灵感项", () => {
    mocks.pathname = "/inspirations";
    renderShell();

    expect(screen.getByRole("link", { name: "灵感" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "画布" }).getAttribute("aria-current")).toBeNull();
  });

  it("账号菜单由顶部浮层提供，位于滚动容器之外，侧栏内不重复渲染", () => {
    const { container } = renderShell();

    const menu = screen.getByTestId("account-menu");
    const scroller = container.querySelector("[data-slot='sidebar-inset'] .scrollbar-ui");

    expect(scroller).toBeTruthy();
    expect(scroller?.className).toContain("scrollbar-ui-stable");
    expect(scroller?.textContent).toContain("main content");
    const content = scroller?.querySelector("[data-slot='studio-content']");
    expect(content).toBeTruthy();
    expect(content?.className).toContain("max-w-[2064px]");
    expect(content?.textContent).toBe("main content");
    expect(scroller?.contains(menu)).toBe(false);
    expect(container.querySelector("header")).toBeNull();
    expect(container.querySelector("[data-slot='sidebar'] [data-testid='account-menu']")).toBeNull();
  });

  it("切换折叠状态时写入 localStorage", () => {
    const { container } = renderShell();
    fireEvent.click(container.querySelector("[data-sidebar='trigger']") as HTMLElement);

    expect(window.localStorage.getItem("noxrea-studio-sidebar-collapsed")).toBe("1");
  });

  it("游客点击画布不导航，改为打开登录弹窗并记录回跳目标", () => {
    mocks.pathname = "/inspirations";
    mocks.sessionStatus = "guest";
    renderShell();

    fireEvent.click(screen.getByRole("link", { name: "画布" }));
    expect(mocks.openLogin).toHaveBeenCalledWith({ next: "/project" });
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("从 localStorage 恢复折叠偏好", () => {
    window.localStorage.setItem("noxrea-studio-sidebar-collapsed", "1");
    const { container } = renderShell();

    expect(container.querySelector("[data-slot='sidebar']")?.getAttribute("data-state")).toBe("collapsed");
  });
});
