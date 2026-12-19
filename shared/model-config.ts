/**
 * 模型配置前后端共享契约：供应商协议、字段长度上限、模型能力词表与参数配置基础类型。
 * 只包含值契约与纯函数，不依赖任何运行环境。
 */

/** 网关注册的供应商协议集合（server/services/gateway/registry.ts） */
export const PROVIDER_PROTOCOLS = ["openai", "ark"] as const;
export type ProviderProtocol = (typeof PROVIDER_PROTOCOLS)[number];

export const DEFAULT_PROVIDER_PROTOCOL: ProviderProtocol = "openai";

export function isProviderProtocol(value: unknown): value is ProviderProtocol {
  return typeof value === "string" && (PROVIDER_PROTOCOLS as readonly string[]).includes(value);
}

export const PROVIDER_NAME_MAX_LENGTH = 100;
export const PROVIDER_BASE_URL_MAX_LENGTH = 500;
export const PROVIDER_API_KEY_MAX_LENGTH = 500;
export const MODEL_NAME_MAX_LENGTH = 200;
/** 批量设置模型单次提交的数量上限（防止一次性重建过多模型行） */
export const MODEL_BATCH_MAX_COUNT = 500;

/** 模型能力（web / DB 词汇；音频生成未开放，不提供该能力开关） */
export const MODEL_CAPABILITIES = ["text", "image", "video"] as const;
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

/**
 * 能力名归一化：前端/DB 层使用 "text"，服务端生成能力与 model-ui.json 使用 "llm"。
 * 模型参数查询入口统一调用，禁止在单个分支里再做局部转换。
 */
export function normalizeCapability(capability: string): string {
  return capability === "text" ? "llm" : capability;
}

export interface ProviderPreset {
  name: string;
  baseUrl: string;
  protocol?: ProviderProtocol;
}

export type ParamFieldType = "segmented" | "select" | "slider" | "switch" | "number";

export interface ParamField {
  name: string;
  type: ParamFieldType;
  /** 标签 i18n key；省略时前端渲染器按 param.<name> 推导 */
  label?: string;
  order: number;
  options?: (string | number)[];
  default?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  /** 渲染辅助：选项 i18n 前缀（如 param.options.quality） */
  optionI18nPrefix?: string;
  /** 渲染辅助：值后缀 i18n key（如 param.unit.n） */
  unit?: string;
  /** 渲染辅助：是否按比例格子渲染（ratio 专用） */
  ratio?: boolean;
  /** switch 专用：true/false 及简称 i18n key */
  trueLabel?: string;
  falseLabel?: string;
  trueShort?: string;
  falseShort?: string;
}

/** 能力声明：模型支持的参考方式约束（当前仅 refMode 被消费） */
export interface Capability {
  /** refMode 专用：可选参考方式（text/image/first-last/full），未声明则该模型不支持参考 */
  options?: string[];
}

/** 下发给前端的模型参数配置 */
export interface ModelParamConfig {
  fields: ParamField[];
  /**
   * 能力声明：当前仅 refMode.options 被前端消费，用于渲染参考方式下拉；
   * 未声明 refMode 的模型，前端不显示参考方式（视为不支持参考）。
   * 参考素材（refImages/refVideos/refAudios）是否支持由 allowedFields + mapping 决定。
   */
  capabilities?: Record<string, Capability>;
  /**
   * 该能力允许接收的业务字段白名单（含无 UI 控件的字段，如 refImages / messages / stream）。
   * 后端入参校验与 build() 兜底过滤的权威来源。
   */
  allowedFields?: string[];
}

// ── API Key 掩码（供应商列表/详情展示用，不参与提交回写） ──

/** 掩码 apiKey：保留前 4 后 4 位，中间用等长 * 填充，保持原始长度；短于等于 8 位整体掩码 */
export function maskApiKey(key: string): string {
  if (!key || key.length <= 8) return "********";
  return `${key.slice(0, 4)}${"*".repeat(key.length - 8)}${key.slice(-4)}`;
}

// ── model-ui.json 匹配器（服务端 getModelParams 与前端 findModelParams 共用） ──
//
// model-ui.json 结构（v2）：
//   _default: { <capability>: 配置 }
//   <host 通配>: { <模型名精确/通配>: { <capability>: 配置 } }
// 匹配语义（两端必须完全一致，否则生成面板显示的参数与后端实际行为分叉）：
//   - 任何以 "_" 开头的键都是内部元数据（_default / _endpoints / _comment 等），不参与 host/模型匹配；
//   - host 键支持 "|" 分隔多模式，第一个命中的 host 定案（不再尝试其他 host）；
//   - host 下模型名精确优先，其次通配（键同样支持 "|"）；
//   - 模型命中即定案：该模型缺少目标能力时回落 _default，不再匹配其他模型；
//   - host 或模型未命中时回落 _default。

/** 从 baseUrl 解析 host；非法 URL 原样返回（调用方按字符串匹配兜底） */
export function hostFromBaseUrl(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return baseUrl;
  }
}

const patternRegexCache = new Map<string, RegExp>();

function patternToRegex(key: string): RegExp {
  const cached = patternRegexCache.get(key);
  if (cached) return cached;
  const source = key
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .map(
      (part) =>
        "^" +
        part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") +
        "$",
    )
    .join("|");
  // 全空段（如键误写为 "|"）时无可匹配模式，用永不命中的正则
  const regex = new RegExp(source || "(?!)");
  patternRegexCache.set(key, regex);
  return regex;
}

/** 单个键是否命中：键可写多个模式用 "|" 分隔，任一模式（精确或通配）命中即算命中 */
export function matchModelUiPatternKey(key: string, name: string): boolean {
  return patternToRegex(key).test(name);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 在 host 层级匹配：跳过 "_" 内部键，返回第一个命中的 host 及其下模型映射表 */
export function findModelUiHost(
  tree: Record<string, unknown>,
  host: string,
): { hostKey: string; models: Record<string, unknown> } | null {
  for (const [hostKey, models] of Object.entries(tree)) {
    if (hostKey.startsWith("_")) continue;
    if (!matchModelUiPatternKey(hostKey, host)) continue;
    if (!isPlainRecord(models)) continue;
    return { hostKey, models };
  }
  return null;
}

/** 在模型层级匹配：跳过 "_" 内部键；精确名优先，其次通配 */
export function findModelUiModel(
  models: Record<string, unknown>,
  modelName: string,
): { modelKey: string; caps: Record<string, unknown> } | null {
  // "_" 开头的键是内部元数据，精确匹配路径同样不得命中
  const exact = !modelName.startsWith("_") && Object.prototype.hasOwnProperty.call(models, modelName)
    ? models[modelName]
    : undefined;
  if (isPlainRecord(exact)) return { modelKey: modelName, caps: exact };

  for (const [modelKey, caps] of Object.entries(models)) {
    if (modelKey.startsWith("_") || modelKey === modelName) continue;
    if (!matchModelUiPatternKey(modelKey, modelName)) continue;
    if (!isPlainRecord(caps)) continue;
    return { modelKey, caps };
  }
  return null;
}

export interface ModelUiRawResolution<T> {
  /** 命中的模型级能力原始配置；未命中模型条目为 null */
  specific: T | null;
  /** _default 下同能力的原始配置 */
  fallback: T | null;
}

/**
 * 按 host + 模型名 + 能力名解析 model-ui 配置原始条目（未做字段合并）。
 * host 传 null 表示没有可匹配的 host（如供应商未找到），直接走 _default 兜底。
 * 调用方负责把 specific 与 fallback 按各自结构合并（服务端含 mapping 等内部字段，
 * 前端拿到的下发树已预合并）。
 */
export function resolveModelUiRaw<T = Record<string, unknown>>(
  tree: Record<string, unknown>,
  host: string | null,
  modelName: string,
  capability: string,
): ModelUiRawResolution<T> {
  const defaults = tree["_default"];
  const fallbackRaw = isPlainRecord(defaults) ? defaults[capability] : undefined;
  const fallback = isPlainRecord(fallbackRaw) ? (fallbackRaw as T) : null;

  if (host !== null) {
    const hostHit = findModelUiHost(tree, host);
    if (hostHit) {
      const modelHit = findModelUiModel(hostHit.models, modelName);
      if (modelHit) {
        const specificRaw = modelHit.caps[capability];
        if (isPlainRecord(specificRaw)) {
          return { specific: specificRaw as T, fallback };
        }
      }
    }
  }
  return { specific: null, fallback };
}
