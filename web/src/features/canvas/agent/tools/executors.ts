/**
 * 画布 Agent 工具执行适配器（specs/canvas/canvas-agent-architecture.md 规则 4.2）。
 * 只负责把工具调用映射到领域命令；校验、写入、历史与快照判断全部在命令层。
 */
"use client";

import type { AgentToolCall, AgentToolResult } from "@/features/canvas/agent/types";
import { executeCanvasCommand, executeGenerateMedia } from "@/features/canvas/commands/handlers";
import type { HistoryOrigin } from "@/features/canvas/stores/history-recorder";

/** 工具名 → 领域命令 id；message_user / ask_user 由流 hook 直接处理，不进入命令层 */
const TOOL_COMMANDS: Record<string, string> = {
  canvas_delete_nodes: "node.delete",
  canvas_delete_edges: "node.disconnect",
  canvas_duplicate_node: "node.duplicate",
  canvas_move_node: "node.move",
  canvas_arrange: "canvas.arrange",
  canvas_set_viewport: "canvas.setViewport",
  canvas_select_nodes: "canvas.select",
  canvas_get_state: "canvas.state",
  canvas_get_node_detail: "node.detail",
  canvas_list_capabilities: "canvas.capabilities",
  canvas_apply_ops: "canvas.applyOps",
  canvas_node_action: "node.action",
};

/** 由流 hook 直接处理（不进入同步命令适配）的工具：ask_user 等待问卷，media_generate 走异步生成提交 */
const HOOK_HANDLED_TOOLS = new Set(["ask_user", "media_generate"]);

/** 异步适配：media_generate 走平台生成提交接口；其余工具复用同步命令适配 */
export async function executeCanvasToolCallAsync(
  call: AgentToolCall,
  history: HistoryOrigin = { kind: "skip" },
): Promise<AgentToolResult> {
  if (call.name === "media_generate") {
    const out = await executeGenerateMedia(call.args, history);
    return { toolCallId: call.id, content: out.content, mutated: out.mutated, failed: out.failed };
  }
  return executeCanvasToolCall(call, history);
}

export function executeCanvasToolCall(
  call: AgentToolCall,
  history: HistoryOrigin = { kind: "skip" },
): AgentToolResult {
  const commandId = TOOL_COMMANDS[call.name];
  if (!commandId || HOOK_HANDLED_TOOLS.has(call.name)) {
    return {
      toolCallId: call.id,
      content: `工具「${call.name}」不支持。`,
      mutated: false,
      failed: true,
    };
  }
  const out = executeCanvasCommand(commandId, call.args, history);
  return { toolCallId: call.id, content: out.content, mutated: out.mutated, failed: out.failed };
}
