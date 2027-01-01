/**
 * Agent 工具元信息注册表（ActionUtil 式）：每个画布工具对应一个图标、
 * 标题与参数描述模板。聊天面板操作行展示文案 = intent ?? describe ?? label ?? name。
 * describe 通过 useCanvasStore.getState() 同步查询节点标题，查不到回退 id 前 6 位。
 * 标题与 describe 均为 UI 文案，经 i18n 取当前语言；在渲染期同步调用。
 */
import type { ReactNode } from "react";

import { ArrangeIcon } from "@/components/ui/AppIcon";
import { CanvasStateIcon } from "@/components/ui/AppIcon";
import { CreateNodeIcon } from "@/components/ui/AppIcon";
import { DeleteNodeIcon } from "@/components/ui/AppIcon";
import { DuplicateIcon } from "@/components/ui/AppIcon";
import { MoveIcon } from "@/components/ui/AppIcon";
import { NodeDetailIcon } from "@/components/ui/AppIcon";
import { SelectIcon } from "@/components/ui/AppIcon";
import { UnlinkIcon } from "@/components/ui/AppIcon";
import { UpdateNodeIcon } from "@/components/ui/AppIcon";
import { ViewportFocusIcon } from "@/components/ui/AppIcon";
import type { ToolCallView } from "@/features/canvas/agent/types";
import { expandGroupDeletionIds } from "@/features/canvas/agent/utils/group-deletion";
import { nodeLabelOf } from "@/features/canvas/agent/utils/node-display";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import i18n from "@/lib/i18n/config";

/** 终止性工具：调用后本轮任务即完成（不续轮、历史折叠为回合收尾）。
    与 server definitions.ts 的 terminal 标志保持同步，由 consistency.test 锁定 */
export const TERMINAL_TOOLS = new Set<string>(["message_user"]);

/** 回复型工具：args.text 提升为 assistant content 展示，不渲染操作行、结果不进执行器。
    与 server definitions.ts 的 promoteTextToContent 标志保持同步，由 consistency.test 锁定 */
export const PROMOTE_TEXT_TOOLS = new Set<string>(["message_user"]);

/** 按节点 id 查标题；查不到回退 id 前 6 位 */
function nodeLabel(id: string): string {
  return nodeLabelOf(useCanvasStore.getState().nodes.find((n) => n.id === id), id);
}

/** 带书名号的节点引用；无 id 时回退到「节点」 */
function quotedLabel(id: string | undefined): string {
  return id ? i18n.t("agent.tool.nodeLabel", { label: nodeLabel(id) }) : i18n.t("agent.tool.nodeFallback");
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

export interface ToolMeta {
  icon: ReactNode;
  describe: (args: Record<string, unknown>) => string;
}

export const TOOL_META: Record<string, ToolMeta> = {
  canvas_delete_nodes: {
    icon: <DeleteNodeIcon />,
    describe: (args) => {
      // 容器型语义：删组连带成员，按展开后的实际删除集合计数（渲染期同步
      // 查 store，与 nodeLabel 同口径；执行后节点已不在，自然退回原始清单）
      const ids = asArray(args.nodeIds).filter((x): x is string => typeof x === "string");
      const expanded = expandGroupDeletionIds(useCanvasStore.getState().nodes, ids);
      return expanded.length
        ? i18n.t("agent.tool.deleteNodeN", { count: expanded.length })
        : i18n.t("agent.tool.deleteNode");
    },
  },
  canvas_delete_edges: {
    icon: <UnlinkIcon />,
    describe: (args) => {
      const edges = asArray(args.edges);
      return edges.length ? i18n.t("agent.tool.deleteEdgesN", { count: edges.length }) : i18n.t("agent.tool.deleteEdges");
    },
  },
  canvas_duplicate_node: {
    icon: <DuplicateIcon />,
    describe: (args) => {
      const id = asString(args.nodeId);
      return id ? i18n.t("agent.tool.copyNodeLabeled", { label: nodeLabel(id) }) : i18n.t("agent.tool.copyNode");
    },
  },
  canvas_move_node: {
    icon: <MoveIcon />,
    describe: (args) => {
      const id = asString(args.nodeId);
      const label = quotedLabel(id);
      if (typeof args.x === "number" && typeof args.y === "number") {
        return i18n.t("agent.tool.moveNodeTo", { label, x: Math.round(args.x), y: Math.round(args.y) });
      }
      if (args.alignTo === "center") return i18n.t("agent.tool.moveNodeCenter", { label });
      const ref = asString(args.alignTo);
      if (ref) return i18n.t("agent.tool.moveNodeBeside", { label, ref: nodeLabel(ref) });
      return i18n.t("agent.tool.moveNodeLabeled", { label });
    },
  },
  canvas_arrange: {
    icon: <ArrangeIcon />,
    describe: () => i18n.t("agent.tool.arrangeCanvas"),
  },
  canvas_set_viewport: {
    icon: <ViewportFocusIcon />,
    describe: (args) => {
      const id = asString(args.nodeId);
      if (id) return i18n.t("agent.tool.focusNode", { label: nodeLabel(id) });
      if (typeof args.x === "number" && typeof args.y === "number") {
        return i18n.t("agent.tool.moveViewportTo", { x: Math.round(args.x), y: Math.round(args.y) });
      }
      return i18n.t("agent.tool.setViewport");
    },
  },
  canvas_select_nodes: {
    icon: <SelectIcon />,
    describe: (args) => {
      const ids = asArray(args.nodeIds);
      const focus = args.focus === true;
      if (!ids.length) return i18n.t("agent.tool.selectNodes");
      return focus
        ? i18n.t("agent.tool.selectNodesNFocus", { count: ids.length })
        : i18n.t("agent.tool.selectNodesN", { count: ids.length });
    },
  },
  canvas_get_state: {
    icon: <CanvasStateIcon />,
    describe: (args) => {
      const r = args.region;
      const hasRegion = r != null && typeof r === "object" && !Array.isArray(r)
        && ["minX", "maxX", "minY", "maxY"].every((k) => typeof (r as Record<string, unknown>)[k] === "number");
      return hasRegion ? i18n.t("agent.tool.canvasStateRegion") : i18n.t("agent.tool.canvasState");
    },
  },
  canvas_get_node_detail: {
    icon: <NodeDetailIcon />,
    describe: (args) => {
      const ids = asArray(args.nodeIds);
      if (ids.length === 0) return i18n.t("agent.tool.readNodes");
      const shown = ids.slice(0, 3)
        .map((id) => i18n.t("agent.tool.nodeLabel", { label: nodeLabel(String(id)) }))
        .join(i18n.t("agent.tool.listSeparator"));
      const more = ids.length > 3 ? i18n.t("agent.tool.readNodesMore", { count: ids.length }) : "";
      return i18n.t("agent.tool.readNodesList", { labels: shown, more });
    },
  },
  canvas_list_capabilities: {
    icon: <NodeDetailIcon />,
    describe: () => "查看节点能力",
  },
  canvas_apply_ops: {
    icon: <UpdateNodeIcon />,
    describe: (args) => {
      const count = asArray(args.ops).length;
      return count > 0 ? `执行 ${count} 个画布操作` : "更新画布";
    },
  },
  canvas_node_action: {
    icon: <UpdateNodeIcon />,
    describe: (args) => `执行节点动作 ${asString(args.action) ?? ""}`,
  },
  ask_user: {
    icon: <CanvasStateIcon />,
    describe: () => "询问用户",
  },
  media_generate: {
    icon: <CreateNodeIcon />,
    describe: () => "提交媒体生成",
  },
  media_get_task: {
    icon: <CanvasStateIcon />,
    describe: (args) => `查询生成任务 ${asString(args.taskId) ?? ""}`,
  },
  load_tool_group: {
    icon: <CanvasStateIcon />,
    describe: (args) => {
      const groups = asArray(args.groups).filter((g): g is string => typeof g === "string");
      return groups.length ? `加载工具组：${groups.join("、")}` : "加载工具组";
    },
  },
  message_user: {
    icon: <CanvasStateIcon />,
    describe: () => "",
  },
};

/** 解析工具调用参数 JSON（容错：非法或为空按空对象） */
function parseToolArgs(call: Pick<ToolCallView, "args">): Record<string, unknown> {
  try {
    const parsed = JSON.parse(call.args || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * 操作行文案：intent（模型的一句话说明）优先，其次 describe 模板，最后 label / 工具名。
 * 历史消息无 intent 时自动回退，模型没写 intent 时 describe 兜底。
 */
export function actionRowText(call: ToolCallView): string {
  const args = parseToolArgs(call);
  const intent = asString(args.intent);
  if (intent) return intent;
  const meta = TOOL_META[call.name];
  const described = meta?.describe(args);
  if (described) return described;
  return call.label ?? call.name;
}
