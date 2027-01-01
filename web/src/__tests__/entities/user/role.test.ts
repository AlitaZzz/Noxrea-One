// @vitest-environment jsdom
/**
 * 会话角色（admin-console D1）：role 只存 store 内存态，不进 UserInfo 与持久 cookie；
 * /me、登录、注册、资料更新响应写入；失效 / 登出 / 401 后清空；
 * useUserRole 仅在已确认会话时返回角色。
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  updateMe: vi.fn(),
  setAppLanguage: vi.fn(),
}));

vi.mock("@/entities/user/api", () => ({
  authApi: {
    me: (...args: unknown[]) => mocks.me(...args),
    login: (...args: unknown[]) => mocks.login(...args),
    register: (...args: unknown[]) => mocks.register(...args),
    logout: (...args: unknown[]) => mocks.logout(...args),
    updateMe: (...args: unknown[]) => mocks.updateMe(...args),
  },
}));

vi.mock("@/lib/global-notification", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/global-notification")>();
  return {
    ...actual,
    showGlobalNotification: () => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }),
  };
});

vi.mock("@/lib/i18n/config", () => ({
  default: { t: (key: string) => key, exists: () => false },
  setAppLanguage: (...args: unknown[]) => mocks.setAppLanguage(...args),
}));

import { useUserRole } from "@/entities/user/selectors";
import { useUserStore } from "@/entities/user/store";
import { UnauthorizedError } from "@/lib/api/client";

import { PUBLIC_USER } from "./fixtures";

const USER = { id: "01900000-0000-7000-8000-000000000001", username: "alice", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" };
const STORAGE = { usedBytes: 10, quotaBytes: null };

/** 去掉服务端角色字段，模拟未扩展 role 的响应 */
function withoutRole(payload: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...payload };
  delete copy.role;
  return copy;
}

function resetStore(overrides: Partial<ReturnType<typeof useUserStore.getState>> = {}) {
  useUserStore.setState({
    user: null,
    sessionStatus: "unknown",
    storage: null,
    role: null,
    loading: false,
    initialized: false,
    ...overrides,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  document.cookie = "leosa-user=; path=/; max-age=0";
  mocks.logout.mockResolvedValue(undefined);
  resetStore();
});

describe("会话角色内存态", () => {
  it("initialize 写入 /me 返回的 role 与 storage", async () => {
    mocks.me.mockResolvedValue({ ...PUBLIC_USER, role: "admin", storage: STORAGE });

    await useUserStore.getState().initialize();

    expect(useUserStore.getState().role).toBe("admin");
    expect(useUserStore.getState().storage).toEqual(STORAGE);
    expect(useUserStore.getState().sessionStatus).toBe("authenticated");
  });

  it("initialize：/me 未返回 role 时为空；401 清空已有角色", async () => {
    mocks.me.mockResolvedValue({ ...withoutRole(PUBLIC_USER), storage: STORAGE });
    await useUserStore.getState().initialize();
    expect(useUserStore.getState().role).toBeNull();

    resetStore({ user: USER, role: "admin", sessionStatus: "authenticated", initialized: false });
    mocks.me.mockRejectedValue(new UnauthorizedError());
    await useUserStore.getState().initialize();
    expect(useUserStore.getState().role).toBeNull();
    expect(useUserStore.getState().sessionStatus).toBe("guest");
  });

  it("login 写入角色到内存态，但角色不进入 user 对象与持久 cookie", async () => {
    mocks.login.mockResolvedValue({ user: PUBLIC_USER });

    await useUserStore.getState().login("alice", "pw");

    expect(useUserStore.getState().role).toBe("admin");
    expect(Object.keys(useUserStore.getState().user!).sort()).toEqual([
      "agentAvatarKey",
      "avatarKey",
      "id",
      "language",
      "theme",
      "username",
    ]);
    expect(document.cookie).not.toContain("role");
  });

  it("register 写入响应角色", async () => {
    mocks.register.mockResolvedValue({ user: { ...PUBLIC_USER, role: "user" } });

    await useUserStore.getState().register("alice", "pw");

    expect(useUserStore.getState().role).toBe("user");
    expect(useUserStore.getState().sessionStatus).toBe("authenticated");
  });

  it("refreshStorage 同步角色与存储摘要；刷新失败保留现值", async () => {
    mocks.me.mockResolvedValue({ ...PUBLIC_USER, role: "admin", storage: STORAGE });

    await useUserStore.getState().refreshStorage();
    expect(useUserStore.getState().role).toBe("admin");
    expect(useUserStore.getState().storage).toEqual(STORAGE);

    mocks.me.mockRejectedValueOnce(new Error("network down"));
    await useUserStore.getState().refreshStorage();
    expect(useUserStore.getState().role).toBe("admin");
    expect(useUserStore.getState().storage).toEqual(STORAGE);
  });

  it("savePreference：资料更新响应顺带校正角色与存储摘要", async () => {
    resetStore({ user: USER, role: "user", sessionStatus: "authenticated", initialized: true });
    mocks.updateMe.mockResolvedValue({ ...PUBLIC_USER, role: "admin", storage: STORAGE });

    await useUserStore.getState().savePreference("theme", "light");

    expect(useUserStore.getState().role).toBe("admin");
    expect(useUserStore.getState().storage).toEqual(STORAGE);
    expect(useUserStore.getState().user?.theme).toBe("light");
  });

  it("updateProfile：响应 role 写入；响应缺 role 时保留现值", async () => {
    resetStore({ user: USER, role: "admin", sessionStatus: "authenticated", initialized: true });

    mocks.updateMe.mockResolvedValue({ ...PUBLIC_USER, role: "user", storage: STORAGE });
    await useUserStore.getState().updateProfile({ avatarKey: PUBLIC_USER.avatarKey });
    expect(useUserStore.getState().role).toBe("user");

    mocks.updateMe.mockResolvedValue({ ...withoutRole(PUBLIC_USER), storage: STORAGE });
    await useUserStore.getState().updateProfile({ avatarKey: PUBLIC_USER.avatarKey });
    expect(useUserStore.getState().role).toBe("user");
  });

  it("invalidateSession 与 logout 清空角色", async () => {
    mocks.login.mockResolvedValue({ user: PUBLIC_USER });
    await useUserStore.getState().login("alice", "pw");
    expect(useUserStore.getState().role).toBe("admin");

    useUserStore.getState().invalidateSession();
    expect(useUserStore.getState().role).toBeNull();

    resetStore();
    mocks.login.mockResolvedValue({ user: { ...PUBLIC_USER, role: "admin" } });
    await useUserStore.getState().login("alice", "pw");
    expect(useUserStore.getState().role).toBe("admin");

    await useUserStore.getState().logout();
    expect(useUserStore.getState().role).toBeNull();
    expect(useUserStore.getState().user).toBeNull();
    expect(useUserStore.getState().sessionStatus).toBe("guest");
  });
});

describe("useUserRole 选择器", () => {
  it("仅已确认会话返回角色；未确认或访客返回 null", () => {
    const { result } = renderHook(() => useUserRole());
    expect(result.current).toBeNull();

    act(() => {
      useUserStore.setState({ user: PUBLIC_USER, sessionStatus: "unknown", role: "admin" });
    });
    expect(result.current).toBeNull();

    act(() => {
      useUserStore.setState({ sessionStatus: "authenticated" });
    });
    expect(result.current).toBe("admin");

    act(() => {
      useUserStore.setState({ sessionStatus: "guest" });
    });
    expect(result.current).toBeNull();
  });
});
