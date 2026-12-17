/**
 * 当前用户领域读取接口。
 * 只暴露渲染所需的薄选择器；store 与内部状态形状不对外。
 */
import { useUserStore } from "./store";
import type { StorageSummary, UserInfo } from "./types";

/**
 * 已确认会话中的当前用户；仅 /me 或登录/注册确认成功后返回用户，
 * 展示缓存占位、未确认与访客一律返回 null。用于「是否已登录」一类判断与副作用。
 */
export function useSessionUser(): UserInfo | null {
  return useUserStore((state) => (state.sessionStatus === "authenticated" ? state.user : null));
}

/** 当前用户的存储摘要；未获取到 /me 时为 null。 */
export function useUserStorage(): StorageSummary | null {
  return useUserStore((state) => state.storage);
}

/**
 * 已确认会话中的当前用户角色（仅内存会话态）；未确认与访客返回 null。
 * 只用于入口显隐与提示，权限以服务端 /api/admin/* 逐请求校验为准。
 */
export function useUserRole(): string | null {
  return useUserStore((state) => (state.sessionStatus === "authenticated" ? state.role : null));
}
