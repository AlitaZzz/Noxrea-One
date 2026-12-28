/**
 * 画布保存恢复提示（specs/canvas/canvas-save-operations-sync.md 规则 7.4）。
 *
 * - restore：会话开始重放被明确拒绝——用户选择「恢复本地修改」或「放弃本地修改」；
 * - refresh：会话内正常提交收到非租约类拒绝——提示刷新页面后按本地记录恢复。
 * 关闭弹窗不算作出选择：保存器保持停止自动提交并保留本地记录，下次进入画布再次提示。
 */
"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { useSaveRecoveryMode } from "@/features/canvas/session/save-recovery-store";

export default function CanvasSaveRecoveryDialog() {
  const { t } = useTranslation();
  const mode = useSaveRecoveryMode();
  const [busy, setBusy] = useState<"restore" | "discard" | null>(null);

  if (mode === null) return null;

  const handleRestore = async () => {
    if (busy !== null) return;
    setBusy("restore");
    try {
      await saveManager.resolveSaveRecovery("restore");
    } finally {
      setBusy(null);
    }
  };

  const handleDiscard = async () => {
    if (busy !== null) return;
    setBusy("discard");
    try {
      await saveManager.resolveSaveRecovery("discard");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // 正在执行恢复 / 放弃时不允许关闭：避免请求进行中关闭后出现无决策状态的重开入口
        if (!open && busy === null) saveManager.dismissSaveRecovery();
      }}
    >
      <DialogContent className="sm:max-w-[440px]">
        {mode === "restore" ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("canvas.saveRecovery.title")}</DialogTitle>
              <DialogDescription>{t("canvas.saveRecovery.description")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => void handleDiscard()} disabled={busy !== null}>
                {busy === "discard" ? t("canvas.saveRecovery.discarding") : t("canvas.saveRecovery.discard")}
              </Button>
              <Button onClick={() => void handleRestore()} disabled={busy !== null}>
                {busy === "restore" ? t("canvas.saveRecovery.restoring") : t("canvas.saveRecovery.restore")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("canvas.saveRecovery.refreshTitle")}</DialogTitle>
              <DialogDescription>{t("canvas.saveRecovery.refreshDescription")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={() => window.location.reload()}>{t("canvas.saveRecovery.refresh")}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
