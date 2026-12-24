/**
 * 当前用户状态仓库（entity 内部实现，不对外导出）。
 * 保存用户信息、存储摘要与登录态，提供会话恢复、登录、注册、登出、
 * 账户资料更新与主题 / 语言偏好持久化。
 * 对外只通过 `entities/user` 的公共 Hook 与命令访问。
 */
import { create } from "zustand";

import { ApiError, UnauthorizedError } from "@/lib/api/client";
import { resolveApiError } from "@/lib/api/error-message";
import { failureMessage, notifyFailure } from "@/lib/global-notification";
import { setAppLanguage } from "@/lib/i18n/config";
import { captureSession, changeSession, onSessionChange, SessionChangedError } from "@/lib/session-lifecycle";

import { authApi } from "./api";
import type { ProfilePatch, SessionStatus, SessionUserPayload, StorageSummary, UserInfo } from "./types";
import { cacheUser, readCachedUser, toUserInfo } from "./user-cookie";

// 用户信息缓存在非 httpOnly cookie（stale-while-revalidate）：刷新后首帧
// 服务端即可直出真实头像/用户名（根布局解析同一 cookie 注入），/me 在后台校正。
// localStorage 服务端读不到，会导致「占位 → 填充」闪变，故弃用。

/** 登出清凭据的最大等待时长：超过即放行导航，避免网络挂起时卡在当前页 */
const LOGOUT_CLEAR_TIMEOUT_MS = 3000;

/**
 * initialize 的在途 promise：并发调用（StrictMode 双挂载）共享同一次 /me。
 * 会话变化时解除在途引用，旧请求不能更新新会话。
 */
let authInitInFlight: Promise<void> | null = null;

/** refreshStorage 的在途 promise：并发调用（弹窗快速关-开、StrictMode 双触发 effect）共享同一次 /me */
let storageRefreshInFlight: Promise<void> | null = null;

/** 账号语言只接受受支持的两种取值，其余按默认中文处理 */
function appLanguageOf(raw: string): "zh" | "en" {
  return raw === "en" ? "en" : "zh";
}

interface UserState {
  /** 当前展示身份：初始来自 leosa-user 展示缓存，/me 或登录/注册成功后为权威值，失效/登出后为 null */
  user: UserInfo | null;
  /** 会话确认状态：unknown 未经 /me 或登录确认；authenticated 已确认会话；guest 确认未登录或已失效 */
  sessionStatus: SessionStatus;
  /** 存储摘要：会话内存态，不进 UserInfo / 持久 cookie（契约只含身份字段）；GET/PUT /me 响应刷新 */
  storage: StorageSummary | null;
  /**
   * 当前会话角色：仅内存态，不进 UserInfo / 持久 cookie；/me、登录、注册与资料更新响应写入，
   * 失效/登出后为 null（specs/platform/admin-console.md D1：角色不落在客户端持久存储）
   */
  role: string | null;
  loading: boolean;
  initialized: boolean;

  initialize: () => Promise<void>;
  /** 本地标记会话失效并清除展示身份与缓存（不请求服务端、不导航） */
  invalidateSession: () => void;
  /** 拉取最新存储摘要：设置弹窗打开时调用，避免展示页面加载时的陈旧用量 */
  refreshStorage: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  savePreference: (key: "theme" | "language", value: string) => Promise<void>;
  updateProfile: (patch: ProfilePatch) => Promise<UserInfo | null>;
}

export const useUserStore = create<UserState>((set, get) => ({
  user: readCachedUser(),
  // 展示缓存不证明登录有效：会话状态必须经 /me 或登录/注册成功确认
  sessionStatus: "unknown",
  storage: null,
  role: null,
  loading: false,
  initialized: false,

  initialize: () => {
    if (get().initialized) return Promise.resolve();
    if (authInitInFlight) return authInitInFlight;
    const session = captureSession();
    const pending = (async () => {
      set({ loading: true });
      try {
        // 会话探测不触发全局 401（公开首页游客冷启动属正常态）：401/空响应按未登录收口，
        // 不调用服务端登出、不提示、不导航（specs/web/public-home-login-modal.md 规则 5）。
        // api() 对空/无法解析的响应体返回 null：视为无登录用户，与其余入口一样先判空再转换
        const me = await session.run(() => authApi.me({ skipUnauthorized: true }));
        session.assertCurrent();
        const verifiedUser = me ? toUserInfo(me) : null;
        set({
          user: verifiedUser,
          storage: me?.storage ?? null,
          role: typeof me?.role === "string" ? me.role : null,
          loading: false,
          initialized: true,
          sessionStatus: verifiedUser ? "authenticated" : "guest",
        });
      } catch (e) {
        if (session.signal.aborted) return;
        const unauthorized = e instanceof UnauthorizedError || (e instanceof ApiError && e.status === 401);
        set({
          ...(unauthorized ? { user: null, storage: null, role: null, sessionStatus: "guest" as const } : {}),
          loading: false,
          initialized: true,
        });
      }
    })().finally(() => {
      if (authInitInFlight === pending) authInitInFlight = null;
    });
    authInitInFlight = pending;
    return pending;
  },

  login: async (rawUsername, rawPassword) => {
    const session = captureSession();
    const username = rawUsername.trim().toLowerCase();
    // 密码不做 trim：空格是合法密码字符，静默裁剪会让「注册时按裁剪值存储、
    // 登录时按原值提交」产生不一致
    // 凭据由服务端登录接口 Set-Cookie 下发（httpOnly），前端不再保存 token
    let data: { user: SessionUserPayload };
    try {
      data = await session.run(() => authApi.login<{ user: SessionUserPayload }>(username, rawPassword));
      session.assertCurrent();
    } catch (e) {
      if (e instanceof SessionChangedError) throw e;
      throw new Error(failureMessage(e, "auth.login_failed"));
    }
    if (data?.user) {
      // 登录响应不含存储摘要：置空防止串号，设置弹窗打开时经 refreshStorage 拉新
      set({
        user: toUserInfo(data.user),
        storage: null,
        role: typeof data.user.role === "string" ? data.user.role : null,
        loading: false,
        initialized: true,
        sessionStatus: "authenticated",
      });
    } else {
      throw new Error(resolveApiError(null, undefined, "auth.login_failed"));
    }
  },

  register: async (rawUsername, rawPassword) => {
    const session = captureSession();
    const username = rawUsername.trim().toLowerCase();
    // 同 login：密码不裁剪
    let data: { user: SessionUserPayload };
    try {
      data = await session.run(() => authApi.register<{ user: SessionUserPayload }>(username, rawPassword));
      session.assertCurrent();
    } catch (e) {
      if (e instanceof SessionChangedError) throw e;
      throw new Error(failureMessage(e, "auth.register_failed"));
    }
    if (data?.user) {
      // 同 login：响应不含存储摘要，置空待 refreshStorage 拉新
      set({
        user: toUserInfo(data.user),
        storage: null,
        role: typeof data.user.role === "string" ? data.user.role : null,
        loading: false,
        initialized: true,
        sessionStatus: "authenticated",
      });
    } else {
      throw new Error(resolveApiError(null, undefined, "auth.register_failed"));
    }
  },

  refreshStorage: () => {
    if (storageRefreshInFlight) return storageRefreshInFlight;
    const session = captureSession();
    const pending = (async () => {
      try {
        const me = await session.run(() => authApi.me());
        session.assertCurrent();
        if (me?.storage) set({ storage: me.storage });
        if (typeof me?.role === "string") set({ role: me.role });
      } catch {
        // 展示型数据：刷新失败保留现值，不打断弹窗打开
      }
    })().finally(() => {
      if (storageRefreshInFlight === pending) storageRefreshInFlight = null;
    });
    storageRefreshInFlight = pending;
    return pending;
  },

  invalidateSession: () => {
    // 已确认无有效会话：本地同步清态并清除展示缓存，不请求服务端、不导航
    if (!get().user) changeSession();
    set({ user: null, storage: null, role: null, loading: false, initialized: true, sessionStatus: "guest" });
  },

  logout: () => {
    // 服务端过期 httpOnly cookie（JS 无法清除）；本地同步清用户态与缓存。
    // 返回 promise 供调用方等待：cookie 未清除前导航，proxy.ts 会按 cookie 有效性放行/拦截。
    get().invalidateSession();
    const done = authApi.logout();
    // 请求挂起时超时放行；登出失败（网络错误等）不影响本地清态，静默吞掉
    let timeout: ReturnType<typeof setTimeout>;
    return Promise.race([
      done.catch(() => undefined),
      new Promise<void>((resolve) => { timeout = setTimeout(resolve, LOGOUT_CLEAR_TIMEOUT_MS); }),
    ]).then(() => undefined).finally(() => clearTimeout(timeout));
  },

  savePreference: async (key, value) => {
    const session = captureSession();
    const user = get().user;
    if (!user) return;
    const prev = user[key];
    // 语言切换由文件末尾的 user store 订阅统一同步 i18n 与 cookie；
    // 保存失败时同样经订阅回滚，避免「账号偏好已回退、界面语言仍是新值」的分叉
    set({ user: { ...user, [key]: value } });
    try {
      // 前端用 avatarKey / language，后端 updateMeSchema 校验这些字段
      // 校验结果：此前无论成败都保留本地值，刷新后偏好会静默回退
      const updated = await session.run(() => authApi.updateMe({ [key]: value }));
      session.assertCurrent();
      // PUT 与 GET 同组合存储摘要：顺带刷新，用量随保存保持最新；角色同源校正（如被管理员调整后）
      set({
        ...(updated?.storage ? { storage: updated.storage } : {}),
        ...(typeof updated?.role === "string" ? { role: updated.role } : {}),
      });
    } catch (e) {
      if (session.signal.aborted) return;
      // 仅当失败的是最新一次修改时才回滚：并发保存（如双击切换）后，
      // 旧请求迟到失败不能覆盖新值
      const cur = get().user;
      if (cur && cur[key] === value) {
        set({ user: { ...cur, [key]: prev } });
      }
      notifyFailure(e, "auth.preference_failed");
    }
  },

  updateProfile: async (patch) => {
    const session = captureSession();
    try {
      const updated = await session.run(() => authApi.updateMe(patch));
      session.assertCurrent();
      if (!updated) return null;
      const user = toUserInfo(updated);
      set({
        user,
        storage: updated.storage,
        role: typeof updated.role === "string" ? updated.role : get().role,
      });
      return user;
    } catch (e) {
      // 会话已切换：丢弃旧账号的响应，不写新会话状态
      if (session.signal.aborted) return null;
      throw e;
    }
  },
}));

// user 的任何变化（登录 / 偏好更新 / 回滚 / 登出）统一落盘缓存。
// 账号标识随会话切换一并交给 lib：设备本地缓存（签名描述）按账号作用域隔离，
// lib 不得反向依赖 entity，所以账号身份从这一处注入
useUserStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) {
    changeSession(state.user ? String(state.user.id) : null);
  }
  // 账号语言是权威值：会话确认（/me、登录、注册）或已展示账号的语言变化
  // （偏好保存 / 回滚）时唯一一处同步 i18n 与本地 cookie；展示缓存首次载入
  // 尚未经 /me 确认时不迁移界面语言。
  if (state.user) {
    const sessionConfirmed =
      state.sessionStatus === "authenticated" && previous.sessionStatus !== "authenticated";
    const accountLanguageChanged =
      previous.user !== null && state.user.language !== previous.user.language;
    if (sessionConfirmed || accountLanguageChanged) {
      setAppLanguage(appLanguageOf(state.user.language));
    }
  }
  cacheUser(state.user);
});
// 初始身份：cookie 预置的 user 在模块加载时就已存在，不产生状态迁移，上面的订阅不会触发。
// 账号作用域（设备本地描述缓存等）必须以它建立，否则刷新后 currentAccountKey() 一直为 null，
// 持久化载入与写入整条链路都不会启动。身份来源是本模块，注入点也只能在这里。
const initialUser = useUserStore.getState().user;
if (initialUser) changeSession(String(initialUser.id));
onSessionChange(() => { authInitInFlight = null; storageRefreshInFlight = null; });
