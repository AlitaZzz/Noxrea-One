/**
 * 画布领域命令处理器（specs/canvas/canvas-agent-architecture.md 规则 4）。
 * 所有画布写操作经领域命令执行；Agent 执行器只做工具调用 → 命令的薄适配。
 * 所有变更通过显式 history origin 落库（调用方传入回合事务 token），
 * 保证 agent 的一批操作 = 用户的一次撤销。
 *
 * 文案双轨契约：本文件的 content 文本是【模型协议文本】，刻意保持中文不随
 * locale 变化（协议稳定，模型行为不因用户语言漂移）；它仅在聊天操作行的
 * 「详情」折叠面板以原始文本展示。用户可见的操作行文案由 tools/Meta.tsx 经
 * i18n 本地化——不要把这里的字面量改成 i18n.t。
 */
"use client";

import {
  agentExposedActions,
  canvasCapabilityKinds,
  canvasCapabilitySetHash,
  getCanvasNodeCapability,
  listCanvasNodeCapabilities,
} from "@leosa/shared/canvas-capabilities";
import { CANVAS_SNAPSHOT_STALE_CODE } from "@leosa/shared/canvas-snapshot";
import {
  IMAGE_AUTO_RATIO,
  liveVideoModeKeys,
  parameterFieldsOf,
  resolveDisplayVideoMode,
  videoMaterialCounts,
} from "@leosa/shared/channels";

import { getCanvasAgentRuntime } from "@/features/canvas/agent/Runtime";
import { serializeCanvasState } from "@/features/canvas/agent/tools/canvas-state";
import { beginAgentActing, endAgentActing } from "@/features/canvas/agent/user-action-tracker";
import { generationApi } from "@/features/canvas/api/generation-api";
import { getCanvasSnapshotHash } from "@/features/canvas/commands/snapshot";
import { createDefaultNode, createEdge, duplicateNode } from "@/features/canvas/node-defaults";
import {
  canConnect,
  getNodeConnectionOutputTypes,
  getNodeDefinitionByKind,
} from "@/features/canvas/registry/node-registry";
import { nodeAcceptsInput } from "@/features/canvas/shared/connection-rules";
import { finalizeSubmittedGeneration } from "@/features/canvas/shared/generation-submit";
import { buildNodeIndex, nodeAbsolutePosition } from "@/features/canvas/shared/group-bounds";
import { isGroupNode, memberParentId } from "@/features/canvas/shared/group-membership";
import { modelsForCapability } from "@/features/canvas/shared/model-catalog";
import { applyRatioToNode } from "@/features/canvas/shared/ratio-size";
import { ratioToNodeSize } from "@/features/canvas/shared/ratio-size-pure";
import { bumpRefOrderToTail, collectLiveRefs, mergeOrder } from "@/features/canvas/shared/ref-order";
import { applyNodeSelection } from "@/features/canvas/shared/selection";
import { textToTiptapHtml } from "@/features/canvas/shared/text-to-html";
import { computeTidyLayout } from "@/features/canvas/shared/tidy-layout";
import { buildUpstreamRefs } from "@/features/canvas/shared/upstream-refs";
import {
  findFreePosition,
  getCanvasProjectId,
  getViewportCenter,
  markDirtyImmediate,
  useCanvasStore,
} from "@/features/canvas/stores/canvas-store";
import type { HistoryOrigin } from "@/features/canvas/stores/history-recorder";
import { timelineLabelFrom } from "@/features/canvas/timeline/model";
import type { AnyNode, ImageGenSettings, TextGenSettings, TextNodeData, VideoGenSettings } from "@/features/canvas/types";
import { isGenerating, NODE_TYPE } from "@/lib/constants";
import { useModelCatalogStore } from "@/lib/model-catalog-store";
import type { ModelCapability } from "@/lib/types/models";

// ── 工厂表 ──

const TOOL_NODE_KINDS = canvasCapabilityKinds();
type ToolNodeKind = string;
type CanvasNodeType = (typeof NODE_TYPE)[keyof typeof NODE_TYPE];

function nodeSize(n: AnyNode): { width: number; height: number } {
  return {
    width: (n.style?.width as number) ?? 300,
    height: (n.style?.height as number) ?? 200,
  };
}

/** 网格步长取值与画布其余入口一致（整理布局同款：总开关关闭时为 0） */
function getSnapSize(state: { snapEnabled: boolean; snapGridSize: number }): number {
  return state.snapEnabled ? state.snapGridSize : 0;
}

function snapValue(v: number, snapSize: number): number {
  return snapSize > 0 ? Math.round(v / snapSize) * snapSize : v;
}

/** 按节点类型把 prompt/content/title 写入节点数据（导出供测试锁定） */
export function fillNodeData(node: AnyNode, item: { kind: CanvasNodeType; content?: string; prompt?: string; title?: string }): AnyNode {
  const data = { ...node.data } as Record<string, unknown>;
  if (item.title != null && item.title !== "") data.label = item.title;

  if (item.kind === NODE_TYPE.TEXT && item.content) {
    (data as Partial<TextNodeData>).content = textToTiptapHtml(item.content);
    (data as Partial<TextNodeData>).plainText = item.content;
  }
  if (item.kind === NODE_TYPE.TEXT && item.prompt) {
    (data as { genSettings: TextGenSettings }).genSettings = {
      ...(node.data as { genSettings: TextGenSettings }).genSettings,
      prompt: item.prompt,
    };
  }
  if (item.kind === NODE_TYPE.IMAGE && item.prompt) {
    (data as { genSettings: ImageGenSettings }).genSettings = {
      ...(node.data as { genSettings: ImageGenSettings }).genSettings,
      prompt: item.prompt,
    };
  }
  if (item.kind === NODE_TYPE.VIDEO && item.prompt) {
    (data as { genSettings: VideoGenSettings }).genSettings = {
      ...(node.data as { genSettings: VideoGenSettings }).genSettings,
      prompt: item.prompt,
    };
  }
  return { ...node, data } as AnyNode;
}

// ── 各工具实现 ──

interface ToolArgs {
  [key: string]: unknown;
}

/** 单个工具执行的返回：content 回传模型，mutated 参与回合快照，failed 驱动操作行红叉 */
export interface ExecOutcome {
  content: string;
  mutated: boolean;
  failed?: boolean;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** create_node：批量创建节点，支持 content/prompt/title 预填与 params 生成参数（连线由 connect_nodes 单独完成） */
function execCreateNode(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const items = Array.isArray(args.nodes) ? args.nodes : [];
  if (items.length === 0) return { content: "未提供 nodes 参数，已忽略。", mutated: false, failed: true };

  const store = useCanvasStore.getState();
  const created: AnyNode[] = [];
  // params 延后处理：videoMode 的合法范围取决于当前画布已有上游参考，须在节点创建后统一应用
  const pendingParams: Array<{ node: AnyNode; rawParams: Record<string, unknown>; index: number }> = [];
  const anchor = getViewportCenter();
  const lines: string[] = [];
  const degraded: string[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i] as Record<string, unknown>;
    // 严格校验 kind：缺失/未知值都不兜底放行，把原因回传给模型让其自行纠正
    // （后端 zod 校验失败时只记日志仍原样透传，此处是最后一道防线）
    const rawKind = str(item.kind);
    if (!rawKind) {
      lines.push(`${i + 1}. 缺少 kind，已跳过`);
      continue;
    }
    // 用 includes 而非 in：in 会查原型链，"toString"/"constructor" 之类值会漏过守卫
    if (!(TOOL_NODE_KINDS as readonly string[]).includes(rawKind)) {
      lines.push(`${i + 1}. kind「${rawKind}」不支持（可选：${TOOL_NODE_KINDS.join("/")}），已跳过`);
      continue;
    }
    const definition = getNodeDefinitionByKind(rawKind as ToolNodeKind);
    if (!definition) {
      lines.push(`${i + 1}. kind「${rawKind}」不支持（可选：${TOOL_NODE_KINDS.join("/")}），已跳过`);
      continue;
    }
    const kind = definition.type as CanvasNodeType;
    const node = createDefaultNode(kind, { position: { x: 0, y: 0 } });
    const content = str(item.content);
    const prompt = str(item.prompt);
    const filled = fillNodeData(node, {
      kind,
      content,
      prompt,
      title: str(item.title),
    });
    // 与 update_node 同款守卫：放错节点类型的字段不静默丢弃，回传原因供模型自纠
    if (content && kind !== NODE_TYPE.TEXT) degraded.push(`${i + 1}. content 仅对 text 节点生效，已忽略`);
    if (prompt && !PROMPT_NODE_TYPES.has(kind)) degraded.push(`${i + 1}. 该节点类型不支持设置提示词，已忽略`);
    const rawParams = item.params != null && typeof item.params === "object" && !Array.isArray(item.params)
      ? (item.params as Record<string, unknown>)
      : undefined;
    if (rawParams && Object.keys(rawParams).length > 0) {
      pendingParams.push({ node: filled, rawParams, index: i });
    }
    created.push(filled);
    const desc = (kind === NODE_TYPE.TEXT ? content : prompt)?.slice(0, 40) ?? "";
    lines.push(`${i + 1}. ${kind} → id=${filled.id}${desc ? `（${desc}…）` : ""}`);
  }

  if (created.length === 0) return { content: lines.join("\n") || "没有可创建的节点。", mutated: false, failed: true };

  // params 统一应用：新节点尚未落库，以「当前画布 + 本批新节点」作为上下文推导 videoMode 等参数
  if (pendingParams.length > 0) {
    const storeNow = useCanvasStore.getState();
    const ctxNodes = [...storeNow.nodes, ...created];
    const ctxEdges = storeNow.edges;
    for (const { node: filled, rawParams, index } of pendingParams) {
      const [paramPatch, pLines] = applyAgentParams(filled, rawParams, { nodes: ctxNodes, edges: ctxEdges });
      if (Object.keys(paramPatch).length > 0) {
        const gs = ((filled.data as { genSettings?: Record<string, unknown> }).genSettings) ?? {};
        (filled.data as { genSettings?: Record<string, unknown> }).genSettings = { ...gs, ...paramPatch };
        // 新节点必然无 src：占位框直接按比例落尺寸（applyRatioToNode 需节点已入 store，此处提前手写）
        const ratio = paramPatch.ratio;
        if (typeof ratio === "string") {
          const size = ratioToNodeSize(ratio);
          if (size) filled.style = { ...(filled.style ?? {}), width: size.width, height: size.height };
        }
        lines[index] += `，参数：${Object.entries(paramPatch).map(([k, v]) => `${k}=${String(v)}`).join(", ")}`;
      }
      degraded.push(...pLines);
    }
  }

  // 批量布局：复用整理布局纯函数（无连线按网格），批次内互不重叠；
  // 整批作为一块经 findFreePosition 放到锚点附近（与画布已有内容错开），无需再 canvas_arrange
  const snapSize = getSnapSize(store);
  const snap = (v: number) => snapValue(v, snapSize);
  if (created.length === 1) {
    const p = findFreePosition(nodeSize(created[0]), anchor);
    created[0].position = { x: snap(p.x), y: snap(p.y) };
  } else {
    const { positions } = computeTidyLayout(created, [], { mode: "auto", snapSize });
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of created) {
      const p = positions.get(n.id);
      if (!p) continue; // 布局函数保证 units ≥ 2 时全部产出，此处只为类型收窄
      const s = nodeSize(n);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + s.width);
      maxY = Math.max(maxY, p.y + s.height);
    }
    const origin = findFreePosition({ width: maxX - minX, height: maxY - minY }, anchor);
    // 平移增量也吸附到网格步长的整数倍：已吸附的布局坐标加上增量后仍落在网格上
    const dx = snap(origin.x - minX);
    const dy = snap(origin.y - minY);
    for (const n of created) {
      const p = positions.get(n.id);
      n.position = p
        ? { x: p.x + dx, y: p.y + dy }
        : findFreePosition(nodeSize(n), anchor);
    }
  }

  store.addNodes(created, { history });

  let content = `已创建 ${created.length} 个节点：\n${lines.join("\n")}`;
  if (degraded.length > 0) content += `\n降级说明：\n${degraded.join("\n")}`;
  return { content, mutated: true };
}

// ── agent 参数写入校验 ──

/** 节点类型 → 模型参数 capability（与生成面板共用同一目录口径） */
const NODE_PARAM_CAPABILITY: Partial<Record<CanvasNodeType, ModelCapability>> = {
  [NODE_TYPE.IMAGE]: "image",
  [NODE_TYPE.VIDEO]: "video",
};

/** 支持预填 prompt 的节点类型（text/image/video 各自的生成面板都读 genSettings.prompt；
    音频节点无生成面板，不预填） */
const PROMPT_NODE_TYPES = new Set<CanvasNodeType>([
  NODE_TYPE.TEXT,
  NODE_TYPE.IMAGE,
  NODE_TYPE.VIDEO,
]);

/** 解析 "W:H" 为宽高比数值；"adaptive" / "auto" 等非数字比例串返回 null（导出供测试锁定） */
export function parseRatioValue(v: string): number | null {
  if (v === IMAGE_AUTO_RATIO) return null;
  const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(v);
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
}

/**
 * 校验 agent 传入的 params，返回 [可写入 genSettings 的字段, 给模型的提示行]。
 * 以当前生效选项（与面板同一回退链：modelKey → 最近使用 → 该能力目录首项）的
 * 目录 schema / videoModes 为唯一依据：
 * - 目录 schema 参数（ParamField.key）：有 options 的字段只接受合法档位，ratio 不匹配时
 *   选宽高比最接近的档位；无 options 的数值字段按 min/max 收敛；其余直接写入。
 * - videoMode（仅 video）：合法值 = 目录选项 videoModes 的 live 交集 ∩ 当前素材可用模式，
 *   收敛规则与视频面板共用 @leosa/shared/channels（resolveDisplayVideoMode）。
 * 校验不可进行（类型不支持 / 无模型 / 无参数与视频模式配置）时返回空 patch 与说明行。
 * ctx 供 create_node 传入尚未落库的批次节点与连线（videoMode 依赖同批次连线的上游参考）；
 * 缺省时读当前画布状态。
 */
function applyAgentParams(
  node: AnyNode,
  params: Record<string, unknown>,
  ctx?: { nodes: AnyNode[]; edges: Array<{ source: string; target: string }> },
): [Record<string, unknown>, string[]] {
  const capability = NODE_PARAM_CAPABILITY[node.type];
  if (!capability) return [{}, ["该节点类型不支持设置生成参数"]];
  const gs = (node.data as { genSettings?: { modelKey?: string } } | undefined)?.genSettings;

  const { models } = useModelCatalogStore.getState();
  const allModels = modelsForCapability(models, capability);
  if (allModels.length === 0) return [{}, ["没有可用的生成模型，未设置参数"]];

  const key = gs?.modelKey ?? "";
  const entry = allModels.find((m) => m.value === key);
  if (!entry) return [{}, ["节点未绑定可用生成模型，未设置参数"]];
  const fields = parameterFieldsOf(entry.schema);
  const videoModes = capability === "video" ? entry.videoModes : null;
  const liveModes = liveVideoModeKeys(videoModes);
  const hasVideoModes = liveModes.length > 0;
  if (fields.length === 0 && !hasVideoModes) {
    return [{}, [`模型 ${entry.modelName} 无参数配置，未设置参数`]];
  }

  const patch: Record<string, unknown> = {};
  const lines: string[] = [];
  for (const [name, raw] of Object.entries(params)) {
    if (name === "videoMode") {
      if (capability !== "video" || !hasVideoModes) {
        lines.push(`参数 ${name}：当前模型不支持，已跳过`);
        continue;
      }
      const refs = ctx ?? useCanvasStore.getState();
      const live = collectLiveRefs(refs.nodes, refs.edges, node.id);
      const counts = videoMaterialCounts({
        refImages: live.refOrder,
        refVideos: live.refVideoOrder,
        refAudios: live.refAudioOrder,
      });
      const desired = typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined;
      const value = resolveDisplayVideoMode(videoModes, desired, counts);
      if (value === null) {
        lines.push(`参数 ${name}：当前素材没有可用的视频模式，已跳过`);
        continue;
      }
      patch.videoMode = value;
      if (!desired) {
        lines.push(`参数 ${name}：需要字符串，已用 ${value}`);
      } else if (desired !== value) {
        lines.push(
          liveModes.includes(desired)
            ? `参数 ${name}：当前上游参考不支持 ${desired}，已用 ${value}`
            : `参数 ${name}：值 ${desired} 不支持，已用 ${value}`,
        );
      }
      continue;
    }
    const field = fields.find((f) => f.key === name);
    if (!field) {
      lines.push(`参数 ${name}：当前模型不支持，已跳过`);
      continue;
    }
    const options = Array.isArray(field.options) ? field.options : [];
    if (options.length > 0) {
      // 命中选项时写入选项原值（而非 raw）：数字/布尔选项不会被 LLM 的字符串形式污染
      const matched = options.find((o) => String(o) === String(raw));
      if (matched !== undefined) {
        patch[name] = matched;
        continue;
      }
      // ratio 特例：不匹配时选宽高比最接近的档位（对数距离保证 16:9 的近邻是 9:21 而非 1:1）
      if (name === "ratio" && typeof raw === "string") {
        const target = parseRatioValue(raw);
        const candidates = options
          .map((o) => ({ opt: String(o), r: typeof o === "string" ? parseRatioValue(o) : null }))
          .filter((x): x is { opt: string; r: number } => x.r !== null);
        const hit = target !== null && candidates.length > 0
          ? candidates.reduce((best, x) =>
              Math.abs(Math.log(x.r / target)) < Math.abs(Math.log(best.r / target)) ? x : best)
          : null;
        if (hit) {
          patch[name] = hit.opt;
          lines.push(`参数 ratio：${raw} 不支持，已选最接近的 ${hit.opt}`);
          continue;
        }
      }
      const fallback = field.default != null && options.some((o) => String(o) === String(field.default))
        ? field.default
        : options[0];
      patch[name] = fallback;
      lines.push(`参数 ${name}：值 ${String(raw)} 不支持（可选：${options.join("/")}），已用 ${String(fallback)}`);
      continue;
    }
    // 无 options 的字段按控件类型收敛：switch 收敛为布尔，slider/number 收敛为数字并夹取范围
    // （LLM 输出是系统边界，字符串 "8"/"true" 必须在写入前转为面板/后端期望的类型）
    if (field.type === "switch") {
      const b = raw === true || raw === 1 || raw === "1" || raw === "true"
        ? true
        : raw === false || raw === 0 || raw === "0" || raw === "false" ? false : null;
      if (b === null) {
        lines.push(`参数 ${name}：需要布尔值（true/false），已跳过`);
        continue;
      }
      patch[name] = b;
      continue;
    }
    if (field.type === "slider" || field.type === "number") {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      if (!Number.isFinite(n)) {
        lines.push(`参数 ${name}：需要数字，已跳过`);
        continue;
      }
      if (field.min == null && field.max == null) {
        patch[name] = n;
        continue;
      }
      const clamped = Math.min(Math.max(n, field.min ?? -Infinity), field.max ?? Infinity);
      patch[name] = clamped;
      if (clamped !== n) lines.push(`参数 ${name}：已收敛到 ${clamped}（范围 ${field.min ?? "-∞"}~${field.max ?? "∞"}）`);
      continue;
    }
    // 选项缺失的 segmented/select 属配置异常：仅放行原始类型，对象/数组等一律跳过
    if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
      lines.push(`参数 ${name}：不支持的值类型，已跳过`);
      continue;
    }
    patch[name] = raw;
  }
  return [patch, lines];
}

/** update_node：更新文本正文 / 生成提示词 / 标题 / 生成参数 */
function execUpdateNode(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const nodeId = str(args.nodeId);
  if (!nodeId) return { content: "缺少 nodeId。", mutated: false, failed: true };

  const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) return { content: `节点 ${nodeId} 不存在。可从画布状态里查看现有节点 id。`, mutated: false, failed: true };

  const patch: Record<string, unknown> = {};
  const lines: string[] = [];
  const content = str(args.content);
  const prompt = str(args.prompt);
  // title 与其他字段不同：空字符串是合法值（清除标题），不能经 str() 的非空过滤丢弃
  const title = typeof args.title === "string" ? args.title.trim() : undefined;
  const params = args.params != null && typeof args.params === "object" && !Array.isArray(args.params)
    ? (args.params as Record<string, unknown>)
    : undefined;

  // 时间线文档要求 label 满足 80 字符 / 240 字节上限，否则整份文档解析失败；
  // 与卡片标题输入共用同一领域归一化，不在这里另写一套截断规则。
  if (title !== undefined) {
    patch.label = node.type === NODE_TYPE.TIMELINE ? timelineLabelFrom(title) : title;
  }
  if (content && node.type === NODE_TYPE.TEXT) {
    patch.content = textToTiptapHtml(content);
    patch.plainText = content;
  } else if (content) {
    lines.push("content 仅对 text 节点生效，已忽略");
  }

  // prompt 与 params 合并写 genSettings（单次 updateNodeData，保持与面板一致的受控写入）
  const gsBase = ((node.data as { genSettings?: Record<string, unknown> } | undefined)?.genSettings) ?? {};
  const gsPatch: Record<string, unknown> = {};
  if (prompt) {
    if (PROMPT_NODE_TYPES.has(node.type)) gsPatch.prompt = prompt;
    else lines.push("该节点类型不支持设置提示词，已忽略");
  }
  let paramLines: string[] = [];
  if (params && Object.keys(params).length > 0) {
    const [paramPatch, pLines] = applyAgentParams(node, params);
    if (Object.keys(paramPatch).length > 0) {
      Object.assign(gsPatch, paramPatch);
      const written = Object.entries(paramPatch).map(([k, v]) => `${k}=${String(v)}`);
      paramLines = [`参数已写入：${written.join(", ")}`, ...pLines];
      const ratio = paramPatch.ratio;
      if (typeof ratio === "string") applyRatioToNode(nodeId, ratio, history); // 空节点占位框跟随比例（与面板一致）
    } else {
      paramLines = pLines;
    }
  }
  if (Object.keys(gsPatch).length > 0) patch.genSettings = { ...gsBase, ...gsPatch };

  const allLines = [...lines, ...paramLines];
  if (Object.keys(patch).length === 0) {
    return {
      content: `没有可应用的更新（text 节点用 content，生成节点用 prompt，参数用 params）。${allLines.length > 0 ? `\n${allLines.join("\n")}` : ""}`,
      mutated: false,
      failed: true,
    };
  }

  useCanvasStore.getState().updateNodeData(nodeId, patch, undefined, {
    history,
    saveIntent: "immediate",
  });
  let result = `已更新节点 ${nodeId}。`;
  if (allLines.length > 0) result += `\n${allLines.join("\n")}`;
  return { content: result, mutated: true };
}

/** canvas_delete_nodes：删除节点（级联清边） */
function execDeleteNodes(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const ids = strArray(args.nodeIds);
  if (ids.length === 0) return { content: "未提供 nodeIds。", mutated: false, failed: true };

  const existing = useCanvasStore.getState().nodes;
  const found = ids.filter((id) => existing.some((n) => n.id === id));
  const missing = ids.filter((id) => !found.includes(id));
  if (found.length === 0) return { content: `所有节点都不存在：${ids.join(", ")}`, mutated: false, failed: true };

  // 实际删除数按执行前后差值计：容器型语义下删组连带成员、组被清空自动
  // 剔除，均不在入参清单里——差值是唯一真实口径，与 removeNodes 实现解耦
  const before = useCanvasStore.getState().nodes.length;
  useCanvasStore.getState().removeNodes(found, { history });
  const removed = before - useCanvasStore.getState().nodes.length;
  let content = `已删除 ${removed} 个节点。`;
  if (missing.length) content += `\n以下 id 不存在，已跳过：${missing.join(", ")}`;
  return { content, mutated: true };
}

/**
 * 连线候选纯校验（connect_nodes 与 canvas_apply_ops 共用）：
 * 与画布交互（isValidConnection）同一套规则，方向即数据流；只返回校验通过的端点对。
 * 不在内部写 store，调用方可在任何写入前整体校验，保证批量操作原子失败。
 */
function planCanvasEdges(
  nodesById: ReadonlyMap<string, AnyNode>,
  existingEdges: ReadonlyArray<{ source: string; target: string }>,
  items: readonly unknown[],
): { pairs: Array<{ source: string; target: string }>; errors: string[] } {
  const pairs: Array<{ source: string; target: string }> = [];
  const errors: string[] = [];
  const seenPairs = new Set<string>();
  for (const raw of items) {
    const e = raw as Record<string, unknown>;
    const source = str(e?.source);
    const target = str(e?.target);
    if (!source || !target) { errors.push("缺少 source/target"); continue; }
    const sourceNode = nodesById.get(source);
    const targetNode = nodesById.get(target);
    if (!sourceNode) { errors.push(`source ${source} 不存在`); continue; }
    if (!targetNode) { errors.push(`target ${target} 不存在`); continue; }
    if (source === target) { errors.push("不能连接节点自身"); continue; }
    const pairKey = `${source}→${target}`;
    // 本调用内新建的边要到最后才落库，仅查 store 会放行同批重复项；
    // seenPairs 只在成功后写入，失败对的重复项会重新校验并给出真实原因
    if (seenPairs.has(pairKey)) { errors.push(`${source} → ${target} 重复连线`); continue; }
    if (existingEdges.some((x) => x.source === source && x.target === target)) {
      errors.push(`${source} → ${target} 已有连线`);
      continue;
    }
    if (!canConnect(sourceNode.type, targetNode.type)) {
      const allowed = getNodeConnectionOutputTypes(sourceNode.type);
      errors.push(`${source} → ${target} 不符合连线规则（${sourceNode.type} 可连出：${allowed.join("/")}）`);
      continue;
    }
    if (!nodeAcceptsInput(targetNode)) {
      errors.push(`${source} → ${target} 目标节点是上传素材，不能作为连线目标`);
      continue;
    }
    seenPairs.add(pairKey);
    pairs.push({ source, target });
  }
  return { pairs, errors };
}

/** connect_nodes：在已有节点间连线 */
function execConnectNodes(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const items = Array.isArray(args.edges) ? args.edges : [];
  if (items.length === 0) return { content: "未提供 edges。", mutated: false, failed: true };

  const state = useCanvasStore.getState();
  const nodesById = new Map(state.nodes.map((n) => [n.id, n]));
  const { pairs, errors } = planCanvasEdges(nodesById, state.edges, items);
  const newEdges = pairs.map(({ source, target }) => createEdge(source, target));
  if (newEdges.length > 0) {
    useCanvasStore.getState().setEdges([...useCanvasStore.getState().edges, ...newEdges], { history });
  }
  let content = newEdges.length ? `已创建 ${newEdges.length} 条连线。` : "没有可创建的连线。";
  if (errors.length) content += `\n跳过：${[...new Set(errors)].join("；")}`;
  return { content, failed: newEdges.length === 0, mutated: newEdges.length > 0 };
}

/** canvas_delete_edges：按 source→target 删除连线（方向敏感，同名反向线不受影响） */
function execDeleteEdges(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const items = Array.isArray(args.edges) ? args.edges : [];
  if (items.length === 0) return { content: "未提供 edges。", mutated: false, failed: true };

  const state = useCanvasStore.getState();
  const edgeIds: string[] = [];
  const skipped: string[] = [];
  const seenPairs = new Set<string>();
  for (const raw of items) {
    const e = raw as Record<string, unknown>;
    const source = str(e.source);
    const target = str(e.target);
    if (!source || !target) { skipped.push("缺少 source/target"); continue; }
    const pairKey = `${source}→${target}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    const matched = state.edges.filter((x) => x.source === source && x.target === target);
    if (matched.length === 0) { skipped.push(`${source} → ${target} 连线不存在`); continue; }
    edgeIds.push(...matched.map((x) => x.id));
  }
  if (edgeIds.length === 0) return { content: "没有匹配的连线可删。", mutated: false, failed: true };

  useCanvasStore.getState().removeEdges(edgeIds, { history });
  let content = `已删除 ${edgeIds.length} 条连线。`;
  if (skipped.length) content += `\n跳过：${[...new Set(skipped)].join("；")}`;
  return { content, mutated: true };
}

/** canvas_duplicate_node：复制节点（含提示词/参数/已生成内容；不复制连线） */
function execDuplicateNode(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const nodeId = str(args.nodeId);
  if (!nodeId) return { content: "缺少 nodeId。", mutated: false, failed: true };

  const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) {
    return { content: `节点 ${nodeId} 不存在。可从画布状态里查看现有节点 id。`, mutated: false, failed: true };
  }
  if (isGroupNode(node)) {
    return {
      content: `group 节点 ${nodeId} 不支持复制（成员节点不会跟着复制，会得到一个空组框）。如需复制内容，请对组内各成员节点分别调用 canvas_duplicate_node。`,
      mutated: false,
      failed: true,
    };
  }

  const store = useCanvasStore.getState();
  const snapSize = getSnapSize(store);
  const s = nodeSize(node);
  // 以原节点中心（世界坐标）为锚找空位，吸附后换算为相对原节点的偏移
  // （duplicateNode 按 offset 平移；成员的相对坐标加上同一偏移后仍正确——
  // 偏移在两个坐标系中等价）
  const absPos = nodeAbsolutePosition(node, buildNodeIndex(store.nodes));
  const p = findFreePosition(s, {
    x: absPos.x + s.width / 2,
    y: absPos.y + s.height / 2,
  });
  const copy = duplicateNode(node, {
    x: snapValue(p.x, snapSize) - node.position.x,
    y: snapValue(p.y, snapSize) - node.position.y,
  });
  // 单节点副本不继承结构归属（duplicateNode 已统一剥离 parentId），
  // 否则会「串」到原组
  store.addNodes([copy], { history });

  return { content: `已复制节点 ${nodeId} → ${copy.id}（位于原节点旁）。`, mutated: true };
}

/** canvas_move_node：移动节点到坐标 / 视口中心 / 参照节点旁 */
function execMoveNode(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const nodeId = str(args.nodeId);
  if (!nodeId) return { content: "缺少 nodeId。", mutated: false, failed: true };

  const nodes = useCanvasStore.getState().nodes;
  const nodeById = buildNodeIndex(nodes);
  const node = nodeById.get(nodeId);
  if (!node) return { content: `节点 ${nodeId} 不存在。`, mutated: false, failed: true };

  const size = nodeSize(node);
  const alignTo = str(args.alignTo);
  let target: { x: number; y: number } | null = null;

  const x = num(args.x);
  const y = num(args.y);
  if (x != null || y != null) {
    // 工具坐标语义是世界坐标（服务端 definitions.ts 契约）
    const abs = nodeAbsolutePosition(node, nodeById);
    target = { x: x ?? abs.x, y: y ?? abs.y };
  } else if (alignTo === "center") {
    const c = getViewportCenter();
    target = { x: c.x - size.width / 2, y: c.y - size.height / 2 };
  } else if (alignTo) {
    const ref = nodeById.get(alignTo);
    if (!ref) return { content: `对齐目标节点 ${alignTo} 不存在。`, mutated: false, failed: true };
    const rs = nodeSize(ref);
    const refAbs = nodeAbsolutePosition(ref, nodeById);
    target = { x: refAbs.x + rs.width + 60, y: refAbs.y };
  }

  if (!target) return { content: "请提供 x/y 或 alignTo。", mutated: false, failed: true };

  // 目标是世界坐标：成员换算为组内相对坐标写回
  const parentId = memberParentId(node);
  const parent = parentId ? nodeById.get(parentId) : undefined;
  const position = parent
    ? { x: target.x - parent.position.x, y: target.y - parent.position.y }
    : target;

  useCanvasStore.getState().setNodes(
    nodes.map((n) => (n.id === nodeId ? { ...n, position } : n)),
    { history },
  );
  markDirtyImmediate();
  return { content: `已移动节点 ${nodeId} 到 (${Math.round(target.x)}, ${Math.round(target.y)})。`, mutated: true };
}

/** canvas_arrange：整理布局（并入 agent 回合的一次撤销，不自压快照） */
function execArrangeCanvas(history: HistoryOrigin): ExecOutcome {
  const rt = getCanvasAgentRuntime();
  if (!rt) return { content: "画布尚未就绪，无法整理。", mutated: false, failed: true };
  const moved = rt.tidyCanvas({ history, suppressTracking: true });
  return moved
    ? { content: "已整理画布布局。", mutated: true }
    : { content: "画布布局已经整齐，无需整理。", mutated: false };
}

/** canvas_set_viewport：聚焦节点或跳转坐标 */
function execSetViewport(args: ToolArgs): ExecOutcome {
  const rt = getCanvasAgentRuntime();
  if (!rt) return { content: "画布尚未就绪。", mutated: false, failed: true };

  const nodeId = str(args.nodeId);
  if (nodeId) {
    const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
    if (!node) return { content: `节点 ${nodeId} 不存在。`, mutated: false, failed: true };
    rt.focusNode(node);
    return { content: `视口已聚焦到节点 ${nodeId}。`, mutated: false };
  }

  const x = num(args.x);
  const y = num(args.y);
  if (x != null && y != null) {
    rt.setCenter(x, y, num(args.zoom));
    return { content: `视口已移动到 (${Math.round(x)}, ${Math.round(y)})。`, mutated: false };
  }
  return { content: "请提供 nodeId 或 x/y。", mutated: false, failed: true };
}

/** canvas_get_state 单次回传配额：超大画布按整条截断并附计数，防止一次性灌爆上下文 */
const CANVAS_STATE_MAX_NODES = 500;
const CANVAS_STATE_MAX_EDGES = 2000;

/** 解析 region 参数（四边齐全且 maxX>minX、maxY>minY 才生效） */
function parseRegion(raw: unknown): { minX: number; maxX: number; minY: number; maxY: number } | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const minX = num(r.minX);
  const maxX = num(r.maxX);
  const minY = num(r.minY);
  const maxY = num(r.maxY);
  if (minX == null || maxX == null || minY == null || maxY == null) return null;
  if (maxX <= minX || maxY <= minY) return null;
  return { minX, maxX, minY, maxY };
}

/** canvas_get_state：读取画布最新名册（只读），可选按坐标范围分段读取超大画布 */
function execGetCanvasState(args: ToolArgs): ExecOutcome {
  const state = serializeCanvasState();
  const region = parseRegion(args.region);

  let nodes = state.nodes;
  let edges = state.edges;
  let regionNote = "";
  if (region) {
    // 与矩形相交（含边界）的节点保留；连线只留两端都在范围内的
    nodes = nodes.filter(
      (n) => n.x + n.w >= region.minX && n.x <= region.maxX && n.y + n.h >= region.minY && n.y <= region.maxY,
    );
    const idSet = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => idSet.has(e.source) && idSet.has(e.target));
    regionNote = `（已按坐标范围过滤：只含 (${Math.round(region.minX)}, ${Math.round(region.minY)}) ~ (${Math.round(region.maxX)}, ${Math.round(region.maxY)}) 区域内的 ${nodes.length} 个节点）`;
  }

  const nodeCut = Math.max(0, nodes.length - CANVAS_STATE_MAX_NODES);
  const edgeCut = Math.max(0, edges.length - CANVAS_STATE_MAX_EDGES);
  if (nodeCut === 0 && edgeCut === 0) {
    return { content: JSON.stringify({ ...state, nodes, edges, ...(region ? { regionFiltered: regionNote.slice(1, -1) } : {}) }), mutated: false };
  }
  const parts = [
    ...(nodeCut > 0 ? [`${nodeCut} 个节点未列出`] : []),
    ...(edgeCut > 0 ? [`${edgeCut} 条连线未列出`] : []),
  ];
  const trimmed = {
    ...state,
    nodes: nodes.slice(0, CANVAS_STATE_MAX_NODES),
    edges: edges.slice(0, CANVAS_STATE_MAX_EDGES),
    truncated: `画布过大，已截断：${parts.join("，")}。请用 region 参数按坐标范围分段多次调用核实。`,
  };
  return { content: JSON.stringify(trimmed), mutated: false };
}

/** canvas_get_node_detail 单次调用的内容总量上限（字符） */
const NODE_DETAIL_TOTAL_MAX_CHARS = 12_000;

/** 提取节点完整内容（正文/提示词/参数），供 canvas_get_node_detail 回传模型 */
function serializeNodeDetail(node: AnyNode): Record<string, unknown> {
  const data = node.data as Record<string, unknown>;
  const out: Record<string, unknown> = {
    id: node.id,
    type: node.type,
    title: typeof data.label === "string" ? data.label : "",
  };
  if (node.type === NODE_TYPE.TEXT) {
    const plain = typeof data.plainText === "string" ? data.plainText : "";
    if (plain) out.content = plain;
  }
  // prompt 提到顶层：fitNodeDetail 的截断循环按顶层 content/prompt 字段工作
  const gs = data.genSettings as Record<string, unknown> | undefined;
  if (gs != null && typeof gs === "object") {
    const { prompt, ...rest } = gs;
    if (typeof prompt === "string" && prompt) out.prompt = prompt;
    if (Object.keys(rest).length > 0) out.genSettings = rest;
  }
  if (typeof data.src === "string" && data.src) out.hasSrc = true;
  const directorState = data.directorState as { entities?: Array<{ type: string; name: string }> } | undefined;
  const entities = directorState?.entities;
  if (Array.isArray(entities) && entities.length > 0) {
    out.entities = entities.map((e) => `${e.type}:${e.name}`);
  }
  return out;
}

/** 单节点内容超预算时截断超长字符串字段并附注（只在异常超大时触发） */
function fitNodeDetail(detail: Record<string, unknown>, maxChars: number): string {
  let json = JSON.stringify(detail);
  if (json.length <= maxChars) return json;
  const trimmed: Record<string, unknown> = { ...detail };
  for (const key of ["content", "prompt"]) {
    const v = trimmed[key];
    if (typeof v !== "string") continue;
    const keep = Math.max(0, maxChars - (json.length - v.length) - 200);
    if (keep <= 0) continue;
    trimmed[key] = `${v.slice(0, keep)}…(内容过长已截断，共 ${v.length} 字符)`;
    json = JSON.stringify(trimmed);
    if (json.length <= maxChars) return json;
  }
  return json.slice(0, maxChars) + "…(已截断)";
}

/** canvas_get_node_detail：批量读取节点完整内容（只读），快照名册不含内容，模型按需拉取 */
function execGetNodeDetail(args: ToolArgs): ExecOutcome {
  // LLM 输出是系统边界：常见误传形状（单数 nodeId / 字符串形式的 nodeIds）宽容收下
  let ids = strArray(args.nodeIds);
  if (ids.length === 0) {
    const single = str(args.nodeId);
    if (single) ids = [single];
  }
  if (ids.length === 0 && typeof args.nodeIds === "string" && args.nodeIds.trim()) {
    ids = [args.nodeIds.trim()];
  }
  if (ids.length === 0) {
    return {
      content:
        '缺少 nodeIds：需传节点 id 数组，例如 {"nodeIds":["v-abc123"]}。' +
        "当前选中节点的 id 可从注入快照的 selection 数组里取。",
      mutated: false,
      failed: true,
    };
  }

  const nodes = useCanvasStore.getState().nodes;
  const results: string[] = [];
  const missing: string[] = [];
  let total = 0;
  let hitLimit = false;
  for (const id of ids) {
    const node = nodes.find((n) => n.id === id);
    if (!node) {
      missing.push(id);
      continue;
    }
    if (total >= NODE_DETAIL_TOTAL_MAX_CHARS) {
      hitLimit = true;
      break;
    }
    const json = fitNodeDetail(serializeNodeDetail(node), NODE_DETAIL_TOTAL_MAX_CHARS - total);
    total += json.length;
    results.push(json);
  }

  if (results.length === 0) {
    return { content: `所有节点都不存在：${ids.join(", ")}`, mutated: false, failed: true };
  }
  const lines = [results.join("\n")];
  if (missing.length > 0) lines.push(`以下节点不存在：${missing.join(", ")}`);
  if (hitLimit) lines.push(`单次读取总量已达上限（${NODE_DETAIL_TOTAL_MAX_CHARS} 字符），其余节点请再次调用 canvas_get_node_detail。`);
  return { content: lines.join("\n"), mutated: false, failed: missing.length === ids.length };
}

/** canvas_select_nodes：选中节点，可选聚焦 */
function execSelectNodes(args: ToolArgs): ExecOutcome {
  const ids = strArray(args.nodeIds);
  if (ids.length === 0) return { content: "未提供 nodeIds。", mutated: false, failed: true };

  const idSet = new Set(ids);
  const store = useCanvasStore.getState();
  const found = ids.filter((id) => store.nodes.some((n) => n.id === id));
  if (found.length === 0) return { content: `所有节点都不存在：${ids.join(", ")}`, mutated: false, failed: true };

  // 选区写入运行态仓库；选区未变时不写回。
  applyNodeSelection(store.nodes.map((n) => n.id), (id) => idSet.has(id));

  if (args.focus === true) {
    getCanvasAgentRuntime()?.focusNodes(found);
  }
  return { content: `已选中 ${found.length} 个节点。`, mutated: false };
}

/** canvas_list_capabilities：返回能力集版本 / 哈希与节点能力卡（可按 type 过滤） */
function execListCapabilities(args: ToolArgs = {}): ExecOutcome {
  const filterType = str(args.type);
  const capabilities = listCanvasNodeCapabilities().filter((capability) => {
    if (!filterType) return true;
    return capability.type === filterType || capability.type === `${filterType}-node`;
  });
  if (filterType && capabilities.length === 0) {
    return { content: `未找到节点类型「${filterType}」的能力卡。`, mutated: false, failed: true };
  }
  const payload = {
    version: canvasCapabilitySetHash(),
    capabilities: capabilities.map((capability) => ({
      type: capability.type,
      label: capability.label,
      description: capability.description,
      connection: capability.connection,
      readableFields: capability.readableFields.map((field) => ({
        key: field.key,
        label: field.label,
        description: field.description,
        kind: field.kind,
      })),
      writableFields: capability.writableFields.map((field) => ({
        key: field.key,
        label: field.label,
        description: field.description,
        kind: field.kind,
      })),
      actions: agentExposedActions(capability.type).map((action) => ({
        id: action.id,
        label: action.label,
        description: action.agent?.description,
        paramsSchema: action.paramsSchema,
      })),
    })),
  };
  return { content: JSON.stringify(payload), mutated: false };
}

/** 写命令集合：统一要求 snapshotHash 与当前画布一致 */
const WRITE_COMMANDS = new Set([
  "node.create",
  "node.update",
  "node.delete",
  "node.connect",
  "node.disconnect",
  "node.duplicate",
  "node.move",
  "node.action",
  "canvas.arrange",
  "canvas.applyOps",
  "media.generate",
]);

function staleSnapshot(snapshotHash: unknown): ExecOutcome | null {
  if (typeof snapshotHash !== "string" || snapshotHash.length === 0) {
    return {
      content: `缺少 snapshotHash。请先调用 canvas_get_state 读取画布快照后再执行写操作。`,
      mutated: false,
      failed: true,
    };
  }
  const current = getCanvasSnapshotHash();
  if (snapshotHash !== current) {
    return {
      content: `${CANVAS_SNAPSHOT_STALE_CODE}: 画布已被修改，快照已过期。请重新调用 canvas_get_state 获取最新 snapshotHash 后重试。`,
      mutated: false,
      failed: true,
    };
  }
  return null;
}

const WRITABLE_FIELD_KEYS = new Set(["title", "content", "prompt", "params"]);

function validateWritableFields(nodeType: string, args: ToolArgs): string | null {
  const capability = getCanvasNodeCapability(nodeType);
  if (!capability) return `节点类型「${nodeType}」未注册能力`;
  const writable = new Set(capability.writableFields.map((field) => field.key));
  for (const key of Object.keys(args)) {
    if (!WRITABLE_FIELD_KEYS.has(key) || args[key] === undefined) continue;
    if (key === "params") {
      // 生成参数写入 genSettings 的扩展键，由模型目录 schema 校验；这里只校验节点支持提示词类生成参数
      if (!writable.has("prompt") && !writable.has("title")) return `节点类型「${nodeType}」不支持写入 params`;
      continue;
    }
    if (!writable.has(key)) return `节点类型「${nodeType}」不支持写入字段「${key}」`;
  }
  return null;
}

/** canvas_apply_ops：批量基础操作（add_node / update_node / connect_nodes），整批校验后执行 */
function execApplyOps(args: ToolArgs, history: HistoryOrigin): ExecOutcome {
  const ops = Array.isArray(args.ops) ? args.ops : [];
  if (ops.length === 0) return { content: "未提供 ops。", mutated: false, failed: true };
  if (ops.length > 50) return { content: "单次最多 50 个操作，请分批调用。", mutated: false, failed: true };

  const store = useCanvasStore.getState();
  const errors: string[] = [];
  const addItems: Record<string, unknown>[] = [];
  const updateItems: Record<string, unknown>[] = [];
  const edgeItems: Record<string, unknown>[] = [];

  for (let i = 0; i < ops.length; i++) {
    const raw = ops[i];
    if (!raw || typeof raw !== "object") {
      errors.push(`第 ${i + 1} 个操作格式非法`);
      continue;
    }
    const op = raw as Record<string, unknown>;
    const kind = str(op.op);
    if (kind === "add_node") {
      const nodeKind = str(op.kind);
      if (!nodeKind || !(TOOL_NODE_KINDS as readonly string[]).includes(nodeKind)) {
        errors.push(`第 ${i + 1} 个操作 kind 不支持`);
        continue;
      }
      addItems.push(op);
    } else if (kind === "update_node") {
      const nodeId = str(op.nodeId);
      const node = nodeId ? store.nodes.find((n) => n.id === nodeId) : undefined;
      if (!node) {
        errors.push(`第 ${i + 1} 个操作节点不存在`);
        continue;
      }
      const fieldError = validateWritableFields(node.type ?? "unknown", op);
      if (fieldError) {
        errors.push(`第 ${i + 1} 个操作：${fieldError}`);
        continue;
      }
      updateItems.push(op);
    } else if (kind === "connect_nodes") {
      const fromNodeId = str(op.fromNodeId);
      const toNodeId = str(op.toNodeId);
      if (!fromNodeId || !toNodeId) {
        errors.push(`第 ${i + 1} 个操作缺少 fromNodeId / toNodeId`);
        continue;
      }
      edgeItems.push({ source: fromNodeId, target: toNodeId });
    } else {
      errors.push(`第 ${i + 1} 个操作 op 不支持`);
    }
  }
  if (errors.length > 0) return { content: `整批操作未执行：${errors.join("；")}`, mutated: false, failed: true };

  // 连线在任何写入前整体校验：任一目标不存在 / 规则不允许 / 重复或已有边都使整批失败，
  // 不能出现「节点和部分边已创建、另一条边被跳过」的半成品批次
  let plannedEdges: Array<{ source: string; target: string }> = [];
  if (edgeItems.length > 0) {
    const planned = planCanvasEdges(new Map(store.nodes.map((n) => [n.id, n])), store.edges, edgeItems);
    if (planned.errors.length > 0) {
      return { content: `整批操作未执行：${planned.errors.join("；")}`, mutated: false, failed: true };
    }
    plannedEdges = planned.pairs;
  }

  const lines: string[] = [];
  let mutated = false;
  if (addItems.length > 0) {
    const out = execCreateNode({ nodes: addItems }, history);
    lines.push(out.content);
    mutated ||= out.mutated;
    if (out.failed) return { content: lines.join("\n"), mutated, failed: true };
  }
  if (updateItems.length > 0) {
    for (const item of updateItems) {
      const out = execUpdateNode(item, history);
      lines.push(out.content);
      mutated ||= out.mutated;
      if (out.failed) return { content: lines.join("\n"), mutated, failed: true };
    }
  }
  if (plannedEdges.length > 0) {
    const newEdges = plannedEdges.map(({ source, target }) => createEdge(source, target));
    useCanvasStore.getState().setEdges([...useCanvasStore.getState().edges, ...newEdges], { history });
    lines.push(`已创建 ${newEdges.length} 条连线。`);
    mutated = true;
  }
  return { content: lines.join("\n") || "已执行。", mutated };
}

/** canvas_node_action：仅允许能力注册表中 agent.exposed 且非 media 的动作 */
function execNodeAction(args: ToolArgs): ExecOutcome {
  const nodeId = str(args.nodeId);
  const actionId = str(args.action);
  if (!nodeId || !actionId) return { content: "缺少 nodeId 或 action。", mutated: false, failed: true };
  const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) return { content: `节点 ${nodeId} 不存在。`, mutated: false, failed: true };
  const capability = getCanvasNodeCapability(node.type ?? "unknown");
  const action = capability?.actions.find((item) => item.id === actionId);
  if (!action) return { content: `动作「${actionId}」未注册。`, mutated: false, failed: true };
  if (!action.agent?.exposed) return { content: `动作「${actionId}」未向 Agent 暴露。`, mutated: false, failed: true };
  if (action.sideEffect === "media") return { content: `媒体类动作「${actionId}」必须经 media_generate 执行。`, mutated: false, failed: true };
  if (action.sideEffect === "write") {
    const stale = staleSnapshot(args.snapshotHash);
    if (stale) return stale;
  }
  if (actionId === "text.copy") {
    const plainText = (node.data as { plainText?: string }).plainText ?? "";
    return { content: JSON.stringify({ nodeId, text: plainText }), mutated: false };
  }
  return { content: `动作「${actionId}」的领域命令尚未接入客户端执行器。`, mutated: false, failed: true };
}

/** 分发执行一个领域命令 */
export function executeCanvasCommand(
  commandId: string,
  args: ToolArgs,
  history: HistoryOrigin = { kind: "skip" },
): ExecOutcome {
  let out: ExecOutcome;
  beginAgentActing();
  try {
    const stale = WRITE_COMMANDS.has(commandId) ? staleSnapshot(args.snapshotHash) : null;
    if (stale) {
      out = stale;
    } else switch (commandId) {
      case "node.create": out = execCreateNode(args, history); break;
      case "node.update": out = execUpdateNode(args, history); break;
      case "node.delete": out = execDeleteNodes(args, history); break;
      case "node.connect": out = execConnectNodes(args, history); break;
      case "node.disconnect": out = execDeleteEdges(args, history); break;
      case "node.duplicate": out = execDuplicateNode(args, history); break;
      case "node.move": out = execMoveNode(args, history); break;
      case "canvas.arrange": out = execArrangeCanvas(history); break;
      case "canvas.setViewport": out = execSetViewport(args); break;
      case "canvas.select": out = execSelectNodes(args); break;
      case "canvas.state": out = execGetCanvasState(args); break;
      case "node.detail": out = execGetNodeDetail(args); break;
      case "canvas.capabilities": out = execListCapabilities(args); break;
      case "canvas.applyOps": out = execApplyOps(args, history); break;
      case "node.action": out = execNodeAction(args); break;
      default:
        out = { content: `命令「${commandId}」未实现。`, mutated: false, failed: true };
    }
  } catch (err) {
    out = { content: `命令执行出错：${String(err)}`, mutated: false, failed: true };
  } finally {
    endAgentActing();
  }
  // 写命令成功后回传最新 snapshotHash，模型可直接继续写入，无需额外读一次画布
  if (!out.failed && out.mutated) {
    out = { ...out, content: `${out.content}\nsnapshotHash=${getCanvasSnapshotHash()}` };
  }
  return out;
}


/**
 * media.generate：自动生成方式下为媒体节点提交生成任务。
 * 模型 / 参数按节点当前生成设置与平台目录校验；提交接口由服务端再次复核权限、配额与参数。
 * 传入 referenceNodeIds 时由执行层按「参考节点 → 当前生成节点」方向自动建边并写入参考顺序，
 * 不让模型手工猜连线方向；未传时沿用当前节点已有的上游图片引用（与生成面板同一派生口径）。
 */
export async function executeGenerateMedia(
  args: ToolArgs,
  history: HistoryOrigin = { kind: "skip" },
): Promise<ExecOutcome> {
  const stale = staleSnapshot(args.snapshotHash);
  if (stale) return stale;
  const nodeId = str(args.nodeId);
  if (!nodeId) return { content: "缺少 nodeId。", mutated: false, failed: true };
  const node = useCanvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) return { content: `节点 ${nodeId} 不存在。`, mutated: false, failed: true };
  if (node.type !== NODE_TYPE.IMAGE && node.type !== NODE_TYPE.VIDEO) {
    return { content: `节点 ${nodeId} 不支持媒体生成。`, mutated: false, failed: true };
  }
  const activeBinding = (node.data as { taskBinding?: { status?: string } }).taskBinding;
  if (isGenerating(activeBinding as Parameters<typeof isGenerating>[0])) {
    return {
      content: `节点 ${nodeId} 正在生成中，不能重复提交。请等待当前任务完成，或用 media_get_task 查询状态。`,
      mutated: false,
      failed: true,
    };
  }
  const type = node.type === NODE_TYPE.IMAGE ? "image" : "video";
  const genSettings = (node.data as { genSettings?: Record<string, unknown> }).genSettings ?? {};
  const catalog = useModelCatalogStore.getState().models;
  const allModels = modelsForCapability(catalog, type);
  // 单一事实源：只读节点持久化的 modelKey（创建 / 归一化边界已物化，不在提交侧回退）
  const optionId = typeof genSettings.modelKey === "string" ? genSettings.modelKey : "";
  const option = allModels.find((item) => item.optionId === optionId);
  if (!option) {
    return {
      content: `节点 ${nodeId} 未绑定可用的${type === "image" ? "图片" : "视频"}生成模型，无法提交生成任务。`,
      mutated: false,
      failed: true,
    };
  }
  const prompt = str(args.prompt) ?? (typeof genSettings.prompt === "string" ? genSettings.prompt : "");
  if (!prompt.trim()) return { content: `节点 ${nodeId} 缺少提示词。`, mutated: false, failed: true };
  const params: Record<string, unknown> = {};
  for (const key of ["quality", "resolution", "ratio", "n", "seconds", "generateAudio", "videoMode"]) {
    if (genSettings[key] !== undefined) params[key] = genSettings[key];
  }
  if (args.params && typeof args.params === "object" && !Array.isArray(args.params)) {
    Object.assign(params, args.params as Record<string, unknown>);
  }
  if (typeof args.count === "number") params.n = args.count;

  // referenceNodeIds 是显式参考图声明：按引用顺序校验并自动建立「参考节点 → 当前节点」连线；
  // 不传时沿用已有上游图片引用（与生成面板同一份 refOrder + 连线派生）。
  const rawReferenceIds = args.referenceNodeIds;
  let referenceIds: string[] | undefined;
  if (rawReferenceIds !== undefined) {
    if (!Array.isArray(rawReferenceIds) || rawReferenceIds.some((v) => typeof v !== "string" || v.length === 0)) {
      return { content: "referenceNodeIds 必须是节点 id 字符串数组。", mutated: false, failed: true };
    }
    if (rawReferenceIds.length > 16) {
      return { content: "referenceNodeIds 最多 16 个参考节点。", mutated: false, failed: true };
    }
    const seen = new Set<string>();
    for (const id of rawReferenceIds as string[]) {
      if (seen.has(id)) return { content: `referenceNodeIds 重复：${id}`, mutated: false, failed: true };
      seen.add(id);
    }
    referenceIds = rawReferenceIds as string[];
  }

  const state = useCanvasStore.getState();
  const nodesById = new Map(state.nodes.map((n) => [n.id, n]));
  let refImages: string[] = [];
  if (referenceIds !== undefined) {
    if (referenceIds.length > 0 && !nodeAcceptsInput(node)) {
      return { content: `节点 ${nodeId} 不能接收参考连线。`, mutated: false, failed: true };
    }
    for (const refId of referenceIds) {
      if (refId === nodeId) {
        return { content: "参考节点不能是生成节点自身。", mutated: false, failed: true };
      }
      const refNode = nodesById.get(refId);
      if (!refNode) {
        return { content: `参考节点 ${refId} 不存在。`, mutated: false, failed: true };
      }
      if (refNode.type !== NODE_TYPE.IMAGE) {
        return { content: `参考节点 ${refId} 不是图片节点，referenceNodeIds 仅接受图片节点。`, mutated: false, failed: true };
      }
      if (!canConnect(refNode.type, node.type)) {
        return { content: `参考节点 ${refId} 无法连接到节点 ${nodeId}。`, mutated: false, failed: true };
      }
      const src = (refNode.data as { src?: string }).src;
      if (typeof src !== "string" || !src.trim()) {
        return { content: `参考节点 ${refId} 尚无可用图片，无法作为参考图。`, mutated: false, failed: true };
      }
      refImages.push(src);
    }
  } else {
    const upstream = buildUpstreamRefs(state.nodes, state.edges, nodeId);
    const refOrderPref = Array.isArray(genSettings.refOrder) ? (genSettings.refOrder as string[]) : [];
    refImages = mergeOrder(refOrderPref, upstream.images);
  }

  const ownerProjectId = getCanvasProjectId();
  try {
    const res = await generationApi.submitGenerationTask({
      type,
      model: option.modelCode,
      optionId: option.optionId,
      prompt: prompt.trim(),
      params,
      ...(refImages.length > 0 ? { refImages } : {}),
      nodeId,
    });
    const payload = (await res.json().catch(() => null)) as { data?: { id?: string }; error?: string } | null;
    if (!res.ok || !payload?.data?.id) {
      return { content: `生成任务提交失败：${payload?.error ?? `HTTP ${res.status}`}`, mutated: false, failed: true };
    }
    const taskId = payload.data.id;
    // 与生成面板共用同一提交收尾：写 taskBinding / 预生成历史事务 / 全局任务跟踪，
    // 任务监控据此连接 SSE 并在终态把结果回填到节点。
    const finalized = await finalizeSubmittedGeneration({
      nodeId,
      taskId,
      ownerProjectId,
      isCurrent: () => true,
    });
    if (!finalized) {
      return { content: "任务提交后节点已失效，任务已取消。", mutated: false, failed: true };
    }
    // 提交成功后再落盘参考连线：避免提交失败留下半成品边；方向固定为 参考节点 → 当前节点。
    let mutated = false;
    if (referenceIds !== undefined) {
      const latest = useCanvasStore.getState();
      if (latest.nodes.some((n) => n.id === nodeId)) {
        // 提交等待期间用户可能删除参考节点：只给仍存在的参考节点补边，避免悬挂边
        const liveNodeIds = new Set(latest.nodes.map((n) => n.id));
        const survivingRefIds = referenceIds.filter((refId) => liveNodeIds.has(refId));
        const existingPairs = new Set(latest.edges.map((e) => `${e.source}->${e.target}`));
        const newEdges = survivingRefIds
          .filter((refId) => !existingPairs.has(`${refId}->${nodeId}`))
          .map((refId) => createEdge(refId, nodeId));
        if (newEdges.length > 0) {
          latest.setEdges([...latest.edges, ...newEdges], { history });
          mutated = true;
        }
        if (survivingRefIds.length > 0) {
          bumpRefOrderToTail(survivingRefIds.map((refId) => ({ source: refId, target: nodeId })));
        }
      }
    }
    return {
      content: JSON.stringify({
        taskId,
        nodeId,
        model: option.modelCode,
        optionId: option.optionId,
        status: "pending",
        snapshotHash: getCanvasSnapshotHash(),
      }),
      // taskBinding 已由 finalizeSubmittedGeneration 在独立预生成事务中写入；
      // 若本次自动补了参考连线，则属于本回合画布变更，需留在 undo / 保存链中。
      mutated,
    };
  } catch (err) {
    return { content: `生成任务提交出错：${String(err)}`, mutated: false, failed: true };
  }
}
