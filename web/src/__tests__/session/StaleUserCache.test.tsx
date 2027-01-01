// @vitest-environment jsdom
/**
 * 会话身份单一权威回归测试（specs/web/session-identity-authority.md）：
 * 残留展示缓存 cookie 只用于展示，不触发登录态预热；登录页 401 清理缓存且不提示不跳转；
 * /me 确认后 useSessionUser 才返回用户并触发一次预热。
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadUploadFormats: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("@/lib/upload-formats", () => ({ loadUploadFormats: mocks.loadUploadFormats }));
vi.mock("@/components/ui/AppUiProvider", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/lib/i18n/config", () => ({
  default: { t: (key: string) => key },
  setAppLanguage: vi.fn(),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "zh" } }) }));

const CACHED_USER = { id: "01900000-0000-7000-8000-000000000001", username: "cached", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" };
const CONFIRMED_USER = { id: "01900000-0000-7000-8000-000000000009", username: "confirmed", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" };

function writeUserCookie(user: typeof CACHED_USER): void {
  document.cookie = `leosa-user=${encodeURIComponent(JSON.stringify(user))}; path=/`;
}

function clearUserCookie(): void {
  document.cookie = "leosa-user=; path=/; max-age=0";
}

beforeEach(() => {
  vi.resetModules();
  mocks.loadUploadFormats.mockReset();
  mocks.replace.mockReset();
  clearUserCookie();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/inspirations");
});

afterEach(() => {
  cleanup();
  clearUserCookie();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  document.documentElement.classList.remove("light", "dark");
  vi.unstubAllGlobals();
});

describe("展示缓存与已确认会话分离", () => {
  it("残留展示缓存访问公开首页不预热；游客态 401 静默清理缓存且不提示不跳转", async () => {
    writeUserCookie(CACHED_USER);
    const { AppProviders } = await import("@/providers/AppProviders");
    const { api, SESSION_EXPIRED_FLAG, UnauthorizedError } = await import("@/lib/api/client");

    render(<AppProviders><span>Login</span></AppProviders>);
    await act(async () => { await Promise.resolve(); });
    expect(mocks.loadUploadFormats).not.toHaveBeenCalled();

    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
    await act(async () => {
      await expect(api("/api/files/upload-limits")).rejects.toBeInstanceOf(UnauthorizedError);
      await Promise.resolve();
    });

    expect(mocks.loadUploadFormats).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain("leosa-user");
    expect(sessionStorage.getItem(SESSION_EXPIRED_FLAG)).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("游客会话探测 /me 401 静默置为未登录，不提示、不导航、不请求 upload-limits", async () => {
    window.history.replaceState({}, "", "/inspirations");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));

    const { AppProviders } = await import("@/providers/AppProviders");
    const { initializeSession, useSessionStatus } = await import("@/entities/user");
    const { SESSION_EXPIRED_FLAG } = await import("@/lib/api/client");

    function Status() {
      return <span>{useSessionStatus()}</span>;
    }

    render(<AppProviders><Status /></AppProviders>);
    await act(async () => { await initializeSession(); });

    await waitFor(() => expect(screen.getByText("guest")).toBeTruthy());
    expect(sessionStorage.getItem(SESSION_EXPIRED_FLAG)).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.loadUploadFormats).not.toHaveBeenCalled();
  });

  it("已确认会话 401 写入一次性过期标记并导航到公开首页登录", async () => {
    window.history.replaceState({}, "", "/project");
    writeUserCookie(CACHED_USER);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ code: 200, data: CONFIRMED_USER }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )));

    const { AppProviders } = await import("@/providers/AppProviders");
    const { initializeSession } = await import("@/entities/user");
    const { api, SESSION_EXPIRED_FLAG, UnauthorizedError } = await import("@/lib/api/client");

    render(<AppProviders><span>Project</span></AppProviders>);
    await act(async () => { await initializeSession(); });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
    await act(async () => {
      await expect(api("/api/assets")).rejects.toBeInstanceOf(UnauthorizedError);
    });

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/inspirations?login=1"));
    expect(sessionStorage.getItem(SESSION_EXPIRED_FLAG)).toBe("1");
  });

  it("/me 确认前展示缓存不构成已确认会话，确认后仅预热一次", async () => {
    writeUserCookie(CACHED_USER);
    window.history.replaceState({}, "", "/project");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ code: 200, data: CONFIRMED_USER }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )));

    const { AppProviders } = await import("@/providers/AppProviders");
    const { initializeSession, useCurrentUser, useSessionUser } = await import("@/entities/user");

    function Identity() {
      const current = useCurrentUser();
      const session = useSessionUser();
      return <span>{`${current?.username ?? "Guest"}|${session?.username ?? "Guest"}`}</span>;
    }

    render(<AppProviders><Identity /></AppProviders>);
    expect(screen.getByText("cached|Guest")).toBeTruthy();
    expect(mocks.loadUploadFormats).not.toHaveBeenCalled();

    await act(async () => { await initializeSession(); });

    expect(screen.getByText("confirmed|confirmed")).toBeTruthy();
    expect(mocks.loadUploadFormats).toHaveBeenCalledTimes(1);
  });
});
