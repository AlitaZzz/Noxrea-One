/**
 * Agent 上游调用层（specs/platform/admin-channels-models.md 规则 12/15/16）。
 * 统一平台运行时：按目录 text 选项选路（档位 + 权重随机 + 冷却），
 * 每次尝试固化当次线路配置，使用 openai-chat 协议与线路执行配置；
 * 仅在上游 2xx 流式响应开始前允许冷却切换，开始输出后中断不切换。
 */
import { cloneData, resolveChannelModelEndpoint } from "@leosa/shared/channels";
import { getWorkerApiTimeout } from "@server/core/http-client";
import { logEvent } from "@server/core/logger/utils";
import { agentToolRegistry } from "@server/services/agent/tools/registry";
import "@server/services/agent/tools/definitions"; // 触发工具注册（副作用）
import type { AgentMessage } from "@server/services/agent/context-builder";
import { resolveSubmitTarget } from "@server/services/platform/catalog";
import { isCooldownStatus, recordRouteCooldown } from "@server/services/platform/cooldown";
import {
  buildChannelRequestHeaders,
  createChannelDispatcher,
  fetchChannel,
  validateChannelTarget,
} from "@server/services/platform/outbound";
import {
  extractChatCompletionText,
  extractChatToolCalls,
  extractSseDelta,
  ToolCallAccumulator,
  type ProtocolToolCall,
} from "@server/services/platform/protocols";
import { selectRouteForOption } from "@server/services/platform/scheduler";
import {
  buildExecutionSnapshot,
  type ExecutionSnapshot,
} from "@server/services/platform/snapshot";
import { resolveRefImages } from "@server/services/resolvers/reference";
import { GenerationFailureError } from "@server/services/tasks/failure";

export type RunResult =
  | { ok: true; text: string; toolCalls?: ProtocolToolCall[] }
  | { ok: false; error: string; errorCode?: string };

/** 流式 body 空闲超时：fetchWithTimeout 的 headers 超时之后、响应体逐块读取的空闲保护 */
const STREAM_IDLE_TIMEOUT_MS = 120_000;

function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<{ done: boolean; value?: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reader.cancel().catch(() => {});
      reject(new Error(`upstream stream idle: no data for ${STREAM_IDLE_TIMEOUT_MS / 1000}s`));
    }, STREAM_IDLE_TIMEOUT_MS);
    reader.read().then(
      (r) => {
        clearTimeout(timer);
        resolve(r);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function failureResult(errorCode: "agent.upstream_failed" | "agent.model_unavailable"): RunResult {
  return { ok: false, error: errorCode, errorCode };
}

async function buildUpstreamMessages(
  messages: AgentMessage[],
  snapshot: ExecutionSnapshot,
): Promise<Array<Record<string, unknown>>> {
  const upstreamMessages: Array<Record<string, unknown>> = [];
  for (const m of messages) {
    if (m.role === "tool") {
      upstreamMessages.push({
        role: "tool",
        tool_call_id: m.toolCallId ?? "",
        content: m.content,
      });
      continue;
    }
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
    if (m.images && m.images.length > 0) {
      const resolved = await resolveRefImages(m.images, snapshot.refDelivery.image);
      const content: Array<Record<string, unknown>> = [{ type: "text", text: m.content }];
      for (const url of resolved) {
        content.push({ type: "image_url", image_url: { url } });
      }
      upstreamMessages.push({ role: m.role, content });
    } else {
      upstreamMessages.push({ role: m.role, content: m.content });
    }
  }
  return upstreamMessages;
}

type AttemptOutcome = { kind: "switch" } | { kind: "result"; result: RunResult };

async function runChatAttempt(input: {
  snapshot: ExecutionSnapshot;
  messages: AgentMessage[];
  agent: boolean;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
  startedAt: number;
}): Promise<AttemptOutcome> {
  const { snapshot, messages, agent, signal, onDelta, startedAt } = input;
  const elapsed = () => Date.now() - startedAt;
  const optionId = snapshot.option.id;

  let upstreamMessages: Array<Record<string, unknown>>;
  try {
    upstreamMessages = await buildUpstreamMessages(messages, snapshot);
  } catch (err: unknown) {
    const code = err instanceof GenerationFailureError ? err.errorCode : undefined;
    logEvent("chat.stream", {
      level: "warn",
      stage: "reference_failed",
      optionId,
      errorCode: code ?? null,
    });
    return { kind: "result", result: failureResult("agent.upstream_failed") };
  }

  const endpoint = resolveChannelModelEndpoint({
    capability: "text",
    executionConfig: snapshot.executionConfig,
    baseUrl: snapshot.channel.baseUrl,
    hasRefImages: false,
  });
  if (!endpoint.url) {
    logEvent("chat.stream", {
      level: "warn",
      stage: "endpoint_missing",
      optionId,
      endpointKey: endpoint.endpointKey,
    });
    return { kind: "result", result: failureResult("agent.upstream_failed") };
  }

  const body: Record<string, unknown> = {
    ...cloneData(snapshot.executionConfig.constants ?? {}),
    model: snapshot.upstreamModelKey,
    messages: upstreamMessages,
    stream: true,
  };
  if (agent) {
    body.tools = agentToolRegistry.getOpenAiTools();
    body.tool_choice = "auto";
    body.parallel_tool_calls = false;
  }

  let dispatcher: ReturnType<typeof createChannelDispatcher>;
  try {
    await validateChannelTarget(endpoint.url);
    dispatcher = createChannelDispatcher(snapshot.channel.proxyUrl);
  } catch (err: unknown) {
    logEvent("chat.stream", {
      level: "warn",
      stage: "outbound_rejected",
      optionId,
      errorName: err instanceof Error ? err.name : "unknown",
    });
    return { kind: "result", result: failureResult("agent.upstream_failed") };
  }

  try {
    logEvent("chat.stream", {
      stage: "upstream_start",
      model: snapshot.publicModel.code,
      optionId,
      protocol: snapshot.protocol,
      channelModelId: snapshot.channelModelId,
      messages: messages.length,
      agent,
    });

    let resp: Response;
    try {
      resp = await fetchChannel({
        url: endpoint.url,
        method: "POST",
        headers: buildChannelRequestHeaders(snapshot.channel),
        body,
        dispatcher: dispatcher.dispatcher,
        timeoutMs: getWorkerApiTimeout(),
        signal,
      });
    } catch (err: unknown) {
      logEvent("chat.stream", {
        level: "warn",
        stage: "exception",
        optionId,
        errorName: err instanceof Error ? err.name : "unknown",
        elapsedMs: elapsed(),
      });
      return { kind: "result", result: failureResult("agent.upstream_failed") };
    }

    logEvent("chat.stream", { stage: "upstream_headers", status: resp.status, elapsedMs: elapsed() });

    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      logEvent("chat.stream", {
        level: "warn",
        stage: "upstream_error",
        status: resp.status,
        // 上游错误正文可能回显签名 URL 或用户输入，只记录长度，不写入日志
        bodyLength: txt.length,
        elapsedMs: elapsed(),
      });
      if (isCooldownStatus(resp.status)) {
        await recordRouteCooldown({
          status: resp.status,
          channelId: snapshot.channelId,
          channelModelId: snapshot.channelModelId,
          retryAfter: resp.headers.get("retry-after"),
        });
        return { kind: "switch" };
      }
      return { kind: "result", result: failureResult("agent.upstream_failed") };
    }

    // 已收到上游 2xx：此后的任何失败都不再切换线路
    if (!resp.body) {
      return { kind: "result", result: failureResult("agent.upstream_failed") };
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let mode: "unknown" | "json" | "sse" = "unknown";
    let raw = "";
    let buffer = "";
    let full = "";
    let firstDeltaLogged = false;
    let stoppedByDone = false;
    const toolAcc = new ToolCallAccumulator();

    const processLine = (rawLine: string): boolean => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return false;
      const data = line.slice(5).trim();
      if (!data) return false;
      if (data === "[DONE]") return true;
      const delta = extractSseDelta(data);
      if (delta) {
        if (!firstDeltaLogged) {
          firstDeltaLogged = true;
          logEvent("chat.stream", { stage: "first_delta", elapsedMs: elapsed() });
        }
        full += delta;
        onDelta(delta);
      }
      if (agent) toolAcc.feed(data);
      return false;
    };
    const consumeSse = (chunk: string): boolean => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (processLine(line)) return true;
      }
      return false;
    };

    try {
      for (;;) {
        const { done, value } = await readWithIdleTimeout(reader);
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
            stoppedByDone = true;
            break;
          }
          continue;
        }
        if (mode === "sse" && consumeSse(decoded)) {
          stoppedByDone = true;
          break;
        }
      }
      if (!stoppedByDone) {
        const tail = decoder.decode();
        if (mode === "unknown" || mode === "json") {
          raw += tail;
        } else {
          const hitDone = tail ? consumeSse(tail) : false;
          if (!hitDone && buffer.trim()) processLine(buffer);
        }
      }
    } catch (err: unknown) {
      logEvent("chat.stream", {
        level: "warn",
        stage: "stream_interrupted",
        optionId,
        errorName: err instanceof Error ? err.name : "unknown",
        elapsedMs: elapsed(),
      });
      return { kind: "result", result: failureResult("agent.upstream_failed") };
    } finally {
      if (stoppedByDone) await reader.cancel().catch(() => {});
      reader.releaseLock();
    }

    if (mode === "json") {
      let data: unknown;
      try {
        data = JSON.parse(raw) as unknown;
      } catch {
        return { kind: "result", result: failureResult("agent.upstream_failed") };
      }
      const text = extractChatCompletionText(data);
      const toolCalls = agent ? extractChatToolCalls(data) : [];
      if (!text && toolCalls.length === 0) {
        logEvent("chat.stream", {
          level: "warn",
          stage: "upstream_empty",
          optionId,
          elapsedMs: elapsed(),
        });
        return { kind: "result", result: failureResult("agent.upstream_failed") };
      }
      if (text) onDelta(text);
      logEvent("chat.stream", {
        stage: "upstream_done",
        textLen: text.length,
        toolCalls: toolCalls.length,
        elapsedMs: elapsed(),
      });
      return {
        kind: "result",
        result: { ok: true, text, ...(toolCalls.length ? { toolCalls } : {}) },
      };
    }

    const toolCalls = agent ? toolAcc.finish() : [];
    if (!full && toolCalls.length === 0) {
      logEvent("chat.stream", {
        level: "warn",
        stage: "upstream_empty",
        optionId,
        elapsedMs: elapsed(),
      });
      return { kind: "result", result: failureResult("agent.upstream_failed") };
    }
    logEvent("chat.stream", {
      stage: "upstream_done",
      textLen: full.length,
      toolCalls: toolCalls.length,
      elapsedMs: elapsed(),
    });
    return {
      kind: "result",
      result: { ok: true, text: full, ...(toolCalls.length ? { toolCalls } : {}) },
    };
  } finally {
    await dispatcher.close();
  }
}

export async function runCompletionStream(args: {
  messages: AgentMessage[];
  model: string;
  optionId: string;
  agent?: boolean;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
}): Promise<RunResult> {
  const startedAt = Date.now();
  const attempted = new Set<string>();
  const agent = args.agent ?? false;

  for (;;) {
    const target = await resolveSubmitTarget({
      type: "llm",
      model: args.model,
      optionId: args.optionId,
    });
    if (!target) {
      logEvent("chat.stream", {
        level: "warn",
        stage: "model_unavailable",
        model: args.model,
        optionId: args.optionId,
      });
      return failureResult("agent.model_unavailable");
    }
    const selection = await selectRouteForOption({
      graph: target.graph,
      option: target.option,
      capability: "text",
      excludedRouteIds: attempted,
    });
    if (!selection.route) {
      const errorCode = attempted.size === 0 ? "agent.model_unavailable" : "agent.upstream_failed";
      logEvent("chat.stream", {
        level: "warn",
        stage: "route_unavailable",
        model: args.model,
        optionId: args.optionId,
        errorCode,
      });
      return failureResult(errorCode);
    }
    const route = selection.route;
    const snapshot = buildExecutionSnapshot({
      graph: target.graph,
      model: target.model,
      option: target.option,
      route,
      capability: "text",
      videoMode: null,
      attempts: [],
    });
    if (!snapshot) {
      return failureResult("agent.model_unavailable");
    }

    const outcome = await runChatAttempt({
      snapshot,
      messages: args.messages,
      agent,
      signal: args.signal,
      onDelta: args.onDelta,
      startedAt,
    });
    if (outcome.kind === "result") return outcome.result;

    attempted.add(route.id);
    logEvent("chat.stream", {
      level: "warn",
      stage: "route_switched",
      optionId: args.optionId,
      routeId: route.id,
      attempted: attempted.size,
    });
  }
}
