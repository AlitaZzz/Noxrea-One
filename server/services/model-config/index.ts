/**
 * 模型配置服务。
 * 加载模型参数与能力预设，提供渠道、模型配置与预设的读取入口。
 *
 * model-ui.json 结构（v2）：
 *   {
 *     "_shared": { "<key>": <共享值> },                                    // $shared 引用源（加载后剥离）
 *     "_default": { <capability>: { fields, allowedFields, mapping } },    // 兜底（含基础映射，如参考图改名）
 *     "<host通配>": {                       // 如 "*apimart*" / "*fhl.mom*"，可用 "|" 分隔多模式："*a*|*b*"
 *       "<模型名通配或精确>": {               // 精确优先，其次 * 通配
 *         "<capability>": { fields, mapping }   // 该上游下该模型的参数与字段映射
 *       }
 *     }
 *   }
 *
 * 匹配规则：
 *   - host 键任一模式命中即返回（配置保证互斥，不出现多命中）。
 *   - 模型名精确匹配优先于通配匹配。
 *   - 未命中任何 host 时回退 _default 兜底（fields/allowedFields/基础映射）。
 */

import { z } from "zod";
import {
  PROVIDER_PROTOCOLS,
  findModelUiHost,
  hostFromBaseUrl,
  matchModelUiPatternKey,
  normalizeCapability,
  resolveModelUiRaw,
  type ProviderPreset,
  type ParamField,
  type Capability,
  type ModelParamConfig as SharedModelParamConfig,
} from "@leosa/shared/model-config";
import { loadJson } from "@server/services/json-loader";
import { logger } from "@server/core/logger";

// 预设

const providerPresetSchema = z.object({
  name: z.string().min(1),
  baseUrl: z.string().min(1),
  protocol: z.enum(PROVIDER_PROTOCOLS).optional(),
});

const providerPresetsSchema = z.array(providerPresetSchema);

/**
 * 加载预设配置（供前端 API 使用），支持热更新。
 * 校验经 loadJson 的 validate 参数纳入加载成功语义：首载非法（文件缺失 / JSON 坏 /
 * 结构坏）fail-fast 启动报错；热更新非法由 json-loader 统一记 warn 并服务旧缓存。
 */
export function loadPresets(): ProviderPreset[] {
  return loadJson("provider-presets.json", (data) => providerPresetsSchema.parse(data));
}

// 模型参数
/** 值换算规则（声明式，写 JSON） */
export interface TransformSpec {
  type: "lookup" | "map" | "ratio" | "stringify" | "wrap";
  /** lookup 专用：参与组合的字段列表，如 ["ratio", "resolution"] */
  composite?: string[];
  /** lookup / map 专用：查表 */
  table?: Record<string, string | string[]>;
  /** wrap 专用：包装键名，默认 "url" */
  key?: string;
}

/** 单个语义字段的映射规格 */
export interface FieldMapSpec {
  /** 上游字段名（含嵌套路径，如 extra_body.image） */
  field: string;
  /** 结构枚举：single / array / array[].k / role:xxx / role:first-last / slot:first / slot:last */
  kind: string;
  /** 可选：值换算规则 */
  transform?: TransformSpec;
  /** 可选：按参考模式（refMode）分派映射规格，命中则覆盖 field/kind/transform */
  byRefMode?: Record<string, FieldMapSpec>;
  /** 可选：首尾帧成对输出 slots.firstFrame → pair[0]、slots.lastFrame → pair[1] */
  pair?: [string, string];
}

/** 派生字段：由另一个参数（如 refMode）查表派生上游字段 */
export interface DerivedFieldSpec {
  /** 派生来源参数名（如 refMode） */
  source: string;
  /** 来源值 → 上游值 查表 */
  table: Record<string, string>;
  /** 未命中时默认值 */
  default?: string;
}

/** 某上游下某模型某能力的参数配置（服务端扩展映射规格，前端仅见共享部分） */
export interface ModelParamConfig extends SharedModelParamConfig {
  /**
   * 默认字段映射（语义字段 → 上游字段），后端 build() 用。
   * 不返回给前端。
   */
  mapping?: Record<string, FieldMapSpec>;
  /**
   * 派生字段：由另一参数（如 refMode）查表派生出的上游字段，
   * 后端 build() 在字段循环前优先应用（如 Agnes 的 mode 由 refMode 派生）。
   */
  derivedFields?: Record<string, DerivedFieldSpec>;
}

/** model-ui.json 顶层：host通配 → 模型名 → capability → 配置 */
export type HostMap = Record<string, Record<string, Record<string, unknown>>>;

const SHARED_PREFIX = "$shared:";

/**
 * 展开 "$shared:<key>" 引用：model-ui.json 顶层 `_shared` 节点存放共享值
 * （如各供应商重复声明的 ratio options 列表），字段处写 "$shared:ratios-full" 即可引用。
 * 未知引用原样保留字符串，配置笔误不会静默丢数据；命中值深拷贝，防止共享引用被下游改写。
 * 仅 model-ui.json 使用该机制，json-loader 保持通用。
 */
export function expandShared(data: HostMap): HostMap {
  const shared = (data as Record<string, unknown>)["_shared"] as Record<string, unknown> | undefined;
  if (!shared || typeof shared !== "object") return data;

  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (k === "_shared") continue;
        out[k] = walk(v);
      }
      return out;
    }
    if (typeof node === "string" && node.startsWith(SHARED_PREFIX)) {
      const val = shared[node.slice(SHARED_PREFIX.length)];
      if (val === undefined) return node;
      return structuredClone(val);
    }
    return node;
  };
  return walk(data) as HostMap;
}

/**
 * 展开结果按引用缓存：json-loader 在文件未变时返回同一对象，
 * 热更新（mtime 变化）会换新对象、自动失效；避免每次 loadRaw 都全树遍历。
 */
const expandedCache = new WeakMap<object, HostMap>();

/** host 键特异性：通配符（* ?）越少越特异，精确名（0）最先命中 */
function hostSpecificity(key: string): number {
  return (key.match(/[*?]/g) ?? []).length;
}

/**
 * host 键按特异性重排（稳定排序，同级保持声明顺序）。
 * 匹配是 first-hit-wins，此排序使命中结果与 JSON 键顺序无关：
 * 精确名与窄通配优先于宽通配，配置书写顺序不再影响运行时行为。
 */
function sortHostKeysBySpecificity(data: HostMap): HostMap {
  const out: HostMap = {};
  const hostKeys: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("_")) out[key] = value;
    else hostKeys.push(key);
  }
  hostKeys.sort((a, b) => hostSpecificity(a) - hostSpecificity(b));
  for (const key of hostKeys) out[key] = data[key];
  return out;
}

/**
 * host 键重叠告警：两键的代表样本互命中即视为可能重叠。
 * 代表样本 = 把 * 换成 "a"、? 换成 "1"（保守启发式，漏报可接受；命中顺序已由
 * 特异性排序确定，重叠只意味着命中结果可能不符合配置书写意图，故仅告警不阻断）。
 * 内部键（_default/_shared 等）不参与。
 */
function warnOverlappingHostKeys(data: HostMap): void {
  const keys = Object.keys(data).filter((k) => !k.startsWith("_"));
  const samples = new Map(
    keys.map((k) => [
      k,
      k.split("|").map((p) => p.trim().replaceAll("*", "a").replaceAll("?", "1")),
    ])
  );
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = keys[i]!;
      const b = keys[j]!;
      const overlaps =
        samples.get(a)!.some((s) => matchModelUiPatternKey(b, s)) ||
        samples.get(b)!.some((s) => matchModelUiPatternKey(a, s));
      if (overlaps) {
        logger.warn({ keys: [a, b] }, "model-ui.json host keys overlap; most specific key wins");
      }
    }
  }
}

function loadRaw(): HostMap {
  // 校验经 validate 参数纳入加载成功语义（首载结构非法 fail-fast；
  // 热更非法由 json-loader 记 warn 服务旧缓存）。
  // 只断言引擎必需的形状（顶层对象），不做深度字段校验——
  // 配置结构多态（_default 两层 / host 三层），过严的校验会误伤合法配置阻断启动
  const raw = loadJson<HostMap>("model-ui.json", (data) => {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("model-ui.json 顶层必须是配置对象");
    }
    return data as HostMap;
  });
  const cached = expandedCache.get(raw);
  if (cached) return cached;
  const expanded = sortHostKeysBySpecificity(expandShared(raw));
  warnOverlappingHostKeys(expanded);
  expandedCache.set(raw, expanded);
  return expanded;
}

/**
 * 构建下发前端的已解析配置树：
 * 每个模型级条目的各能力先与 _default 同能力按字段合并（与 getModelParams 完全同源同语义），
 * 前端不再各自实现合并——此前前端只认 fields 完整的条目，模型级只写
 * capabilities/allowedFields 覆盖的条目会被整条跳过，与后端语义分叉。
 * 内部键（_shared/_endpoints/_comment/_todo_vendors）不进入下发结果。
 * 下发时仍由路由层剥离 mapping（含合并结果中的 mapping），不暴露给前端。
 */
export function buildResolvedClientTree(): Record<string, unknown> {
  const data = loadRaw();
  const defaults = data["_default"] ?? {};
  const out: Record<string, unknown> = { _default: defaults };

  for (const [hostKey, models] of Object.entries(data)) {
    if (hostKey.startsWith("_")) continue;
    const resolvedModels: Record<string, unknown> = {};
    for (const [modelKey, caps] of Object.entries(models)) {
      if (modelKey.startsWith("_")) continue;
      const resolvedCaps: Record<string, unknown> = {};
      for (const [capability, capRaw] of Object.entries(caps)) {
        if (capability.startsWith("_")) continue;
        const defaultCfg = defaults[capability] ? parseConfig(defaults[capability]) : null;
        resolvedCaps[capability] = mergeConfig(parseConfig(capRaw), defaultCfg);
      }
      resolvedModels[modelKey] = resolvedCaps;
    }
    out[hostKey] = resolvedModels;
  }
  return out;
}

/**
 * 解析某能力配置为 ModelParamConfig。
 */
function parseConfig(raw: unknown): ModelParamConfig {
  const obj = (raw as Record<string, unknown>) ?? {};
  return {
    fields: (obj.fields as ParamField[]) ?? [],
    capabilities: (obj.capabilities as Record<string, Capability>) ?? undefined,
    allowedFields: (obj.allowedFields as string[]) ?? undefined,
    mapping: (obj.mapping as Record<string, FieldMapSpec>) ?? undefined,
    derivedFields: (obj.derivedFields as Record<string, DerivedFieldSpec>) ?? undefined,
  };
}

/**
 * 按 host + 模型名 + capability 查找参数配置。
 * 匹配优先级：
 *   1. host 通配第一个命中（配置互斥）→ 该 host 下模型名精确 > 通配
 *   2. 未命中 host → _default 对应 capability（兜底配置）
 * 模型级条目缺失的 fields/capabilities/allowedFields/mapping/derivedFields
 * 按字段继承 _default 同名 capability（见 mergeConfig）。
 */
export function getModelParams(host: string, modelName: string, capability: string): ModelParamConfig | null {
  const data = loadRaw();
  const normalized = normalizeCapability(capability);
  // 匹配规则与前端共用 shared 单一实现（host 首个命中定案、模型精确优先、缺能力回落 _default）
  const { specific, fallback } = resolveModelUiRaw(data, host, modelName, normalized);
  const defaultConfig = fallback ? parseConfig(fallback) : null;
  if (specific) {
    return mergeConfig(parseConfig(specific), defaultConfig);
  }
  // 兜底：_default 纯透传
  return defaultConfig;
}

/**
 * 合并配置：模型级配置优先，缺失的 fields/allowedFields/capabilities/mapping/derivedFields
 * 从 _default 同名能力继承（如 _default 的 refImages 字段映射对所有模型生效）。
 */
function mergeConfig(specific: ModelParamConfig, defaultCfg: ModelParamConfig | null): ModelParamConfig {
  if (!defaultCfg) return specific;

  return {
    fields: specific.fields.length > 0 ? specific.fields : defaultCfg.fields,
    capabilities: specific.capabilities ?? defaultCfg.capabilities,
    allowedFields: specific.allowedFields ?? defaultCfg.allowedFields,
    mapping: specific.mapping ?? defaultCfg.mapping,
    derivedFields: specific.derivedFields ?? defaultCfg.derivedFields,
  };
}

/**
 * 从 fields 提取默认值映射（name -> default）。
 * 供生成执行时使用，替代旧的 defaults 字段。
 */
export function modelFieldDefaults(modelParams: ModelParamConfig | null): Record<string, unknown> {
  if (!modelParams) return {};
  const out: Record<string, unknown> = {};
  for (const f of modelParams.fields) {
    if (f.default !== undefined) out[f.name] = f.default;
  }
  return out;
}

/**
 * 取某模型某能力允许接收的业务字段白名单。
 * 白名单是能力级声明，不依赖 host；但字段白名单通常写在模型级或 _default，
 * 这里按「host 下模型级 → _default」解析。
 */
export function getAllowedFields(host: string, modelName: string, capability: string): string[] {
  const config = getModelParams(host, modelName, capability);
  return config?.allowedFields ?? [];
}

// hostFromBaseUrl 由 shared 提供（与前端匹配器共用同一实现），此处转发保持既有调用方导入路径
export { hostFromBaseUrl };

/**
 * 解析某 baseUrl 在 model-ui.json 中命中的供应商条目 key。
 * 命中 vendor 通配条目返回其 key（如 "*apimart*"）；未命中返回 "_default"。
 * 用途：让供应商识别结果在日志中可见，避免静默回退导致的问题难以排查。
 */
export function resolveMatchedHost(baseUrl: string): string {
  const host = hostFromBaseUrl(baseUrl);
  const hit = findModelUiHost(loadRaw(), host);
  return hit ? hit.hostKey : "_default";
}

/**
 * 取某语义字段的映射规格（本上游本模型 mapping → undefined）。
 * 命中不到返回 undefined，由 build() 按白名单原样透传。
 */
export function resolveFieldMapSpec(
  host: string,
  modelName: string,
  capability: string,
  key: string
): FieldMapSpec | undefined {
  const config = getModelParams(host, modelName, capability);
  if (!config) return undefined;
  return config.mapping?.[key];
}

/**
 * 取某上游某模型某能力的派生字段表（如 Agnes 的 mode 由 refMode 派生）。
 * 未命中返回 undefined。
 */
export function resolveDerivedFields(
  host: string,
  modelName: string,
  capability: string
): Record<string, DerivedFieldSpec> | undefined {
  const config = getModelParams(host, modelName, capability);
  if (!config) return undefined;
  return config.derivedFields;
}

/**
 * 取某上游（host）的 endpoint 路由。
 * 存放于 host 条目顶层的 `_endpoints` 键，如 { "image.edits": "/images/generations", "video.poll": "..." }。
 * 未命中返回 undefined。
 */
export function resolveProviderEndpoints(
  host: string,
  modelName: string,
  capability: string
): Record<string, string> | undefined {
  void modelName;
  void capability;
  const data = loadRaw();
  const hostHit = findModelUiHost(data, host);
  if (!hostHit) return undefined;
  const endpoints = hostHit.models["_endpoints"];
  if (endpoints && typeof endpoints === "object") {
    return endpoints as Record<string, string>;
  }
  return undefined;
}
