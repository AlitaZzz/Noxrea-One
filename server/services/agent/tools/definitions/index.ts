/**
 * Agent 工具注册入口（specs/canvas/canvas-agent-architecture.md 规则 3.6）。
 * 注册顺序固定：control 基础工具 → canvas_core → media → load_tool_group → canvas_ops，
 * 默认 Scope 的工具列表构成稳定前缀，已加载组只追加在末尾。
 */
import { agentToolRegistry } from "../registry";
import { CANVAS_CORE_TOOLS } from "./canvas-core";
import { CANVAS_OPS_TOOLS } from "./canvas-ops";
import { CONTROL_TOOLS, LOAD_TOOL_GROUP_TOOL_DEFINITION } from "./control";
import { MEDIA_TOOLS } from "./media";

for (const tool of [
  ...CONTROL_TOOLS,
  ...CANVAS_CORE_TOOLS,
  ...MEDIA_TOOLS,
  LOAD_TOOL_GROUP_TOOL_DEFINITION,
  ...CANVAS_OPS_TOOLS,
]) {
  agentToolRegistry.register(tool);
}
