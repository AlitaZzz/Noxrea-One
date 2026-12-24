// @vitest-environment jsdom
/**
 * 登录弹窗宿主与公开首页登录入口桥接（specs/web/public-home-login-modal.md
 * 规则 1「首页与访问分流」、规则 3「登录弹窗」）：
 * - next 仅接受受保护路由白名单；
 * - 登录成功有 next 跳 next，否则留在当前页（不默认跳 /project）；
 * - `?login=1` 打开弹窗并清理地址栏，同查询不重复触发；无参数直接访问不自动弹窗。
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/features/auth", () => ({
  LoginModal: ({ open, onOpenChange, onSuccess }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSuccess: () => void;
  }) => (open ? (
    <div role="dialog" aria-label="login-modal">
      <button type="button" onClick={() => onOpenChange(false)}>close-modal</button>
      <button type="button" onClick={onSuccess}>succeed-login</button>
    </div>
  ) : null),
}));

import LoginEntryBridge from "@/components/layout/LoginEntryBridge";
import { LoginDialogProvider, normalizeLoginNext, useLoginDialog } from "@/providers/LoginDialogProvider";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.searchParams = new URLSearchParams();
  vi.unstubAllGlobals();
});

describe("normalizeLoginNext 白名单", () => {
  it("仅接受受保护站内路径并可保留查询串", () => {
    expect(normalizeLoginNext("/project")).toBe("/project");
    expect(normalizeLoginNext("/canvas/abc?tab=1")).toBe("/canvas/abc?tab=1");
    expect(normalizeLoginNext("/admin")).toBe("/admin");
    expect(normalizeLoginNext("/admin/users?page=2")).toBe("/admin/users?page=2");
  });

  it.each([
    ["外链", "https://evil.example/project"],
    ["协议相对", "//evil.example/project"],
    ["反斜杠", "/\\evil.example"],
    ["脚本协议", "javascript:alert(1)"],
    ["非白名单路径", "/inspirations"],
    ["根路径", "/"],
    ["空值", ""],
  ])("%s 被忽略", (_label, raw) => {
    expect(normalizeLoginNext(raw)).toBeNull();
  });
});

function OpenButton({ next }: { next?: string }) {
  const { openLogin } = useLoginDialog();
  return <button type="button" onClick={() => openLogin({ next })}>open-login</button>;
}

function renderHost(children: ReactNode = null) {
  return render(<LoginDialogProvider>{children}</LoginDialogProvider>);
}

describe("LoginDialogProvider", () => {
  it("登录成功且 next 合法时跳转 next", () => {
    renderHost(<OpenButton next="/canvas/abc" />);
    fireEvent.click(screen.getByRole("button", { name: "open-login" }));
    expect(screen.getByRole("dialog", { name: "login-modal" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "succeed-login" }));
    expect(mocks.replace).toHaveBeenCalledWith("/canvas/abc");
    expect(screen.queryByRole("dialog", { name: "login-modal" })).toBeNull();
  });

  it("无 next 或 next 非法时登录成功留在当前页", () => {
    renderHost(<OpenButton next="https://evil.example" />);
    fireEvent.click(screen.getByRole("button", { name: "open-login" }));
    fireEvent.click(screen.getByRole("button", { name: "succeed-login" }));
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("关闭弹窗后不再渲染弹窗", () => {
    renderHost(<OpenButton />);
    fireEvent.click(screen.getByRole("button", { name: "open-login" }));
    fireEvent.click(screen.getByRole("button", { name: "close-modal" }));
    expect(screen.queryByRole("dialog", { name: "login-modal" })).toBeNull();
  });
});

describe("LoginEntryBridge", () => {
  it("login=1 时打开弹窗并清理地址栏；同一查询不重复打开", () => {
    mocks.searchParams = new URLSearchParams("login=1&next=%2Fproject");
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
    const { rerender } = render(
      <LoginDialogProvider>
        <LoginEntryBridge />
      </LoginDialogProvider>,
    );

    expect(screen.getByRole("dialog", { name: "login-modal" })).toBeInTheDocument();
    expect(replaceState).toHaveBeenCalledWith(window.history.state, "", "/inspirations");

    // 关闭后同一查询再次渲染（水合/过渡期间）不再重复打开
    fireEvent.click(screen.getByRole("button", { name: "close-modal" }));
    expect(screen.queryByRole("dialog", { name: "login-modal" })).toBeNull();
    act(() => {
      rerender(
        <LoginDialogProvider>
          <LoginEntryBridge />
        </LoginDialogProvider>,
      );
    });
    expect(screen.queryByRole("dialog", { name: "login-modal" })).toBeNull();
    replaceState.mockRestore();
  });

  it("直接访问无 login 参数时不自动弹窗", () => {
    mocks.searchParams = new URLSearchParams();
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
    render(
      <LoginDialogProvider>
        <LoginEntryBridge />
      </LoginDialogProvider>,
    );
    expect(screen.queryByRole("dialog", { name: "login-modal" })).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });

  it("从 login=1 进入且 next 合法时登录成功后按 next 跳转", () => {
    mocks.searchParams = new URLSearchParams("login=1&next=%2Fproject");
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
    render(
      <LoginDialogProvider>
        <LoginEntryBridge />
      </LoginDialogProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "succeed-login" }));
    expect(mocks.replace).toHaveBeenCalledWith("/project");
    replaceState.mockRestore();
  });
});
