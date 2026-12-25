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
import { resolveTaskError } from "@/features/canvas/shared/task-error";
import { markDirtyImmediate, useCanvasStore } from "@/features/canvas/stores/canvas-store";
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
      if (currentBinding?.taskId !== taskBinding.taskId || currentBinding.status !== "failed") {
        return;
      }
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
        { skipHistory: true },
      );
      markDirtyImmediate();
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
