/**
 * Agent 上游调用层。
 * 封装从 chat 抽离的上游 LLM 调用逻辑：解析可用渠道、组装上游请求、
 * 执行流式补全，并累积 tool_call 结果。
 */

import type { ProtocolService, ProtocolToolCall } from "@server/services/protocols/base";
import { getProtocol } from "@server/services/protocols/base";
import { getProvider, getProviders } from "@server/crud/model-config";
import "@server/services/agent/tools/definitions"; // 触发工具注册（副作用）
import { agentToolRegistry } from "@server/services/agent/tools/registry";
import { fetchWithTimeout, getWorkerApiTimeout } from "@server/core/http-client";
import { resolveRefImages } from "@server/services/resolvers/reference";
import { logEvent } from "@server/core/logger/utils";

import type { AgentMessage } from "@server/services/agent/context-builder";

/** 供应商解析：按 providerId 精确查找，否则按 model 名称匹配，最后回退第一个 */
export async function resolveProvider(userId: number, providerId?: number, model?: string) {
  if (providerId) {
    return getProvider(providerId, userId);
  }
  const providers = await getProviders(userId);
  const modelName = model?.trim();
  if (modelName && providers.length) {
    const matched = providers.find((p) => p.models.some((m: { name: string }) => m.name === modelName));
    if (matched) return matched;
  }
  return providers[0] ?? null;
}

export type BuildResult =
  | { ok: true; url: string; method: string; headers: Record<string, string>; body: unknown; protocol: ProtocolService; providerName: string }
  | { ok: false; error: string; errorCode?: string };

/** 构造上游请求：解析参考图、注入 stream:true、按协议组装 body */
export async function buildUpstream(args: {
  messages: AgentMessage[];
  providerId?: number;
  model?: string;
  userId: number;
  /** 是否注入 Agent 工具（按协议能力声明判断） */
  agent?: boolean;
}): Promise<BuildResult> {
  const requestedModel = args.model?.trim() || undefined;
  const provider = await resolveProvider(args.userId, args.providerId, requestedModel);
  if (!provider) {
    return { ok: false, error: "no available provider", errorCode: "agent.provider_not_found" };
  }

  const protocol = getProtocol(provider.protocol);
  if (!protocol?.buildLlmRequest) {
    return {
      ok: false,
      error: `protocol ${provider.protocol} not support llm`,
      errorCode: "agent.upstream_failed",
    };
  }

  const upstreamMessages: Array<Record<string, unknown>> = [];
  for (const m of args.messages) {
    // 工具执行结果消息
    if (m.role === "tool") {
      upstreamMessages.push({
        role: "tool",
        tool_call_id: m.toolCallId ?? "",
        content: m.content,
      });
      continue;
    }

    // assistant 发起的工具调用需原样回填，否则上游会拒绝后续 tool 消息
    if (m.role === "assistant" && m.toolCalls?.length) {
      upstreamMessages.push({
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((t) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: JSON.stringify(t.args ?? {}) },
        })),
      });
      continue;
    }

    if (m.images && m.images.length > 0 && protocol.capabilities?.supportsImageParts) {
      const resolved = await resolveRefImages(m.images);
      const content: Array<Record<string, unknown>> = [{ type: "text", text: m.content }];
      for (const url of resolved) {
        content.push({ type: "image_url", image_url: { url } });
      }
      upstreamMessages.push({ role: m.role, content });
    } else {
      upstreamMessages.push({ role: m.role, content: m.content });
    }
  }

  const body: Record<string, unknown> = {
    model: requestedModel ?? provider.models?.[0]?.name ?? "",
    messages: upstreamMessages,
    stream: true,
  };

  if (args.agent && protocol.capabilities?.supportsTools) {
    body.tools = agentToolRegistry.getOpenAiTools();
    body.tool_choice = "auto";
    body.parallel_tool_calls = false;
  }

  const req = protocol.buildLlmRequest(provider.baseUrl, provider.apiKey, body);
  return {
    ok: true,
    url: req.url,
    method: req.method,
    headers: req.headers,
    body: req.body,
    protocol,
    providerName: provider.name,
  };
}

export type RunResult =
  | { ok: true; text: string; toolCalls?: ProtocolToolCall[] }
  | { ok: false; error: string; errorCode?: string };

/**
 * 流式 body 空闲超时：fetchWithTimeout 的超时只覆盖「等响应头」阶段，
 * 响应头返回后 body 读取无任何保护--上游 200 但长时间不推数据时
 * reader.read() 会永久挂起，前端表现为一直「思考中」。
 */
const STREAM_IDLE_TIMEOUT_MS = 120_000;

function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>
): Promise<{ done: boolean; value?: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reader.cancel().catch(() => {});
      reject(new Error(`upstream stream idle: no data for ${STREAM_IDLE_TIMEOUT_MS / 1000}s`));
    }, STREAM_IDLE_TIMEOUT_MS);
    reader.read().then(
      (r) => { clearTimeout(timer); resolve(r); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

/** 流式调用：逐 chunk 推 delta、累积 tool_calls */
export async function runCompletionStream(args: {
  messages: AgentMessage[];
  providerId?: number;
  model?: string;
  userId: number;
  agent?: boolean;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
}): Promise<RunResult> {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  const model = args.model?.trim() || undefined;

  const built = await buildUpstream({ ...args, model });
  if (!built.ok) {
    logEvent("chat.stream", { stage: "build_failed", model: model ?? null, error: built.error });
    return { ok: false, error: built.error, errorCode: built.errorCode };
  }

  // B4 修复：provider 信息由 buildUpstream 随结果透传，不再二次查库
  logEvent("chat.stream", {
    stage: "upstream_start",
    provider: built.providerName,
    protocol: built.protocol.name,
    model: model ?? null,
    messages: args.messages.length,
    agent: args.agent ?? false,
  });

  try {
    const resp = await fetchWithTimeout(built.url, {
      method: built.method,
      headers: built.headers,
      body: JSON.stringify(built.body),
      timeoutMs: getWorkerApiTimeout(),
      ...(args.signal ? { signal: args.signal } : {}),
    });
    logEvent("chat.stream", { stage: "upstream_headers", status: resp.status, elapsedMs: elapsed() });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      logEvent("chat.stream", { stage: "upstream_error", status: resp.status, body: txt.slice(0, 200), elapsedMs: elapsed() });
      // 上游响应体只进服务端日志，不随 SSE 下发原始内容；客户端按 errorCode 本地化
      return { ok: false, error: "agent.upstream_failed", errorCode: "agent.upstream_failed" };
    }

    const reader = resp.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let firstDeltaLogged = false;
    const toolAcc = new ToolCallAccumulator();

    while (true) {
      const { done, value } = await readWithIdleTimeout(reader);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;

        const delta = extractDelta(data);
        if (delta) {
          if (!firstDeltaLogged) {
            firstDeltaLogged = true;
            logEvent("chat.stream", { stage: "first_delta", elapsedMs: elapsed() });
          }
          full += delta;
          args.onDelta(delta);
        }

        if (args.agent) toolAcc.feed(data);
      }
    }

    const toolCalls = toolAcc.finish();
    logEvent("chat.stream", {
      stage: "upstream_done",
      textLen: full.length,
      toolCalls: toolCalls.length,
      elapsedMs: elapsed(),
    });
    return { ok: true, text: full, ...(toolCalls.length ? { toolCalls } : {}) };
  } catch (e) {
    logEvent("chat.stream", { stage: "exception", error: String(e), elapsedMs: elapsed() });
    return { ok: false, error: "agent.upstream_failed", errorCode: "agent.upstream_failed" };
  }
}

/**
 * 累积上游流式返回的 tool_calls 分片。
 *
 * OpenAI 流式协议里 tool_calls 是按 index 增量下发的：
 * 第一片带 id/function.name，后续片只带 function.arguments 的字符串增量。
 */
class ToolCallAccumulator {
  private slots = new Map<number, { id: string; name: string; argsText: string }>();

  feed(data: string): void {
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(data);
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
          if (parsed && typeof parsed === "object") parsedArgs = parsed as Record<string, unknown>;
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

/** 从上游 SSE data 行提取增量文本，按协议分支 */
function extractDelta(data: string): string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(data);
  } catch {
    return "";
  }

  // OpenAI 流式格式（choices[].delta.content）；ark 未注册 LLM，到不了这里
  const choices = json?.choices as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(choices)) {
    const delta = (choices[0]?.delta as Record<string, unknown> | undefined)?.content;
    if (typeof delta === "string") return delta;
  }

  return "";
}
