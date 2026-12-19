/**
 * 生成提交的统一执行流程（图片 / 视频 / 文本面板共用）：
 * 展开 preset 令牌 → 经 ownership fencing 提交 → 失败反馈 → 复位提交态。
 * 面板只负责资格校验与按类型组装请求。
 */
import { expandPresetTokens } from "../shared/prompt-presets";
import type { GenerationSubmitOutcome } from "./use-generation-submit";

interface RunGenerationOptions {
  nodeId: string;
  /** 提交前的完整提示词（preset 令牌在此展开为模板全文，任务记录保存可读全文） */
  prompt: string;
  setSubmitting: (value: boolean) => void;
  beginRun: () => number;
  isCurrent: (runId: number) => boolean;
  submitWithOwner: (args: {
    runId: number;
    nodeId: string;
    request: () => Promise<Response>;
  }) => Promise<GenerationSubmitOutcome>;
  reportBlocked: (reason: string, nodeId: string) => void;
  /** 生成失败反馈（同节点同来源按键去重） */
  notifyFailed: (nodeId: string, description: string) => void;
  /** 按面板类型组装生成请求（入参为已展开 preset 令牌的提示词） */
  buildRequest: (submittedPrompt: string) => Promise<Response>;
}

export async function runGeneration({
  nodeId,
  prompt,
  setSubmitting,
  beginRun,
  isCurrent,
  submitWithOwner,
  reportBlocked,
  notifyFailed,
  buildRequest,
}: RunGenerationOptions): Promise<void> {
  // 任务创建前置：拿到真实 taskId 之前不写 taskBinding，杜绝空 taskId 中间态
  // 被自动保存落库（刷新后监控扫描按 taskId 过滤会跳过该节点，遮罩永久卡死）。
  // 提交期间按钮取消态由 submitting 驱动；owner 失效时 submitWithOwner 会
  // 主动取消已创建的后端任务，不产生孤儿任务。
  const runId = beginRun();
  setSubmitting(true);
  try {
    // preset 令牌在提交前展开为模板全文（任务记录保存可读全文；模板热更新每次生效）
    const submittedPrompt = await expandPresetTokens(prompt);
    if (!isCurrent(runId)) return;
    const outcome = await submitWithOwner({
      runId,
      nodeId,
      request: () => buildRequest(submittedPrompt),
    });
    if (!isCurrent(runId)) return;
    if (outcome.status === "blocked") {
      reportBlocked(outcome.reason, nodeId);
      return;
    }
    if (outcome.status === "failed") {
      notifyFailed(nodeId, outcome.error);
    }
    // stale：owner 已失效，任务已被静默取消，不提示不写状态
  } catch (error: unknown) {
    if (!isCurrent(runId)) return;
    notifyFailed(nodeId, error instanceof Error ? error.message : "");
  } finally {
    // 仅当自己仍是最新一轮时复位：被取消的轮次由 handleCancel 复位，
    // 避免旧流程收尾误关新一轮提交的取消态
    if (isCurrent(runId)) setSubmitting(false);
  }
}
