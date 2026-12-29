/**
 * 画布 Agent 消息流 hook。
 * 负责发起流式请求、增量拼接回复、解析并执行工具调用、
 * 回传本轮全部工具结果并继续流式接收，直到无工具调用为止。
 * 前端不管理消息历史，后端全权负责上下文构建；
 * 画布状态快照随用户消息与工具续轮上传，模型在任何一轮看到的都是画布最新状态。
 *
 * ── 回合世代令牌（AGENT-06 根因修复）──
 * streamingRef / isStreaming / abortRef / 空占位清理是跨回合共享的生命周期状态。
 * 旧实现里「失效事件」与「回合自身的 finally」都无条件写它们：回合 A 被停止后，
 * 其异步续体（abort 拒绝要穿过浏览器内部任务边界，到达时机不保证）可能晚于新回合
 * B 启动——A 的 finally 会复位 B 的流式状态、清掉 B 的空占位（此后 B 的 delta 按
 * id 查找落空被静默丢弃，整轮输出丢失）、把 A 的错误渲染进 B 的气泡；续轮循环
 * 守卫读共享标志 streamingRef 还会被 B 翻回 true，把已停止的 A 复活成僵尸回合，
 * 继续执行工具并用新 AbortController 覆写 abortRef（停止按钮从此 abort 不到 B）。
 *
 * 现在每次 sendChat 捕获发起时的世代号 turnGen，一个异步回合续体只允许修改属于
 * 自己的生命周期状态：
 * - 失效事件（stopStream：手动停止 / 新对话 / 切会话 / 切项目统一走它）递增世代
 *   并同步完成全局复位，是唯一允许在世代失配下写共享状态的一方；
 * - 回合自身的 finally / catch 错误渲染 / 占位清理一律先校验世代，失配即整体
 *   跳过——旧续体在结构上失格，而非时序上碰巧没赶上；
 * - abortRef 只在世代校验通过后才允许覆写，恒指向当前活跃回合的控制器。
 */
"use client";

import { deriveAgentSessionTitle } from "@leosa/shared/agent";
import { useCallback, useEffect, useRef, useState } from "react";

import { agentApi } from "@/features/canvas/agent/api";
import { useAgentSessions } from "@/features/canvas/agent/hooks/use-agent-sessions";
import { getCanvasAgentRuntime } from "@/features/canvas/agent/Runtime";
import { serializeCanvasState } from "@/features/canvas/agent/tools/canvas-state";
import { executeCanvasToolCall } from "@/features/canvas/agent/tools/executors";
import { PROMOTE_TEXT_TOOLS } from "@/features/canvas/agent/tools/Meta";
import type {
  AgentToolCall,
  ChatMessage,
  ConfirmDecision,
  PendingConfirmation,
  ToolCallView,
} from "@/features/canvas/agent/types";
import { drainUserActions } from "@/features/canvas/agent/user-action-tracker";
import { applyConfirmSelections, collectConfirmTargetNodeIds, expandGroupDeletionIds } from "@/features/canvas/agent/utils/confirm-selection";
import { markDirtyImmediate, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { beginHistoryTransaction, cancelHistoryTransaction, commitHistoryTransaction, withHistoryToken } from "@/features/canvas/stores/history-recorder";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import { resolveResponseError } from "@/lib/api/error-message";
import i18n from "@/lib/i18n/config";
import { readSseStream } from "@/lib/sse";

/** 工具续轮上限：防止模型反复调用失败工具造成死循环 */
const MAX_TOOL_ROUNDS = 12;

/** 需要用户确认后才执行的工具（提议-确认流程）：破坏性删除类与全画布重排 */
const CONFIRM_REQUIRED_TOOLS = new Set(["delete_nodes", "delete_edges", "arrange_canvas"]);

/** 回合撤销记录：回合推送历史条目成功后登记，供末尾 section 渲染「撤销此轮」按钮 */
interface TurnUndoRecord {
  turnId: string;
  version: number;
}

/** 前端 read 空闲超时：超时 cancel reader 并 reject（公共解析器 readTimeoutMs） */
const FRONTEND_READ_TIMEOUT_MS = 120_000;

/**
 * 高层对话封装：管理消息 + SSE 解析 + 工具续轮。
 * 会话管理委托给 useAgentSessions，本 hook 只关注消息流和工具续轮。
 */
export function useCanvasAgentStream(model: string, optionId: string, projectId?: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef(false);
  /**
   * 回合世代令牌：sendChat 发起时递增并捕获快照；失效事件（stopStream，含
   * 手动停止 / 新对话 / 切会话 / 切项目）再次递增世代使在途回合全部失格。
   * 世代失配的续体不得读写任何共享生命周期状态（见文件头 AGENT-06 说明）。
   */
  const turnGenRef = useRef(0);

  const appendMessage = useCallback((msg: ChatMessage) => {
    setMessages((prev) => [...prev, msg]);
  }, []);

  /** 给指定 assistant 气泡补一条说明文字（已有内容则追加，无则直接写入） */
  const patchNote = useCallback((id: string, note: string) => {
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === id);
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = { ...next[idx], content: next[idx].content ? `${next[idx].content}\n\n${note}` : note };
      return next;
    });
  }, []);

  const clearPendingPlaceholders = useCallback(() => {
    setMessages((prev) => prev.filter((m) => !(m.role === "assistant" && !m.content && !m.toolCalls)));
  }, []);

  // ── 提议-确认：删除类/整理画布工具先等用户确认再执行 ──
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const confirmResolveRef = useRef<((decision: ConfirmDecision) => void) | null>(null);

  // ── 回合撤销：最近一次成功入栈的回合记录（末尾 section 的「撤销此轮」按钮） ──
  const [lastTurnUndo, setLastTurnUndo] = useState<TurnUndoRecord | null>(null);

  /** 用户在确认卡片上提交决定；停止对话/新对话/切会话也走此兜底（视为拒绝） */
  const respondToConfirm = useCallback((decision: ConfirmDecision) => {
    const resolve = confirmResolveRef.current;
    confirmResolveRef.current = null;
    setPendingConfirm(null);
    // 蒙层清理唯一收口：批准/取消/停止/新对话/切会话都经过这里（幂等）
    useCanvasStore.getState().clearAgentPreview();
    resolve?.(decision);
  }, []);

  /** 挂起确认卡片并等待用户决定：设置画布幻影蒙层并聚焦目标节点 */
  const requestConfirmation = useCallback((calls: AgentToolCall[]) => {
    return new Promise<ConfirmDecision>((resolve) => {
      const nodes = useCanvasStore.getState().nodes;
      const targetNodeIds = collectConfirmTargetNodeIds(calls, nodes);
      if (targetNodeIds.length > 0) {
        useCanvasStore.getState().setAgentPreview(targetNodeIds);
        getCanvasAgentRuntime()?.focusNodes(targetNodeIds);
      }
      confirmResolveRef.current = resolve;
      setPendingConfirm({
        id: crypto.randomUUID(),
        // 勾选卡按「实际删除集合」呈现：delete_nodes 的组 id 展开为组 + 全体成员
        // （容器型语义，删组连带成员），回写时 applyConfirmSelections 再按勾选翻译
        calls: calls.map((c) => {
          if (c.name !== "delete_nodes") return { id: c.id, name: c.name, args: JSON.stringify(c.args) };
          const listed = Array.isArray((c.args as { nodeIds?: unknown }).nodeIds)
            ? (c.args as { nodeIds: unknown[] }).nodeIds.filter((x): x is string => typeof x === "string")
            : [];
          return {
            id: c.id,
            name: c.name,
            args: JSON.stringify({ ...c.args, nodeIds: expandGroupDeletionIds(nodes, listed) }),
          };
        }),
        targetNodeIds,
      });
    });
  }, []);

  /**
   * 统一失效入口：手动停止、新对话、切会话（loadHistory 前后各一次）、切项目
   * 全部经此收口。递增世代使所有在途回合续体失格，并同步完成全局复位——
   * 世代递增与全局复位必须成对出现，失配续体迟到的 finally 依赖这一点
   * 跳过清理（否则 streamingRef 将永久卡在 true）。
   */
  const stopStream = useCallback(() => {
    turnGenRef.current += 1;
    abortRef.current?.abort();
    streamingRef.current = false;
    setIsStreaming(false);
    clearPendingPlaceholders();
    respondToConfirm({ approved: false });
  }, [clearPendingPlaceholders, respondToConfirm]);

  // 组件卸载时中止在途请求并使回合失格，避免卸载后的响应/续轮继续消费
  useEffect(() => () => stopStream(), [stopStream]);

  const sessions = useAgentSessions({
    onClearMessages: () => setMessages([]),
    onStopStream: stopStream,
    onLoadMessages: (loaded: ChatMessage[]) => setMessages(loaded),
    projectId,
  });

  /** 发起单次流式请求（初始消息或工具结果续轮），解析 SSE 事件。
      占位气泡由 sendChat 统一预创建并传入 id——本函数只 patch、不新建。 */
  const runStream = useCallback(
    async (
      res: Response,
      placeholderId: string
    ): Promise<{ hasTool: boolean; toolCalls: ToolCallView[]; assistantId: string; text: string }> => {
      if (!res.ok) throw new Error(await resolveResponseError(res, "agent.request_failed"));
      if (!res.body) throw new Error(i18n.t("error.parse_failed"));

      let accText = "";
      let accToolCalls: ToolCallView[] = [];
      let doneHasTool = false;

      const assistantId = placeholderId;

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === assistantId);
          if (idx === -1) return prev;
          const next = [...prev];
          next[idx] = { ...next[idx], ...patch };
          return next;
        });
      };

      // 公共解析器单源；error 事件抛错中断读取（reader 由解析器 finally 释放）
      await readSseStream(
        res.body,
        (event, parsed) => {
          if (event === "delta") {
            const delta = typeof parsed.delta === "string" ? parsed.delta : "";
            accText += delta;
            patchAssistant({ content: accText });
          } else if (event === "tool_call") {
            accToolCalls.push({
              id: typeof parsed.id === "string" ? parsed.id : "",
              name: typeof parsed.name === "string" ? parsed.name : "",
              args: typeof parsed.args === "string" ? parsed.args : JSON.stringify(parsed.args ?? {}),
              ...(typeof parsed.label === "string" ? { label: parsed.label } : {}),
            });
          } else if (event === "done") {
            const toolCalls = Array.isArray(parsed.toolCalls)
              ? (parsed.toolCalls as Record<string, unknown>[])
              : [];
            doneHasTool = toolCalls.length > 0;
            if (doneHasTool) {
              accToolCalls = toolCalls.map((t) => ({
                id: typeof t.id === "string" ? t.id : "",
                name: typeof t.name === "string" ? t.name : "",
                args: typeof t.args === "string" ? t.args : JSON.stringify(t.args ?? {}),
                ...(typeof t.label === "string" ? { label: t.label } : {}),
              }));
            }
          } else if (event === "error") {
            // 结构化错误码优先走本地化文案；无码或未收录时原样展示上游文案
            const localized =
              typeof parsed.errorCode === "string" && i18n.exists(`error.${parsed.errorCode}`)
                ? i18n.t(`error.${parsed.errorCode}`)
                : null;
            const errMsg = localized ?? (typeof parsed.error === "string" ? parsed.error : i18n.t("agent.chatFailed"));
            patchAssistant({ content: `⚠ ${errMsg}`, error: true });
            throw new Error(errMsg);
          }
        },
        { readTimeoutMs: FRONTEND_READ_TIMEOUT_MS },
      );

      if (accToolCalls.length > 0) patchAssistant({ toolCalls: accToolCalls });
      return { hasTool: doneHasTool, toolCalls: accToolCalls, assistantId, text: accText };
    },
    []
  );

  /** 发送一条用户消息并驱动整个对话（含工具续轮） */
  const sendChat = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || streamingRef.current) return;

      // 登记本回合世代：此后本续体的一切生命周期写入都以世代校验为前提
      const turnGen = ++turnGenRef.current;
      const isMyTurn = () => turnGenRef.current === turnGen;

      const turnId = crypto.randomUUID();
      appendMessage({ id: crypto.randomUUID(), role: "user", content: trimmed, turnId });

      // 先置 streaming，防止 ensureSession 等待期间重复发送或再次进入
      streamingRef.current = true;
      setIsStreaming(true);

      // 会话初始标题与服务端首条消息自动标题共用同一派生规则
      const sessionId = await sessions.ensureSession(deriveAgentSessionTitle(trimmed));
      // 等待期间被 新对话 / 停止 / 切会话 / 切项目 失效：失效方已完成全局复位，
      // 本续体已失格，静默退出——世代失配后连 streamingRef 都不能再碰
      if (!isMyTurn()) return;
      if (!sessionId) {
        // 本回合自身的会话创建失败（回合仍然在位）：恢复非流式状态
        streamingRef.current = false;
        setIsStreaming(false);
        return;
      }

      // ★ 提前创建 assistant 占位，"思考中…" 立即出现
      const placeholderId = crypto.randomUUID();
      appendMessage({ id: placeholderId, role: "assistant", content: "", turnId });

      // 整个回合的画布变更合并为一次历史快照（agent 一批操作 = 用户一次撤销）。
      // 快照在首次要执行画布工具时拍下并「即时入栈」：入栈先于任何工具写入，
      // 与用户回合中途的编辑入栈按时间自然交错，栈序始终单调（若回合末统一入栈，
      // 更旧的回合快照会压到用户中途快照之上，一次撤销吞掉用户编辑、再按一次
      // 时间倒流）。回合结束（含中途出错/停止）时若未产生任何画布变更，按 token
      // 取消活动占位条目，不留无效撤销步。
      const turn = {
        token: null as object | null,
        /** 占位时的历史版本号：回合撤销按钮以「版本未变」判定记录仍有效 */
        pushVersion: 0,
        mutated: false,
      };
      const ensureTurnSnapshot = () => {
        if (turn.token) return;
        // 首个工具前立即占位：后续用户中途编辑压在其上（栈序单调）；工具写入以
        // 本回合 token 为作用域归入同一条目
        turn.token = beginHistoryTransaction({ reserve: true, absorbSkip: true });
        turn.pushVersion = useHistoryStore.getState().version;
      };
      const finishTurnHistory = () => {
        if (!turn.token) return;
        if (!turn.mutated) {
          cancelHistoryTransaction(turn.token);
          return;
        }
        commitHistoryTransaction(turn.token);
        // 回合已失格（停止 / 新对话 / 切会话）：已执行工具产生的条目留在通用撤销栈中
        // 供 Ctrl+Z 回退，但绝不再登记为「最近回合撤销」，否则旧回合迟到收尾会覆盖
        // 新回合的 lastTurnUndo，让新回合的撤销按钮指向旧条目。
        if (!isMyTurn()) return;
        setLastTurnUndo({ turnId, version: turn.pushVersion });
      };

      try {
        // 初始流式请求：随消息上传画布状态快照
        const ctrl = new AbortController();
        // 上方世代校验与本行之间无 await：单线程下不可能失配，
        // abortRef 恒指向当前活跃回合的控制器
        abortRef.current = ctrl;
        const res = await agentApi.streamAgent({
          sessionId,
          projectId,
          model,
          optionId,
          content: trimmed,
          canvasState: serializeCanvasState(),
          // 自上一条消息以来用户在画布上的操作 diff（取走即清空）
          userActions: drainUserActions(),
          signal: ctrl.signal,
        });

        // 迟到响应（abort 被网络层/mock 忽略时响应仍可能送达）：本回合已失效，
        // 响应整体丢弃——占位已由失效事件清理，本续体无权再做任何事
        if (!isMyTurn()) return;
        let result = await runStream(res, placeholderId);

        // 工具续轮循环
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          // 守卫必须读本回合世代而非共享 streamingRef：后者会被新回合置回
          // true，读它会把已停止的本回合复活成僵尸（继续执行工具、覆写 abortRef）
          if (!isMyTurn()) break;
          if (!result.hasTool) {
            if (!result.text && !result.toolCalls.length) {
              // setState updater 是延迟执行的：result 在后续轮次会被重新赋值，
              // 闭包必须捕获本轮 id 快照，否则会删错消息
              const finishedId = result.assistantId;
              setMessages((prev) => prev.filter((m) => m.id !== finishedId));
            }
            break;
          }

          // 回复型工具（promoteTextToContent）由前端直接展示为回复文本，不进画布执行器
          const toolCalls = result.toolCalls.map((c) => {
            let args: Record<string, unknown> = {};
            try {
              args = JSON.parse(c.args || "{}") as Record<string, unknown>;
            } catch { /* 参数不合法时按空对象处理，执行器会给错误提示 */ }
            return { id: c.id, name: c.name, args };
          });
          const displayCalls = toolCalls.filter((c) => !PROMOTE_TEXT_TOOLS.has(c.name));
          const messageUserCalls = toolCalls.filter((c) => PROMOTE_TEXT_TOOLS.has(c.name));

          for (const c of messageUserCalls) {
            const text0 = typeof c.args.text === "string" ? c.args.text.trim() : "";
            if (text0) {
              // setState updater 延迟执行时 result 已被下一轮重新赋值，
              // 必须捕获本轮 assistantId 快照，否则回复文本提升到错误消息上（idx -1 静默丢失）
              const promotedId = result.assistantId;
              setMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === promotedId);
                if (idx === -1) {
                  return [...prev, { id: promotedId, role: "assistant" as const, content: text0 }];
                }
                const next = [...prev];
                next[idx] = { ...next[idx], content: text0 };
                return next;
              });
            }
          }

          // 执行画布工具（message_user 之外）；删除类/整理画布操作先请求用户确认（提议-确认）
          const preSnapshot = displayCalls.length > 0;
          if (preSnapshot) ensureTurnSnapshot();
          const autoCalls = displayCalls.filter((c) => !CONFIRM_REQUIRED_TOOLS.has(c.name));
          const confirmCalls = displayCalls.filter((c) => CONFIRM_REQUIRED_TOOLS.has(c.name));
          const results = autoCalls.map((call) =>
            turn.token ? withHistoryToken(turn.token, () => executeCanvasToolCall(call)) : executeCanvasToolCall(call),
          );
          if (results.some((r) => r.mutated)) {
            // 规则 2.7：工具轮次只要有画布变更（mutated）即触发一次保存意图，覆盖只写 store
            // 不发意图的路径（如 connect_nodes 仅 setEdges）。执行后立即触发，不等后续确认
            // 弹窗或流式续轮——等待期间停止 / 异常导致回合中断也不丢失保存意图。
            turn.mutated = true;
            markDirtyImmediate();
          }
          if (confirmCalls.length > 0) {
            const decision = await requestConfirmation(confirmCalls);
            // 等待确认期间被 新对话/停止/切换 会话失效则不再续轮：
            // 按本回合世代判断，共享 streamingRef 已会被新回合翻回 true
            if (!isMyTurn()) break;
            if (decision.approved) {
              const { calls: execCalls, skipped, dropped } = applyConfirmSelections(
                confirmCalls,
                decision.selections,
                useCanvasStore.getState().nodes,
              );
              const confirmedResults = execCalls.map((call) =>
                turn.token ? withHistoryToken(turn.token, () => executeCanvasToolCall(call)) : executeCanvasToolCall(call),
              );
              // 被勾掉的子项在结果文本里说明，供模型了解只执行了勾选部分
              for (const r of confirmedResults) {
                const n = skipped[r.toolCallId] ?? 0;
                results.push(n > 0 ? { ...r, content: `用户跳过了其中 ${n} 项，仅执行勾选部分。\n${r.content}` } : r);
              }
              for (const id of dropped) {
                results.push({ toolCallId: id, content: "用户取消了此操作的全部勾选项，未执行。", mutated: false, skipped: true });
              }
              if (confirmedResults.some((r) => r.mutated)) {
                turn.mutated = true;
                markDirtyImmediate();
              }
              appendMessage({
                id: crypto.randomUUID(),
                role: "system",
                content: "",
                turnId,
                confirmResult: {
                  approved: true,
                  executedCount: confirmedResults.length,
                  skippedCount: Object.values(skipped).reduce((a, b) => a + b, 0),
                },
              });
            } else {
              for (const c of confirmCalls) {
                results.push({ toolCallId: c.id, content: "用户拒绝了此操作，未执行。", mutated: false, skipped: true });
              }
              appendMessage({
                id: crypto.randomUUID(),
                role: "system",
                content: "",
                turnId,
                confirmResult: { approved: false, executedCount: 0, skippedCount: 0 },
              });
            }
          }
          // message_user 的结果单独回传（text 为空时如实告知模型）
          for (const c of messageUserCalls) {
            const text0 = typeof c.args.text === "string" ? c.args.text.trim() : "";
            results.push({
              toolCallId: c.id,
              content: text0 ? "消息已展示给用户。" : "text 参数为空，消息未展示。",
              mutated: false,
            });
          }
          if (results.length === 0) break;

          // 展示 tool 结果消息
          for (const r of results) {
            appendMessage({
              id: crypto.randomUUID(),
              role: "tool",
              content: r.content,
              toolCallId: r.toolCallId,
              failed: r.failed,
              skipped: r.skipped,
              turnId,
            });
          }

          // 回传本轮全部工具结果，后端自动续轮
          const nextPlaceholderId = crypto.randomUUID();
          appendMessage({ id: nextPlaceholderId, role: "assistant", content: "", turnId });

          const ctrl2 = new AbortController();
          // 循环顶部/确认后的世代校验到这里全部同步：失配续体进不了本行，
          // abortRef 不会被僵尸回合覆写（否则停止按钮将 abort 不到活跃回合）
          abortRef.current = ctrl2;
          const res2 = await agentApi.submitToolResults({
            sessionId,
            projectId,
            model,
            optionId,
            results: results.map((r) => ({ toolCallId: r.toolCallId, result: r.content })),
            // 续轮重发最新快照：工具刚改过画布，模型必须基于执行后的状态续做
            canvasState: serializeCanvasState(),
            // 续轮等待期间用户的增量操作（对齐 tldraw：agent 多轮期间改动可见）
            userActions: drainUserActions(),
            signal: ctrl2.signal,
          });

          // 迟到的续轮响应：本回合已失效，丢弃响应（下一轮守卫同样会拦，
          // 这里提前退出避免无意义的 result 读取）
          if (!isMyTurn()) break;
          result = await runStream(res2, nextPlaceholderId);
        }
        // 轮数打满仍有工具调用：明确收尾，避免气泡永远挂着未执行的 chip
        //（仅本回合仍在位时；失配续体连这条提示也无权写）
        if (isMyTurn() && result.hasTool) {
          patchNote(result.assistantId, i18n.t("agent.toolRoundLimitReached"));
        }
        finishTurnHistory();
      } catch (err: unknown) {
        finishTurnHistory();
        const isAbort = err instanceof Error && err.name === "AbortError";
        // 错误渲染前校验世代：旧回合迟到的错误绝不写进（可能已属于新回合的）
        // 空占位气泡——世代失配时本回合的错误随回合一起作废
        if (!isAbort && isMyTurn()) {
          const msg = err instanceof Error ? err.message : i18n.t("agent.chatFailed");
          // 错误只渲染到气泡内：patch 最后一个空的 assistant 占位
          setMessages((prev) => {
            const next = [...prev];
            for (let i = next.length - 1; i >= 0; i--) {
              if (next[i].role === "assistant" && !next[i].content && !next[i].toolCalls) {
                next[i] = { ...next[i], content: `⚠ ${msg}`, error: true };
                break;
              }
            }
            return next;
          });
        }
      } finally {
        // 世代失配 = 失效事件已同步复位过全局状态，本续体不得再碰：
        // 旧回合的迟到 finally 复位新回合的 streamingRef / 清掉新回合的占位，
        // 正是 AGENT-06 的根因路径
        if (isMyTurn()) {
          streamingRef.current = false;
          setIsStreaming(false);
          clearPendingPlaceholders();
        }
      }
    },
    [appendMessage, patchNote, clearPendingPlaceholders, sessions, runStream, model, optionId, projectId, requestConfirmation]
  );

  return {
    messages,
    isStreaming,
    chatId: sessions.chatId,
    chatTitle: sessions.chatTitle,
    sendChat,
    stopStream,
    newChat: sessions.newChat,
    loadHistory: sessions.loadHistory,
    renameChat: sessions.renameChat,
    sessions: sessions.sessions,
    loadSessions: sessions.loadSessions,
    deleteChat: sessions.deleteChat,
    /** 提议-确认：待用户确认的删除类工具调用 */
    pendingConfirm,
    respondToConfirm,
    /** 回合撤销：最近一次成功入栈的回合记录 */
    lastTurnUndo,
  };
}
