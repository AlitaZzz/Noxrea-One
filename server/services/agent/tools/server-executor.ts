/**
 * 服务端执行工具（execute: "server"）的统一入口。
 * 路由按工具策略分流，不按工具名硬编码类别；当前为 media_get_task / load_tool_group。
 */
import { getTask } from "@server/crud/task";
import { agentToolRegistry, type AgentToolScope } from "@server/services/agent/tools/registry";
import {
  canLoadAgentToolGroup,
  isLoadableAgentToolGroupId,
  isToolGroupActive,
  LOAD_TOOL_GROUP_NAME,
  type LoadableAgentToolGroupId,
} from "@server/services/agent/tools/tool-groups";

export function isServerTool(name: string): boolean {
  return agentToolRegistry.get(name)?.execute === "server";
}

export async function executeServerTool(
  name: string,
  args: Record<string, unknown>,
  ctx: { userId: string; toolScope?: AgentToolScope },
): Promise<{ content: string; failed?: boolean }> {
  if (name === "media_get_task") {
    const taskId = typeof args.taskId === "string" ? args.taskId : "";
    if (!taskId) return { content: JSON.stringify({ error: "missing_task_id" }), failed: true };
    const task = await getTask(taskId);
    if (!task || task.userId !== ctx.userId) {
      return { content: JSON.stringify({ error: "task_not_found" }), failed: true };
    }
    return {
      content: JSON.stringify({
        taskId: task.id,
        status: task.status,
        type: task.type,
        model: task.model,
        prompt: task.prompt,
        resultUrls: task.resultUrls ?? null,
        resultText: task.resultText ?? null,
        error: task.error ?? null,
        errorCode: task.errorCode ?? null,
      }),
    };
  }
  if (name === LOAD_TOOL_GROUP_NAME) {
    const scope = ctx.toolScope ?? { canvas: true };
    const rawGroups = Array.isArray(args.groups) ? args.groups : [];
    if (rawGroups.length === 0 || rawGroups.some((group) => !isLoadableAgentToolGroupId(group))) {
      return { content: JSON.stringify({ error: "invalid_tool_groups" }), failed: true };
    }
    const groups = [...new Set(rawGroups as LoadableAgentToolGroupId[])];
    const unavailable = groups.filter((group) => !canLoadAgentToolGroup(group, { canvas: scope.canvas }));
    if (unavailable.length > 0) {
      return { content: JSON.stringify({ error: "tool_group_unavailable", unavailable }), failed: true };
    }
    const loaded: string[] = [];
    const alreadyLoaded: string[] = [];
    for (const group of groups) {
      if (isToolGroupActive(group, scope)) alreadyLoaded.push(group);
      else loaded.push(group);
    }
    return { content: JSON.stringify({ loaded, alreadyLoaded }) };
  }
  return { content: JSON.stringify({ error: "server_tool_not_implemented", tool: name }), failed: true };
}
