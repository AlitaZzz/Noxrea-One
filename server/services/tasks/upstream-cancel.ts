/**
 * 上游任务取消（best-effort，specs/platform/admin-channels-models.md 规则 13/15）。
 * 当前 live 协议（openai-image / openai-video / openai-chat）均未声明取消能力，
 * 本地取消成功后不向上游发请求，仅记录跳过原因；未来协议支持取消时在此扩展。
 */
import { logEvent } from "@server/core/logger/utils";

export interface UpstreamCancelInput {
  taskId: string;
  /** 上游受理过的任务 ID；为空说明上游尚未受理，无需取消 */
  upstreamTaskId?: string | null;
}

export async function cancelUpstreamTask(input: UpstreamCancelInput): Promise<void> {
  const { taskId, upstreamTaskId } = input;

  if (!upstreamTaskId) {
    logEvent("taskmgr", { stage: "upstream_cancel_skipped", taskId, reason: "no_upstream_task_id" });
    return;
  }
  logEvent("taskmgr", { stage: "upstream_cancel_skipped", taskId, reason: "protocol_no_cancel" });
}
