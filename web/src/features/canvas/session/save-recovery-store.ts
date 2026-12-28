/**
 * 画布保存恢复提示状态（specs/canvas/canvas-save-operations-sync.md 规则 7.4）。
 *
 * 两种模式：
 * - `restore`：会话开始重放被明确拒绝——用户选择「恢复本地修改」或「放弃本地修改」；
 * - `refresh`：会话内正常提交收到非租约类拒绝——提示刷新页面后按恢复流程处理。
 *
 * 关闭弹窗不算作出选择：保存器保持停止自动提交并保留本地记录，保存状态指示器
 * 提供「处理未保存修改」入口重新打开提示，下次进入画布也会再次提示。
 */
import { create } from "zustand";

export type SaveRecoveryMode = "restore" | "refresh";

interface SaveRecoveryState {
  open: boolean;
  mode: SaveRecoveryMode | null;
  show: (mode: SaveRecoveryMode) => void;
  close: () => void;
  reset: () => void;
}

export const useSaveRecoveryStore = create<SaveRecoveryState>((set) => ({
  open: false,
  mode: null,
  show: (mode) => set({ open: true, mode }),
  close: () => set({ open: false }),
  reset: () => set({ open: false, mode: null }),
}));

/** 页面级只读选择器：当前打开的恢复提示模式（null 表示未打开）。 */
export function useSaveRecoveryMode(): SaveRecoveryMode | null {
  return useSaveRecoveryStore((state) => (state.open ? state.mode : null));
}

/** 被关闭但仍待决策的恢复提示模式（用于保存状态指示器提供重新打开入口）。 */
export function useDismissedSaveRecoveryMode(): SaveRecoveryMode | null {
  return useSaveRecoveryStore((state) => (state.open ? null : state.mode));
}
