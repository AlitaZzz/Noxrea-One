// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: mocks.api };
});
vi.mock("@/lib/i18n/config", () => ({ default: { t: (key: string) => key }, setAppLanguage: vi.fn() }));

import { CachedUserProvider, initializeSession, useCurrentUser, useSessionUser } from "@/entities/user";

afterEach(cleanup);

describe("SSR 用户缓存边界", () => {
  it("SSR 展示缓存不构成已确认会话", () => {
    const cachedUser = { id: "01900000-0000-7000-8000-000000000001", username: "a", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" };
    function Identity() {
      const current = useCurrentUser();
      const session = useSessionUser();
      return <span>{`${current?.username ?? "Guest"}|${session?.username ?? "Guest"}`}</span>;
    }
    render(<CachedUserProvider user={cachedUser}><Identity /></CachedUserProvider>);
    expect(screen.getByText("a|Guest")).toBeTruthy();
  });

  it("会话确认未登录后不再回退到 SSR 缓存", async () => {
    const cachedUser = { id: "01900000-0000-7000-8000-000000000001", username: "a", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" };
    mocks.api.mockResolvedValue(null);
    function UserLabel() {
      const user = useCurrentUser();
      return <span>{user?.username ?? "Guest"}</span>;
    }
    render(<CachedUserProvider user={cachedUser}><UserLabel /></CachedUserProvider>);
    expect(screen.getByText("a")).toBeTruthy();
    await act(async () => { await initializeSession(); });
    expect(screen.getByText("Guest")).toBeTruthy();
  });
});
