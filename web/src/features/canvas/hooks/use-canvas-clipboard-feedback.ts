"use client";

import { useCallback } from "react";

import { useAppFeedback } from "@/components/ui/use-app-feedback";
import {
  copySelectionSnapshot,
  createSelectionSnapshot,
} from "@/features/canvas/shared/canvas-edit-actions";
import type { CanvasClipboardWriteResult } from "@/features/canvas/shared/canvas-system-clipboard";
import i18n from "@/lib/i18n/config";

/**
 * 系统剪贴板写入结果的统一提示。
 *
 * 写入失败不影响内部剪贴板与画布内粘贴，但必须让用户知道系统剪贴板没有更新：
 * - 超限提示具体原因；
 * - 不支持/被拒在同一会话只提示一次，避免每次复制都重复弹出。
 */
let systemWriteUnavailableNotified = false;

export function useCanvasClipboardFeedback(): (result: CanvasClipboardWriteResult) => void {
  const { message } = useAppFeedback();

  return useCallback(
    (result: CanvasClipboardWriteResult) => {
      if (result.ok) return;
      if (result.reason === "too-large") {
        message.info(i18n.t("common.copyTooLarge"));
        return;
      }
      if (!systemWriteUnavailableNotified) {
        systemWriteUnavailableNotified = true;
        message.info(i18n.t("common.copySystemUnavailable"));
      }
    },
    [message],
  );
}

/**
 * 复制选中内容的统一入口：生成规范快照 → 写入内部与系统剪贴板。
 *
 * 快照为 null（选择不可复制）时明确提示复制失败：不静默、不降级为浏览器
 * 原生复制（web/AGENTS.md 七.1）。右键菜单、选区工具条与 Ctrl+C 共用同一
 * 口径，避免三处守卫各自漂移。
 */
export function useCopySelectionSnapshot(): () => void {
  const { message } = useAppFeedback();
  const notifyClipboardWrite = useCanvasClipboardFeedback();

  return useCallback(() => {
    const snapshot = createSelectionSnapshot();
    if (!snapshot) {
      message.error(i18n.t("common.copyFailed"));
      return;
    }
    copySelectionSnapshot(snapshot, notifyClipboardWrite);
  }, [message, notifyClipboardWrite]);
}
