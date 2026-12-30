/**
 * 生成任务监控 hook。
 * 主路径：SSE 订阅任务状态，服务端经事件总线即时推送终态；
 * 兜底：SSE 带心跳看门狗（连接静默死亡即断开重连），页面重新可见 /
 * 网络恢复时按 DB 批量对账一次，保证「已落盘」的任务最终一定回填到节点。
 */
"use client";

import { isTerminalTaskStatus, TASK_STATUS_BATCH_LIMIT } from "@leosa/shared";
import { createElement, useEffect, useRef } from "react";

import TaskErrorDetail from "@/components/ui/TaskErrorDetail";
import { runSuppressed } from "@/features/canvas/agent/user-action-tracker";
import { generationApi, type TaskStatusEvent } from "@/features/canvas/api/generation-api";
import {
  generationNoticeKindForNodeType,
  generationPromptFromNodeData,
  observeActiveGenerationTask,
  observeTerminalGenerationTask,
} from "@/features/canvas/notifications/generation-completion-tracker";
import {
  discardPreGenSnapshot,
  finishRetryableFailurePreGenSnapshot,
  popPreGenSnapshot,
  preGenHistoryOrigin,
} from "@/features/canvas/panels/use-generation-submit";
import { resolveTaskError } from "@/features/canvas/shared/task-error";
import { textToTiptapHtml } from "@/features/canvas/shared/text-to-html";
import { getCanvasProjectId, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { transformActiveNodeSnapshots } from "@/features/canvas/stores/history-recorder";
import {
  mergeHistoryNodePatch,
  useHistoryStore,
} from "@/features/canvas/stores/history-store";
import type { MediaGenFields } from "@/features/canvas/types";
import { isGenerating } from "@/lib/constants";
import type { NotificationApi, NotificationOptions } from "@/lib/feedback";
import { resolveMediaUrlString } from "@/lib/file-access";
import i18n from "@/lib/i18n/config";
import { readSseStream,SSE_CONNECT_TIMEOUT_MS, SSE_WATCHDOG_CHECK_MS, SSE_WATCHDOG_TIMEOUT_MS } from "@/lib/sse";
import { computeNodeSize, loadMediaDimensions } from "@/lib/utils/image-utils";

/** 通知去重键：同一任务每次重试（startedAt 变化）视为新轮次，可再次通知 */
function notifyAttemptKey(taskId: string, startedAt: number | undefined): string {
  return `${taskId}:${startedAt ?? 0}`;
}

/**
 * 按 taskId 精确更新历史快照中的绑定（双栈全部条目）：同一 taskId 的首轮失败条目、
 * 重试期间的编辑条目都要保持一致，不能按当前事务 token 截断更早条目；其他任务 /
 * 无绑定的旧快照保持不变。
 */
function applyTaskBindingSnapshots(
  nodeId: string,
  taskId: string,
  nextBinding: MediaGenFields["taskBinding"],
): void {
  const apply = (node: import("@/features/canvas/types").AnyNode) => {
    const binding = (node.data as MediaGenFields).taskBinding;
    if (!binding || binding.taskId !== taskId) return node;
    return mergeHistoryNodePatch(node, { taskBinding: nextBinding });
  };
  useHistoryStore.getState().transformNodeSnapshots(nodeId, apply);
  transformActiveNodeSnapshots(nodeId, apply);
}

/** 终态后清除历史快照中该任务的进行中绑定（含删除步骤 before / 中间用户编辑条目） */
function clearGeneratingBindingSnapshots(nodeId: string, taskId: string): void {
  const apply = (node: import("@/features/canvas/types").AnyNode) => {
    const binding = (node.data as MediaGenFields).taskBinding;
    if (binding?.taskId === taskId && isGenerating(binding)) {
      return mergeHistoryNodePatch(node, { taskBinding: undefined });
    }
    return node;
  };
  useHistoryStore.getState().transformNodeSnapshots(nodeId, apply);
  transformActiveNodeSnapshots(nodeId, apply);
}

/**
 * SSE 任务监控 hook。
 *
 * 扫描画布中有 pendingAction/task_id 标记的节点，建立 SSE 流
 * 监听生成任务完成/失败，自动更新节点数据。
 *
 * @param notif 项目通知接口，用于展示生成失败通知（成功提醒由全局 GenerationSuccessNotifier 统一发出）
 */
export function useSseTaskMonitor(notif: Pick<NotificationApi, "error">) {
  const notifRef = useRef(notif);
  useEffect(() => { notifRef.current = notif; }, [notif]);
  const sseCtrlsRef = useRef<Map<string, AbortController>>(new Map());
  const notifiedTasksRef = useRef<Set<string>>(new Set());
  /** 已处理的终态轮次（taskId:startedAt）：SSE 与对账重复送达同一终态只落地一次 */
  const handledTerminalsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const sseControllers = sseCtrlsRef.current;
    let timer: ReturnType<typeof setInterval> | null = null;
    let cleanupListeners: (() => void) | null = null;
    // 卸载后 reconcile 不再落地：allSettled 期间卸载时，响应仍会回来，
    // 不能再回填节点或弹通知
    let disposed = false;

    /**
     * 终态落地：SSE 推送与批量对账共用。
     * 按结果类型回填节点数据并清除 taskBinding（遮罩此时消失）；
     * 节点已删除或绑定已换绑（重新生成）时静默忽略。
     */
    const handleTerminal = (nodeId: string, taskId: string, evt: TaskStatusEvent) => {
      const cur = useCanvasStore.getState().nodes.find(n => n.id === nodeId);
      const curBinding = cur ? (cur.data as MediaGenFields).taskBinding : undefined;
      const attemptKey = notifyAttemptKey(taskId, curBinding?.startedAt);
      // 同一任务同一轮次的终态只处理一次（SSE 与对账可能先后送达；可重试失败保留
      // 绑定期间重复终态会再次触发快照变换，把旧失败绑定写进更早的历史条目）。
      // 成功终态会先清空 taskBinding（图片还要等异步尺寸定稿才提交事务），此时
      // 只要该 taskId 已有终态处理记录，迟到重复终态直接忽略，不能 pop 掉活动事务。
      const taskTerminalHandled = [...handledTerminalsRef.current].some((key) =>
        key.startsWith(`${taskId}:`),
      );
      if (cur && curBinding?.taskId === taskId) {
        if (handledTerminalsRef.current.has(attemptKey)) return;
        handledTerminalsRef.current.add(attemptKey);
      } else if (cur && !curBinding && taskTerminalHandled) {
        // 节点仍在但绑定已清空（上一终态已处理）：忽略成功清空绑定后的迟到重复终态，
        // 避免误 pop 仍在等待异步尺寸定稿的事务；节点缺失 / 已换绑时仍要继续
        // 观察终态并清理旧任务占位
        return;
      }
      // 任务已到终态：立即断开该任务残留的 SSE 连接（例如终态由对账先送达、原流仍挂起）。
      // 否则可重试失败绑定保留期间旧 controller 会被视为活跃，重试切回 processing 后
      // scanAndConnect 因 Map 已有条目而跳过重连，且旧流迟到的终态帧会覆盖新绑定。
      const stuckController = sseControllers.get(taskId);
      if (stuckController) {
        sseControllers.delete(taskId);
        stuckController.abort();
      }
      // 先喂全局完成跟踪：即使节点已删除 / 绑定已换绑，本标签页见过的任务成功仍可提醒
      observeTerminalGenerationTask(evt);
      if (!cur) {
        // 节点被删除：保留预生成事务与登记，撤销删除恢复 pending 绑定后终态重新落地；
        // 不能在此清掉快照中的进行中绑定或取消占位
        return;
      }
      if (curBinding?.taskId !== taskId) {
        // 节点仍在但已换绑到新任务：旧任务的净变化不属于该条目，取消其预留占位
        clearGeneratingBindingSnapshots(nodeId, taskId);
        popPreGenSnapshot(taskId);
        return;
      }
      const isVideoNode = cur.type === "video-node";
      const isTextNode = cur.type === "text-node";
      const t = i18n.t;
      // 同一任务同一轮次只弹一次失败通知（SSE 与对账可能先后送达同一终态）；
      // 重试下载会重置 startedAt，新一轮终态可再次通知。
      // 成功提醒由全局 GenerationSuccessNotifier 统一发出（含合并同批 / 后台计数 / 提示音）。
      const notifyErrorOnce = (payload: NotificationOptions) => {
        if (notifiedTasksRef.current.has(attemptKey)) return;
        notifiedTasksRef.current.add(attemptKey);
        notifRef.current.error({
          ...payload,
          key: `generation-result-${nodeId}-${taskId}-${curBinding?.startedAt ?? 0}`,
        });
      };

      // LLM 文本结果：从 resultText 更新 content
      if (evt.status === "completed" && evt.resultText) {
        const resultText = evt.resultText;
        const data = {
          content: textToTiptapHtml(resultText),
          plainText: resultText,
          taskBinding: undefined,
        };
        // 生成结果回填是程序化写回，不算用户操作（用户操作感知不应记录）
        runSuppressed(() => useCanvasStore.getState().updateNodeData(nodeId, data, undefined, {
          history: preGenHistoryOrigin(taskId),
          saveIntent: "immediate",
        }));
        discardPreGenSnapshot(taskId);
        return;
      }

      // 产物落库值为存储 key（resultKeys）；探测尺寸用的访问 URL 由 key 派生
      const completedKeys = evt.resultKeys ?? [];
      if (evt.status === "completed" && completedKeys.length) {
        const firstKey = completedKeys[0];
        // 节点尺寸不在此刻定死：保持生成前占位框当前尺寸，
        // 待异步探测到真实分辨率后，统一用 computeNodeSize(真实宽高) 落地（与上传同一算法）。
        // 一次性回填：图片 + 多图列表 + 产物大小 + 清除生成中状态（遮罩此时才消失）。
        // naturalWidth/naturalHeight 先置 0（标题栏暂不显示），节点尺寸保持占位框不变，
        // 异步探测到真实分辨率后再统一回填真实尺寸。
        // fileSize 由服务端终态事件直接给出（resultSizes 与 resultKeys 对齐），重新生成时覆盖旧值。
        const resultData = {
          src: firstKey,
          naturalWidth: 0, naturalHeight: 0,
          lockAspectRatio: true, taskBinding: undefined,
          source: "generate",
          fileSize: evt.resultSizes?.[0] ?? undefined,
          // 多图结果：>=2 张写入 multiResultKeys 进入堆叠/网格模式；否则清空，回到单图
          // （必须无条件处理，否则重新生成只返回 1 张时旧的 multiResultKeys 会残留，导致仍层叠）
          multiResultKeys: completedKeys.length >= 2 ? completedKeys : undefined,
          multiResultTotalCount: completedKeys.length >= 2 ? completedKeys.length : undefined,
        };
        runSuppressed(() => useCanvasStore.getState().updateNodeData(
          nodeId,
          resultData,
          undefined,
          { history: preGenHistoryOrigin(taskId), saveIntent: "immediate" },
        ));

        // 异步回填真实分辨率与节点尺寸：与上传共用 computeNodeSize(真实宽高) 同一算法，
        // 内容区比例与真实内容严格一致（无留白/无裁切）。与显示共享浏览器缓存，不双倍下载；
        // 失败/节点内容已变更时静默放弃。
        // 访问地址异步解析（S3 为签名直连），失败时静默放弃尺寸回填——不阻塞结果落地
        void resolveMediaUrlString(firstKey)
          .then((url) => loadMediaDimensions(url, isVideoNode))
          .then((dims) => {
            // effect 卸载后不再写 store（ disposed 只护 reconcile 路径，SSE 路径在此补防）
            if (disposed) return;
            if (dims.w <= 0 || dims.h <= 0) return;
            const s = useCanvasStore.getState();
            const n = s.nodes.find(x => x.id === nodeId);
            if (!n) return;
            if ((n.data as { src?: string }).src !== firstKey) return;
            if (isGenerating((n.data as MediaGenFields).taskBinding)) return;
            const natural = { naturalWidth: dims.w, naturalHeight: dims.h };
            const { width, height } = computeNodeSize(dims.w, dims.h);
            const style = { width, height };
            runSuppressed(() => s.updateNodeData(nodeId, natural, style, {
              history: preGenHistoryOrigin(taskId),
              saveIntent: "immediate",
            }));
          })
          .catch(() => {
            // 描述接口失败：尺寸回填放弃，节点仍以占位尺寸展示
          })
          .finally(() => {
            // 结果已通过本事务 origin 写入：即使探测期间节点被删除 / 重新生成，
            // 字段级补丁也不吸收其他条目的删除或新绑定，正常定稿保留结果撤销步
            discardPreGenSnapshot(taskId);
          });
        return;
      }

      // 下载失败且保存了上游结果链接：保留 failed 态 taskBinding，节点显示下载失败遮罩与「重试」按钮；
      // 刷新后遮罩与重试仍在，不设重试次数上限（由 GenerationDownloadFailedOverlay 负责点击重试）。
      if (evt.status === "failed" && evt.canRetryDownload === true) {
        const failedData = {
          taskBinding: {
            taskId,
            status: "failed" as const,
            pendingAction: curBinding?.pendingAction,
            startedAt: curBinding?.startedAt,
            errorCode: evt.errorCode,
            error: evt.error,
            retryable: true,
          },
        };
        useCanvasStore.getState().updateNodeData(
          nodeId,
          failedData,
          undefined,
          { history: preGenHistoryOrigin(taskId), saveIntent: "immediate" },
        );
        // 同一 taskId 的历史快照（含首轮失败条目 / 重试期间的编辑条目）统一刷新为最新失败绑定
        applyTaskBindingSnapshots(nodeId, taskId, failedData.taskBinding);
        // 失败可重试：首次生成定稿本轮条目（撤销移除失败绑定）；重试下载再次
        // 可重试失败取消重试占位，避免同一失败态换 startedAt 变成额外撤销步。
        finishRetryableFailurePreGenSnapshot(taskId);
        notifyErrorOnce({
          title: t(isVideoNode ? "generation.videoFailed" : isTextNode ? "generation.failed" : "generation.imageFailed"),
          description: createElement(TaskErrorDetail, {
            message: evt.error || evt.errorCode ? resolveTaskError(evt) : t("error.unknown"),
          }),
          placement: "bottomRight",
          duration: 15,
        });
        return;
      }

      // 失败 / 取消 / completed 但无结果（上游未回传 resultText/resultKeys）：
      // 三种情况都必须清理 taskBinding，否则节点永久停留在「生成中」遮罩，
      // 且 hasGeneratingNode() 会全局禁用撤销 / 重做，用户只能刷新页面才能恢复。
      useCanvasStore.getState().updateNodeData(nodeId, {
        taskBinding: undefined,
      }, undefined, { history: preGenHistoryOrigin(taskId), saveIntent: "immediate" });
      applyTaskBindingSnapshots(nodeId, taskId, undefined);
      if (evt.status === "cancelled" || evt.status === "failed") popPreGenSnapshot(taskId);
      else discardPreGenSnapshot(taskId);
      // 取消是用户主动操作，只清遮罩不弹「生成失败」——误导性通知比没有通知更糟
      if (evt.status === "cancelled") return;
      notifyErrorOnce({
        title: t(
          evt.status === "completed"
            ? "generation.failed"
            : isVideoNode ? "generation.videoFailed" : isTextNode ? "generation.failed" : "generation.imageFailed"
        ),
        description: createElement(TaskErrorDetail, {
          message: evt.error || evt.errorCode ? resolveTaskError(evt) : t("error.unknown"),
        }),
        placement: "bottomRight",
        duration: 15,
      });
    };

    const scanAndConnect = () => {
      const allNodes = useCanvasStore.getState().nodes;
      const projectId = getCanvasProjectId();
      // 清理 notifiedTasksRef：只保留当前节点中仍存在的任务轮次，避免 Set 无界增长
      const activeStreamTaskIds = new Set<string>();
      const activeNotifyKeys = new Set<string>();
      for (const n of allNodes) {
        const tb = (n.data as MediaGenFields).taskBinding;
        if (tb?.taskId) {
          activeNotifyKeys.add(notifyAttemptKey(tb.taskId, tb.startedAt));
          // 仅 pending/processing 需要保持 SSE；failed 绑定（含可重试下载失败）不应占用连接
          if (tb.status === "pending" || tb.status === "processing") {
            activeStreamTaskIds.add(tb.taskId);
            // 本标签页见到的运行中任务登记到全局完成跟踪：离开画布 / 切后台仍可收到完成提醒
            const kind = generationNoticeKindForNodeType(n.type);
            if (kind) {
              observeActiveGenerationTask({
                taskId: tb.taskId,
                kind,
                projectId,
                prompt: generationPromptFromNodeData(n.data),
              });
            }
          }
        }
      }
      for (const id of notifiedTasksRef.current) {
        if (!activeNotifyKeys.has(id)) notifiedTasksRef.current.delete(id);
      }
      // 终态去重键保留到容量上限：成功终态已清空 binding，不能按活动绑定立即清理，
      // 否则图片异步尺寸定稿期间迟到的重复终态仍可能 pop 活动预生成事务
      while (handledTerminalsRef.current.size > 500) {
        const oldest = handledTerminalsRef.current.values().next().value;
        if (oldest === undefined) break;
        handledTerminalsRef.current.delete(oldest);
      }
      // 任务已从画布消失（节点被删 / taskBinding 被清/换）：这些流已无人消费，
      // 但服务端会一直推送心跳，必须主动断开，否则连接与内存都挂着。
      //
      // ── GEN-02 生成任务生命周期语义（2026-09 定案，此处禁止加取消）──
      // 断开本地流 ≠ 取消任务。任务宿命独立于节点存亡：任务一旦提交，
      // 除非用户显式取消（cancelGenerationTask 的合法调用方只有生成面板的
      // 取消/重新生成入口，以及 useGenerationSubmit 提交窗口的 owner fencing），
      // worker 会一直执行到终态。删除节点只是解除消费关系——撤销复活节点时
      // taskBinding 随快照恢复，scanAndConnect 会按 taskId 重连续跑或补取终态，
      // 结果不丢。误删+撤销因此零浪费；即使不撤销，任务结果也保存在服务端。
      // 为什么不能在这里「节点消失即取消」：
      // 1. 切换项目时旧项目任务同样从画布消失（binding 随项目数据持久化，
      //    切回后继续消费），按消失取消会误杀正常任务；
      // 2. 平台协议当前均未声明取消端点（见 server/services/platform/protocols.ts），
      //    processing 阶段取消省不回积分，只会毁掉撤销复活的能力；
      // 3. 该语义与参考实现 open-ai-canvas-main 一致（其节点删除只清 UI 态，
      //    "A historical taskId is not a lock"）。
      // 语义锁定测试：__tests__/features/canvas/hooks/use-sse-task-monitor.test.ts
      // 「GEN-02 语义锁定」组。
      for (const [id, ctrl] of sseControllers) {
        if (activeStreamTaskIds.has(id)) continue;
        ctrl.abort();
        sseControllers.delete(id);
      }
      for (const node of allNodes) {
        const binding = (node.data as MediaGenFields).taskBinding;
        if (!binding?.taskId) continue;
        if (binding.status !== "pending" && binding.status !== "processing") continue;
        if (sseControllers.has(binding.taskId)) continue;

        const taskId = binding.taskId;
        const nodeId = node.id;
        const ctrl = new AbortController();
        sseControllers.set(taskId, ctrl);
        /** 收尾：先摘表再中断连接。
         *  只摘表不 abort 的话，未读完的流会一直挂着，且卸载时已无法找到它。 */
        const finish = () => {
          if (sseControllers.get(taskId) === ctrl) sseControllers.delete(taskId);
          ctrl.abort();
        };

        (async () => {
          // 看门狗：连接静默死亡（代理掐流 / 睡眠唤醒 / 网络切换）时 read() 永远挂起，
          // 任务完成后前台也不知道。30s 无任何字节即断开，交给扫描器重连并取快照。
          // 连接建立阶段（fetch 未返回）用更宽的 60s 预算，避免慢握手被误杀。
          let lastDataAt = Date.now();
          let connected = false;
          const watchdog = setInterval(() => {
            const budget = connected ? SSE_WATCHDOG_TIMEOUT_MS : SSE_CONNECT_TIMEOUT_MS;
            if (Date.now() - lastDataAt > budget) ctrl.abort();
          }, SSE_WATCHDOG_CHECK_MS);
          try {
            const res = await generationApi.streamGenerationTask(taskId, ctrl.signal);
            // 看门狗从收到响应头起算
            lastDataAt = Date.now();
            connected = true;
            if (!res.ok || !res.body) return;
            // 公共解析器单源；终态回调返回 false 即停（服务端推完即关流）
            await readSseStream(
              res.body,
              (_event, data) => {
                const evt = data as unknown as TaskStatusEvent;
                if (isTerminalTaskStatus(evt.status)) {
                  handleTerminal(nodeId, taskId, evt);
                  return false;
                }
              },
              { onActivity: () => { lastDataAt = Date.now(); } },
            );
          } catch { /* SSE 断开：扫描器稍后重连取快照 */ }
          finally {
            clearInterval(watchdog);
            finish();
          }
        })();
      }
    };

    // 对账兜底：页面重新可见 / 网络恢复时，按 DB 批量查询生成中任务的真实状态。
    // SSE 推送全部丢失（连接挂死期间任务完成、token 过期等）时，这是唯一能收敛状态的路径。
    const reconcile = async () => {
      const nodes = useCanvasStore.getState().nodes;
      const watching: { nodeId: string; taskId: string; startedAt: number | undefined }[] = [];
      for (const n of nodes) {
        const b = (n.data as MediaGenFields).taskBinding;
        if (b?.taskId && (b.status === "pending" || b.status === "processing")) {
          watching.push({ nodeId: n.id, taskId: b.taskId, startedAt: b.startedAt });
        }
      }
      if (watching.length === 0) return;
      try {
        // 服务端单次查询上限 TASK_STATUS_BATCH_LIMIT：超出的 id 分批并行请求后合并。
        // 单块失败只跳过该块——SSE 已死的场景下对账是唯一恢复路径，
        // 一次瞬时 502 不能把已拿到的其余块结果一并丢掉。
        const ids = [...new Set(watching.map(w => w.taskId))];
        const byId = new Map<string, TaskStatusEvent>();
        const chunkResults = await Promise.allSettled(
          Array.from({ length: Math.ceil(ids.length / TASK_STATUS_BATCH_LIMIT) }, (_, i) =>
            generationApi.fetchTasksStatus(ids.slice(i * TASK_STATUS_BATCH_LIMIT, (i + 1) * TASK_STATUS_BATCH_LIMIT))
          )
        );
        if (disposed) return;
        for (const chunk of chunkResults) {
          // 非 2xx / 网络失败在 api() 内抛错，allSettled 已归为 rejected 跳过
          if (chunk.status !== "fulfilled") continue;
          const events = chunk.value;
          if (!Array.isArray(events)) continue;
          for (const t of events) {
            byId.set(t.taskId, t);
          }
        }
        for (const { nodeId, taskId, startedAt } of watching) {
          const evt = byId.get(taskId);
          if (!evt || !isTerminalTaskStatus(evt.status)) continue;
          // 请求在途期间节点绑定可能已换绑 / 重试（startedAt 变化）：
          // 对账返回的是旧轮次终态，不得覆盖当前轮次绑定
          const current = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
          const currentBinding = current
            ? (current.data as MediaGenFields).taskBinding
            : undefined;
          if (
            !currentBinding ||
            currentBinding.taskId !== taskId ||
            currentBinding.startedAt !== startedAt
          ) {
            continue;
          }
          handleTerminal(nodeId, taskId, evt);
        }
      } catch { /* 网络不可达：等下次对账 */ }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void reconcile();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", reconcile);
    cleanupListeners = () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", reconcile);
    };

    scanAndConnect();
    timer = setInterval(scanAndConnect, 3000);

    return () => {
      disposed = true;
      if (timer) clearInterval(timer);
      cleanupListeners?.();
      for (const ctrl of sseControllers.values()) ctrl.abort();
      sseControllers.clear();
    };
  }, []);
}
