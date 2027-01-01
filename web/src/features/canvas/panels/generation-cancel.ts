/**
 * 取消生成 / 取消提交的统一处理（图片 / 视频 / 文本面板共用）。
 *
 * 取消分两种：生成中（binding 处于进行中态）才取消后端任务并回滚本轮快照；
 * 提交在途（本轮 binding 尚未写入，节点上至多是上一轮已结束任务的遗留绑定）
 * 只需失效提交流程——误清会删掉上一轮 succeeded 绑定、误弹上一轮的快照
 * 丢一步撤销历史。孤儿任务由 submitWithOwner 检测 owner 失效后主动取消。
 */
import { generationApi } from "@/features/canvas/api/generation-api";
import { popPreGenSnapshot, preGenHistoryOrigin } from "@/features/canvas/shared/pre-gen-history";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { transformActiveNodeSnapshots } from "@/features/canvas/stores/history-recorder";
import {
  mergeHistoryNodePatch,
  useHistoryStore,
} from "@/features/canvas/stores/history-store";
import type { MediaGenFields } from "@/features/canvas/types";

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
      useCanvasStore.getState().updateNodeData(
        nodeId,
        { taskBinding: undefined },
        undefined,
        { history: preGenHistoryOrigin(tid), saveIntent: "immediate" },
      );
      // 取消后历史快照不得再复活该任务的 taskBinding（含更早的可重试失败条目，
      // 否则撤销/重做会复活已取消任务及其重试入口）
      const clearBinding = (node: import("@/features/canvas/types").AnyNode) => {
        const binding = (node.data as MediaGenFields).taskBinding;
        if (binding?.taskId !== tid) return node;
        return mergeHistoryNodePatch(node, { taskBinding: undefined });
      };
      useHistoryStore.getState().transformNodeSnapshots(nodeId, clearBinding);
      transformActiveNodeSnapshots(nodeId, clearBinding);
      popPreGenSnapshot(tid);
    } else {
      useCanvasStore.getState().updateNodeData(
        nodeId,
        { taskBinding: undefined },
        undefined,
        { history: { kind: "skip" }, saveIntent: "immediate" },
      );
    }
  }
  setSubmitting(false);
}
