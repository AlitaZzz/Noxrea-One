/**
 * 撤销 / 重做历史仓库（specs/canvas/canvas-entity-patch-history.md）。
 * 双栈保存实体级补丁条目（token + patch）；只负责栈进出与版本号，
 * 不感知 document store；栈内条目可被活动事务按 token 更新补丁或取消空条目。
 */
import { create } from "zustand";

import { HISTORY_MAX_SIZE } from "@/lib/constants";

import { type CanvasHistoryPatch, type HistoryEntry,isHistoryPatchEmpty } from "./history-patch";

interface HistoryState {
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  /**
   * 单调递增版本号：push / reserve / undo / redo / cancelEntry / clear 递增；
   * 活动条目更新补丁不递增（Agent 回合内自身写入不使「撤销此轮」失效）。
   */
  version: number;

  /** 压入已定稿条目（空补丁忽略），清空 redo 栈 */
  pushEntry: (entry: HistoryEntry) => void;
  /** 为活动事务立即占栈位（Agent 回合 / 预生成 / 上传替换），清空 redo 栈 */
  reserveEntry: (token: object) => void;
  /**
   * 更新活动条目补丁：非空补丁原地替换（不改变 version / 栈序）；
   * 补丁变为空（连续合并 / 批内回滚到基线）时移除该条目并递增 version。
   */
  updateEntryPatch: (token: object, patch: CanvasHistoryPatch) => void;
  /** 定稿占位事务条目：写入最终补丁并解除 pending（不改变 version / 栈序）。 */
  commitEntry: (token: object, patch: CanvasHistoryPatch) => void;
  /** 取消无净变化的活动条目：按 token 从 undo 栈任意位置移除；条目不存在或非空返回 false */
  cancelEntry: (token: object) => boolean;
  /** 弹出 undo 栈顶并移入 redo 栈；返回该条目（undo 恢复其 before） */
  undo: () => HistoryEntry | null;
  /** 弹出 redo 栈顶并移回 undo 栈；返回该条目（redo 恢复其 after） */
  redo: () => HistoryEntry | null;
  clear: () => void;
}

export const useHistoryStore = create<HistoryState>((set, get) => ({
  undoStack: [],
  redoStack: [],
  version: 0,

  pushEntry: (entry) => {
    if (isHistoryPatchEmpty(entry.patch)) return;
    set((s) => {
      const nextUndo = [...s.undoStack, entry];
      if (nextUndo.length > HISTORY_MAX_SIZE) nextUndo.shift();
      return { undoStack: nextUndo, redoStack: [], version: s.version + 1 };
    });
  },

  reserveEntry: (token) =>
    set((s) => {
      const nextUndo = [...s.undoStack, { token, patch: {}, pending: true }];
      if (nextUndo.length > HISTORY_MAX_SIZE) nextUndo.shift();
      return { undoStack: nextUndo, redoStack: [], version: s.version + 1 };
    }),

  updateEntryPatch: (token, patch) =>
    set((s) => {
      const index = s.undoStack.findIndex((entry) => entry.token === token);
      if (index < 0) return s;
      if (isHistoryPatchEmpty(patch)) {
        return {
          undoStack: s.undoStack.filter((entry) => entry.token !== token),
          version: s.version + 1,
        };
      }
      const nextUndo = s.undoStack.map((entry, i) =>
        i === index ? { ...entry, patch } : entry,
      );
      return { undoStack: nextUndo };
    }),

  commitEntry: (token, patch) =>
    set((s) => {
      const index = s.undoStack.findIndex((entry) => entry.token === token);
      if (index < 0) return s;
      if (isHistoryPatchEmpty(patch)) {
        return {
          undoStack: s.undoStack.filter((entry) => entry.token !== token),
          version: s.version + 1,
        };
      }
      const nextUndo = s.undoStack.map((entry, i) =>
        i === index ? { token: entry.token, patch } : entry,
      );
      return { undoStack: nextUndo };
    }),

  cancelEntry: (token) => {
    const state = get();
    const index = state.undoStack.findIndex((entry) => entry.token === token);
    if (index < 0) return false;
    if (!isHistoryPatchEmpty(state.undoStack[index]!.patch)) return false;
    set((s) => ({
      undoStack: s.undoStack.filter((entry) => entry.token !== token),
      version: s.version + 1,
    }));
    return true;
  },

  undo: () => {
    const { undoStack } = get();
    const entry = undoStack[undoStack.length - 1];
    // 活动事务占位尚未定稿：不可弹出，否则事务定稿将失去栈位
    if (!entry || entry.pending || isHistoryPatchEmpty(entry.patch)) return null;
    set((s) => ({
      undoStack: s.undoStack.slice(0, -1),
      redoStack: [...s.redoStack, entry],
      version: s.version + 1,
    }));
    return entry;
  },

  redo: () => {
    const { redoStack } = get();
    const entry = redoStack[redoStack.length - 1];
    if (!entry || entry.pending || isHistoryPatchEmpty(entry.patch)) return null;
    set((s) => ({
      redoStack: s.redoStack.slice(0, -1),
      undoStack: [...s.undoStack, entry],
      version: s.version + 1,
    }));
    return entry;
  },

  clear: () => set((s) => ({ undoStack: [], redoStack: [], version: s.version + 1 })),
}));

/** 是否存在可撤销条目（栈顶非活动事务空占位）。 */
export function selectCanUndo(state: Pick<HistoryState, "undoStack">): boolean {
  const top = state.undoStack[state.undoStack.length - 1];
  return Boolean(top && !top.pending && !isHistoryPatchEmpty(top.patch));
}

/** 是否存在可重做条目。 */
export function selectCanRedo(state: Pick<HistoryState, "redoStack">): boolean {
  const top = state.redoStack[state.redoStack.length - 1];
  return Boolean(top && !top.pending && !isHistoryPatchEmpty(top.patch));
}
