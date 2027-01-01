/**
 * 当前用户领域类型。
 * 只包含身份与储量契约，不依赖 React 或浏览器 API。
 */

/**
 * 会话确认状态（specs/web/session-identity-authority.md 规则 1）：
 * unknown 未经 /me 或登录确认；authenticated 已确认登录；guest 确认未登录或已失效。
 */
export type SessionStatus = "unknown" | "authenticated" | "guest";

export interface UserInfo {
  id: string;
  username: string;
  /** 头像引用：存储 key（{userId}/{hash[:2]}/{hash}{ext}，头像只来自上传）；访问地址由 useFileAccessUrl 换取 */
  avatarKey: string | null;
  /** Agent 角色入口图片：存储 key；null 使用默认角色图；访问地址由 ResolvedImage 换取 */
  agentAvatarKey: string | null;
  theme: string;
  language: string;
}

/** 存储摘要（specs/storage/storage-user-quota.md 规则 5）：quotaBytes 为 null 表示不限量 */
export interface StorageSummary {
  usedBytes: number;
  quotaBytes: number | null;
}

/**
 * 会话用户载荷：身份契约 + 服务端返回的角色。
 * role 只保留在 store 的内存会话态（用于管理后台入口与路由门判定），
 * 不进入 UserInfo、不写入 leosa-user 持久 cookie（specs/platform/admin-console.md D1）。
 */
export interface SessionUserPayload extends UserInfo {
  role: string;
}

/** GET/PUT /api/auth/me 响应：用户契约字段 + 会话角色 + 存储摘要（两处理器恒组合，同资源表示一致） */
export interface MeResponse extends SessionUserPayload {
  storage: StorageSummary;
}

/** 账户资料局部更新：只提交实际变更的字段，密码修改必须同时提供旧密码。 */
export interface ProfilePatch {
  avatarKey?: string;
  agentAvatarKey?: string | null;
  password?: string;
  oldPassword?: string;
}
