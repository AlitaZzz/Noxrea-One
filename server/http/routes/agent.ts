/**
 * Agent 路由（画布 Agent）。
 * 处理 Agent 会话、消息流式生成与工具结果回传。
 * 工具全部由前端执行：后端透传 tool_call，前端把结果回传到 /tool-result 续流。
 */
import { Hono } from "hono";
import { z } from "zod";
import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { authenticateRequest } from "@server/http/middleware/auth";
import { parsePositiveInt } from "@server/http/route-params";
import { fileRefSchema } from "@server/schemas/file-ref";
import { AGENT_SESSION_TITLE_MAX_LENGTH, deriveAgentSessionTitle } from "@leosa/shared/agent";
import { ok, failCode } from "@server/core/response";
import { createSseResponse } from "@server/http/sse";
import { agentToolRegistry } from "@server/services/agent/tools/registry";
import "@server/services/agent/tools/definitions"; // 触发工具注册（副作用）
import { logEvent } from "@server/core/logger/utils";
import {
  createSession,
  listSessions,
  getSession,
  renameSession,
  deleteSession,
  createMessage,
  listMessages,
  touchSession,
  type PersistedToolCall,
} from "@server/crud/agent";
import { buildAgentMessages, buildCanvasSystem, buildUserActionSystem } from "@server/services/agent/context-builder";
import type { IncomingMessage, HistoryMessage } from "@server/services/agent/context-builder";
import { runCompletionStream } from "@server/services/agent/completion";
import { resolveAgentSelection, type AgentSelection } from "@server/services/platform/catalog";

const router = new Hono();

/**
 * 解析 Agent 模型选择查询参数（规则 16）：model（对外模型 code）与 optionId
 * 须同时提供或同时省略；同时提供必须指向目录中可用 text 前台选项，否则返回 null
 * （路由在建 SSE 前映射为 400 agent.model_unavailable）。
 */
async function readAgentSelection(c: {
  req: { query: (key: string) => string | undefined };
}): Promise<AgentSelection | null> {
  const rawModel = c.req.query("model");
  const rawOptionId = c.req.query("optionId");
  const input: { model?: string; optionId?: string } = {};
  if (rawModel !== undefined) input.model = rawModel.trim();
  if (rawOptionId !== undefined) input.optionId = rawOptionId.trim();
  return resolveAgentSelection(input);
}

// ── 会话 CRUD ──

/**
 * 会话级端点的项目绑定校验（R-AGENT-01 第二道防线）。
 * 项目级会话（createSession 已绑定 projectId）不允许只凭 userId 跨项目使用：
 * 前端竞态即使错拿了他项目会话，服务端也拒绝续用，上下文污染在服务端截断。
 * projectId 为 null 的会话未绑定项目（当前产品不创建，API 保留），无从校验即放行。
 */
function assertProjectBinding(
  session: { projectId: string | null },
  requestProjectId: string | undefined
): boolean {
  return session.projectId == null || session.projectId === requestProjectId;
}

const createSessionSchema = z.object({
  projectId: z.string().nullable().optional(),
  title: z.string().trim().min(1).max(AGENT_SESSION_TITLE_MAX_LENGTH).optional(),
});

router.post("/api/agent/sessions", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const userId = auth.user.id;

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");
  const parsed = createSessionSchema.safeParse(body);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  const session = await createSession({
    userId,
    projectId: parsed.data.projectId ?? null,
    title: parsed.data.title,
  });
  if (!session) return failCode(404, "canvas.project_not_found");
  return c.json(ok(session), 201);
});

router.get("/api/agent/sessions", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const userId = auth.user.id;

  const projectId = c.req.query("projectId");
  // projectId 现为字符串短 ID，不能再走 Number()——否则非数字 ID 会被
  // 静默转成 NaN 再回落为 null，导致会话丢失项目归属
  const pid = projectId || undefined;
  const sessions = await listSessions(userId, pid);
  return c.json(ok(sessions));
});

const renameSchema = z.object({
  title: z.string().trim().min(1).max(AGENT_SESSION_TITLE_MAX_LENGTH),
});

router.patch("/api/agent/sessions/:id", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const userId = auth.user.id;

  const id = parsePositiveInt(c.req.param("id"));
  if (id === null) return failCode(400, "agent.session_id_required");
  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");
  const parsed = renameSchema.safeParse(body);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  const session = await getSession(id, userId);
  if (!session) return failCode(404, "agent.session_not_found");
  // 项目绑定：重命名前校验会话归属（R-AGENT-03）
  if (!assertProjectBinding(session, c.req.query("projectId") || undefined)) {
    return failCode(403, "agent.session_project_mismatch");
  }
  await renameSession(id, userId, parsed.data.title);
  return c.json(ok({ ok: true }));
});

router.delete("/api/agent/sessions/:id", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const userId = auth.user.id;

  const id = parsePositiveInt(c.req.param("id"));
  if (id === null) return failCode(400, "agent.session_id_required");
  const session = await getSession(id, userId);
  if (!session) return failCode(404, "agent.session_not_found");
  // 项目绑定：删除前校验会话归属（R-AGENT-03）
  if (!assertProjectBinding(session, c.req.query("projectId") || undefined)) {
    return failCode(403, "agent.session_project_mismatch");
  }
  await deleteSession(id, userId);
  return c.json(ok({ ok: true }));
});

router.get("/api/agent/sessions/:id/messages", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const userId = auth.user.id;

  const id = parsePositiveInt(c.req.param("id"));
  if (id === null) return failCode(400, "agent.session_id_required");
  const session = await getSession(id, userId);
  if (!session) return failCode(404, "agent.session_not_found");
  // 项目绑定：客户端声明当前项目，与服务端归属比对
  if (!assertProjectBinding(session, c.req.query("projectId") || undefined)) {
    return failCode(403, "agent.session_project_mismatch");
  }
  const messages = await listMessages(id);
  return c.json(ok(messages));
});

// ── 共享：一轮补全后的工具调用处理 ──

type TurnEmit = (event: string, data: Record<string, unknown>) => void;

/**
 * 处理一轮流式补全结果：有工具调用则校验、下发并落库；纯文本则落库收尾。
 * 返回 true 表示本轮结束（无论有无工具），false 表示上游出错已 emit error。
 */
async function finishTurn(opts: {
  sessionId: number;
  stage: string;
  text: string;
  toolCalls: PersistedToolCall[] | undefined;
  emit: TurnEmit;
}): Promise<void> {
  const { sessionId, stage, text, toolCalls, emit } = opts;
  const calls = toolCalls ?? [];

  if (calls.length > 0) {
    logEvent("agent.stream", { stage, sessionId, tools: calls.map((t) => t.name).join(",") });
    const enriched = calls.map((call) => {
      const def = agentToolRegistry.get(call.name);
      const validated = agentToolRegistry.validateArgs(call.name, call.args);
      if (!validated.ok) {
        logEvent("agent.tool_validation_failed", { tool: call.name, error: validated.error, args: call.args });
      }
      return { ...call, args: validated.ok ? validated.data : call.args, label: def?.label ?? call.name };
    });
    for (const call of enriched) {
      emit("tool_call", { id: call.id, name: call.name, args: call.args, label: call.label });
    }
    // 回复型工具是回复本身：把其 text 提升为 assistant 消息 content，
    // 历史会话（UI 与上游）都能看到模型实际说了什么（promoteTextToContent 标志判定）
    const replyText = enriched.find((c) => agentToolRegistry.get(c.name)?.promoteTextToContent)?.args
      ?.text;
    // 落库 assistant 消息（含 tool_calls，续流时需回填给上游）
    await createMessage({
      sessionId,
      role: "assistant",
      content: text || (typeof replyText === "string" ? replyText : "") || "",
      toolCalls: enriched,
    });
    await touchSession(sessionId);
    emit("done", { text, toolCalls: enriched });
    return;
  }

  // 纯文本轮：空回复不落库，避免历史会话渲染出永远的"思考中…"占位
  if (text) {
    await createMessage({ sessionId, role: "assistant", content: text });
  }
  await touchSession(sessionId);
  emit("done", { text });
}

// ── 流式对话端点 ──

const streamSchema = z.object({
  /** 前端当前项目 ID：项目绑定校验用 */
  projectId: z.string().optional(),
  content: z.string().default(""),
  // 引用值域同 task ref*（fileRefSchema）：key 严格形态或外部 http(s) URL
  refImages: z.array(fileRefSchema).optional(),
  /** 前端序列化的画布状态快照（随用户消息与工具结果续轮发送，始终为最新状态） */
  canvasState: z.unknown().optional(),
  /** 自上一条消息以来用户在画布上的操作 diff */
  userActions: z.unknown().optional(),
});

router.post("/api/agent/sessions/:id/stream", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const userId = auth.user.id;

  const sessionId = parsePositiveInt(c.req.param("id"));
  if (sessionId === null) return failCode(400, "agent.session_id_required");

  const session = await getSession(sessionId, userId);
  if (!session) return failCode(404, "agent.session_not_found");

  const selection = await readAgentSelection(c);
  if (!selection) return failCode(400, "agent.model_unavailable");

  const payload = await readJsonBody(c);
  if (payload === INVALID_JSON) return failCode(400, "common.invalid_json");
  const parsed = streamSchema.safeParse(payload);
  if (!parsed.success) return failCode(422, "common.invalid_request");

  // 项目绑定校验必须在建流之前：绑定不符返回干净的 403 JSON，不进 SSE
  if (!assertProjectBinding(session, parsed.data.projectId)) {
    return failCode(403, "agent.session_project_mismatch");
  }

  return createSseResponse(c.req.raw, async ({ emit, signal }) => {
      // ★ 立即 flush thinking，前端马上显示"思考中…"
      emit("thinking", {});

      // ── DB 操作移入 stream 内部，避免阻塞首个事件 ──

      const history: HistoryMessage[] = await listMessages(sessionId);
      logEvent("agent.stream", {
        stage: "received",
        sessionId,
        model: selection.model,
        optionId: selection.optionId,
        history: history.length,
        hasCanvasState: parsed.data.canvasState != null,
      });

      // 用户消息先落库
      const userContent = parsed.data.content || "";
      await createMessage({
        sessionId,
        role: "user",
        content: userContent,
        refImages: parsed.data.refImages,
      });
      if (history.length === 0) {
        // 首条消息：按内容设置标题（去空白 + 不拆代理对截断，与前端创建会话共用同一规则）
        const autoTitle = deriveAgentSessionTitle(userContent);
        if (autoTitle) {
          await renameSession(sessionId, userId, autoTitle);
        }
      }

      const incoming: IncomingMessage[] = [
        {
          role: "user",
          content: userContent,
          ...(parsed.data.refImages?.length ? { images: parsed.data.refImages } : {}),
        },
      ];

      const messages = buildAgentMessages({
        history,
        incoming,
        canvasSystem: buildCanvasSystem(parsed.data.canvasState),
        userActionSystem: buildUserActionSystem(parsed.data.userActions),
      });

      const result = await runCompletionStream({
        messages,
        model: selection.model,
        optionId: selection.optionId,
        agent: true,
        signal,
        onDelta: (delta: string) => emit("delta", { delta }),
      });

      if (!result.ok) {
        emit("error", { error: result.error, ...(result.errorCode ? { errorCode: result.errorCode } : {}) });
        return;
      }

      await finishTurn({
        sessionId,
        stage: "tool_calls",
        text: result.text,
        toolCalls: result.toolCalls,
        emit,
      });
  }, {
    onDisconnect: () => {
      logEvent("agent.stream", { stage: "client_disconnect", sessionId });
    },
  });
});

// ── 工具结果回传端点 ──

const toolResultSchema = z.object({
  /** 前端当前项目 ID：项目绑定校验用 */
  projectId: z.string().optional(),
  /** 本轮执行的全部工具结果（通常一个，多调时不丢结果） */
  results: z.array(z.object({
    toolCallId: z.string().min(1),
    result: z.string(),
  })).min(1),
  /** 前端序列化的画布状态快照（续轮重发，模型始终看到执行后的最新状态） */
  canvasState: z.unknown().optional(),
  /** 工具续轮等待期间用户对画布的增量操作 */
  userActions: z.unknown().optional(),
});

router.post("/api/agent/sessions/:id/tool-result", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const userId = auth.user.id;

  const sessionId = parsePositiveInt(c.req.param("id"));
  if (sessionId === null) return failCode(400, "agent.session_id_required");

  const session = await getSession(sessionId, userId);
  if (!session) return failCode(404, "agent.session_not_found");

  const selection = await readAgentSelection(c);
  if (!selection) return failCode(400, "agent.model_unavailable");

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");
  const parsed = toolResultSchema.safeParse(body);
  if (!parsed.success) return failCode(422, "common.invalid_request");

  // 项目绑定校验必须在建流之前：绑定不符返回干净的 403 JSON，不进 SSE
  if (!assertProjectBinding(session, parsed.data.projectId)) {
    return failCode(403, "agent.session_project_mismatch");
  }

  return createSseResponse(c.req.raw, async ({ emit, signal }) => {
      const history: HistoryMessage[] = await listMessages(sessionId);

      // 先落库 tool 消息（终止轮也要落，保证上游历史里 tool_calls 都有对应结果）
      for (const r of parsed.data.results) {
        await createMessage({
          sessionId,
          role: "tool",
          content: r.result,
          toolCallId: r.toolCallId,
        });
      }

      // 终止性工具（terminal 标志）：本轮工具调用包含它即视为回合结束，
      // 不再续轮调 LLM，避免产生与回复重复的收尾文本
      const resultIds = new Set(parsed.data.results.map((r) => r.toolCallId));
      const lastAssistantCalls = [...history].reverse().find((m) => m.role === "assistant" && m.toolCalls)?.toolCalls ?? [];
      const isTerminal = lastAssistantCalls.some(
        (tc) => agentToolRegistry.get(tc.name)?.terminal === true && resultIds.has(tc.id),
      );
      if (isTerminal) {
        await touchSession(sessionId);
        emit("done", {});
        return;
      }

      emit("thinking", {});

      const incoming: IncomingMessage[] = parsed.data.results.map((r) => ({
        role: "tool",
        content: r.result,
        toolCallId: r.toolCallId,
      }));

      const messages = buildAgentMessages({
        history,
        incoming,
        canvasSystem: buildCanvasSystem(parsed.data.canvasState),
        userActionSystem: buildUserActionSystem(parsed.data.userActions),
      });

      const result = await runCompletionStream({
        messages,
        model: selection.model,
        optionId: selection.optionId,
        agent: true,
        signal,
        onDelta: (delta: string) => emit("delta", { delta }),
      });

      if (!result.ok) {
        emit("error", { error: result.error, ...(result.errorCode ? { errorCode: result.errorCode } : {}) });
        return;
      }

      await finishTurn({
        sessionId,
        stage: "tool_calls_continue",
        text: result.text,
        toolCalls: result.toolCalls,
        emit,
      });
  }, {
    onDisconnect: () => {
      logEvent("agent.stream", { stage: "client_disconnect", sessionId });
    },
  });
});

export { router };
