/**
 * 生成结果下载失败遮罩（图片 / 视频 / 文本节点共用）。
 *
 * 仅当任务终态为 failed 且 canRetryDownload = true（下载失败三码之一且保存了上游结果链接）时显示：
 * 展示失败原因并提供「重试下载」按钮——重试只从上游重新下载并落盘，不重新提交生成。
 * 不限制重试次数、不自动重试；点击后节点回到处理中，由 SSE 监控继续接收终态。
 */
"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ExclamationCircleOutlined, RedoOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { generationApi } from "@/features/canvas/api/generation-api";
import {
  generationNoticeKindForNodeType,
  generationPromptFromNodeData,
  observeActiveGenerationTask,
} from "@/features/canvas/notifications/generation-completion-tracker";
import { registerPreGenEntry } from "@/features/canvas/panels/use-generation-submit";
import { resolveTaskError } from "@/features/canvas/shared/task-error";
import {
  flushAndWait,
  getCanvasProjectId,
  useCanvasStore,
} from "@/features/canvas/stores/canvas-store";
import {
  beginHistoryTransaction,
  cancelHistoryTransaction,
} from "@/features/canvas/stores/history-recorder";
import type { TaskBinding } from "@/lib/types/canvas";

interface Props {
  nodeId: string;
  taskBinding: TaskBinding;
}

export default function GenerationDownloadFailedOverlay({ nodeId, taskBinding }: Props) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const [retrying, setRetrying] = useState(false);

  if (retrying) {
    return (
      <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/45">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
      </div>
    );
  }

  const reason = resolveTaskError({
    error: taskBinding.error,
    errorCode: taskBinding.errorCode,
  }) || t("generation.failed");

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await generationApi.retryGenerationDownload(taskBinding.taskId);
      // 请求期间用户可能已在该节点发起新一轮生成 / 撤销 / 换绑：只在节点仍绑定同一失败任务时回写，
      // 避免旧请求响应用旧 taskId 覆盖新绑定
      const current = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
      const currentBinding = current
        ? (current.data as { taskBinding?: TaskBinding }).taskBinding
        : undefined;
      if (
        !current ||
        currentBinding?.taskId !== taskBinding.taskId ||
        currentBinding.status !== "failed"
      ) {
        // 重试已让服务端重新开始下载，但本前端已无节点 / 绑定可消费结果：
        // 主动取消，避免孤儿任务无人接收。同一 taskId 已由新的 processing / pending
        // 绑定接管（如并发重试）时仍有消费者，不得误取消。
        const ownedByActiveBinding =
          current !== undefined &&
          currentBinding?.taskId === taskBinding.taskId &&
          (currentBinding.status === "processing" || currentBinding.status === "pending");
        if (!ownedByActiveBinding) {
          void generationApi.cancelGenerationTask(taskBinding.taskId).catch(() => {});
        }
        return;
      }
      // 重试开启新一轮预生成事务：重试成功的结果作为独立撤销步，撤销一次回到
      // 本次可重试失败态；再次可重试失败 / 取消由终态处理取消该占位。
      const historyToken = beginHistoryTransaction({ reserve: true });
      let registered = false;
      try {
        // 切回处理中：SSE 监控按 pending/processing 重新订阅；保留 taskId 与动作，重置 startedAt
        useCanvasStore.getState().updateNodeData(
          nodeId,
          {
            taskBinding: {
              taskId: taskBinding.taskId,
              status: "processing",
              pendingAction: taskBinding.pendingAction,
              startedAt: Date.now(),
            },
          },
          undefined,
          { history: { kind: "transaction", token: historyToken }, saveIntent: "immediate" },
        );
        registerPreGenEntry(taskBinding.taskId, historyToken, { retry: true });
        registered = true;
        // 与首次提交同一套运行中任务登记：即使下一轮 SSE 扫描前离开画布，
        // 全局完成提醒仍能通过低频轮询收到本次重试的完成通知
        const noticeKind = generationNoticeKindForNodeType(current.type);
        if (noticeKind) {
          observeActiveGenerationTask({
            taskId: taskBinding.taskId,
            kind: noticeKind,
            projectId: getCanvasProjectId(),
            prompt: generationPromptFromNodeData(current.data),
          });
        }
        // flushAndWait 内部已收敛失败 / 超时（不 reject），不得在此取消预生成事务，
        // 否则 SSE 终态会携带已失效 token 导致历史不同步
        await flushAndWait();
      } catch (error) {
        // 尚未移交预生成注册表前失败：释放预留占位，避免 pending 条目永久阻塞撤销
        if (!registered) cancelHistoryTransaction(historyToken, { force: true });
        throw error;
      }
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : t("generation.failed"));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center rounded-lg px-4 text-center">
      <div className="absolute inset-0 rounded-lg bg-black/55" />
      <div className="relative z-10 flex flex-col items-center gap-2">
        <ExclamationCircleOutlined className="size-5 text-destructive" />
        {/* 节点尺寸有限，超长文案截断：不加任何悬停提示（原生 title / Tooltip 都不要） */}
        <span
          className="text-xs leading-relaxed text-white/85"
          style={{
            maxWidth: 200,
            display: "-webkit-box",
            WebkitLineClamp: 3,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {reason}
        </span>
        <div className="mt-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="nodrag rounded-full bg-white/20 p-0 text-white hover:bg-white/40 hover:text-white"
                onClick={() => void handleRetry()}
              >
                <RedoOutlined className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("generation.retryDownload")}</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
