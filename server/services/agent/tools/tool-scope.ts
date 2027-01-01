/**
 * Agent 工具 Scope 统一解析（specs/canvas/canvas-agent-architecture.md 规则 2.7）。
 * 从会话持久化历史推导已加载工具组与读取收敛隐藏状态；/stream、/tool-result 与服务端递归续轮共用。
 */
import type { HistoryMessage } from "@server/services/agent/context-builder";
import { agentToolRegistry, type AgentToolScope } from "@server/services/agent/tools/registry";
import {
  isLoadableAgentToolGroupId,
  LOAD_TOOL_GROUP_NAME,
  type AgentToolGroupId,
} from "@server/services/agent/tools/tool-groups";

/** 扫描历史中的 load_tool_group 调用与对应成功 tool 结果，返回已成功加载的工具组。 */
export function resolveLoadedToolGroups(history: readonly HistoryMessage[]): AgentToolGroupId[] {
  const callGroups = new Map<string, string[]>();
  for (const message of history) {
    if (message.role !== "assistant" || !message.toolCalls?.length) continue;
    for (const call of message.toolCalls) {
      if (call.name !== LOAD_TOOL_GROUP_NAME || !call.id) continue;
      const rawGroups = Array.isArray(call.args?.groups) ? call.args.groups : [];
      const groups = rawGroups.filter((group): group is string => typeof group === "string");
      if (groups.length > 0) callGroups.set(call.id, groups);
    }
  }
  if (callGroups.size === 0) return [];

  const loaded = new Set<AgentToolGroupId>();
  for (const message of history) {
    if (message.role !== "tool" || !message.toolCallId) continue;
    const groups = callGroups.get(message.toolCallId);
    if (!groups) continue;
    try {
      const parsed = JSON.parse(message.content) as { loaded?: unknown };
      if (!Array.isArray(parsed.loaded)) continue;
      for (const group of parsed.loaded) {
        if (isLoadableAgentToolGroupId(group)) loaded.add(group);
      }
    } catch {
      // 非法历史结果按未加载处理
    }
  }
  return [...loaded];
}

/** 本轮读取收敛判断：当前用户回合内只读调用达到阈值且最近一步全是只读时，下一步临时隐藏只读工具。 */
export function shouldHideReadTools(history: readonly HistoryMessage[]): boolean {
  let start = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user") {
      start = i;
      break;
    }
  }
  if (start < 0) return false;
  let readCalls = 0;
  let lastCalls: Array<{ name: string }> = [];
  for (let i = start + 1; i < history.length; i++) {
    const msg = history[i];
    if (msg.role !== "assistant" || !msg.toolCalls?.length) continue;
    lastCalls = msg.toolCalls;
    for (const call of msg.toolCalls) {
      if (agentToolRegistry.get(call.name)?.kind === "read") readCalls++;
    }
  }
  if (readCalls < 6 || lastCalls.length === 0) return false;
  return lastCalls.every((call) => agentToolRegistry.get(call.name)?.kind === "read");
}

/**
 * 统一解析工具 Scope：保留调用方的基础权限字段，从历史计算已加载组与读取收敛。
 * history 必须包含当前用户消息（见 Spec 2.7）。
 */
export function resolveAgentToolScope(
  baseScope: Pick<AgentToolScope, "canvas" | "readOnly" | "generationMode">,
  history: readonly HistoryMessage[],
): AgentToolScope {
  return {
    ...baseScope,
    loadedGroups: resolveLoadedToolGroups(history),
    hideReadTools: shouldHideReadTools(history),
  };
}
