/**
 * 高级画布操作工具组（canvas_ops）：默认不发送，经 load_tool_group 按需加载。
 */
import { z } from "zod/v4";
import { agentExposedActions, listCanvasNodeCapabilities } from "@leosa/shared/canvas-capabilities";

import type { AgentToolDefinition } from "../registry";
import { edgeItemSchema, intentSchema, snapshotHashSchema } from "./shared";

const CANVAS_DELETE_NODES_TOOL: AgentToolDefinition = {
  name: "canvas_delete_nodes",
  group: "canvas_ops",
  description:
    "删除一个或多个节点（连线会一并移除；删除组节点会连带删除其全部成员）。" +
    "写操作直接执行，可随本轮「撤销此轮」恢复。",
  zodSchema: z.object({
    intent: intentSchema,
    snapshotHash: snapshotHashSchema,
    nodeIds: z.array(z.string().min(1)).min(1).describe("要删除的节点 id 列表"),
  }),
  kind: "write",
  requiresCanvas: true,
  execute: "client",
  label: "删除节点",
};

const CANVAS_DELETE_EDGES_TOOL: AgentToolDefinition = {
  name: "canvas_delete_edges",
  group: "canvas_ops",
  description: "删除两个节点之间的连线（source → target 方向，同名反向的连线不受影响）。",
  zodSchema: z.object({
    intent: intentSchema,
    snapshotHash: snapshotHashSchema,
    edges: z.array(edgeItemSchema).min(1).describe("要删除的连线列表"),
  }),
  kind: "write",
  requiresCanvas: true,
  execute: "client",
  label: "删除连线",
};

const CANVAS_DUPLICATE_NODE_TOOL: AgentToolDefinition = {
  name: "canvas_duplicate_node",
  group: "canvas_ops",
  description:
    "复制一个已存在节点到原节点旁，新节点保留原节点的提示词、生成参数和已生成内容，不复制连线，也不继承组归属。" +
    "group 节点不支持复制。用户说「再做一个一样的」「复制这个」时使用。",
  zodSchema: z.object({
    intent: intentSchema,
    snapshotHash: snapshotHashSchema,
    nodeId: z.string().min(1).describe("要复制的节点 id"),
  }),
  kind: "write",
  requiresCanvas: true,
  execute: "client",
  label: "复制节点",
};

const CANVAS_MOVE_NODE_TOOL: AgentToolDefinition = {
  name: "canvas_move_node",
  group: "canvas_ops",
  description:
    "移动一个节点到指定位置，或对齐到某个参照物。\n" +
    "提供 x/y（画布世界坐标，节点左上角）；或提供 alignTo：\"center\" 表示移到当前视口中心，也可为另一节点的 id 表示移到其右侧附近。x/y 与 alignTo 二选一。",
  zodSchema: z.object({
    intent: intentSchema,
    snapshotHash: snapshotHashSchema,
    nodeId: z.string().min(1).describe("目标节点 id"),
    x: z.number().optional().describe("世界坐标 x（节点左上角）"),
    y: z.number().optional().describe("世界坐标 y（节点左上角）"),
    alignTo: z.string().optional().describe('对齐目标："center" 或另一节点 id'),
  }),
  kind: "write",
  requiresCanvas: true,
  execute: "client",
  label: "移动节点",
};

const CANVAS_ARRANGE_TOOL: AgentToolDefinition = {
  name: "canvas_arrange",
  group: "canvas_ops",
  description: "整理画布：把画布上已有的全部节点重排为整齐网格（有连线时按流向排序）并自适应缩放。",
  zodSchema: z.object({ intent: intentSchema, snapshotHash: snapshotHashSchema }).strict(),
  kind: "write",
  requiresCanvas: true,
  execute: "client",
  label: "整理画布",
};

const CANVAS_SET_VIEWPORT_TOOL: AgentToolDefinition = {
  name: "canvas_set_viewport",
  group: "canvas_ops",
  description: "移动视口：聚焦到某个节点（提供 nodeId），或跳转到指定坐标/缩放（提供 x/y/zoom，二选一）。",
  zodSchema: z.object({
    intent: intentSchema,
    nodeId: z.string().optional().describe("要聚焦的节点 id"),
    x: z.number().optional().describe("世界坐标 x"),
    y: z.number().optional().describe("世界坐标 y"),
    zoom: z.number().optional().describe("缩放级别（0.2-2，1 为原始大小）"),
  }),
  kind: "control",
  requiresCanvas: true,
  execute: "client",
  label: "调整视口",
};

const CANVAS_SELECT_NODES_TOOL: AgentToolDefinition = {
  name: "canvas_select_nodes",
  group: "canvas_ops",
  description: "选中画布上的一个或多个节点（高亮显示），可选同时把视口聚焦到这些节点。",
  zodSchema: z.object({
    intent: intentSchema,
    nodeIds: z.array(z.string().min(1)).min(1).describe("要选中的节点 id 列表"),
    focus: z.boolean().optional().describe("是否把视口居中到选中节点"),
  }),
  kind: "control",
  requiresCanvas: true,
  execute: "client",
  label: "选中节点",
};

const CANVAS_NODE_ACTION_TOOL: AgentToolDefinition = {
  name: "canvas_node_action",
  group: "canvas_ops",
  description:
    "执行节点能力注册表中已向 Agent 暴露的动作。参数为 nodeId、action、params；" +
    "写类动作需携带 snapshotHash；媒体类动作必须改用 media_generate。未暴露或未注册的动作会被拒绝。\n" +
    "可用动作与参数 schema 通过 canvas_list_capabilities 查询。本工具属于 canvas_ops 组，默认不发送，需先调用 load_tool_group 加载。",
  zodSchema: z.object({
    intent: intentSchema,
    nodeId: z.string().min(1).describe("目标节点 id"),
    action: z
      .string()
      .min(1)
      .describe(
        `动作 id（当前已暴露：${listCanvasNodeCapabilities().flatMap((c) => agentExposedActions(c.type)).map((a) => a.id).join("、") || "无"}）`
      ),
    params: z.record(z.string(), z.unknown()).optional().describe("动作参数，按能力卡中的 paramsSchema 传入"),
    snapshotHash: snapshotHashSchema.optional().describe("写类动作必须提供"),
  }),
  kind: "write",
  requiresCanvas: true,
  execute: "client",
  label: "执行节点动作",
};

export const CANVAS_OPS_TOOLS: readonly AgentToolDefinition[] = [
  CANVAS_DELETE_NODES_TOOL,
  CANVAS_DELETE_EDGES_TOOL,
  CANVAS_DUPLICATE_NODE_TOOL,
  CANVAS_MOVE_NODE_TOOL,
  CANVAS_ARRANGE_TOOL,
  CANVAS_SET_VIEWPORT_TOOL,
  CANVAS_SELECT_NODES_TOOL,
  CANVAS_NODE_ACTION_TOOL,
];
