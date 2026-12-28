/**
 * 画布会话过期状态（编辑权租约失效）。
 * 同页写通道已由 `entities/project.runProjectWrite` 串行化；画布保存仅在收到
 * `canvas.editor_lease_lost`（租约令牌易主）或 SSE evict / 握手令牌轮换时进入
 * 过期态——本窗口对该画布过期，停用保存并引导刷新。其他 409/422 拒绝属于
 * 内容冲突，走恢复提示而非过期弹窗（canvas-save-operations-sync.md 规则 6.2）。
 * SaveManager 负责触发；过期属于「画布内容」而非整个窗口，切换 / 重载画布内容
 * （restoreFromProject）时由 SaveManager 重置。
 */
import { create } from "zustand";

interface SessionExpiredState {
  expired: boolean;
  markExpired: () => void;
  resetExpired: () => void;
}

export const useSessionExpiredStore = create<SessionExpiredState>((set) => ({
  expired: false,
  markExpired: () => set({ expired: true }),
  resetExpired: () => set({ expired: false }),
}));

/** 页面级只读选择器：画布编辑权是否已失效。 */
export function useSessionExpired(): boolean {
  return useSessionExpiredStore((state) => state.expired);
}
