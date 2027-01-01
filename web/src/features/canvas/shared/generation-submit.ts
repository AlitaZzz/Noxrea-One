/**
 * 生成任务提交收尾（specs/canvas/canvas-agent-architecture.md 规则 3.5）。
 * 生成面板与 Agent `media_generate` 共用同一路径：拿到 taskId 后写 taskBinding、
 * 登记预生成历史事务、接入全局完成跟踪；任务监控据此连接 SSE 并在终态回填节点。
 */
import { generationApi } from "@/features/canvas/api/generation-api";
import {
  generationNoticeKindForNodeType,
  generationPromptFromNodeData,
  observeActiveGenerationTask,
} from "@/features/canvas/notifications/generation-completion-tracker";
import { registerPreGenEntry } from "@/features/canvas/shared/pre-gen-history";
import { flushAndWait, getCanvasProjectId, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { beginHistoryTransaction } from "@/features/canvas/stores/history-recorder";

export interface FinalizeSubmittedGenerationArgs {
  nodeId: string;
  taskId: string;
  /** 提交请求发出时快照的画布所有者；返回后项目切换即视为 owner 失效 */
  ownerProjectId: string | null;
  /** 调用方所有权终验（世代未失效、组件仍存活等） */
  isCurrent: () => boolean;
}

/**
 * 提交成功后的唯一收尾路径。
 * 校验节点仍存在且 owner 有效；失效则主动取消后端任务并返回 false，绝不写绑定。
 */
export async function finalizeSubmittedGeneration({
  nodeId,
  taskId,
  ownerProjectId,
  isCurrent,
}: FinalizeSubmittedGenerationArgs): Promise<boolean> {
  const submittedNode = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!isCurrent() || getCanvasProjectId() !== ownerProjectId || !submittedNode) {
    void generationApi.cancelGenerationTask(taskId).catch(() => {});
    return false;
  }

  // 拿到 taskId 才开启预生成事务并写绑定：事务占位先于写入，绑定 / 结果回填
  // 归入同一实体补丁条目；失败 / 取消回滚后取消事务，成功定稿保留撤销步。
  const historyToken = beginHistoryTransaction({ reserve: true });
  useCanvasStore.getState().updateNodeData(
    nodeId,
    { taskBinding: { taskId, status: "pending", startedAt: Date.now() } },
    undefined,
    { history: { kind: "transaction", token: historyToken }, saveIntent: "immediate" },
  );
  registerPreGenEntry(taskId, historyToken);
  // 提交成功即登记到本标签页的运行中任务：即便下一轮扫描前离开画布，
  // 全局完成提醒仍能通过低频轮询收到这个任务的完成通知
  const noticeKind = generationNoticeKindForNodeType(submittedNode.type);
  if (noticeKind) {
    observeActiveGenerationTask({
      taskId,
      kind: noticeKind,
      projectId: ownerProjectId,
      prompt: generationPromptFromNodeData(submittedNode.data),
    });
  }
  await flushAndWait();
  return true;
}
