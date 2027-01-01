/**
 * 用户模型目录与提交目标解析（specs/platform/admin-channels-models.md 规则 12/13/16）。
 * 只暴露对外模型 / 选项的前台能力交集，不泄露渠道、线路、上游模型 ID、协议或凭据。
 */
import {
  channelCapabilityOf,
  channelModelById,
  intersectCapabilitySchema,
  intersectTextCapabilities,
  intersectVideoModes,
  minTextInputBudget,
  userAvailableRoutesOfOption,
  type CatalogOption,
  type ChannelCapability,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type ParamSchema,
  type PublicModelCatalogEntry,
  type PublicModelRecord,
  type PublicTextCapabilities,
  type TextModelCapabilities,
  type VideoModes,
} from "@leosa/shared/channels";

import {
  loadRuntimeCatalogGraph,
  type RuntimeCatalogGraph,
} from "@server/crud/platform-config";

export interface OptionCapabilitySummary {
  routes: ExecutionRouteRecord[];
  schema: ParamSchema;
  videoModes: VideoModes | null;
  textCapabilities: PublicTextCapabilities | null;
  /** 文本任务提交预检：可用线路各自 inputBudget 的最小值 */
  minInputBudget: number | null;
}

/** 选项当前用户可用线路与能力交集（schema / videoModes / 文本能力），按各模型自身 paramSchema 物化本地自定义字段 */
export function optionCapabilitySummary(
  option: ModelOptionRecord,
  capability: ChannelCapability,
  graph: Pick<RuntimeCatalogGraph, "channels" | "channelModels">,
): OptionCapabilitySummary {
  const routes = userAvailableRoutesOfOption(option, capability, graph);
  const sources = [];
  const capabilitySources: Array<TextModelCapabilities | null | undefined> = [];
  for (const route of routes) {
    const cm = channelModelById(graph, route.channelModelId);
    if (!cm || cm.capability !== capability) continue;
    sources.push(channelCapabilityOf(cm));
    if (capability === "text") capabilitySources.push(cm.textCapabilities);
  }
  const schema = intersectCapabilitySchema(sources);
  const videoModes = capability === "video" ? intersectVideoModes(sources) : null;
  const textCapabilities =
    capability === "text" ? intersectTextCapabilities(capabilitySources) : null;
  const minInputBudget = capability === "text" ? minTextInputBudget(capabilitySources) : null;
  return { routes, schema, videoModes, textCapabilities, minInputBudget };
}

function catalogOptionOf(
  option: ModelOptionRecord,
  capability: ChannelCapability,
  graph: Pick<RuntimeCatalogGraph, "channels" | "channelModels">,
): CatalogOption | null {
  const summary = optionCapabilitySummary(option, capability, graph);
  if (summary.routes.length === 0) return null;
  return {
    id: option.id,
    name: option.name,
    description: option.description,
    tags: option.tags.slice(),
    schema: summary.schema,
    videoModes: summary.videoModes,
    textCapabilities: summary.textCapabilities,
  };
}

/** 当前用户可见模型目录（规则 13：仅启用模型 / 启用且至少有 1 条用户可用线路的选项） */
export async function listPublicCatalogModels(): Promise<PublicModelCatalogEntry[]> {
  const graph = await loadRuntimeCatalogGraph();
  return buildCatalogEntries(graph);
}

export function buildCatalogEntries(graph: RuntimeCatalogGraph): PublicModelCatalogEntry[] {
  const entries: PublicModelCatalogEntry[] = [];
  for (const model of graph.models) {
    if (!model.enabled) continue;
    const options: CatalogOption[] = [];
    for (const option of model.options) {
      if (!option.enabled) continue;
      const entry = catalogOptionOf(option, model.capability, graph);
      if (entry) options.push(entry);
    }
    if (options.length === 0) continue;
    entries.push({
      code: model.code,
      name: model.name,
      capability: model.capability,
      description: model.description,
      options,
    });
  }
  return entries;
}

/** 提交模态到对外能力的映射（llm ↔ text） */
export function submissionCapabilityOf(type: "image" | "video" | "llm"): ChannelCapability {
  return type === "llm" ? "text" : type;
}

export interface SubmitTarget {
  model: PublicModelRecord;
  option: ModelOptionRecord;
  capability: ChannelCapability;
  graph: RuntimeCatalogGraph;
  /** 用户可用线路与能力交集（与目录接口同源） */
  summary: OptionCapabilitySummary;
}

/**
 * 解析提交目标（规则 13）：model + optionId 必须指向当前可用目录中的选项，
 * 否则返回 null（路由统一映射为 400 generate.model_unavailable）。
 */
export async function resolveSubmitTarget(input: {
  type: "image" | "video" | "llm";
  model: string;
  optionId: string;
}): Promise<SubmitTarget | null> {
  const graph = await loadRuntimeCatalogGraph();
  return resolveSubmitTargetFromGraph(graph, input);
}

export function resolveSubmitTargetFromGraph(
  graph: RuntimeCatalogGraph,
  input: { type: "image" | "video" | "llm"; model: string; optionId: string },
): SubmitTarget | null {
  const capability = submissionCapabilityOf(input.type);
  const model = graph.models.find((item) => item.code === input.model);
  if (!model || !model.enabled || model.capability !== capability) return null;
  const option = model.options.find((item) => item.id === input.optionId);
  if (!option || !option.enabled) return null;
  const summary = optionCapabilitySummary(option, capability, graph);
  if (summary.routes.length === 0) return null;
  return { model, option, capability, graph, summary };
}

/** Agent 模型选择解析（规则 16）：返回目录中的 text 外观模型编码与选项 id */
export interface AgentSelection {
  model: string;
  optionId: string;
}

export async function resolveAgentSelection(input: {
  model?: string;
  optionId?: string;
}): Promise<AgentSelection | null> {
  const entries = (await listPublicCatalogModels()).filter((entry) => entry.capability === "text");
  if (input.model !== undefined || input.optionId !== undefined) {
    if (!input.model || !input.optionId) return null;
    const entry = entries.find((item) => item.code === input.model);
    const option = entry?.options.find((item) => item.id === input.optionId);
    if (!entry || !option) return null;
    return { model: entry.code, optionId: option.id };
  }
  const first = entries[0];
  const option = first?.options[0];
  if (!first || !option) return null;
  return { model: first.code, optionId: option.id };
}
