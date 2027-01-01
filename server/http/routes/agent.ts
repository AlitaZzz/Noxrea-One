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
import "@server/services/agent/tools/definitions/index"; // 触发工具注册（副作用）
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
  setSessionGenerationMode,
  getUserGenerationMode,
  setUserGenerationMode,
  type PersistedToolCall,
} from "@server/crud/agent";
import { buildAgentMessages, buildCanvasSystem, buildUserActionSystem } from "@server/services/agent/context-builder";
import type { IncomingMessage, HistoryMessage } from "@server/services/agent/context-builder";
import { runCompletionStream } from "@server/services/agent/completion";
import { executeServerTool } from "@server/services/agent/tools/server-executor";
import { resolveAgentToolScope } from "@server/services/agent/tools/tool-scope";
import {
  getAgentToolGroupDefinition,
  isLoadableAgentToolGroupId,
  LOAD_TOOL_GROUP_NAME,
} from "@server/services/agent/tools/tool-groups";
import { resolveAgentSelection, resolveSubmitTarget, type AgentSelection } from "@server/services/platform/catalog";
import { TEXT_THINKING_LEVELS, textCapabilitiesSatisfyInput } from "@leosa/shared/channels";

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

// ── 生成方式（用户默认 + 会话覆盖；服务端解析，客户端不能自授） ──

const generationModeSchema = z.enum(["manual", "auto"]);

router.get("/api/agent/generation-mode", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const rawSessionId = c.req.query("sessionId");
  const userMode = await getUserGenerationMode(auth.user.id);
  if (!rawSessionId) return c.json(ok({ mode: userMode, source: "user" as const }));
  const sessionId = parsePositiveInt(rawSessionId);
  if (sessionId === null) return failCode(400, "agent.session_id_required");
  const session = await getSession(sessionId, auth.user.id);
  if (!session) return failCode(404, "agent.session_not_found");
  const override = session.agentGenerationMode === "auto" || session.agentGenerationMode === "manual"
    ? session.agentGenerationMode
    : null;
  return c.json(ok({ mode: override ?? userMode, source: override ? ("session" as const) : ("user" as const) }));
});

router.put("/api/agent/generation-mode", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");
  const parsed = z.object({
    mode: generationModeSchema,
    sessionId: z.number().int().positive().optional(),
    reset: z.boolean().optional(),
  }).safeParse(body);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  if (parsed.data.sessionId !== undefined) {
    const session = await getSession(parsed.data.sessionId, auth.user.id);
    if (!session) return failCode(404, "agent.session_not_found");
    const okUpdate = await setSessionGenerationMode(
      parsed.data.sessionId,
      auth.user.id,
      parsed.data.reset ? null : parsed.data.mode,
    );
    if (!okUpdate) return failCode(404, "agent.session_not_found");
    const userMode = await getUserGenerationMode(auth.user.id);
    return c.json(ok({ mode: parsed.data.reset ? userMode : parsed.data.mode, source: parsed.data.reset ? "user" : "session" }));
  }
  await setUserGenerationMode(auth.user.id, parsed.data.mode);
  return c.json(ok({ mode: parsed.data.mode, source: "user" }));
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
  reasoning?: string;
  toolCalls: PersistedToolCall[] | undefined;
  emit: TurnEmit;
}): Promise<void> {
  const { sessionId, stage, text, reasoning, toolCalls, emit } = opts;
  const calls = toolCalls ?? [];

  if (calls.length > 0) {
    logEvent("agent.stream", { stage, sessionId, tools: calls.map((t) => t.name).join(",") });
    const enriched = calls.map((call) => {
      const def = agentToolRegistry.get(call.name);
      const validated = agentToolRegistry.validateArgs(call.name, call.args);
      if (!validated.ok) {
        logEvent("agent.tool_validation_failed", { tool: call.name, error: validated.error, args: call.args });
      }
      return {
        ...call,
        args: validated.ok ? validated.data : call.args,
        label: def?.label ?? call.name,
        kind: def?.kind ?? "control",
      };
    });
    for (const call of enriched) {
      emit("tool_call", {
        id: call.id, name: call.name, args: call.args, label: call.label,
        execute: agentToolRegistry.get(call.name)?.execute ?? "client", kind: call.kind,
      });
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
      ...(reasoning ? { reasoning } : {}),
      toolCalls: enriched,
    });
    await touchSession(sessionId);
    emit("done", {
      text,
      toolCalls: enriched.map((call) => ({
        ...call,
        execute: agentToolRegistry.get(call.name)?.execute ?? "client",
      })),
    });
    return;
  }

  // 纯文本轮：空回复不落库，避免历史会话渲染出永远的"思考中…"占位
  if (text || reasoning) {
    await createMessage({ sessionId, role: "assistant", content: text, ...(reasoning ? { reasoning } : {}) });
  }
  await touchSession(sessionId);
  emit("done", { text });
}

/** 非法参数回执里的工具示例（帮助弱模型按正确字段重试）。 */
const TOOL_EXAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  canvas_apply_ops: {
    intent: "新建哥特女孩图片节点",
    snapshotHash: "<canvas_get_state.snapshotHash>",
    ops: [{ op: "add_node", kind: "image", title: "哥特女孩", prompt: "哥特风格女孩，黑色长裙" }],
  },
  canvas_get_state: { intent: "读取画布当前状态" },
  canvas_get_node_detail: { intent: "读取节点内容", nodeIds: ["<node-id>"] },
  canvas_list_capabilities: { intent: "查看节点能力" },
  canvas_node_action: { intent: "读取节点文本", nodeId: "<node-id>", action: "text.copy" },
  canvas_delete_nodes: { intent: "删除节点", snapshotHash: "<snapshotHash>", nodeIds: ["<node-id>"] },
  canvas_move_node: { intent: "移动节点", snapshotHash: "<snapshotHash>", nodeId: "<node-id>", alignTo: "center" },
  media_generate: { intent: "提交图片生成", snapshotHash: "<snapshotHash>", nodeId: "<node-id>" },
  media_get_task: { intent: "查询生成任务", taskId: "<task-id>" },
  load_tool_group: { intent: "加载高级画布工具组", groups: ["canvas_ops"] },
  ask_user: { intent: "询问用户", question: "请选择要使用的风格", options: [{ id: "a", label: "选项 A" }] },
  message_user: { intent: "总结结果", text: "已完成。" },
};

/** 非法 / 不可见工具调用：返回原因、实际 schema 与可操作建议（未加载组时附带 suggestedGroups）。 */
function invalidToolArgsResult(name: string, reason: string, suggestedGroups: string[] = []): string {
  const tool = agentToolRegistry.getOpenAiTool(name) as
    | { function: { parameters?: unknown } }
    | null;
  return JSON.stringify({
    error: "invalid_tool_arguments",
    tool: name,
    message: reason,
    parameters: tool?.function.parameters ?? null,
    guidance: suggestedGroups.length > 0
      ? `本次调用未执行，请先调用 ${LOAD_TOOL_GROUP_NAME} 加载 ${suggestedGroups.join("、")} 后重试`
      : "本次调用未执行，请按 parameters 修正参数后重试，不要重复提交相同的错误参数",
    ...(suggestedGroups.length > 0 ? { suggestedGroups } : {}),
    ...(TOOL_EXAMPLE_ARGS[name] ? { exampleArguments: TOOL_EXAMPLE_ARGS[name] } : {}),
  });
}

/** 判断调用不可用的原因；属于未加载工具组的已注册工具返回 suggestedGroups。 */
function unavailableToolError(name: string, scope: Parameters<typeof agentToolRegistry.isAllowed>[1]): { reason: string; suggestedGroups: string[] } {
  const def = agentToolRegistry.get(name);
  if (!def) return { reason: `unknown tool: ${name}`, suggestedGroups: [] };
  if (agentToolRegistry.isAllowed(name, scope)) return { reason: "该工具在当前上下文不可用", suggestedGroups: [] };
  const group = getAgentToolGroupDefinition(def.group);
  if (group && group.loadable && isLoadableAgentToolGroupId(def.group) && !scope.loadedGroups?.includes(def.group)) {
    const defaultActive = group.defaultActive;
    if (!defaultActive) {
      return {
        reason: `该工具属于未加载的工具组 ${def.group}，请先调用 ${LOAD_TOOL_GROUP_NAME} 加载 ${def.group} 后重试`,
        suggestedGroups: [def.group],
      };
    }
  }
  return { reason: "该工具在当前上下文不可用（可能处于只读收敛或未授权）", suggestedGroups: [] };
}

/**
 * 执行一轮补全并按策略处理服务端工具与非法参数：
 * - server 工具在服务端直接执行、落库并回填结果；
 * - 非法 / 不可见参数不执行，返回带 schema 与示例的结构化错误结果；
 * - 其余合法客户端调用交给前端适配器。
 */
async function runCompletionWithServerTools(opts: {
  sessionId: number;
  userId: string;
  messages: ReturnType<typeof buildAgentMessages>;
  model: string;
  optionId: string;
  toolScope: Parameters<typeof runCompletionStream>[0]["toolScope"];
  thinkingLevel?: string;
  canvasSystem?: string | null;
  userActionSystem?: string | null;
  signal: AbortSignal;
  emit: TurnEmit;
  stage: string;
  serverRound?: number;
}): Promise<void> {
  const { sessionId, userId, messages, model, optionId, toolScope, thinkingLevel, canvasSystem, userActionSystem, signal, emit, stage } = opts;
  const serverRound = opts.serverRound ?? 0;
  let reasoning = "";
  const result = await runCompletionStream({
    messages,
    model,
    optionId,
    agent: true,
    toolScope,
    thinkingLevel,
    signal,
    onDelta: (delta: string) => emit("delta", { delta }),
    onReasoning: (delta: string) => {
      reasoning += delta;
      emit("reasoning", { delta });
    },
  });
  if (!result.ok) {
    emit("error", { error: result.error, ...(result.errorCode ? { errorCode: result.errorCode } : {}) });
    return;
  }
  const calls = result.toolCalls ?? [];
  const enriched = calls.map((call) => {
    const def = agentToolRegistry.get(call.name);
    const allowed = def ? agentToolRegistry.isAllowed(call.name, toolScope!) : false;
    const unavailable = allowed ? null : unavailableToolError(call.name, toolScope!);
    const validated = allowed
      ? agentToolRegistry.validateArgs(call.name, call.args)
      : { ok: false as const, error: unavailable?.reason ?? `unknown tool: ${call.name}` };
    return {
      ...call,
      rawArgs: call.args,
      args: validated.ok ? validated.data : call.args,
      label: def?.label ?? call.name,
      kind: def?.kind ?? "control",
      execute: def?.execute ?? "client",
      validationError: validated.ok ? null : validated.error,
      suggestedGroups: validated.ok ? [] : (unavailable?.suggestedGroups ?? []),
    };
  });
  const needsServerHandling = enriched.some((call) => call.execute === "server" || call.validationError);
  if (!needsServerHandling) {
    await finishTurn({
      sessionId, stage, text: result.text, reasoning: reasoning || undefined, toolCalls: result.toolCalls, emit,
    });
    return;
  }

  for (const call of enriched) {
    emit("tool_call", {
      id: call.id, name: call.name, args: call.args, label: call.label, execute: call.execute, kind: call.kind,
    });
  }
  await createMessage({
    sessionId,
    role: "assistant",
    content: result.text || "",
    ...(reasoning ? { reasoning } : {}),
    toolCalls: enriched.map((call) => ({ id: call.id, name: call.name, args: call.args })),
  });

  const invalidCalls = enriched.filter((call) => call.validationError);
  const validCalls = enriched.filter((call) => !call.validationError);
  const clientCalls = validCalls.filter((call) => call.execute !== "server");
  for (const call of invalidCalls) {
    const out = invalidToolArgsResult(call.name, call.validationError!, call.suggestedGroups);
    emit("tool_result", { toolCallId: call.id, result: out, failed: true });
    await createMessage({ sessionId, role: "tool", content: out, toolCallId: call.id });
  }
  for (const call of validCalls.filter((call) => call.execute === "server")) {
    const out = await executeServerTool(call.name, call.args, { userId, toolScope });
    emit("tool_result", { toolCallId: call.id, result: out.content, failed: out.failed === true });
    await createMessage({ sessionId, role: "tool", content: out.content, toolCallId: call.id });
  }
  if (clientCalls.length > 0) {
    emit("done", {
      text: result.text,
      toolCalls: enriched.map((call) => ({
        id: call.id, name: call.name, args: call.args, label: call.label,
        execute: call.execute, kind: call.kind, resolved: call.execute === "server" || !!call.validationError,
      })),
    });
    return;
  }
  if (serverRound >= 6) {
    emit("error", { error: "Agent 工具调用轮数过多，已停止", errorCode: "agent.tool_round_limit" });
    return;
  }
  await touchSession(sessionId);
  const history: HistoryMessage[] = await listMessages(sessionId);
  const nextMessages = buildAgentMessages({ history, incoming: [], canvasSystem, userActionSystem });
  const nextToolScope = resolveAgentToolScope({
    canvas: toolScope!.canvas,
    readOnly: toolScope!.readOnly,
    generationMode: toolScope!.generationMode,
  }, history);
  await runCompletionWithServerTools({
    sessionId,
    userId,
    messages: nextMessages,
    model,
    optionId,
    toolScope: nextToolScope,
    thinkingLevel,
    canvasSystem,
    userActionSystem,
    signal,
    emit,
    stage: "tool_calls_server_continue",
    serverRound: serverRound + 1,
  });
}

// ── 流式对话端点 ──

const streamSchema = z.object({
  /** 前端当前项目 ID：项目绑定校验用 */
  projectId: z.string().optional(),
  content: z.string().default(""),
  // 引用值域同 task ref*（fileRefSchema）：key 严格形态或外部 http(s) URL
  refImages: z.array(fileRefSchema).optional(),
  refVideos: z.array(fileRefSchema).optional(),
  refAudios: z.array(fileRefSchema).optional(),
  thinkingLevel: z.enum(["auto", "deep", ...TEXT_THINKING_LEVELS]).optional(),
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

  const refImageCount = parsed.data.refImages?.length ?? 0;
  const refVideoCount = parsed.data.refVideos?.length ?? 0;
  const refAudioCount = parsed.data.refAudios?.length ?? 0;
  if (refImageCount > 0 || refVideoCount > 0 || refAudioCount > 0) {
    const target = await resolveSubmitTarget({
      type: "llm",
      model: selection.model,
      optionId: selection.optionId,
    });
    if (!target) return failCode(400, "agent.model_unavailable");
    if (
      !textCapabilitiesSatisfyInput(target.summary.textCapabilities, {
        images: refImageCount,
        videos: refVideoCount,
        audios: refAudioCount,
      })
    ) {
      return failCode(422, "agent.input_unavailable");
    }
  }

  const userMode = await getUserGenerationMode(userId);
  const effectiveMode = session.agentGenerationMode === "auto" || session.agentGenerationMode === "manual"
    ? session.agentGenerationMode
    : userMode;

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
        refVideos: parsed.data.refVideos,
        refAudios: parsed.data.refAudios,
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
          ...(parsed.data.refVideos?.length ? { videos: parsed.data.refVideos } : {}),
          ...(parsed.data.refAudios?.length ? { audios: parsed.data.refAudios } : {}),
        },
      ];

      const canvasSystem = buildCanvasSystem(parsed.data.canvasState);
      const userActionSystem = buildUserActionSystem(parsed.data.userActions);
      const messages = buildAgentMessages({ history, incoming, canvasSystem, userActionSystem });
      // Scope 解析必须基于含当前 user 消息的历史，避免把上一轮读取收敛状态带入新回合
      const scopeHistory: HistoryMessage[] = [...history, { role: "user", content: userContent }];
      const toolScope = resolveAgentToolScope({ canvas: true, generationMode: effectiveMode }, scopeHistory);

      await runCompletionWithServerTools({
        sessionId,
        userId,
        messages,
        model: selection.model,
        optionId: selection.optionId,
        toolScope,
        thinkingLevel: parsed.data.thinkingLevel,
        canvasSystem,
        userActionSystem,
        signal,
        emit,
        stage: "tool_calls",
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
  thinkingLevel: z.enum(["auto", "deep", ...TEXT_THINKING_LEVELS]).optional(),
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

  const userMode = await getUserGenerationMode(userId);
  const effectiveMode = session.agentGenerationMode === "auto" || session.agentGenerationMode === "manual"
    ? session.agentGenerationMode
    : userMode;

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

      const canvasSystem = buildCanvasSystem(parsed.data.canvasState);
      const userActionSystem = buildUserActionSystem(parsed.data.userActions);
      const messages = buildAgentMessages({ history, incoming, canvasSystem, userActionSystem });
      const scopeHistory: HistoryMessage[] = [
        ...history,
        ...parsed.data.results.map((r) => ({ role: "tool", content: r.result, toolCallId: r.toolCallId })),
      ];
      const toolScope = resolveAgentToolScope({ canvas: true, generationMode: effectiveMode }, scopeHistory);

      await runCompletionWithServerTools({
        sessionId,
        userId,
        messages,
        model: selection.model,
        optionId: selection.optionId,
        toolScope,
        thinkingLevel: parsed.data.thinkingLevel,
        canvasSystem,
        userActionSystem,
        signal,
        emit,
        stage: "tool_calls_continue",
      });
  }, {
    onDisconnect: () => {
      logEvent("agent.stream", { stage: "client_disconnect", sessionId });
    },
  });
});

export { router };
