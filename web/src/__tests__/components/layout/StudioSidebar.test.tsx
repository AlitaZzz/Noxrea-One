// @vitest-environment jsdom
import "@/lib/i18n/config";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import StudioSidebar from "@/components/layout/StudioSidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

const mocks = vi.hoisted(() => ({
  pathname: "/project",
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/entities/user", () => ({
  useCurrentUser: () => ({ username: "tester", avatarKey: null }),
  logout: vi.fn(),
  savePreference: vi.fn(),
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
  });

  it("在灵感大厅页高亮灵感项", () => {
    mocks.pathname = "/inspirations";
    renderShell();

    expect(screen.getByRole("link", { name: "灵感" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "画布" }).getAttribute("aria-current")).toBeNull();
  });

  it("提供账号菜单注入位，但不放在侧栏导航中", () => {
    const { container } = renderShell();

    expect(screen.getByTestId("account-menu")).toBeTruthy();
    expect(container.querySelector("[data-slot='sidebar'] [data-testid='account-menu']")).toBeNull();
  });

  it("切换折叠状态时写入 localStorage", () => {
    const { container } = renderShell();
    fireEvent.click(container.querySelector("[data-sidebar='trigger']") as HTMLElement);

    expect(window.localStorage.getItem("noxrea-studio-sidebar-collapsed")).toBe("1");
  });

  it("从 localStorage 恢复折叠偏好", () => {
    window.localStorage.setItem("noxrea-studio-sidebar-collapsed", "1");
    const { container } = renderShell();

    expect(container.querySelector("[data-slot='sidebar']")?.getAttribute("data-state")).toBe("collapsed");
  });
});
