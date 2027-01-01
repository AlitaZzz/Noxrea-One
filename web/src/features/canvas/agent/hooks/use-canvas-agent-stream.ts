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
import { stableStringify } from "@leosa/shared/canvas-snapshot";
import { useCallback, useEffect, useRef, useState } from "react";

import { agentApi } from "@/features/canvas/agent/api";
import { useAgentSessions } from "@/features/canvas/agent/hooks/use-agent-sessions";
import { serializeCanvasState } from "@/features/canvas/agent/tools/canvas-state";
import { executeCanvasToolCallAsync } from "@/features/canvas/agent/tools/executors";
import { PROMOTE_TEXT_TOOLS } from "@/features/canvas/agent/tools/Meta";
import type {
  ChatMessage,
  PendingQuestion,
  QuestionAnswer,
  ToolCallView,
} from "@/features/canvas/agent/types";
import { drainUserActions } from "@/features/canvas/agent/user-action-tracker";
import { getCanvasSnapshotHash } from "@/features/canvas/commands/snapshot";
import { markDirtyImmediate } from "@/features/canvas/stores/canvas-store";
import { beginHistoryTransaction, cancelHistoryTransaction, commitHistoryTransaction, type HistoryOrigin } from "@/features/canvas/stores/history-recorder";
import { resolveResponseError } from "@/lib/api/error-message";
import i18n from "@/lib/i18n/config";
import { readSseStream } from "@/lib/sse";

/** 工具续轮上限：防止模型反复调用失败工具造成死循环 */
const MAX_TOOL_ROUNDS = 12;

/** 本轮只读调用总预算：超过后返回 readLoopGuard 回执，不执行读取。 */
const MAX_READ_CALLS_PER_TURN = 8;

/** 回合撤销记录：回合推送历史条目成功后登记，供末尾 section 渲染「撤销此轮」按钮 */
interface TurnUndoRecord {
  turnId: string;
  /** 回合历史条目 token：仅当它仍是 undo 栈顶时「撤销此轮」才有效 */
  token: object;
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
    setMessages((prev) => prev.filter((m) => !(m.role === "assistant" && !m.content && !m.toolCalls && !m.reasoning)));
  }, []);

  // ── ask_user：向用户提出结构化问题并等待回答 ──
  const [pendingQuestion, setPendingQuestion] = useState<PendingQuestion | null>(null);
  const questionResolveRef = useRef<((answer: QuestionAnswer) => void) | null>(null);

  // ── 回合撤销：最近一次成功入栈的回合记录（末尾 section 的「撤销此轮」按钮） ──
  const [lastTurnUndo, setLastTurnUndo] = useState<TurnUndoRecord | null>(null);

  /** 用户提交问卷回答；停止对话/新对话/切会话走兜底（视为跳过） */
  const respondToQuestion = useCallback((answer: QuestionAnswer) => {
    const resolve = questionResolveRef.current;
    questionResolveRef.current = null;
    setPendingQuestion(null);
    resolve?.(answer);
  }, []);

  const requestQuestion = useCallback((callId: string, args: Record<string, unknown>) => {
    return new Promise<QuestionAnswer>((resolve) => {
      const rawOptions = Array.isArray(args.options) ? args.options : [];
      const options = rawOptions
        .filter((o): o is Record<string, unknown> => !!o && typeof o === "object")
        .map((o, index) => ({
          id: typeof o.id === "string" ? o.id : String(index + 1),
          label: typeof o.label === "string" ? o.label : "",
          ...(typeof o.description === "string" ? { description: o.description } : {}),
        }))
        .filter((o) => o.label.length > 0);
      questionResolveRef.current = resolve;
      setPendingQuestion({
        id: crypto.randomUUID(),
        toolCallId: callId,
        question: typeof args.question === "string" ? args.question : "请补充信息",
        options,
        multiple: args.multiple === true,
        allowFreeText: args.allowFreeText === true || options.length === 0,
        skippable: args.skippable === true,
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
    respondToQuestion({ skipped: true, selected: [] });
  }, [clearPendingPlaceholders, respondToQuestion]);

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
      placeholderId: string,
      isActive: () => boolean,
    ): Promise<{ hasTool: boolean; toolCalls: ToolCallView[]; assistantId: string; text: string; reasoning: string }> => {
      if (!res.ok) throw new Error(await resolveResponseError(res, "agent.request_failed"));
      if (!res.body) throw new Error(i18n.t("error.parse_failed"));

      let accText = "";
      let accReasoning = "";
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
          // 停止 / 新对话 / 切会话后旧流仍可能收到迟到事件：失格流不得再改任何消息
          if (!isActive()) return;
          if (event === "delta") {
            const delta = typeof parsed.delta === "string" ? parsed.delta : "";
            accText += delta;
            patchAssistant({ content: accText });
          } else if (event === "reasoning") {
            const delta = typeof parsed.delta === "string" ? parsed.delta : "";
            if (delta) {
              accReasoning += delta;
              patchAssistant({ reasoning: accReasoning });
            }
          } else if (event === "tool_call") {
            accToolCalls.push({
              id: typeof parsed.id === "string" ? parsed.id : "",
              name: typeof parsed.name === "string" ? parsed.name : "",
              args: typeof parsed.args === "string" ? parsed.args : JSON.stringify(parsed.args ?? {}),
              ...(typeof parsed.label === "string" ? { label: parsed.label } : {}),
              ...(parsed.execute === "server" ? { execute: "server" as const } : {}),
              ...(typeof parsed.kind === "string" ? { kind: parsed.kind as ToolCallView["kind"] } : {}),
            });
          } else if (event === "tool_result") {
            const resultId = typeof parsed.toolCallId === "string" ? parsed.toolCallId : "";
            if (resultId) {
              setMessages((prev) => [
                ...prev,
                {
                  id: crypto.randomUUID(),
                  role: "tool",
                  content: typeof parsed.result === "string" ? parsed.result : "",
                  toolCallId: resultId,
                  failed: parsed.failed === true,
                },
              ]);
            }
          } else if (event === "done") {
            const toolCalls = Array.isArray(parsed.toolCalls)
              ? (parsed.toolCalls as Record<string, unknown>[])
              : [];
            doneHasTool = toolCalls.length > 0;
            if (doneHasTool) {
              const doneCalls = toolCalls.map((t) => ({
                id: typeof t.id === "string" ? t.id : "",
                name: typeof t.name === "string" ? t.name : "",
                args: typeof t.args === "string" ? t.args : JSON.stringify(t.args ?? {}),
                ...(typeof t.label === "string" ? { label: t.label } : {}),
                ...(t.execute === "server" ? { execute: "server" as const } : {}),
                ...(typeof t.kind === "string" ? { kind: t.kind as ToolCallView["kind"] } : {}),
                ...(t.resolved === true ? { resolved: true } : {}),
              }));
              // 服务端内部续轮可能先通过 tool_call 下发过服务端工具调用，再在最终 done 里
              // 只带本轮客户端调用；按 id 合并并让 done 版本覆盖（补全 resolved 等标记），
              // 否则已执行的工具行会在实时 UI 中消失，只留下失配的 tool 结果消息。
              const doneById = new Map(doneCalls.filter((call) => call.id).map((call) => [call.id, call]));
              const merged: ToolCallView[] = [];
              const seen = new Set<string>();
              for (const call of accToolCalls) {
                const next = (call.id && doneById.get(call.id)) || call;
                if (next.id && seen.has(next.id)) continue;
                if (next.id) seen.add(next.id);
                merged.push(next);
              }
              for (const call of doneCalls) {
                if (call.id && seen.has(call.id)) continue;
                if (call.id) seen.add(call.id);
                merged.push(call);
              }
              accToolCalls = merged;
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
      return { hasTool: doneHasTool, toolCalls: accToolCalls, assistantId, text: accText, reasoning: accReasoning };
    },
    []
  );

  /** 发送一条用户消息并驱动整个对话（含工具续轮） */
  const sendChat = useCallback(
    async (
      text: string,
      options?: {
        refImages?: string[];
        refVideos?: string[];
        refAudios?: string[];
        thinkingLevel?: string;
      },
    ) => {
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
        mutated: false,
      };
      const readCache = new Map<string, { content: string; snapshotHash: string }>();
      const readReplayCounts = new Map<string, number>();
      let readCallCount = 0;
      const ensureTurnSnapshot = () => {
        if (turn.token) return;
        // 首个工具前立即占位：后续用户中途编辑压在其上（栈序单调）；工具写入以
        // 本回合 token 为作用域归入同一条目
        turn.token = beginHistoryTransaction({ reserve: true });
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
        setLastTurnUndo({ turnId, token: turn.token });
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
          refImages: options?.refImages,
          refVideos: options?.refVideos,
          refAudios: options?.refAudios,
          thinkingLevel: options?.thinkingLevel,
          canvasState: serializeCanvasState(),
          // 自上一条消息以来用户在画布上的操作 diff（取走即清空）
          userActions: drainUserActions(),
          signal: ctrl.signal,
        });

        // 迟到响应（abort 被网络层/mock 忽略时响应仍可能送达）：本回合已失效，
        // 响应整体丢弃——占位已由失效事件清理，本续体无权再做任何事
        if (!isMyTurn()) return;
        let result = await runStream(res, placeholderId, isMyTurn);

        // 工具续轮循环
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          // 守卫必须读本回合世代而非共享 streamingRef：后者会被新回合置回
          // true，读它会把已停止的本回合复活成僵尸（继续执行工具、覆写 abortRef）
          if (!isMyTurn()) break;
          if (!result.hasTool) {
            if (!result.text && !result.toolCalls.length && !result.reasoning) {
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
            return { id: c.id, name: c.name, args, execute: c.execute, kind: c.kind, resolved: c.resolved };
          });
          const clientCalls = toolCalls.filter((c) => c.execute !== "server" && !c.resolved);
          const displayCalls = clientCalls.filter((c) => !PROMOTE_TEXT_TOOLS.has(c.name));
          const messageUserCalls = clientCalls.filter((c) => PROMOTE_TEXT_TOOLS.has(c.name));

          for (const c of messageUserCalls) {
            const text0 = typeof c.args.text === "string" ? c.args.text.trim() : "";
            if (text0) {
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

          // 执行画布工具：写操作直接执行并纳入回合历史（一次撤销可回退整轮）
          const preSnapshot = displayCalls.length > 0;
          if (preSnapshot) ensureTurnSnapshot();
          const turnHistory: HistoryOrigin = turn.token
            ? { kind: "transaction", token: turn.token }
            : { kind: "skip" };

          const questionCalls = displayCalls.filter((c) => c.name === "ask_user");
          const actionCalls = displayCalls.filter((c) => c.name !== "ask_user");
          const results: Awaited<ReturnType<typeof executeCanvasToolCallAsync>>[] = [];
          for (const call of actionCalls) {
            if (call.kind === "read") {
              if (readCallCount >= MAX_READ_CALLS_PER_TURN) {
                results.push({
                  toolCallId: call.id,
                  content: JSON.stringify({
                    readLoopGuard: true,
                    message: "本轮只读调用已达上限，请使用已有结果继续或执行写操作，不要继续读取",
                  }),
                  mutated: false,
                });
                continue;
              }
              const snapshotHash = getCanvasSnapshotHash();
              const cacheKey = `${call.name}:${stableStringify(call.args)}`;
              const cached = readCache.get(cacheKey);
              if (cached && cached.snapshotHash === snapshotHash) {
                const replayCount = (readReplayCounts.get(cacheKey) ?? 0) + 1;
                readReplayCounts.set(cacheKey, replayCount);
                results.push({
                  toolCallId: call.id,
                  content: JSON.stringify({
                    cacheReplay: true,
                    replayCount,
                    message: "该只读结果已在本轮上下文中，请直接使用已有结果，不要再次读取",
                  }),
                  mutated: false,
                });
                continue;
              }
              const out = await executeCanvasToolCallAsync(call, turnHistory);
              readCallCount += 1;
              if (!out.failed) readCache.set(cacheKey, { content: out.content, snapshotHash });
              results.push(out);
              continue;
            }
            results.push(await executeCanvasToolCallAsync(call, turnHistory));
          }
          if (results.some((r) => r.mutated)) {
            turn.mutated = true;
            markDirtyImmediate();
          }
          for (const call of questionCalls) {
            const answer = await requestQuestion(call.id, call.args);
            if (!isMyTurn()) break;
            results.push({
              toolCallId: call.id,
              content: JSON.stringify(answer),
              mutated: false,
              skipped: answer.skipped,
            });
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
          // 等待工具 / 问卷期间可能已被停止 / 新对话 / 切会话失效：失格续体不得再写消息或发续轮请求
          if (!isMyTurn()) break;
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

          if (!isMyTurn()) break;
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
            thinkingLevel: options?.thinkingLevel,
            signal: ctrl2.signal,
          });

          // 迟到的续轮响应：本回合已失效，丢弃响应（下一轮守卫同样会拦，
          // 这里提前退出避免无意义的 result 读取）
          if (!isMyTurn()) break;
          result = await runStream(res2, nextPlaceholderId, isMyTurn);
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
    [appendMessage, patchNote, clearPendingPlaceholders, sessions, runStream, model, optionId, projectId, requestQuestion]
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
    /** ask_user：待用户回答的问卷 */
    pendingQuestion,
    respondToQuestion,
    /** 回合撤销：最近一次成功入栈的回合记录 */
    lastTurnUndo,
  };
}
