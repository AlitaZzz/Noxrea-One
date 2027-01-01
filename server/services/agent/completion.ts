/**
 * Agent 上游调用层（specs/platform/admin-channels-models.md 规则 12/15/16）。
 * 统一平台运行时：按目录 text 选项选路（档位 + 权重随机 + 冷却），
 * 每次尝试固化当次线路配置，使用 openai-chat 协议与线路执行配置；
 * 仅在上游 2xx 流式响应开始前允许冷却切换，开始输出后中断不切换。
 */
import {
  buildTextRequestBody,
  defaultTextCapabilities,
  estimateTextRequestBodyTokens,
  resolveChannelModelEndpoint,
  textCapabilitiesSatisfyInput,
  textInputBudget,
  type ResolvedTextAudioRef,
  type ResolvedTextMedia,
  type TextAgentMessageInput,
  type TextMediaCounts,
  type TextModelCapabilities,
} from "@leosa/shared/channels";
import { getWorkerApiTimeout } from "@server/core/http-client";
import { logEvent } from "@server/core/logger/utils";
import { type AgentToolScope, agentToolRegistry } from "@server/services/agent/tools/registry";
import "@server/services/agent/tools/definitions/index"; // 触发工具注册（副作用）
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
  extractChatCompletionReasoning,
  extractChatCompletionText,
  extractChatToolCalls,
  extractSseDelta,
  extractSseReasoning,
  ToolCallAccumulator,
  type ProtocolToolCall,
} from "@server/services/platform/protocols";
import { selectRouteForOption } from "@server/services/platform/scheduler";
import {
  buildExecutionSnapshot,
  type ExecutionSnapshot,
} from "@server/services/platform/snapshot";
import {
  resolveRefAudio,
  resolveRefAudioInput,
  resolveRefImages,
  resolveRefVideo,
} from "@server/services/resolvers/reference";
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

function failureResult(
  errorCode:
    | "agent.upstream_failed"
    | "agent.model_unavailable"
    | "agent.input_unavailable"
    | "agent.context_exceeded",
): RunResult {
  return { ok: false, error: errorCode, errorCode };
}

function mediaCountsInMessages(messages: readonly AgentMessage[]): TextMediaCounts {
  return messages.reduce(
    (counts, message) => ({
      images: counts.images + (message.images?.length ?? 0),
      videos: counts.videos + (message.videos?.length ?? 0),
      audios: counts.audios + (message.audios?.length ?? 0),
    }),
    { images: 0, videos: 0, audios: 0 },
  );
}

function textCapabilitiesOfSnapshot(snapshot: ExecutionSnapshot): TextModelCapabilities {
  return snapshot.textCapabilities ?? defaultTextCapabilities();
}

function placeholderMedia(message: AgentMessage, caps: TextModelCapabilities): ResolvedTextMedia | undefined {
  const media: ResolvedTextMedia = {
    ...(message.images?.length ? { images: message.images.map(() => "x") } : {}),
    ...(message.videos?.length ? { videos: message.videos.map(() => "x") } : {}),
    ...(message.audios?.length
      ? {
          audios: message.audios.map((): ResolvedTextAudioRef =>
            caps.request.audioInput === "input_audio" ? { data: "x", format: "wav" } : "x",
          ),
        }
      : {}),
  };
  return media.images || media.videos || media.audios ? media : undefined;
}

async function resolveMessageMedia(
  message: AgentMessage,
  snapshot: ExecutionSnapshot,
  caps: TextModelCapabilities,
): Promise<ResolvedTextMedia | undefined> {
  const images = message.images?.length
    ? await resolveRefImages(message.images, snapshot.refDelivery.image, caps.input.images.maxImageBytes)
    : [];
  const videos = message.videos?.length
    ? await resolveRefVideo(message.videos, snapshot.refDelivery.video, caps.input.videos.maxVideoBytes)
    : [];
  const audios: ResolvedTextAudioRef[] = message.audios?.length
    ? caps.request.audioInput === "input_audio"
      ? await resolveRefAudioInput(message.audios, caps.input.audios.maxAudioBytes)
      : await resolveRefAudio(message.audios, snapshot.refDelivery.audio, caps.input.audios.maxAudioBytes)
    : [];
  if (images.length === 0 && videos.length === 0 && audios.length === 0) return undefined;
  return {
    ...(images.length ? { images } : {}),
    ...(videos.length ? { videos } : {}),
    ...(audios.length ? { audios } : {}),
  };
}

function buildAgentBudgetBody(input: {
  messages: AgentMessage[];
  snapshot: ExecutionSnapshot;
  caps: TextModelCapabilities;
  agent: boolean;
  toolScope?: AgentToolScope;
  thinkingLevel?: string;
}): Record<string, unknown> {
  const neutral: TextAgentMessageInput[] = input.messages.map((message) => {
    const media = placeholderMedia(message, input.caps);
    return {
      role: message.role,
      content: message.content,
      ...(message.toolCalls?.length ? { toolCalls: message.toolCalls } : {}),
      ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
      ...(media ? { media } : {}),
    };
  });
  return buildTextRequestBody({
    textCapabilities: input.caps,
    executionConfig: input.snapshot.executionConfig,
    protocol: input.snapshot.protocol,
    upstreamModelKey: input.snapshot.upstreamModelKey,
    paramSchema: input.snapshot.paramSchema,
    constants: input.snapshot.executionConfig.constants,
    messages: neutral,
    thinkingLevel: input.thinkingLevel,
    stream: true,
    tools: input.agent ? agentToolRegistry.getOpenAiTools(input.toolScope) : undefined,
    toolChoice: input.agent ? "auto" : undefined,
    parallelToolCalls: input.agent ? false : undefined,
  });
}

function agentEstimateTokens(input: {
  messages: AgentMessage[];
  snapshot: ExecutionSnapshot;
  caps: TextModelCapabilities;
  agent: boolean;
  toolScope?: AgentToolScope;
  thinkingLevel?: string;
}): number {
  return estimateTextRequestBodyTokens(
    buildAgentBudgetBody(input),
    input.caps,
  );
}

/** 按当前快照线路预算裁剪旧回合：每次从原始消息重新计算，返回 null 表示当前轮仍超预算。 */
function trimMessagesForSnapshot(input: {
  messages: AgentMessage[];
  snapshot: ExecutionSnapshot;
  caps: TextModelCapabilities;
  agent: boolean;
  toolScope?: AgentToolScope;
  thinkingLevel?: string;
}): AgentMessage[] | null {
  const budget = textInputBudget(input.caps.limits);
  const estimate = (messages: AgentMessage[]) => agentEstimateTokens({ ...input, messages });
  if (estimate(input.messages) <= budget) return input.messages;

  const lastUserIndex = (() => {
    for (let i = input.messages.length - 1; i >= 0; i -= 1) {
      if (input.messages[i]!.role === "user") return i;
    }
    return -1;
  })();
  if (lastUserIndex < 0) return null;

  const groups: number[][] = [];
  let currentGroup: number[] | null = null;
  for (let i = 0; i < lastUserIndex; i += 1) {
    const message = input.messages[i]!;
    if (message.role === "system") continue;
    if (message.role === "user") {
      currentGroup = [i];
      groups.push(currentGroup);
    } else {
      if (!currentGroup) {
        currentGroup = [];
        groups.push(currentGroup);
      }
      currentGroup.push(i);
    }
  }
  if (groups.length === 0) return null;

  for (let omittedGroups = 1; omittedGroups <= groups.length; omittedGroups += 1) {
    const removed = new Set(groups.slice(0, omittedGroups).flat());
    const notice: AgentMessage = {
      role: "system",
      content: `较早 ${omittedGroups} 组会话未发送，历史未删除`,
    };
    const candidate: AgentMessage[] = [];
    let noticeInserted = false;
    for (let i = 0; i < input.messages.length; i += 1) {
      if (removed.has(i)) {
        if (!noticeInserted) {
          candidate.push(notice);
          noticeInserted = true;
        }
        continue;
      }
      candidate.push(input.messages[i]!);
    }
    if (estimate(candidate) <= budget) return candidate;
  }
  return null;
}

type AttemptOutcome = { kind: "switch" } | { kind: "result"; result: RunResult };

async function runChatAttempt(input: {
  snapshot: ExecutionSnapshot;
  messages: AgentMessage[];
  agent: boolean;
  toolScope?: AgentToolScope;
  thinkingLevel?: string;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  startedAt: number;
}): Promise<AttemptOutcome> {
  const { snapshot, messages, agent, toolScope, thinkingLevel, signal, onDelta, onReasoning, startedAt } = input;
  const elapsed = () => Date.now() - startedAt;
  const optionId = snapshot.option.id;
  const caps = textCapabilitiesOfSnapshot(snapshot);

  let neutralMessages: TextAgentMessageInput[];
  try {
    neutralMessages = [];
    for (const message of messages) {
      const media = await resolveMessageMedia(message, snapshot, caps);
      neutralMessages.push({
        role: message.role,
        content: message.content,
        ...(message.toolCalls?.length ? { toolCalls: message.toolCalls } : {}),
        ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
        ...(media ? { media } : {}),
      });
    }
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

  const body = buildTextRequestBody({
    textCapabilities: caps,
    executionConfig: snapshot.executionConfig,
    protocol: snapshot.protocol,
    upstreamModelKey: snapshot.upstreamModelKey,
    paramSchema: snapshot.paramSchema,
    constants: snapshot.executionConfig.constants,
    messages: neutralMessages,
    thinkingLevel,
    stream: true,
    tools: agent ? agentToolRegistry.getOpenAiTools(toolScope) : undefined,
    toolChoice: agent ? "auto" : undefined,
    parallelToolCalls: agent ? false : undefined,
  });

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
      const reasoningDelta = extractSseReasoning(data);
      if (reasoningDelta) onReasoning?.(reasoningDelta);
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
      const reasoning = extractChatCompletionReasoning(data);
      if (reasoning) onReasoning?.(reasoning);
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
  toolScope?: AgentToolScope;
  thinkingLevel?: string;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}): Promise<RunResult> {
  const startedAt = Date.now();
  const attempted = new Set<string>();
  const agent = args.agent ?? false;
  const requiredMediaCounts = mediaCountsInMessages(args.messages);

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
    if (
      !textCapabilitiesSatisfyInput(target.summary.textCapabilities, requiredMediaCounts)
    ) {
      const errorCode = attempted.size === 0 ? "agent.input_unavailable" : "agent.upstream_failed";
      logEvent("chat.stream", {
        level: "warn",
        stage: "input_unavailable",
        model: args.model,
        optionId: args.optionId,
        imageCount: requiredMediaCounts.images,
        videoCount: requiredMediaCounts.videos,
        audioCount: requiredMediaCounts.audios,
        errorCode,
      });
      return failureResult(errorCode);
    }
    const selection = await selectRouteForOption({
      graph: target.graph,
      option: target.option,
      capability: "text",
      excludedRouteIds: attempted,
      requiredMediaCounts,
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

    const caps = textCapabilitiesOfSnapshot(snapshot);
    const trimmedMessages = trimMessagesForSnapshot({
      messages: args.messages,
      snapshot,
      caps,
      agent,
      toolScope: args.toolScope,
      thinkingLevel: args.thinkingLevel,
    });
    if (!trimmedMessages) {
      logEvent("chat.stream", {
        level: "warn",
        stage: "context_exceeded",
        optionId: args.optionId,
      });
      return failureResult("agent.context_exceeded");
    }

    const outcome = await runChatAttempt({
      snapshot,
      messages: trimmedMessages,
      agent,
      toolScope: args.toolScope,
      thinkingLevel: args.thinkingLevel,
      signal: args.signal,
      onDelta: args.onDelta,
      onReasoning: args.onReasoning,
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
