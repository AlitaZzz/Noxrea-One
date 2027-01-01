/**
 * 画布 Agent API 封装：会话管理、流式对话与工具结果回传。
 * 前端只需发消息 + 执行工具回传结果，不关心后端状态管理。
 */
import type { StreamAgentOptions, ToolResultOptions } from "@/features/canvas/agent/types";
import { api, apiStream } from "@/lib/api/client";

/** 会话实体（创建 / 列表 / 读取共用；id 为后端自增整数） */
export interface AgentSessionDto {
  id: number;
  title: string;
  updatedAt: string;
}

/** 历史消息落库形态（UI 加载时再加工成 ChatMessage） */
export interface AgentMessageDto {
  role: string;
  content: string;
  reasoning?: string | null;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: Array<{ id: string; name: string; label?: string; args?: Record<string, unknown> }>;
}

// ── 会话 CRUD ──

/** 创建会话，可选初始标题和项目 ID。 */
export async function createSession(initialTitle?: string, projectId?: string): Promise<AgentSessionDto> {
  const body: Record<string, unknown> = {};
  if (initialTitle) body.title = initialTitle;
  if (projectId != null) body.projectId = projectId;
  return api<AgentSessionDto>("/api/agent/sessions", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** 拉取会话列表（按 updatedAt 倒序），可选按项目过滤。 */
export async function listSessions(projectId?: string): Promise<AgentSessionDto[]> {
  const url = projectId != null
    ? `/api/agent/sessions?projectId=${encodeURIComponent(projectId)}`
    : "/api/agent/sessions";
  return api<AgentSessionDto[]>(url);
}

/** 获取会话历史消息。projectId 供服务端做项目绑定校验（会话不允许跨项目使用）。 */
export async function getSessionMessages(sessionId: number, projectId?: string): Promise<AgentMessageDto[]> {
  const query = projectId != null ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return api<AgentMessageDto[]>(`/api/agent/sessions/${sessionId}/messages${query}`);
}

/** 删除会话。projectId 供服务端做项目绑定校验（会话不允许跨项目操作）。 */
export async function deleteSession(sessionId: number, projectId?: string): Promise<void> {
  const query = projectId != null ? `?projectId=${encodeURIComponent(projectId)}` : "";
  await api(`/api/agent/sessions/${sessionId}${query}`, { method: "DELETE" });
}

/** 重命名会话。projectId 供服务端做项目绑定校验（会话不允许跨项目操作）。 */
export async function renameSession(sessionId: number, title: string, projectId?: string): Promise<void> {
  const query = projectId != null ? `?projectId=${encodeURIComponent(projectId)}` : "";
  await api(`/api/agent/sessions/${sessionId}${query}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

// ── 流式对话 ──

/** 发起流式对话，返回原始 Response（SSE）。 */
/**
 * 查询参数：model（对外模型 code）与 optionId 必须同时提供或同时省略；
 * 均省略时由服务端取排序最前可用文本选项，只有一项时不完整、不上送。
 */
function agentStreamQuery(opts: { model: string; optionId: string }): string {
  const params = new URLSearchParams();
  const model = opts.model.trim();
  const optionId = opts.optionId.trim();
  if (model && optionId) {
    params.set("model", model);
    params.set("optionId", optionId);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export async function streamAgent(opts: StreamAgentOptions): Promise<Response> {
  const body: Record<string, unknown> = { content: opts.content };
  if (opts.projectId != null) body.projectId = opts.projectId;
  if (opts.refImages?.length) body.refImages = opts.refImages;
  if (opts.refVideos?.length) body.refVideos = opts.refVideos;
  if (opts.refAudios?.length) body.refAudios = opts.refAudios;
  if (opts.thinkingLevel) body.thinkingLevel = opts.thinkingLevel;
  if (opts.canvasState !== undefined) body.canvasState = opts.canvasState;
  if (opts.userActions !== undefined) body.userActions = opts.userActions;
  return apiStream(`/api/agent/sessions/${opts.sessionId}/stream${agentStreamQuery(opts)}`, {
    method: "POST",
    body: JSON.stringify(body),
    signal: opts.signal,
  });
}

// ── 工具结果回传 ──

/** 提交本轮全部工具执行结果，后端自动续轮调 LLM。返回 SSE 流。 */
export async function submitToolResults(opts: ToolResultOptions): Promise<Response> {
  return apiStream(
    `/api/agent/sessions/${opts.sessionId}/tool-result${agentStreamQuery(opts)}`,
    {
      method: "POST",
      body: JSON.stringify({
        results: opts.results,
        ...(opts.projectId != null ? { projectId: opts.projectId } : {}),
        ...(opts.canvasState !== undefined ? { canvasState: opts.canvasState } : {}),
        ...(opts.userActions !== undefined ? { userActions: opts.userActions } : {}),
        ...(opts.thinkingLevel ? { thinkingLevel: opts.thinkingLevel } : {}),
      }),
      signal: opts.signal,
    },
  );
}

// ── 生成方式（服务端解析用户默认 + 会话覆盖） ──

export interface AgentGenerationModeState {
  mode: "manual" | "auto";
  source: "user" | "session";
}

export async function getGenerationMode(sessionId?: number): Promise<AgentGenerationModeState> {
  const query = sessionId !== undefined ? `?sessionId=${sessionId}` : "";
  return api<AgentGenerationModeState>(`/api/agent/generation-mode${query}`);
}

export async function setGenerationMode(
  mode: "manual" | "auto",
  sessionId?: number,
): Promise<AgentGenerationModeState> {
  return api<AgentGenerationModeState>("/api/agent/generation-mode", {
    method: "PUT",
    body: JSON.stringify(sessionId !== undefined ? { mode, sessionId } : { mode }),
  });
}

/** Agent 接口命名空间。 */
export const agentApi = {
  createSession,
  listSessions,
  getSessionMessages,
  deleteSession,
  renameSession,
  streamAgent,
  submitToolResults,
  getGenerationMode,
  setGenerationMode,
};
