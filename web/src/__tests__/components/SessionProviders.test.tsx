// @vitest-environment jsdom
import { QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, StrictMode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ api: vi.fn(), login: vi.fn(), updateMe: vi.fn(), loadUploadFormats: vi.fn() }));

vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: mocks.api };
});
vi.mock("@/components/ui/AppUiProvider", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/i18n/config", () => ({ default: { t: (key: string) => key }, setAppLanguage: vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "zh" } }) }));
vi.mock("@/lib/upload-formats", () => ({ loadUploadFormats: mocks.loadUploadFormats }));

import { login, logout, savePreference } from "@/entities/user";
import { AppProviders } from "@/providers/AppProviders";

const userA = { id: "01900000-0000-7000-8000-000000000001", username: "a", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" };
const userB = { ...userA, id: "01900000-0000-7000-8000-000000000002", username: "b" };

beforeEach(async () => {
  mocks.api.mockReset();
  mocks.loadUploadFormats.mockReset();
  mocks.api.mockImplementation((path: string, options?: { method?: string }) => {
    if (path === "/api/auth/login") return mocks.login();
    if (path === "/api/auth/me" && options?.method === "PUT") return mocks.updateMe();
    return Promise.resolve(null);
  });
  mocks.login.mockResolvedValue({ user: userA });
  mocks.updateMe.mockResolvedValue(null);
  await logout();
});

afterEach(async () => {
  cleanup();
  await logout();
  document.documentElement.classList.remove("light", "dark");
  vi.unstubAllGlobals();
});

describe("page session boundary", () => {
  it("finishes queries during StrictMode's mount cleanup and remount", async () => {
    function Page() {
      const query = useQuery({ queryKey: ["strict"], queryFn: async () => "Ready" });
      return <span>{query.data ?? "Loading"}</span>;
    }
    render(<StrictMode><AppProviders><Page /></AppProviders></StrictMode>);
    await waitFor(() => expect(screen.getByText("Ready")).toBeTruthy());
  });

  it("only warms upload formats after the session is confirmed", async () => {
    render(<AppProviders><span>Content</span></AppProviders>);
    await act(async () => { await Promise.resolve(); });
    expect(mocks.loadUploadFormats).not.toHaveBeenCalled();

    await act(async () => { await login("a", "password"); });
    expect(mocks.loadUploadFormats).toHaveBeenCalledTimes(1);

    await act(async () => { await savePreference("language", "en"); });
    expect(mocks.loadUploadFormats).toHaveBeenCalledTimes(1);
  });

  it("syncs the persisted user theme to the document root", async () => {
    mocks.login.mockResolvedValue({ user: { ...userA, theme: "light" } });
    await login("a", "password");

    render(
      <AppProviders><span>Content</span></AppProviders>,
    );

    await waitFor(() => {
      expect(document.documentElement).toHaveClass("light");
      expect(document.documentElement).not.toHaveClass("dark");
    });
  });

  it("follows prefers-color-scheme for guests and lets the account theme win after login", async () => {
    let dark = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" ? dark : false,
      media: query,
      addEventListener: (_event: string, listener: () => void) => { listeners.add(listener); },
      removeEventListener: (_event: string, listener: () => void) => { listeners.delete(listener); },
    })));

    render(<AppProviders><span>Guest</span></AppProviders>);
    await waitFor(() => {
      expect(document.documentElement).toHaveClass("dark");
      expect(document.documentElement).not.toHaveClass("light");
    });

    // 系统切换为浅色：游客实时跟随
    dark = false;
    await act(async () => { listeners.forEach((listener) => listener()); });
    await waitFor(() => {
      expect(document.documentElement).toHaveClass("light");
      expect(document.documentElement).not.toHaveClass("dark");
    });

    // 登录后以账号主题偏好（userA 为 dark）为准
    await act(async () => { await login("a", "password"); });
    await waitFor(() => {
      expect(document.documentElement).toHaveClass("dark");
      expect(document.documentElement).not.toHaveClass("light");
    });

    // 登出后恢复跟随系统（浅色）
    await act(async () => { await logout(); });
    await waitFor(() => {
      expect(document.documentElement).toHaveClass("light");
      expect(document.documentElement).not.toHaveClass("dark");
    });
  });

  it("preserves local state for profile changes and recreates it and query cache for another account", async () => {
    await login("a", "password");
    const clients: QueryClient[] = [];
    function Page() {
      const client = useQueryClient();
      const [count, setCount] = useState(0);
      useEffect(() => { clients.push(client); }, [client]);
      return <button onClick={() => {
        client.setQueryData(["private"], "A-secret");
        setCount((value) => value + 1);
      }}>{count}</button>;
    }
    render(<AppProviders><Page /></AppProviders>);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("1");
    await act(async () => { await savePreference("language", "en"); });
    expect(screen.getByRole("button").textContent).toBe("1");
    expect(clients).toHaveLength(1);
    mocks.login.mockResolvedValue({ user: userB });
    await act(async () => { await login("b", "password"); });
    expect(screen.getByRole("button").textContent).toBe("0");
    expect(clients).toHaveLength(2);
    expect(clients[0].getQueryData(["private"])).toBeUndefined();
    expect(clients[1].getQueryData(["private"])).toBeUndefined();
  });
});
