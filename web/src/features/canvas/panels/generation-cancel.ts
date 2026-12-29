/**
 * 取消生成 / 取消提交的统一处理（图片 / 视频 / 文本面板共用）。
 *
 * 取消分两种：生成中（binding 处于进行中态）才取消后端任务并回滚本轮快照；
 * 提交在途（本轮 binding 尚未写入，节点上至多是上一轮已结束任务的遗留绑定）
 * 只需失效提交流程——误清会删掉上一轮 succeeded 绑定、误弹上一轮的快照
 * 丢一步撤销历史。孤儿任务由 submitWithOwner 检测 owner 失效后主动取消。
 */
import { generationApi } from "@/features/canvas/api/generation-api";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { MediaGenFields } from "@/features/canvas/types";

import { popPreGenSnapshot, withPreGenHistoryToken } from "./use-generation-submit";

interface CancelGenerationOptions {
  nodeId: string;
  isGenerating: boolean;
  invalidate: () => void;
  setSubmitting: (value: boolean) => void;
}

export function cancelGeneration({
  nodeId,
  isGenerating,
  invalidate,
  setSubmitting,
}: CancelGenerationOptions): void {
  invalidate();
  if (isGenerating) {
    const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
    const tid = (node?.data as MediaGenFields)?.taskBinding?.taskId;
    if (tid) {
      generationApi.cancelGenerationTask(tid).catch(() => {});
      withPreGenHistoryToken(tid, () => {
        useCanvasStore.getState().updateNodeData(
          nodeId,
          { taskBinding: undefined },
          undefined,
          { skipHistory: true, saveIntent: "immediate" },
        );
      });
      popPreGenSnapshot(tid);
    } else {
      useCanvasStore.getState().updateNodeData(
        nodeId,
        { taskBinding: undefined },
        undefined,
        { skipHistory: true, saveIntent: "immediate" },
      );
    }
  }
  setSubmitting(false);
}
