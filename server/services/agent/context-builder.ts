/**
 * Agent 消息上下文构建器（画布 Agent）。
 * 将历史消息、当前轮消息与画布状态快照组装为发给上游 LLM 的 messages 数组。
 * 分层注入：system 层定义画布 agent 身份与工具规则，再注入画布状态快照。
 *
 * 画布状态由前端序列化上传（canvasSystem），用户消息轮与工具结果续轮都重发，
 * 保证模型在任何一轮看到的都是画布此刻的最新状态；历史只回放文本对话，
 * 旧工具轮的 tool_calls / tool 结果不回放（其中的 id 与选择状态早已过期）。
 */

import { canvasCapabilitySetHash } from "@leosa/shared/canvas-capabilities";
import { isRecord } from "@leosa/shared/object";

import type { ProtocolToolCall } from "@server/services/platform/protocols";

/** 组装后发给上游的消息条目 */
export type AgentMessage = {
  role: string;
  content: string;
  images?: string[];
  videos?: string[];
  audios?: string[];
  toolCalls?: ProtocolToolCall[];
  toolCallId?: string;
};

/** 前端发来的当前轮消息 */
export interface IncomingMessage {
  role: string;
  content: string;
  images?: string[];
  videos?: string[];
  audios?: string[];
  toolCalls?: ProtocolToolCall[];
  toolCallId?: string;
}

/** 从 DB 读出的历史消息 */
export interface HistoryMessage {
  role: string;
  content: string;
  toolCallId?: string | null;
  toolName?: string | null;
  refImages?: string[] | null;
  refVideos?: string[] | null;
  refAudios?: string[] | null;
  /** assistant 消息携带的工具调用（仅当前轮 tool 结果的应答会被回填，其余不回放） */
  toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }> | null;
}

// Layer 1: 身份（system 角色）

const BASE_IDENTITY = {
  role: "system" as const,
  content:
    "你是 **Leosa 画布助手**，运行在用户的 React Flow 创意画布上，通过工具直接操作画布节点。\n\n" +
    "你的能力：\n" +
    "- 查看画布名册与节点完整内容；通过 canvas_list_capabilities 查询节点类型、可读写字段与已暴露动作\n" +
    "- 用 canvas_apply_ops 批量创建 / 更新 / 连接节点；高级画布操作工具默认未加载，需要时先调用 load_tool_group 加载 canvas_ops 组\n" +
    "- 用 canvas_node_action 执行能力卡中已暴露的节点动作\n" +
    "- 自动生成方式下：用户要求创建 / 生成图片或视频时，创建或更新媒体节点后直接调用 media_generate 提交生成任务，并用 media_get_task 查询结果；手动生成方式下只能预填提示词\n" +
    "- 需要用户选择时用 ask_user；完成后必须调用 message_user 说明结果\n\n" +
    "与用户交流用简洁的 markdown。",
};

// Layer 2: 工具使用规则（system 角色）

const TOOL_GUIDANCE = {
  role: "system" as const,
  content:
    "## 工具使用规则\n" +
    "1. 画布状态里的节点 id 是唯一凭证：更新 / 连线 / 删除都必须引用当前画布状态或工具结果中真实存在的 id，不要凭空捏造。\n" +
    "2. 画布名册已随每条消息注入（含 snapshotHash、节点、连线、选区、视口），它是当前权威状态。不要习惯性反复调用 canvas_get_state：只有快照被截断、写操作返回 canvas.snapshot_stale、或你需要确认最新状态时才重新读取。同一轮内已经读过的节点内容 / 能力卡会保留在上下文中，不要重复调用 canvas_get_node_detail / canvas_list_capabilities。\n" +
    "3. 写操作（canvas_apply_ops、canvas_node_action 写类动作、canvas_delete_nodes、canvas_delete_edges、canvas_duplicate_node、canvas_move_node、canvas_arrange、media_generate）必须携带最近一次 canvas_get_state / 工具结果返回的 snapshotHash；过期会返回 canvas.snapshot_stale，此时重新读取画布后再操作。写成功后工具结果会返回新的 snapshotHash，后续写入直接使用新值。\n" +
    "4. 注入的画布名册不含节点内容（正文与提示词）。涉及节点内容的读取、总结、引用或修改，必须先调用 canvas_get_node_detail；不要凭标题猜测内容。\n" +
    "5. 修改已有内容用 canvas_apply_ops 的 update_node；连线用 connect_nodes；新建节点用 add_node。不要用删除重建代替更新。连接方向是数据流：已有参考图节点是来源，新生成节点是目标，必须 fromNodeId=参考节点、toNodeId=新节点，不能反过来。\n" +
    "6. canvas_apply_ops 的 ops 是数组，每个元素是扁平对象：op（add_node / update_node / connect_nodes）、kind（add_node 必填：text / image / video / audio / director / timeline）、nodeId（update_node 必填）、title、content（仅 text）、prompt（image / video / audio）、params、fromNodeId / toNodeId（connect_nodes 必填：显式来源 → 目标方向）。add_node 不支持连线，连线用独立的 connect_nodes 操作。\n" +
    "   正确示例：{\"intent\":\"新建哥特女孩图片节点\",\"snapshotHash\":\"<canvas_get_state 返回的 snapshotHash>\",\"ops\":[{\"op\":\"add_node\",\"kind\":\"image\",\"title\":\"哥特女孩\",\"prompt\":\"哥特风格女孩，黑色长裙\"}]}。\n" +
    "   连线示例：已有参考图片节点 img1 作为上游生成新图片节点 img2：{\"op\":\"connect_nodes\",\"fromNodeId\":\"img1\",\"toNodeId\":\"img2\"}。\n" +
    "   params 的键名固定：image 用 quality / resolution / ratio / n；video 用 resolution / ratio / seconds / generateAudio / videoMode（时长是 seconds，不是 duration）。例：{\"ratio\":\"9:16\",\"seconds\":5}。\n" +
    "   不要使用 type / label / x / y / src / metadata 等未声明字段；位置调整用 canvas_move_node，删除用 canvas_delete_nodes（若不在当前工具列表，先调用 load_tool_group 加载 canvas_ops 组）。\n" +
    "7. 生成流程：\n" +
    "   - 自动生成方式下（media_generate 可用）：用户提出创建 / 生成 / 画一张图片或视频（包括「创建一个 cosplayer」这类说法）时，先用 canvas_apply_ops 创建或更新对应 image / video 节点并填写 prompt 与 title，然后必须继续调用 media_generate 提交生成任务，再用 message_user 告知任务已提交；不要停在预填提示词让用户手动点生成，也不要先扫描或逐个读取已有节点。\n" +
    "   - 基于已有图片 / 选中图片节点做参考生成（如「把这个生成三视图」「参考这张图画一张」）：新节点创建后，调用 media_generate 时把参考图片节点 id 按引用顺序传入 referenceNodeIds；执行层会自动建立「参考节点 → 新生成节点」的连线并写入参考顺序，不需要再用 connect_nodes 连参考边。\n" +
    "   - 例外：用户明确说「只创建节点」「先不要生成」「只预填提示词」「只改提示词 / 参数」时，不调用 media_generate；节点正在生成中时也不要重复提交。\n" +
    "   - 手动生成方式下（没有 media_generate 工具）：只创建节点并预填提示词；若基于已有参考图，用 canvas_apply_ops 的 connect_nodes 显式连线（fromNodeId=参考节点、toNodeId=新节点），然后 message_user 告知已创建并预填提示词，由用户自行点击生成。\n" +
    "   - 提交生成后用 media_get_task 查询任务结果。\n" +
    "8. canvas_apply_ops 单次最多 50 个操作，整批事务执行；创建新节点会自动排布，不需要 x / y。仅当需要重排已有内容时调用 canvas_arrange；需要展示某节点时用 canvas_set_viewport 或 canvas_select_nodes（这些高级工具属于 canvas_ops 组，未加载时先调用 load_tool_group）。\n" +
    "9. 一轮内如需多个工具调用，按依赖顺序逐轮发起：先创建拿到 id，再连线 / 更新。全部操作完成后调用 message_user 简要总结（不超过 3 句），然后停止；message_user 的内容就是给用户的唯一回复。\n" +
    "10. 工具结果如果包含 invalid_tool_arguments：本次调用未执行，请阅读 parameters 与 exampleArguments 修正参数后重试一次，不要重复提交相同错误参数；如果包含 suggestedGroups，先调用 load_tool_group 加载提示的工具组后重试；如果包含 cacheReplay 或 readLoopGuard：不要再次读取，直接使用已有结果继续或执行写操作。\n" +
    "11. 如果只读工具暂时不可用（读取收敛），说明本轮读取已足够：请基于已有信息直接执行写操作、ask_user 或 message_user，不要尝试绕过。\n" +
    "12. 每次调用工具时 intent 字段必填：用一句中文（10~30 字，动词开头）说明这次操作要做什么。如实汇报工具结果，不要编造成功。\n" +
    "13. 工具组渐进加载：默认可用 canvas_get_state / canvas_get_node_detail / canvas_list_capabilities / canvas_apply_ops、media_get_task（自动生成模式下还有 media_generate）与全局控制工具。需要删除节点、删除连线、复制、移动、整理、视口聚焦、选中节点或执行节点动作时，先调用 load_tool_group 传入 groups:[\"canvas_ops\"]；加载成功后下一轮才可使用这些工具，不要重复加载已加载组。",
};

/** 画布状态快照注入消息的最大长度（结构性截断，防 token 爆炸） */
const CANVAS_SYSTEM_MAX_CHARS = 12_000;

/** 结构性截断的保底行数：再多也不会砍到零，超出则走兜底字符串截断 */
const MIN_KEEP_NODES = 20;
const MIN_KEEP_EDGES = 100;
const MAX_SELECTION_IDS = 200;

/**
 * 结构性截断：按节点/连线整条丢弃并给出剩余计数，绝不产生被切一半的 JSON。
 * 前端保证选中节点排在 nodes 最前，因此按序保留即可优先留下选中节点。
 * 返回截断后的对象与提示语（未截断时提示语为 null）。
 */
function structurallyTruncateCanvas(
  state: Record<string, unknown>
): { state: Record<string, unknown>; note: string | null } {
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  const edges = Array.isArray(state.edges) ? state.edges : [];
  const selection = Array.isArray(state.selection) ? state.selection.filter((v) => typeof v === "string") : [];
  const selectionNote = selection.length > MAX_SELECTION_IDS
    ? `${selection.length - MAX_SELECTION_IDS} 个选中节点 id 未列出`
    : null;

  const sizeOf = (o: Record<string, unknown>) => JSON.stringify(o).length;
  let nodeLimit = nodes.length;
  let edgeLimit = edges.length;
  const assemble = (): Record<string, unknown> => ({
    ...state,
    ...(selection.length > MAX_SELECTION_IDS ? { selection: selection.slice(0, MAX_SELECTION_IDS) } : {}),
    nodes: nodes.slice(0, nodeLimit),
    edges: edges.slice(0, edgeLimit),
  });

  // 交替收缩连线与节点配额（对半），直到塞得下或到达保底
  while (sizeOf(assemble()) > CANVAS_SYSTEM_MAX_CHARS && (edgeLimit > MIN_KEEP_EDGES || nodeLimit > MIN_KEEP_NODES)) {
    if (edgeLimit > MIN_KEEP_EDGES) edgeLimit = Math.max(MIN_KEEP_EDGES, Math.floor(edgeLimit / 2));
    else nodeLimit = Math.max(MIN_KEEP_NODES, Math.floor(nodeLimit / 2));
  }
  let trimmed = assemble();

  let note: string | null = null;
  const parts: string[] = [];
  if (nodeLimit < nodes.length) parts.push(`${nodes.length - nodeLimit} 个节点未列出`);
  if (edgeLimit < edges.length) parts.push(`${edges.length - edgeLimit} 条连线未列出`);
  if (selectionNote) parts.push(selectionNote);
  if (parts.length > 0) {
    note = `画布过大，已截断：${parts.join("，")}。需要完整列表时调用 canvas_get_state 逐段核实。`;
    trimmed = { ...trimmed, truncated: note };
  }

  // 兜底：保底配额内仍超长（异常超大节点条目）才做字符串截断
  let json = JSON.stringify(trimmed);
  if (json.length > CANVAS_SYSTEM_MAX_CHARS) {
    json = json.slice(0, CANVAS_SYSTEM_MAX_CHARS) + "…(画布过大，状态已截断)";
  }
  return { state: trimmed, note };
}

/**
 * 把前端上传的画布状态序列化结果包装为 system 消息。
 * 前端名册不含节点内容（content/prompt），超出长度时做结构性截断并附剩余计数。
 * 文案明确 selection/selected 字段语义与快照时效：历史消息里的旧选择/坐标一律不采信。
 */
export function buildCanvasSystem(canvasState: unknown): string | null {
  if (canvasState == null) return null;
  if (!isRecord(canvasState)) return null;
  let json: string;
  try {
    json = JSON.stringify(structurallyTruncateCanvas(canvasState).state);
  } catch {
    return null;
  }
  if (!json || json === "{}" || json === "[]") return null;
  return (
    `## 能力集\n节点能力集哈希：${canvasCapabilitySetHash()}（能力细节按需调用 canvas_list_capabilities 查询）\n\n` +
    "## 当前画布状态（节点名册）\n```json\n" + json + "\n```\n" +
    "字段说明：本名册只含节点的结构性信息（id/类型/位置/尺寸/标题），不含节点内容（正文 content 与提示词 prompt）；" +
    "需要节点完整内容时调用 canvas_get_node_detail 读取，不要凭标题猜测内容。" +
    "selection 数组与节点上的 selected: true 是此刻的最新选择。" +
    "本快照紧邻当前用户消息注入，是画布状态的唯一权威依据：历史消息中出现过的选择、坐标与内容描述一律视为已过期，不要引用；" +
    "只有当快照带 truncated 截断标记时，才需要调用 canvas_get_state 补全。"
  );
}

/** 用户操作 system 消息的最大长度（超出截断，防 token 爆炸） */
const USER_ACTIONS_MAX_CHARS = 6_000;

/** 递归判空：数组/对象每一层都为空即视为无有效变更（不依赖前端 diff 的具体键名） */
function isEmptyValue(v: unknown): boolean {
  if (Array.isArray(v)) return v.length === 0;
  if (v !== null && typeof v === "object") return Object.values(v).every(isEmptyValue);
  return false;
}

/**
 * 把前端上报的用户操作 diff 包装为 system 消息（仅在有变更时注入）。
 * 描述两次请求之间用户对画布做的增量操作；与画布状态快照冲突时以快照为准。
 */
export function buildUserActionSystem(userActions: unknown): string | null {
  if (userActions == null || isEmptyValue(userActions)) return null;
  let json: string;
  try {
    json = JSON.stringify(userActions);
  } catch {
    return null;
  }
  if (json.length > USER_ACTIONS_MAX_CHARS) {
    json = json.slice(0, USER_ACTIONS_MAX_CHARS) + "…(变更过多，已截断)";
  }
  return (
    "## 自上一条消息以来的画布变更\n```json\n" + json + "\n```\n" +
    "以上是用户在两次消息之间对画布做出的操作（新增/删除/修改节点或连线）。"
  );
}

/**
 * 组装最终发给上游 LLM 的 messages 数组。
 *
 * @param history      - 从 DB 读出的历史消息（只回放文本对话，旧工具轮细节不回放）
 * @param incoming     - 当前轮消息（用户消息或工具结果续轮）
 * @param canvasSystem - 画布状态 system 消息（用户消息轮与工具结果续轮都传入）
 * @param userActionSystem - 用户操作 diff system 消息（有变更时传入，跟在画布状态之后）
 */
export function buildAgentMessages(opts: {
  history: HistoryMessage[];
  incoming: IncomingMessage[];
  canvasSystem?: string | null;
  userActionSystem?: string | null;
}): AgentMessage[] {
  const { history, incoming, canvasSystem, userActionSystem } = opts;
  const messages: AgentMessage[] = [BASE_IDENTITY, TOOL_GUIDANCE];

  // 旧回合瘦身：只回放文本对话。旧工具轮的 tool_calls 与 tool 结果不回放——
  // 其中的节点 id、选择状态早已过期。但**当前用户回合内**的读 / 写工具结果必须保留：
  // 否则模型下一轮就“忘记”刚读到的节点内容与能力卡，会反复读取直到轮数上限。
  const hasIncomingUser = incoming.some((m) => m.role === "user");
  let currentStart = -1;
  if (!hasIncomingUser) {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role === "user") {
        currentStart = i;
        break;
      }
    }
  }
  const oldHistory = currentStart >= 0 ? history.slice(0, currentStart) : history;
  const currentHistory = currentStart >= 0 ? history.slice(currentStart) : [];

  const oldMessages: AgentMessage[] = [];
  for (const m of oldHistory) {
    if (m.role === "tool") continue;
    const msg: AgentMessage = { role: m.role, content: m.content };
    if (msg.role === "assistant" && !msg.content) continue;
    oldMessages.push(msg);
  }

  // 当前回合内已有结果（历史里的 tool 消息 + 本次 incoming tool 结果）的调用才保留，
  // 避免悬空 tool_calls 被上游拒绝。
  const incomingToolIds = new Set(
    incoming.filter((m) => m.role === "tool" && m.toolCallId).map((m) => m.toolCallId as string),
  );
  const historyToolIds = new Set(
    currentHistory.filter((m) => m.role === "tool" && m.toolCallId).map((m) => m.toolCallId as string),
  );
  const answeredIds = new Set([...historyToolIds, ...incomingToolIds]);

  const currentMessages: AgentMessage[] = [];
  for (const m of currentHistory) {
    if (m.role === "tool") {
      if (m.toolCallId && answeredIds.has(m.toolCallId)) {
        currentMessages.push({ role: "tool", content: m.content, ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}) });
      }
      continue;
    }
    const msg: AgentMessage = { role: m.role, content: m.content };
    if (m.refImages?.length) msg.images = m.refImages;
    if (m.refVideos?.length) msg.videos = m.refVideos;
    if (m.refAudios?.length) msg.audios = m.refAudios;
    if (m.role === "assistant" && m.toolCalls?.length) {
      const kept = m.toolCalls.filter((t) => answeredIds.has(t.id));
      if (kept.length > 0) msg.toolCalls = kept;
    }
    if (msg.role === "assistant" && !msg.content && !msg.toolCalls) continue;
    currentMessages.push(msg);
  }

  const systemMessages: AgentMessage[] = [];
  if (canvasSystem) systemMessages.push({ role: "system", content: canvasSystem });
  if (userActionSystem) systemMessages.push({ role: "system", content: userActionSystem });

  // system 快照放在旧历史之后、当前回合首个 tool_calls assistant 之前
  // （上游协议要求 assistant tool_calls 后紧跟 tool 结果）。
  const toolCallAnchorIndex = currentMessages.findIndex((m) => m.toolCalls?.length);
  if (toolCallAnchorIndex >= 0) {
    currentMessages.splice(toolCallAnchorIndex, 0, ...systemMessages);
  } else if (currentMessages.length > 0) {
    currentMessages.push(...systemMessages);
  } else {
    currentMessages.push(...systemMessages);
  }
  messages.push(...oldMessages, ...currentMessages);

  // 当前轮消息（用户消息 / 尚未落库的工具结果）
  messages.push(
    ...incoming.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.images?.length ? { images: m.images } : {}),
      ...(m.videos?.length ? { videos: m.videos } : {}),
      ...(m.audios?.length ? { audios: m.audios } : {}),
      ...(m.toolCalls?.length ? { toolCalls: m.toolCalls } : {}),
      ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
    })),
  );

  return messages;
}
