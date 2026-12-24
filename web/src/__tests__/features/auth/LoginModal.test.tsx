// @vitest-environment jsdom
/**
 * 登录 / 注册弹窗回归测试（specs/web/public-home-login-modal.md 规则 3「登录弹窗」）：
 * 表单校验（注册密码按共享 auth 契约限制 72 字节）、成功后由 app 层收尾、
 * 提交中忽略关闭请求、一次性「会话过期」提示。
 */
import "@/lib/i18n/config";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  feedback: { message: { error: vi.fn(), success: vi.fn(), info: vi.fn() } },
}));

vi.mock("@/entities/user", () => ({
  login: (...args: unknown[]) => mocks.login(...args),
  register: (...args: unknown[]) => mocks.register(...args),
}));

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => mocks.feedback,
}));

import { LoginModal } from "@/features/auth";
import { SESSION_EXPIRED_FLAG } from "@/lib/api/client";
import i18n from "@/lib/i18n/config";

function renderModal() {
  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  render(<LoginModal open onOpenChange={onOpenChange} onSuccess={onSuccess} />);
  return { onOpenChange, onSuccess };
}

function switchToSignup() {
  fireEvent.click(screen.getByRole("button", { name: i18n.t("auth.login.registerNow") }));
}

function fillAndSubmitSignup(username: string, password: string) {
  fireEvent.change(document.getElementById("login-username")!, { target: { value: username } });
  fireEvent.change(document.getElementById("login-password")!, { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("auth.login.signUp") }));
}

function fillAndSubmitSignin(username: string, password: string) {
  fireEvent.change(document.getElementById("login-username")!, { target: { value: username } });
  fireEvent.change(document.getElementById("login-password")!, { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("auth.login.signIn") }));
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("LoginModal 弹窗与表单", () => {
  it("桌面弹窗以遮罩居中承载左右布局并带可访问标题", () => {
    renderModal();

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("lg:flex-row");
    expect(dialog.className).toContain("max-w-none");
    expect(screen.getByRole("heading", { name: i18n.t("auth.login.title") })).toBeInTheDocument();
    expect(screen.getByText(i18n.t("auth.login.subtitle", { name: "Leosa" }))).toBeInTheDocument();
    expect(document.getElementById("login-username")).toBeInTheDocument();
    expect(document.getElementById("login-password")).toBeInTheDocument();
    // 右栏表单块在弹窗内垂直居中（不贴顶）
    expect(dialog.querySelector(".m-auto.max-w-\\[420px\\]")).not.toBeNull();
  });

  it("多字节密码超过 72 字节时阻止注册提交并显示错误", async () => {
    renderModal();
    switchToSignup();
    // 25 个中文 = 75 字节（字符数 25 满足最小长度）
    fillAndSubmitSignup("tester", "中".repeat(25));

    await waitFor(() =>
      expect(screen.getByText(i18n.t("error.auth.password_too_long"))).toBeInTheDocument(),
    );
    expect(mocks.register).not.toHaveBeenCalled();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("恰好 72 字节的多字节密码正常提交注册，成功后提示并交给 app 层收尾", async () => {
    mocks.register.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001", username: "tester" } });
    const { onSuccess } = renderModal();
    switchToSignup();
    const password = "中".repeat(24); // 72 字节
    fillAndSubmitSignup("tester", password);

    await waitFor(() => expect(mocks.register).toHaveBeenCalledWith("tester", password));
    expect(mocks.feedback.message.success).toHaveBeenCalledWith(i18n.t("auth.login.accountCreated"));
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.feedback.message.error).not.toHaveBeenCalled();
  });

  it("登录失败显示错误且不触发成功收尾", async () => {
    mocks.login.mockRejectedValue(new Error("用户名或密码错误"));
    const { onSuccess } = renderModal();
    fillAndSubmitSignin("tester", "wrong-pass");

    await waitFor(() => expect(mocks.feedback.message.error).toHaveBeenCalledWith("用户名或密码错误"));
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("提交中忽略关闭请求，请求结束后恢复关闭能力", async () => {
    let resolveLogin!: (value: unknown) => void;
    mocks.login.mockReturnValue(new Promise((resolve) => { resolveLogin = resolve; }));
    const { onOpenChange, onSuccess } = renderModal();

    fillAndSubmitSignin("tester", "password");
    await waitFor(() => expect(mocks.login).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: i18n.t("common.close") }));
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => { resolveLogin({ user: { id: "1", username: "tester" } }); });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it("打开时消费一次性会话过期标记并提示一次", async () => {
    sessionStorage.setItem(SESSION_EXPIRED_FLAG, "1");
    renderModal();

    await waitFor(() =>
      expect(mocks.feedback.message.error).toHaveBeenCalledWith(i18n.t("error.session_expired")),
    );
    expect(sessionStorage.getItem(SESSION_EXPIRED_FLAG)).toBeNull();
    expect(mocks.feedback.message.error).toHaveBeenCalledTimes(1);
  });

  it("非提交中可通过关闭按钮请求关闭", () => {
    const { onOpenChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("common.close") }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
