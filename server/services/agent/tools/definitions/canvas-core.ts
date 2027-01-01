/**
 * 画布核心工具组（canvas_core）：默认激活，覆盖基础状态读取与通用写操作。
 */
import { z } from "zod/v4";
import type { AgentToolDefinition } from "../registry";
import { intentSchema, NODE_KINDS, snapshotHashSchema } from "./shared";

/**
 * canvas_apply_ops 的单个操作：扁平对象（所有字段在同一 properties 里），
 * 用 superRefine 做按 op 的必填校验。不要用 discriminatedUnion/anyOf 分支：
 * 弱模型在多个互斥分支之间容易混淆字段，扁平结构更容易正确填充。
 */
const applyOpSchema = z
  .object({
    op: z.enum(["add_node", "update_node", "connect_nodes"]).describe("操作类型：add_node 新建节点 / update_node 更新节点 / connect_nodes 连线"),
    kind: z.enum(NODE_KINDS).optional().describe("add_node 必填：节点类型 text / image / video / audio / director / timeline"),
    nodeId: z.string().min(1).optional().describe("update_node 必填：目标节点 id"),
    title: z.string().optional().describe("节点标题；空字符串表示清除标题"),
    content: z.string().optional().describe("text 节点的正文内容"),
    prompt: z.string().optional().describe("image / video / audio 节点的生成提示词"),
    params: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        '生成参数键值对（键名固定）：image 用 quality/resolution/ratio/n；video 用 resolution/ratio/seconds/generateAudio/videoMode。例：{"ratio":"9:16","seconds":5}'
      ),
    fromNodeId: z.string().min(1).optional().describe("connect_nodes 必填：连线来源节点 id（数据流上游，如参考图节点）"),
    toNodeId: z.string().min(1).optional().describe("connect_nodes 必填：连线目标节点 id（数据流下游，如新生成的节点）"),
  })
  .strict()
  .superRefine((op, ctx) => {
    if (op.op === "add_node" && !op.kind) {
      ctx.addIssue({ code: "custom", path: ["kind"], message: "add_node 必须提供 kind" });
    }
    if (op.op === "update_node" && !op.nodeId) {
      ctx.addIssue({ code: "custom", path: ["nodeId"], message: "update_node 必须提供 nodeId" });
    }
    if (op.op === "connect_nodes") {
      if (!op.fromNodeId) {
        ctx.addIssue({ code: "custom", path: ["fromNodeId"], message: "connect_nodes 必须提供 fromNodeId（来源节点 id）" });
      }
      if (!op.toNodeId) {
        ctx.addIssue({ code: "custom", path: ["toNodeId"], message: "connect_nodes 必须提供 toNodeId（目标节点 id）" });
      }
    }
    const allowed: Record<string, readonly string[]> = {
      add_node: ["op", "kind", "title", "content", "prompt", "params"],
      update_node: ["op", "nodeId", "title", "content", "prompt", "params"],
      connect_nodes: ["op", "fromNodeId", "toNodeId"],
    };
    for (const key of Object.keys(op)) {
      if (!allowed[op.op].includes(key)) {
        ctx.addIssue({ code: "custom", path: [key], message: `字段 ${key} 不适用于 ${op.op}` });
      }
    }
  });

const CANVAS_APPLY_OPS_TOOL: AgentToolDefinition = {
  name: "canvas_apply_ops",
  group: "canvas_core",
  description:
    "批量执行基础画布写操作，整批事务执行：任一操作不合法则整批失败，不产生半成品；单次最多 50 个操作。\n" +
    "ops 是数组，每个元素是一个对象，字段：op（必填：add_node / update_node / connect_nodes）、kind（add_node 必填：text / image / video / audio / director / timeline）、nodeId（update_node 必填）、title、content（仅 text）、prompt（image / video / audio）、params（生成参数键值对）、fromNodeId / toNodeId（connect_nodes 必填：显式来源 → 目标方向，如参考图节点 → 新节点）。add_node 不支持连线，连线用独立的 connect_nodes 操作。\n" +
    "正确示例：{\"snapshotHash\":\"<canvas_get_state 返回的 snapshotHash>\",\"intent\":\"新建哥特女孩图片节点\",\"ops\":[{\"op\":\"add_node\",\"kind\":\"image\",\"title\":\"哥特女孩\",\"prompt\":\"哥特风格女孩，黑色长裙\"}]}。\n" +
    "连线示例：参考图片节点 img1 作为上游生成新图片节点 img2：{\"op\":\"connect_nodes\",\"fromNodeId\":\"img1\",\"toNodeId\":\"img2\"}；方向即数据流，不能把新节点当来源去连参考图。\n" +
    "update_node 只允许能力注册表声明的可写字段（title / content / prompt / params），未声明字段（如 type、label、x、y、src、metadata）会被拒绝；位置调整用 canvas_move_node，删除用 canvas_delete_nodes（若这些工具不在当前可用列表，先调用 load_tool_group 加载 canvas_ops 组）。\n" +
    "写操作必须携带最近一次 canvas_get_state 返回的 snapshotHash；过期返回 canvas.snapshot_stale，需重新读取后再操作。\n" +
    "手动生成方式下，用户要求生成图片 / 视频时：直接 add_node 对应 image / video 节点并填写 prompt，不要先扫描或逐个读取已有节点。\n" +
    "新节点自动排布，不需要 x / y；需要展示节点时用 canvas_set_viewport 或 canvas_select_nodes。",
  zodSchema: z.object({
    intent: intentSchema,
    snapshotHash: snapshotHashSchema,
    ops: z.array(applyOpSchema).min(1).max(50).describe("要执行的基础操作列表"),
  }),
  kind: "write",
  requiresCanvas: true,
  execute: "client",
  label: "更新画布",
};

const CANVAS_GET_STATE_TOOL: AgentToolDefinition = {
  name: "canvas_get_state",
  group: "canvas_core",
  description:
    "读取当前画布的最新名册（snapshotHash、节点 id/类型/位置/尺寸/标题、连线、当前选择、视口），返回 JSON。\n" +
    "名册不含节点内容（正文与提示词），需要内容时用 canvas_get_node_detail。\n" +
    "写操作前必须先调用本工具获取 snapshotHash；超大画布可用 region 按坐标范围分段读取。",
  zodSchema: z.object({
    intent: intentSchema,
    region: z
      .object({
        minX: z.number().describe("范围左边界（画布坐标）"),
        maxX: z.number().describe("范围右边界"),
        minY: z.number().describe("范围上边界"),
        maxY: z.number().describe("范围下边界"),
      })
      .describe("可选。按坐标范围过滤节点，用于超大画布分段读取")
      .optional(),
  }),
  kind: "read",
  requiresCanvas: true,
  execute: "client",
  label: "查看画布状态",
};

const CANVAS_GET_NODE_DETAIL_TOOL: AgentToolDefinition = {
  name: "canvas_get_node_detail",
  group: "canvas_core",
  description:
    "读取一个或多个节点的完整内容（文本正文、生成提示词、标题），返回 JSON。可一次传多个 nodeIds 批量读取。",
  zodSchema: z.object({
    intent: intentSchema,
    nodeIds: z.array(z.string().min(1)).min(1).describe("要读取的节点 id 列表"),
  }),
  kind: "read",
  requiresCanvas: true,
  execute: "client",
  label: "读取节点内容",
};

const CANVAS_LIST_CAPABILITIES_TOOL: AgentToolDefinition = {
  name: "canvas_list_capabilities",
  group: "canvas_core",
  description:
    "读取节点能力卡：节点类型、用途、连接约束、可读写字段与已暴露动作及参数说明，返回 JSON。" +
    "选择或更新节点前先读能力卡，不要猜测 kind / 字段名；已知节点类型时传 type 只读该类，减少无关信息。",
  zodSchema: z.object({
    intent: intentSchema,
    type: z.enum(NODE_KINDS).optional().describe("可选：只读取指定节点类型的能力卡"),
  }),
  kind: "read",
  execute: "client",
  label: "查看节点能力",
};

export const CANVAS_CORE_TOOLS: readonly AgentToolDefinition[] = [
  CANVAS_GET_STATE_TOOL,
  CANVAS_GET_NODE_DETAIL_TOOL,
  CANVAS_LIST_CAPABILITIES_TOOL,
  CANVAS_APPLY_OPS_TOOL,
];
