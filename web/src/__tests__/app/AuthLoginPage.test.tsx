// @vitest-environment jsdom
/**
 * 登录 / 注册页表单校验回归测试：
 * 注册密码按共享 auth 契约（NFC 后 UTF-8 字节数）限制最大 72 字节，
 * 不能只按字符长度判断（多字节字符会绕过 bcrypt 的 72 字节截断语义）。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  replace: vi.fn(),
  feedback: { message: { error: vi.fn(), success: vi.fn(), info: vi.fn() } },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));

vi.mock("@/entities/user", () => ({
  login: (...args: unknown[]) => mocks.login(...args),
  register: (...args: unknown[]) => mocks.register(...args),
}));

vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => mocks.feedback,
}));

import LoginPage from "@/app/(auth)/login/page";
import i18n from "@/lib/i18n/config";

function switchToSignup() {
  fireEvent.click(screen.getByRole("button", { name: i18n.t("auth.login.registerNow") }));
}

function fillAndSubmit(username: string, password: string) {
  fireEvent.change(document.getElementById("login-username")!, { target: { value: username } });
  fireEvent.change(document.getElementById("login-password")!, { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("auth.login.signUp") }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("LoginPage 注册密码字节上限", () => {
  it("多字节密码超过 72 字节时阻止提交并显示错误", async () => {
    render(<LoginPage />);
    switchToSignup();
    // 25 个中文 = 75 字节（字符数 25 满足最小长度）
    fillAndSubmit("tester", "中".repeat(25));

    await waitFor(() =>
      expect(screen.getByText(i18n.t("error.auth.password_too_long"))).toBeInTheDocument(),
    );
    expect(mocks.register).not.toHaveBeenCalled();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("恰好 72 字节的多字节密码正常提交注册", async () => {
    mocks.register.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001", username: "tester" } });
    render(<LoginPage />);
    switchToSignup();
    const password = "中".repeat(24); // 72 字节
    fillAndSubmit("tester", password);

    await waitFor(() => expect(mocks.register).toHaveBeenCalledWith("tester", password));
    expect(mocks.replace).toHaveBeenCalledWith("/project");
  });
});
