/**
 * 平台 live 协议运行时（specs/platform/admin-channels-models.md 规则 15）。
 * 请求体构建与端点选择复用 @leosa/shared/channels 的共享实现；
 * 本模块负责上游响应 / 轮询解析与 OpenAI 图片 / 视频 / 文本协议细节。
 */
import {
  buildChannelModelRequestBody,
  protocolById,
  resolveChannelModelEndpoint,
  resolveChannelModelPollUrl,
  type ChannelCapability,
  type MultipartPartPlan,
  type RequestBodyFormat,
  type ResolvedTextAudioRef,
  type VideoModes,
} from "@leosa/shared/channels";

import {
  extractUpstreamMessage,
  normalizeStatus,
  scanErrorEvidence,
  scanFailureStatus,
  walkResponseTree,
} from "@server/services/tasks/failure";
import { GenerationFailureError } from "@server/services/tasks/failure";
import type { ExecutionSnapshot } from "./snapshot";

export interface ProtocolToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  label?: string;
}

export interface PollResult {
  status: "completed" | "failed" | "pending";
  urls: string[];
  text?: string;
  error?: string;
}

/** live 协议是否属于该能力（规划中协议不进入用户执行） */
export function isLiveProtocolForCapability(protocol: string, capability: ChannelCapability): boolean {
  const def = protocolById(protocol);
  return Boolean(def && def.status === "live" && def.capability === capability);
}

function b64MimeFor(capability: ChannelCapability): string {
  return capability === "image" ? "data:image/png;base64," : "data:;base64,";
}

export interface ResolvedTaskReferences {
  images: string[];
  videos: string[];
  audios: ResolvedTextAudioRef[];
}

export interface TaskUpstreamRequest {
  url: string;
  endpointKey: string;
  body: Record<string, unknown>;
  format: RequestBodyFormat;
  parts: MultipartPartPlan[];
  capability: ChannelCapability;
}

/** 按快照执行配置与规范化用户参数构建上游请求体与生成端点（规则 15） */
export function buildTaskUpstreamRequest(
  snapshot: ExecutionSnapshot,
  task: {
    prompt: string;
    config: Record<string, unknown>;
    refs: ResolvedTaskReferences;
    thinkingLevel?: string | null;
  },
): TaskUpstreamRequest {
  const values: Record<string, unknown> = { ...task.config };
  if (task.refs.images.length > 0) values.refImages = task.refs.images;
  if (task.refs.videos.length > 0) values.refVideos = task.refs.videos;
  if (task.refs.audios.length > 0) values.refAudios = task.refs.audios;

  let videoModes: VideoModes | null = null;
  if (snapshot.capability === "video" && snapshot.videoMode) {
    videoModes = { supported: [snapshot.videoMode], default: snapshot.videoMode, limits: {} };
  }

  const hasRefImages = task.refs.images.length > 0;
  const built = buildChannelModelRequestBody({
    capability: snapshot.capability,
    protocol: snapshot.protocol,
    upstreamModelKey: snapshot.upstreamModelKey,
    videoModes,
    textCapabilities: snapshot.textCapabilities,
    executionConfig: snapshot.executionConfig,
    paramSchema: snapshot.paramSchema,
    videoMode: snapshot.videoMode,
    prompt: task.prompt,
    values,
    refs: task.refs,
    thinkingLevel: task.thinkingLevel ?? "auto",
    hasRefImages,
  });

  const endpoint = resolveChannelModelEndpoint({
    capability: snapshot.capability,
    executionConfig: snapshot.executionConfig,
    baseUrl: snapshot.channel.baseUrl,
    hasRefImages: snapshot.capability === "image" && task.refs.images.length > 0,
  });
  if (!endpoint.url) {
    throw new GenerationFailureError(
      `Upstream generation endpoint is not configured (${endpoint.endpointKey})`,
      "generation.endpoint_missing",
    );
  }
  return {
    url: endpoint.url,
    endpointKey: endpoint.endpointKey,
    body: built.body,
    format: built.format,
    parts: built.parts,
    capability: snapshot.capability,
  };
}

function pollEndpointValue(snapshot: ExecutionSnapshot): string | undefined {
  const endpoints = snapshot.executionConfig.endpoints ?? {};
  const pick = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() ? value : undefined;
  return pick(endpoints[`${snapshot.capability}.poll`]);
}

/** 轮询地址（规则 15）：配置值支持绝对地址 / 占位符 / 纯路径；为空回落协议默认路径 */
export function resolveSnapshotPollUrl(snapshot: ExecutionSnapshot, upstreamTaskId: string): string {
  return resolveChannelModelPollUrl({
    baseUrl: snapshot.channel.baseUrl,
    upstreamTaskId,
    upstreamModelKey: snapshot.upstreamModelKey,
    protocol: snapshot.protocol,
    endpointValue: pollEndpointValue(snapshot),
  });
}

function pollFieldNameFromEndpoint(endpointValue: string | undefined): string | null {
  if (!endpointValue) return null;
  const matches = endpointValue.match(/\{([^}]+)\}/g);
  const field = matches?.map((m) => m.slice(1, -1)).find((name) => name !== "model");
  return field ?? null;
}

/** 从提交响应中提取上游异步任务 ID（poll 占位符字段 → task_id → pending 状态下的 id） */
export function extractUpstreamTaskId(snapshot: ExecutionSnapshot, data: unknown): string | null {
  if (snapshot.capability === "text") return null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;

  const findField = (fieldName: string): string | null => {
    if (d[fieldName]) return String(d[fieldName]);
    const inner = d.data;
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      const val = (inner as Record<string, unknown>)[fieldName];
      if (val) return String(val);
    } else if (Array.isArray(inner) && inner.length > 0 && typeof inner[0] === "object") {
      const val = (inner[0] as Record<string, unknown>)[fieldName];
      if (val) return String(val);
    }
    return null;
  };

  const pollField = pollFieldNameFromEndpoint(pollEndpointValue(snapshot));
  if (pollField) {
    const found = findField(pollField);
    if (found) return found;
  }
  const taskId = findField("task_id");
  if (taskId) return taskId;
  const idVal = d.id;
  if (idVal) {
    const status = normalizeStatus(String(d.status ?? ""));
    if (status === "pending") return String(idVal);
  }
  return null;
}

const CANDIDATE_RE =
  /https?:\/\/[^\s"',;}\]<>]+|(?<![A-Za-z0-9_])data:(?:(?!data:|https?:)[^\s"'<>\\])*/g;

function normalizeCandidate(raw: string): string | null {
  if (raw.startsWith("data:")) {
    const trimmed = raw.replace(/[^A-Za-z0-9+/=_-]+$/, "");
    return /^data:[^,]*,./.test(trimmed) ? trimmed : null;
  }
  const trimmed = raw.replace(/[)\]}>.,;!?]+$/, "");
  return trimmed.replace(/^https?:\/\//, "").length > 0 ? trimmed : null;
}

function truncatedPayloadTail(rest: string): boolean {
  const next = /^\s+([^\s"'<>\\]+)/.exec(rest)?.[1];
  if (!next || /^(?:https?:\/\/|data:)/.test(next)) return false;
  return /^[A-Za-z0-9+/=_-]/.test(next);
}

export function scanUrls(root: unknown): string[] {
  const urls: string[] = [];
  walkResponseTree(root, null, (_key, value) => {
    if (typeof value !== "string") return;
    for (const match of value.matchAll(CANDIDATE_RE)) {
      const u = normalizeCandidate(match[0]);
      if (!u) continue;
      if (u.startsWith("data:") && truncatedPayloadTail(value.slice((match.index ?? 0) + match[0].length))) {
        continue;
      }
      if (!urls.includes(u)) urls.push(u);
    }
  });
  return urls;
}

export function extractB64Fields(root: unknown, prefix: string): string[] {
  const result: string[] = [];
  walkResponseTree(root, null, (key, value) => {
    if ((key === "b64_json" || key === "b64") && typeof value === "string" && value.length > 0) {
      result.push(value.startsWith("data:") ? value : `${prefix}${value}`);
    }
  });
  return result;
}

/** 同步响应产物解析（image / video）：整树 URL 扫描 + 裸 base64 字段兜底 */
export function parseSyncResult(snapshot: ExecutionSnapshot, response: unknown): { urls: string[] } {
  const urls = scanUrls(response);
  urls.push(...extractB64Fields(response, b64MimeFor(snapshot.capability)));
  return { urls };
}

/** 轮询响应解析：失败证据优先于产物扫描，均无则 pending */
export function parsePollResult(snapshot: ExecutionSnapshot, data: unknown): PollResult {
  if (!data || typeof data !== "object") {
    return { status: "pending", urls: [] };
  }
  const payload = data as Record<string, unknown>;
  if (scanFailureStatus(payload) !== null || scanErrorEvidence(payload) !== null) {
    return {
      status: "failed",
      urls: [],
      error: extractUpstreamMessage(payload) || "Upstream task failed",
    };
  }
  const urls = scanUrls(payload);
  urls.push(...extractB64Fields(payload, b64MimeFor(snapshot.capability)));
  if (urls.length > 0) return { status: "completed", urls };
  return { status: "pending", urls: [] };
}

/** 从非流式 chat completion JSON 中提取文本（覆盖 message.content 与旧式 text） */
export function extractChatCompletionText(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const choices = (data as Record<string, unknown>).choices;
  if (!Array.isArray(choices)) return "";
  const parts: string[] = [];
  for (const choice of choices) {
    if (!choice || typeof choice !== "object") continue;
    const record = choice as Record<string, unknown>;
    const message = record.message as Record<string, unknown> | undefined;
    const content = message?.content;
    if (typeof content === "string" && content) parts.push(content);
    else if (typeof record.text === "string" && record.text) parts.push(record.text);
  }
  return parts.join("\n");
}

/** 从流式 SSE data 行提取增量文本 */
export function extractSseDelta(data: string): string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return "";
  }
  const choices = json?.choices as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(choices)) return "";
  const delta = (choices[0]?.delta as Record<string, unknown> | undefined)?.content;
  if (typeof delta === "string") return delta;
  if (typeof choices[0]?.text === "string") return choices[0].text as string;
  return "";
}

/** 提取 OpenAI 兼容流式 reasoning / thinking 增量（DeepSeek 等使用 reasoning_content）。 */
export function extractSseReasoning(data: string): string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return "";
  }
  const choices = json?.choices as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(choices)) return "";
  const delta = choices[0]?.delta as Record<string, unknown> | undefined;
  for (const key of ["reasoning_content", "reasoning", "thinking"]) {
    const value = delta?.[key];
    if (typeof value === "string" && value) return value;
  }
  return "";
}

/** 提取非流式响应中的 reasoning 文本。 */
export function extractChatCompletionReasoning(data: unknown): string {
  const choices = (data as { choices?: Array<Record<string, unknown>> } | null)?.choices;
  if (!Array.isArray(choices)) return "";
  const message = choices[0]?.message as Record<string, unknown> | undefined;
  for (const key of ["reasoning_content", "reasoning", "thinking"]) {
    const value = message?.[key];
    if (typeof value === "string" && value) return value;
  }
  return "";
}

/** 累积上游流式返回的 tool_calls 分片（按 index 增量） */
export class ToolCallAccumulator {
  private slots = new Map<number, { id: string; name: string; argsText: string }>();

  feed(data: string): void {
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    const choices = json?.choices as Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(choices)) return;
    for (const choice of choices) {
      const delta = choice?.delta as Record<string, unknown> | undefined;
      const calls = delta?.tool_calls as Array<Record<string, unknown>> | undefined;
      if (!Array.isArray(calls)) continue;
      for (const call of calls) {
        if (!call || typeof call !== "object") continue;
        const index = typeof call.index === "number" ? call.index : 0;
        const slot = this.slots.get(index) ?? { id: "", name: "", argsText: "" };
        if (typeof call.id === "string" && call.id) slot.id = call.id;
        const fn = call.function as Record<string, unknown> | undefined;
        if (typeof fn?.name === "string" && fn.name) slot.name = fn.name;
        if (typeof fn?.arguments === "string") slot.argsText += fn.arguments;
        this.slots.set(index, slot);
      }
    }
  }

  finish(): ProtocolToolCall[] {
    const result: ProtocolToolCall[] = [];
    for (const [index, slot] of [...this.slots.entries()].sort((a, b) => a[0] - b[0])) {
      if (!slot.name) continue;
      let parsedArgs: Record<string, unknown> = {};
      if (slot.argsText.trim()) {
        try {
          const parsed = JSON.parse(slot.argsText);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            parsedArgs = parsed as Record<string, unknown>;
          }
        } catch {
          parsedArgs = {};
        }
      }
      result.push({
        id: slot.id || `call_${slot.name}_${index}_${Date.now()}`,
        name: slot.name,
        args: parsedArgs,
      });
    }
    return result;
  }
}

/** 从非流式 chat completion JSON 中提取 tool_calls（供 Agent 兼容非流式上游响应） */
export function extractChatToolCalls(data: unknown): ProtocolToolCall[] {
  const choices = (data as Record<string, unknown> | null)?.choices;
  if (!Array.isArray(choices)) return [];
  const out: ProtocolToolCall[] = [];
  for (const choice of choices) {
    if (!choice || typeof choice !== "object") continue;
    const message = (choice as Record<string, unknown>).message as Record<string, unknown> | undefined;
    const calls = message?.tool_calls as Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(calls)) continue;
    for (const call of calls) {
      if (!call || typeof call !== "object") continue;
      const fn = call.function as Record<string, unknown> | undefined;
      const name = fn?.name;
      if (typeof name !== "string" || !name) continue;
      let args: Record<string, unknown> = {};
      const rawArgs = fn?.arguments;
      if (typeof rawArgs === "string" && rawArgs.trim()) {
        try {
          const parsed = JSON.parse(rawArgs);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>;
          }
        } catch {
          args = {};
        }
      } else if (rawArgs && typeof rawArgs === "object") {
        args = rawArgs as Record<string, unknown>;
      }
      const id = typeof call.id === "string" && call.id ? call.id : `call_${name}_${Date.now()}`;
      out.push({ id, name, args });
    }
  }
  return out;
}

/**
 * 读取 text 任务的 chat 响应：兼容非流式 JSON 与 SSE 流式文本。
 * 流式读取，SSE 遇 `data: [DONE]` 立即停止并取消上游流，不等待连接关闭。
 * 返回累积文本与用于失败文案提取的原始数据。
 */
export interface ChatTaskResponse {
  text: string;
  data: unknown;
  /** 响应格式：完整 JSON（非流式）或 SSE / 其他文本；用于决定是否记录提交响应正文 */
  format: "json" | "sse";
}

export async function readChatTaskResponse(
  response: Response,
): Promise<ChatTaskResponse> {
  const parseText = (raw: string): ChatTaskResponse => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return { text: extractChatCompletionText(parsed), data: parsed, format: "json" };
    } catch {
      // 非完整 JSON：按 SSE 行累积增量文本
      let text = "";
      const chunks: unknown[] = [];
      for (const rawLine of raw.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        text += extractSseDelta(payload);
        try {
          chunks.push(JSON.parse(payload));
        } catch {
          // 忽略无法解析的行
        }
      }
      return {
        text,
        data: chunks.length > 0 ? chunks[chunks.length - 1] : raw,
        format: "sse",
      };
    }
  };
  if (!response.body) return parseText(await response.text());

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  let mode: "unknown" | "json" | "sse" = "unknown";
  let sseBuffer = "";
  let text = "";
  let lastChunk: unknown;
  let hasChunk = false;
  let stopped = false;

  const processSseLine = (rawLine: string): boolean => {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return false;
    const payload = line.slice(5).trim();
    if (!payload) return false;
    if (payload === "[DONE]") return true;
    text += extractSseDelta(payload);
    try {
      lastChunk = JSON.parse(payload);
      hasChunk = true;
    } catch {
      // 忽略无法解析的行
    }
    return false;
  };
  const consumeSse = (chunk: string): boolean => {
    sseBuffer += chunk;
    let nl: number;
    while ((nl = sseBuffer.indexOf("\n")) >= 0) {
      const line = sseBuffer.slice(0, nl);
      sseBuffer = sseBuffer.slice(nl + 1);
      if (processSseLine(line)) return true;
    }
    return false;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const decoded = decoder.decode(value, { stream: true });
      raw += decoded;
      if (mode === "unknown") {
        const trimmed = raw.replace(/^\s+/, "");
        if (!trimmed) continue;
        if (trimmed[0] === "{" || trimmed[0] === "[") {
          mode = "json";
          continue;
        }
        mode = "sse";
        if (consumeSse(raw)) {
          stopped = true;
          break;
        }
        continue;
      }
      if (mode === "sse" && consumeSse(decoded)) {
        stopped = true;
        break;
      }
    }
    if (!stopped) {
      const tail = decoder.decode();
      if (mode === "unknown" || mode === "json") {
        raw += tail;
      } else {
        const hitDone = tail ? consumeSse(tail) : false;
        if (!hitDone && sseBuffer.trim()) processSseLine(sseBuffer);
      }
    }
  } finally {
    if (stopped) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  if (mode === "json" || mode === "unknown") return parseText(raw);
  return { text, data: hasChunk ? lastChunk : raw, format: "sse" };
}
