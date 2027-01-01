/**
 * 生成提交的 ownership / lifecycle fencing（GEN-01 根因修复）。
 *
 * 一次生成的 owner 由三元组共同定义：projectId（画布内容所有者）+ nodeId
 * （目标节点）+ generationRunId（本轮提交世代）。旧实现只有 generationRunRef
 * 一个失效信号，只覆盖「用户主动取消 / 新一轮生成」；节点删除、面板卸载、
 * 项目切换（画布换主）这三类 owner 失效后，迟到的 taskId 仍会走写绑定路径——
 * 数据层是 no-op，却会压入空撤销快照、误标保存脏，且后端任务无人取消成为
 * 孤儿任务。
 *
 * 本 hook 把 owner 校验收口到一处：
 * - unmount 即失效所有在途 run（StrictMode 双挂载下 effect 重入会恢复 alive）；
 * - 提交返回后做同步原子的 owner 终验（与写绑定之间无 await 插入）；
 *   任一失效：主动取消后端已创建的任务（避免孤儿），绝不写绑定；
 * - 取消只可能命中本次 POST 返回的 taskId，不存在误取消其它任务。
 *
 * Image / Video / Text 三条生成链共用，消灭三份漂移的提交逻辑。
 */
"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { finalizeSubmittedGeneration } from "@/features/canvas/shared/generation-submit";
import { getCanvasProjectId, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { ApiError } from "@/lib/api/client";
import { parseErrorBody, resolveApiError } from "@/lib/api/error-message";
import i18n from "@/lib/i18n/config";

/** 提交结果：submitted = 绑定已写入；stale = owner 已失效（已静默取消，勿提示）；failed = 提交失败 */
export type GenerationSubmitOutcome =
  | { status: "submitted" }
  | { status: "stale" }
  | { status: "blocked"; reason: string }
  | { status: "failed"; error: string };

/**
 * 生成提交护栏与反馈收口。
 * `requiresTimelineSync` 表示本次提交依赖当前时间线节点的最新内容；
 * 未显式声明的生成入口不受时间线同步状态影响。
 */
export function useGenerationSubmit(options: { requiresTimelineSync?: boolean } = {}) {
  const { requiresTimelineSync = false } = options;
  const { t } = useTranslation();
  const { notification } = useAppFeedback();
  const blockedReason = requiresTimelineSync ? i18n.t("error.generate.timeline_not_synced") : null;
  /** 当前时间线编辑器是否已把草稿同步到节点；跨组件护栏读取 store 的单一状态 */
  const timelineSyncState = useCanvasStore((state) => state.timelineSyncState);
  const timelineBlocked = useMemo(
    () => blockedReason !== null && timelineSyncState.nodeId !== null && timelineSyncState.status !== "synced"
      ? blockedReason
      : null,
    [blockedReason, timelineSyncState]
  );

  /** 当前提交世代：每次 beginRun / invalidate / unmount 递增 */
  const runRef = useRef(0);
  /** 组件是否仍挂载：unmount 后闭包仍存活，runRef 无法区分「存活但未变」与「已卸载」 */
  const aliveRef = useRef(true);

  useEffect(() => {
    // StrictMode 双挂载：cleanup 使首次挂载的在途 run 全部失效后，
    // 二次挂载必须恢复 alive，否则新实例的所有提交都会被判 stale
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      // unmount 即失效所有在途 run：迟到 taskId 一律取消、不写绑定
      runRef.current += 1;
    };
  }, []);

  /** 登记新一轮生成：使旧一轮的在途提交全部失效 */
  const beginRun = useCallback(() => ++runRef.current, []);

  /** 该 run 是否仍是最新一轮且组件仍挂载 */
  const isCurrent = useCallback(
    (runId: number) => aliveRef.current && runRef.current === runId,
    []
  );

  /** 失效所有在途 run（用户主动取消） */
  const invalidate = useCallback(() => {
    runRef.current += 1;
  }, []);

  /**
   * 提交生成任务并执行 ownership fencing。
   * owner 终验与写绑定之间同步无 await：校验通过即在同一 JS 任务内写完。
   */
  const submitWithOwner = useCallback(
    async (args: {
      /** beginRun 返回的本轮世代 */
      runId: number;
      nodeId: string;
      /** 实际的提交请求（由调用方组装业务参数） */
      request: () => Promise<Response>;
    }): Promise<GenerationSubmitOutcome> => {
      const { runId, nodeId, request } = args;
      // 发起前最后一道护栏：只有显式依赖时间线节点的生成才读取同步状态。
      // 不得静默提交替用户「补写」；提示原因并阻断请求。
      if (blockedReason !== null) {
        const sync = useCanvasStore.getState().timelineSyncState;
        if (sync.nodeId !== null && sync.status !== "synced") {
          return { status: "blocked", reason: blockedReason };
        }
      }
      // 发起前的最后一道校验：发起前已被取消 / 组件已卸载则不发请求
      if (!isCurrent(runId)) return { status: "stale" };
      // 快照画布所有者：返回后画布已切换项目即失去写资格
      const ownerProjectId = getCanvasProjectId();
      try {
        const res = await request();
        if (!res.ok) {
          const body = parseErrorBody(await res.json().catch(() => null));
          return { status: "failed", error: resolveApiError(body, res.status, "generate.submit_failed") };
        }
        const json = await res.json();
        const taskId: string | undefined = json.data?.id;
        if (!taskId) return { status: "failed", error: i18n.t("error.generate.no_task_id") };

        const finalized = await finalizeSubmittedGeneration({
          nodeId,
          taskId,
          ownerProjectId,
          isCurrent: () => isCurrent(runId),
        });
        return finalized ? { status: "submitted" } : { status: "stale" };
      } catch (e: unknown) {
        return {
          status: "failed",
          error: e instanceof ApiError ? e.message : i18n.t("error.generate.submit_failed"),
        };
      }
    },
    [blockedReason, isCurrent]
  );

  /** blocked 反馈只需要节点身份做去重，所有启用护栏的生成入口共用同一实现。 */
  const reportBlocked = useCallback((reason: string, nodeId: string) => {
    notification.error({
      title: t("generation.failed"),
      description: reason,
      placement: "bottomRight",
      key: `generation-blocked-${nodeId}`,
    });
  }, [notification, t]);

  /** 生成失败反馈：同节点同来源按键去重，详细错误延长展示（三面板共用）。 */
  const notifyFailed = useCallback((nodeId: string, description: string) => {
    notification.error({
      title: t("generation.failed"),
      description,
      placement: "bottomRight",
      duration: 15,
      key: `generation-failed-${nodeId}`,
    });
  }, [notification, t]);

  return {
    beginRun,
    isCurrent,
    invalidate,
    timelineBlocked,
    submitWithOwner,
    reportBlocked,
    notifyFailed,
  };
}
