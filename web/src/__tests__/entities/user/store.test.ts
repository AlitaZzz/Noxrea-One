/**
 * auth store 并发去重回归测试（initialize / refreshStorage）。
 *
 * 背景：(app)/layout 的会话恢复 effect 在 React StrictMode 下双挂载，
 * 同步标志位守卫拦不住在途窗口，/me 会真的发两次——
 * 在途 promise 去重后，并发调用必须共享同一次拉取。
 * refreshStorage 同理：设置弹窗打开 effect 受 StrictMode 双触发，快速关-开亦会并发。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("@/entities/user/api", () => ({
  authApi: {
    me: (...args: unknown[]) => mocks.me(...args),
    login: (...args: unknown[]) => mocks.login(...args),
    register: (...args: unknown[]) => mocks.register(...args),
    logout: (...args: unknown[]) => mocks.logout(...args),
    updateMe: vi.fn(async () => undefined),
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
  default: { t: (k: string) => k, exists: () => false },
  setAppLanguage: vi.fn(),
}));

import { useUserStore } from "@/entities/user/store";
import { UnauthorizedError } from "@/lib/api/client";
import { setAppLanguage } from "@/lib/i18n/config";

import { PUBLIC_USER } from "./fixtures";

const USER = { id: "01900000-0000-7000-8000-000000000001", username: "u", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" };

describe("auth store initialize 并发去重", () => {
  beforeEach(() => {
    mocks.me.mockReset();
    useUserStore.setState({ user: null, sessionStatus: "unknown", storage: null, loading: false, initialized: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("并发 initialize 共享同一次 /me（StrictMode 双挂载不双发请求）", async () => {
    let resolveMe!: (v: unknown) => void;
    mocks.me.mockImplementation(
      () => new Promise((resolve) => { resolveMe = resolve; }),
    );

    const a = useUserStore.getState().initialize();
    const b = useUserStore.getState().initialize();
    expect(mocks.me).toHaveBeenCalledTimes(1);

    resolveMe(USER);
    await Promise.all([a, b]);

    expect(mocks.me).toHaveBeenCalledTimes(1);
    expect(useUserStore.getState().initialized).toBe(true);
    expect(useUserStore.getState().sessionStatus).toBe("authenticated");
    expect(useUserStore.getState().user).toMatchObject({ username: "u" });
  });

  it("/me 返回的服务端多余字段不进入 state.user", async () => {
    mocks.me.mockResolvedValue(PUBLIC_USER);

    await useUserStore.getState().initialize();

    expect(Object.keys(useUserStore.getState().user!).sort()).toEqual(
      ["agentAvatarKey", "avatarKey", "id", "language", "theme", "username"],
    );
  });

  it("/me 返回空响应（null）时清掉缓存用户并置为 guest，不抛 TypeError", async () => {
    useUserStore.setState({ user: USER, storage: { usedBytes: 1, quotaBytes: 2 } });
    mocks.me.mockResolvedValue(null);

    await useUserStore.getState().initialize();

    expect(useUserStore.getState().user).toBeNull();
    expect(useUserStore.getState().storage).toBeNull();
    expect(useUserStore.getState().sessionStatus).toBe("guest");
    expect(useUserStore.getState().initialized).toBe(true);
    expect(useUserStore.getState().loading).toBe(false);
  });

  it("访客判定（/me 401）期间并发调用也只发一次，并置为 guest", async () => {
    mocks.me.mockRejectedValue(new UnauthorizedError());

    await Promise.all([
      useUserStore.getState().initialize(),
      useUserStore.getState().initialize(),
    ]);

    expect(mocks.me).toHaveBeenCalledTimes(1);
    expect(useUserStore.getState().initialized).toBe(true);
    expect(useUserStore.getState().sessionStatus).toBe("guest");
    expect(useUserStore.getState().loading).toBe(false);
  });

  it("/me 401 清空缓存用户与存储摘要并清除展示缓存 cookie", async () => {
    const doc = { cookie: "" };
    vi.stubGlobal("document", doc);
    useUserStore.setState({
      user: USER,
      storage: { usedBytes: 1, quotaBytes: 2 },
      sessionStatus: "unknown",
      initialized: false,
    });
    mocks.me.mockRejectedValue(new UnauthorizedError());

    await useUserStore.getState().initialize();

    expect(useUserStore.getState()).toMatchObject({
      user: null,
      storage: null,
      sessionStatus: "guest",
      initialized: true,
      loading: false,
    });
    expect(doc.cookie).toContain("leosa-user=; path=/; max-age=0");
  });

  it("/me 网络故障时保留展示缓存身份，会话保持未确认", async () => {
    useUserStore.setState({ user: USER, sessionStatus: "unknown", initialized: false });
    mocks.me.mockRejectedValue(new Error("network down"));

    await useUserStore.getState().initialize();

    expect(useUserStore.getState()).toMatchObject({
      user: USER,
      sessionStatus: "unknown",
      initialized: true,
      loading: false,
    });
  });

  it("已初始化后再次 initialize 不再发请求", async () => {
    mocks.me.mockResolvedValue(USER);

    await useUserStore.getState().initialize();
    await useUserStore.getState().initialize();

    expect(mocks.me).toHaveBeenCalledTimes(1);
  });
});

describe("auth store refreshStorage 并发去重", () => {
  beforeEach(() => {
    mocks.me.mockReset();
    useUserStore.setState({ storage: null });
  });

  it("并发 refreshStorage 共享同一次 /me（弹窗快速关-开 / StrictMode 双触发不双发请求）", async () => {
    let resolveMe!: (v: unknown) => void;
    mocks.me.mockImplementation(
      () => new Promise((resolve) => { resolveMe = resolve; }),
    );

    const a = useUserStore.getState().refreshStorage();
    const b = useUserStore.getState().refreshStorage();
    expect(mocks.me).toHaveBeenCalledTimes(1);

    resolveMe({ ...USER, storage: { usedBytes: 1234, quotaBytes: 2048 } });
    await Promise.all([a, b]);

    expect(mocks.me).toHaveBeenCalledTimes(1);
    expect(useUserStore.getState().storage).toEqual({ usedBytes: 1234, quotaBytes: 2048 });
  });

  it("刷新失败保留现值（展示型数据，不打断弹窗打开）", async () => {
    useUserStore.setState({ storage: { usedBytes: 7, quotaBytes: null } });
    mocks.me.mockRejectedValueOnce(new Error("network down"));

    await useUserStore.getState().refreshStorage();

    expect(useUserStore.getState().storage).toEqual({ usedBytes: 7, quotaBytes: null });
  });
});

describe("cacheUser cookie 写端收口", () => {
  beforeEach(() => {
    mocks.login.mockReset();
    mocks.register.mockReset();
    mocks.logout.mockReset();
    mocks.logout.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useUserStore.setState({ user: null, sessionStatus: "unknown", storage: null, loading: false, initialized: false });
  });

  it("登录后 state.user 与 cookie 载荷都只含契约字段（email/role/displayName 不入 store 不落盘）", async () => {
    const doc = { cookie: "" };
    vi.stubGlobal("document", doc);
    mocks.login.mockResolvedValue({ user: PUBLIC_USER });

    await useUserStore.getState().login("alice", "pw");

    expect(useUserStore.getState().sessionStatus).toBe("authenticated");
    expect(Object.keys(useUserStore.getState().user!).sort()).toEqual(
      ["agentAvatarKey", "avatarKey", "id", "language", "theme", "username"],
    );
    const cookie = decodeURIComponent(doc.cookie);
    expect(cookie).toContain('"username":"alice"');
    expect(cookie).not.toContain("alice@example.com");
    expect(cookie).not.toContain('"role"');
    expect(cookie).not.toContain("displayName");
  });

  it("注册后 state.user 同样只含契约字段", async () => {
    vi.stubGlobal("document", { cookie: "" });
    mocks.register.mockResolvedValue({ user: PUBLIC_USER });

    await useUserStore.getState().register("alice", "pw");

    expect(useUserStore.getState().sessionStatus).toBe("authenticated");
    expect(Object.keys(useUserStore.getState().user!).sort()).toEqual(
      ["agentAvatarKey", "avatarKey", "id", "language", "theme", "username"],
    );
  });

  it("登出经 cacheUser(null) 清除 cookie（max-age=0）并置为 guest", async () => {
    const doc = { cookie: "" };
    vi.stubGlobal("document", doc);
    mocks.login.mockResolvedValue({ user: PUBLIC_USER });
    await useUserStore.getState().login("alice", "pw");
    expect(doc.cookie).toContain("max-age=31536000");

    await useUserStore.getState().logout();

    expect(doc.cookie).toContain("max-age=0");
    expect(useUserStore.getState()).toMatchObject({
      user: null,
      storage: null,
      sessionStatus: "guest",
      initialized: true,
      loading: false,
    });
  });

  it("invalidateSession 本地清态并清除 cookie，不请求服务端登出", async () => {
    const doc = { cookie: "" };
    vi.stubGlobal("document", doc);
    mocks.login.mockResolvedValue({ user: PUBLIC_USER });
    await useUserStore.getState().login("alice", "pw");
    useUserStore.setState({ storage: { usedBytes: 1, quotaBytes: 2 } });
    mocks.logout.mockClear();

    useUserStore.getState().invalidateSession();

    expect(useUserStore.getState()).toMatchObject({
      user: null,
      storage: null,
      sessionStatus: "guest",
      initialized: true,
      loading: false,
    });
    expect(doc.cookie).toContain("leosa-user=; path=/; max-age=0");
    expect(mocks.logout).not.toHaveBeenCalled();
  });
});

describe("账号语言同步", () => {
  beforeEach(() => {
    useUserStore.setState({ user: null, sessionStatus: "unknown" });
    vi.mocked(setAppLanguage).mockClear();
  });

  it("会话确认后按账号语言同步到 i18n", () => {
    useUserStore.setState({ user: { ...USER, language: "en" }, sessionStatus: "authenticated" });
    expect(setAppLanguage).toHaveBeenCalledWith("en");
  });

  it("账号语言变化时重新同步，未支持取值回落中文", () => {
    useUserStore.setState({ user: { ...USER, language: "zh" }, sessionStatus: "authenticated" });
    useUserStore.setState({ user: { ...USER, language: "en" } });
    useUserStore.setState({ user: { ...USER, language: "fr" } });
    expect(vi.mocked(setAppLanguage).mock.calls.map((call) => call[0])).toEqual(["zh", "en", "zh"]);
  });

  it("未确认会话时不按展示缓存语言切换界面", () => {
    useUserStore.setState({ user: { ...USER, language: "en" }, sessionStatus: "unknown" });
    expect(setAppLanguage).not.toHaveBeenCalled();
  });

  it("保存语言偏好只经订阅同步一次 i18n", async () => {
    useUserStore.setState({ user: { ...USER, language: "zh" }, sessionStatus: "authenticated" });
    vi.mocked(setAppLanguage).mockClear();

    await useUserStore.getState().savePreference("language", "en");

    expect(vi.mocked(setAppLanguage).mock.calls).toEqual([["en"]]);
  });
});
