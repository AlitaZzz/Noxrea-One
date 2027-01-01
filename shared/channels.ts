/**
 * 管理后台「渠道与模型」前后端共享契约（specs/platform/admin-channels-models.md 规则 3、4、8）。
 * 只包含常量、类型、规范化、校验、能力交集、映射覆盖与请求预览等纯函数，不依赖任何运行环境。
 */
import { isRecord } from "./object";

// ── 能力与界面元数据 ──

/** 能力值域（界面展示顺序：图片 / 视频 / 文本） */
export const MODEL_CAPABILITIES = ["image", "video", "text"] as const;
export type ChannelCapability = (typeof MODEL_CAPABILITIES)[number];
export type ModelCapability = ChannelCapability;

/** 掩码 apiKey：保留前 4 后 4 位，中间用等长 * 填充，保持原始长度；短于等于 8 位整体掩码 */
export function maskApiKey(key: string): string {
  if (!key || key.length <= 8) return "********";
  return `${key.slice(0, 4)}${"*".repeat(key.length - 8)}${key.slice(-4)}`;
}

export function isChannelCapability(value: unknown): value is ChannelCapability {
  return typeof value === "string" && (MODEL_CAPABILITIES as readonly string[]).includes(value);
}

export const MODEL_CAPABILITY_META: Record<ChannelCapability, { label: string }> = {
  image: { label: "图片" },
  video: { label: "视频" },
  text: { label: "文本" },
};

// ── 实体记录（接口响应形态） ──

export interface ChannelHeader {
  name: string;
  value: string;
}

export interface ChannelCatalogEntry {
  key: string;
  capability: ChannelCapability;
}

export interface ChannelRecord {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMask: string;
  hasApiKey: boolean;
  enabled: boolean;
  proxyUrl: string;
  headers: ChannelHeader[];
  catalog: ChannelCatalogEntry[];
  catalogSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionRouteRecord {
  id: string;
  channelModelId: string;
  priority: number;
  weight: number;
  enabled: boolean;
}

export interface ModelOptionRecord {
  id: string;
  name: string;
  description: string;
  tags: string[];
  sortOrder: number;
  enabled: boolean;
  routes: ExecutionRouteRecord[];
}

export const TEXT_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "max"] as const;
export type TextThinkingLevel = (typeof TEXT_THINKING_LEVELS)[number];
export type TextThinkingRequest = "auto" | "deep" | TextThinkingLevel;
export type TextThinkingAdapter = "none" | "openai-effort" | "thinking-type" | "enable-flag" | "model-suffix";
export type TextAudioInputKind = "input_audio" | "audio_url";

export interface TextThinkingConfig {
  preset?: string;
  adapter: TextThinkingAdapter;
  levels: TextThinkingLevel[];
  default: string;
  options?: Record<string, unknown>;
}

export interface TextModelCapabilities {
  version: 1;
  input: {
    images: { maxImages: number; maxImageBytes: number };
    videos: { maxVideos: number; maxVideoBytes: number };
    audios: { maxAudios: number; maxAudioBytes: number };
  };
  limits: { contextWindowTokens: number; maxOutputTokens: number };
  thinking: TextThinkingConfig;
  request: { audioInput: TextAudioInputKind };
}

export interface PublicTextCapabilities {
  input: TextModelCapabilities["input"];
  limits: TextModelCapabilities["limits"];
  thinking: { levels: TextThinkingLevel[]; default: string };
}

export interface TextMediaCounts {
  images: number;
  videos: number;
  audios: number;
}

export const TEXT_CAPABILITIES_LIMITS = {
  maxImages: 16,
  maxImageBytes: 30 * 1024 * 1024,
  maxVideos: 4,
  maxVideoBytes: 200 * 1024 * 1024,
  maxAudios: 4,
  maxAudioBytes: 30 * 1024 * 1024,
  minContextWindowTokens: 4096,
  maxContextWindowTokens: 10_000_000,
  defaultContextWindowTokens: 128_000,
  minMaxOutputTokens: 256,
  maxMaxOutputTokens: 1_000_000,
  defaultMaxOutputTokens: 16_384,
  minInputBudget: 1024,
} as const;

export const TEXT_MEDIA_TOKEN_RESERVES = {
  images: 1024,
  videos: 4096,
  audios: 2048,
} as const;

export const TEXT_ALWAYS_RESERVED_KEYS = ["max_tokens", "max_completion_tokens"] as const;

export const TEXT_THINKING_PRESETS: ReadonlyArray<{
  id: string;
  adapter: Exclude<TextThinkingAdapter, "none">;
  levels: TextThinkingLevel[];
  default: string;
  options?: Record<string, unknown>;
}> = [
  {
    id: "openai-gpt5",
    adapter: "openai-effort",
    levels: [...TEXT_THINKING_LEVELS],
    default: "",
    options: { field: "reasoning_effort", off: "none", values: { max: "xhigh" } },
  },
  {
    id: "openai-o",
    adapter: "openai-effort",
    levels: ["low", "medium", "high"],
    default: "medium",
    options: { field: "reasoning_effort", off: "omit" },
  },
  {
    id: "deepseek",
    adapter: "thinking-type",
    levels: ["off", "low", "high", "max"],
    default: "",
    options: { onValue: "enabled", effortField: "reasoning_effort" },
  },
  {
    id: "qwen-hybrid",
    adapter: "enable-flag",
    levels: ["off", "medium"],
    default: "",
    options: {},
  },
  {
    id: "qwen-budget",
    adapter: "enable-flag",
    levels: ["off", "low", "medium", "high"],
    default: "",
    options: { budgetField: "thinking_budget" },
  },
  {
    id: "thinking-type-toggle",
    adapter: "thinking-type",
    levels: ["off", "medium"],
    default: "",
    options: { onValue: "enabled" },
  },
  {
    id: "openrouter",
    adapter: "openai-effort",
    levels: [...TEXT_THINKING_LEVELS],
    default: "",
    options: { field: "reasoning.effort", off: "none" },
  },
  {
    id: "model-suffix",
    adapter: "model-suffix",
    levels: ["off", "medium"],
    default: "off",
    options: { suffixes: { medium: "-thinking" } },
  },
];

const TEXT_THINKING_PRESET_IDS = new Set(TEXT_THINKING_PRESETS.map((preset) => preset.id));

export function isTextThinkingLevel(value: unknown): value is TextThinkingLevel {
  return typeof value === "string" && (TEXT_THINKING_LEVELS as readonly string[]).includes(value);
}

export function isTextThinkingRequest(value: unknown): value is TextThinkingRequest {
  return value === "auto" || value === "deep" || isTextThinkingLevel(value);
}

export function isTextAudioInputKind(value: unknown): value is TextAudioInputKind {
  return value === "input_audio" || value === "audio_url";
}

export function textBudgetOverhead(contextWindowTokens: number): number {
  return Math.min(
    Math.max(4096, Math.floor(contextWindowTokens / 25)),
    Math.floor(contextWindowTokens / 4),
  );
}

export function textInputBudget(limits: { contextWindowTokens: number; maxOutputTokens: number }): number {
  return limits.contextWindowTokens - limits.maxOutputTokens - textBudgetOverhead(limits.contextWindowTokens);
}

export function defaultTextCapabilities(): TextModelCapabilities {
  return {
    version: 1,
    input: {
      images: { maxImages: 0, maxImageBytes: 0 },
      videos: { maxVideos: 0, maxVideoBytes: 0 },
      audios: { maxAudios: 0, maxAudioBytes: 0 },
    },
    limits: {
      contextWindowTokens: TEXT_CAPABILITIES_LIMITS.defaultContextWindowTokens,
      maxOutputTokens: TEXT_CAPABILITIES_LIMITS.defaultMaxOutputTokens,
    },
    thinking: { adapter: "none", levels: [], default: "" },
    request: { audioInput: "input_audio" },
  };
}

export function defaultPublicTextCapabilities(): PublicTextCapabilities {
  const caps = defaultTextCapabilities();
  return {
    input: caps.input,
    limits: caps.limits,
    thinking: { levels: [], default: "" },
  };
}

type TextCapsParse<T> = { ok: true; value: T } | { ok: false; path: string };

function parseTextInputPair(
  raw: unknown,
  countKey: string,
  bytesKey: string,
  maxCount: number,
  maxBytes: number,
  path: string,
): TextCapsParse<{ count: number; bytes: number }> {
  if (!isRecord(raw)) return { ok: false, path };
  const keys = Object.keys(raw);
  if (keys.length !== 2 || !keys.includes(countKey) || !keys.includes(bytesKey)) return { ok: false, path };
  const count = raw[countKey];
  const bytes = raw[bytesKey];
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > maxCount) {
    return { ok: false, path: `${path}.${countKey}` };
  }
  if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0 || bytes > maxBytes) {
    return { ok: false, path: `${path}.${bytesKey}` };
  }
  if (count === 0 ? bytes !== 0 : bytes < 1) return { ok: false, path: `${path}.${bytesKey}` };
  return { ok: true, value: { count, bytes } };
}

function parseTextThinking(raw: unknown, maxOutputTokens: number): TextCapsParse<TextThinkingConfig> {
  if (!isRecord(raw)) return { ok: false, path: "thinking" };
  const allowed = new Set(["preset", "adapter", "levels", "default", "options"]);
  if (Object.keys(raw).some((key) => !allowed.has(key))) return { ok: false, path: "thinking" };
  const adapter = raw.adapter;
  if (
    adapter !== "none" &&
    adapter !== "openai-effort" &&
    adapter !== "thinking-type" &&
    adapter !== "enable-flag" &&
    adapter !== "model-suffix"
  ) {
    return { ok: false, path: "thinking.adapter" };
  }
  if (raw.preset !== undefined) {
    if (typeof raw.preset !== "string") return { ok: false, path: "thinking.preset" };
    if (raw.preset === "") {
      if (adapter !== "none") return { ok: false, path: "thinking.preset" };
    } else if (!TEXT_THINKING_PRESET_IDS.has(raw.preset)) {
      return { ok: false, path: "thinking.preset" };
    }
  }
  if (adapter === "none") {
    if (raw.preset !== undefined && raw.preset !== "") return { ok: false, path: "thinking.preset" };
    if (!Array.isArray(raw.levels) || raw.levels.length !== 0) return { ok: false, path: "thinking.levels" };
    if (raw.default !== "") return { ok: false, path: "thinking.default" };
    if (raw.options !== undefined) return { ok: false, path: "thinking.options" };
    return { ok: true, value: { adapter: "none", levels: [], default: "" } };
  }
  if (!Array.isArray(raw.levels)) return { ok: false, path: "thinking.levels" };
  const levels: TextThinkingLevel[] = [];
  for (const item of raw.levels) {
    if (!isTextThinkingLevel(item)) return { ok: false, path: "thinking.levels" };
    if (levels.includes(item)) return { ok: false, path: "thinking.levels" };
    levels.push(item);
  }
  if (levels.length === 0 || !levels.some((level) => level !== "off")) {
    return { ok: false, path: "thinking.levels" };
  }
  levels.sort((a, b) => TEXT_THINKING_LEVELS.indexOf(a) - TEXT_THINKING_LEVELS.indexOf(b));
  if (typeof raw.default !== "string") return { ok: false, path: "thinking.default" };
  if (raw.default !== "" && !levels.includes(raw.default as TextThinkingLevel)) {
    return { ok: false, path: "thinking.default" };
  }
  const enabledLevels = levels.filter((level) => level !== "off");
  const enabledSet = new Set<TextThinkingLevel>(enabledLevels);
  const optionsRaw = raw.options;
  let options: Record<string, unknown> | undefined;

  if (adapter === "openai-effort") {
    if (!isRecord(optionsRaw)) return { ok: false, path: "thinking.options" };
    const keys = Object.keys(optionsRaw);
    if (keys.some((key) => key !== "field" && key !== "off" && key !== "values")) {
      return { ok: false, path: "thinking.options" };
    }
    const field = optionsRaw.field;
    if (field !== "reasoning_effort" && field !== "reasoning.effort") {
      return { ok: false, path: "thinking.options.field" };
    }
    const off = optionsRaw.off;
    if (off !== "omit" && off !== "none") return { ok: false, path: "thinking.options.off" };
    const values: Record<string, string> = {};
    if (optionsRaw.values !== undefined) {
      if (!isRecord(optionsRaw.values)) return { ok: false, path: "thinking.options.values" };
      for (const [key, value] of Object.entries(optionsRaw.values)) {
        if (!enabledSet.has(key as TextThinkingLevel)) return { ok: false, path: "thinking.options.values" };
        if (typeof value !== "string" || value.length === 0) return { ok: false, path: "thinking.options.values" };
        values[key] = value;
      }
    }
    options = {
      field,
      off,
      ...(Object.keys(values).length > 0 ? { values } : {}),
    };
  } else if (adapter === "thinking-type") {
    if (optionsRaw !== undefined && !isRecord(optionsRaw)) return { ok: false, path: "thinking.options" };
    const obj = isRecord(optionsRaw) ? optionsRaw : {};
    if (Object.keys(obj).some((key) => key !== "onValue" && key !== "effortField" && key !== "effortValues")) {
      return { ok: false, path: "thinking.options" };
    }
    if (obj.onValue !== undefined && obj.onValue !== "enabled" && obj.onValue !== "auto" && obj.onValue !== "adaptive") {
      return { ok: false, path: "thinking.options.onValue" };
    }
    if (obj.effortField !== undefined && obj.effortField !== "" && obj.effortField !== "reasoning_effort" && obj.effortField !== "reasoning.effort") {
      return { ok: false, path: "thinking.options.effortField" };
    }
    const effortField = typeof obj.effortField === "string" ? obj.effortField : "";
    const effortValues: Record<string, string> = {};
    if (obj.effortValues !== undefined) {
      if (!isRecord(obj.effortValues)) return { ok: false, path: "thinking.options.effortValues" };
      for (const [key, value] of Object.entries(obj.effortValues)) {
        if (!enabledSet.has(key as TextThinkingLevel)) return { ok: false, path: "thinking.options.effortValues" };
        if (typeof value !== "string" || value.length === 0) return { ok: false, path: "thinking.options.effortValues" };
        effortValues[key] = value;
      }
      if (!effortField && Object.keys(effortValues).length > 0) {
        return { ok: false, path: "thinking.options.effortValues" };
      }
    }
    const built: Record<string, unknown> = {};
    if (obj.onValue !== undefined) built.onValue = obj.onValue;
    if (effortField) built.effortField = effortField;
    if (Object.keys(effortValues).length > 0) built.effortValues = effortValues;
    options = Object.keys(built).length > 0 ? built : undefined;
  } else if (adapter === "enable-flag") {
    if (optionsRaw !== undefined && !isRecord(optionsRaw)) return { ok: false, path: "thinking.options" };
    const obj = isRecord(optionsRaw) ? optionsRaw : {};
    if (Object.keys(obj).some((key) => key !== "budgetField" && key !== "budgets")) {
      return { ok: false, path: "thinking.options" };
    }
    if (obj.budgetField !== undefined && obj.budgetField !== "" && obj.budgetField !== "thinking_budget" && obj.budgetField !== "reasoning.max_tokens") {
      return { ok: false, path: "thinking.options.budgetField" };
    }
    const budgetField = typeof obj.budgetField === "string" ? obj.budgetField : "";
    const budgets: Record<string, number> = {};
    if (obj.budgets !== undefined) {
      if (!isRecord(obj.budgets)) return { ok: false, path: "thinking.options.budgets" };
      for (const [key, value] of Object.entries(obj.budgets)) {
        if (!enabledSet.has(key as TextThinkingLevel)) return { ok: false, path: "thinking.options.budgets" };
        if (typeof value !== "number" || !Number.isInteger(value) || value < 1024 || value > maxOutputTokens - 1) {
          return { ok: false, path: "thinking.options.budgets" };
        }
        budgets[key] = value;
      }
      if (!budgetField && Object.keys(budgets).length > 0) return { ok: false, path: "thinking.options.budgets" };
    }
    if (budgetField && maxOutputTokens < 1025) return { ok: false, path: "thinking.options.budgetField" };
    const built: Record<string, unknown> = {};
    if (budgetField) built.budgetField = budgetField;
    if (Object.keys(budgets).length > 0) built.budgets = budgets;
    options = Object.keys(built).length > 0 ? built : undefined;
  } else {
    if (!isRecord(optionsRaw)) return { ok: false, path: "thinking.options" };
    if (Object.keys(optionsRaw).some((key) => key !== "suffixes")) {
      return { ok: false, path: "thinking.options" };
    }
    if (!isRecord(optionsRaw.suffixes)) return { ok: false, path: "thinking.options.suffixes" };
    const suffixes: Record<string, string> = {};
    for (const [key, value] of Object.entries(optionsRaw.suffixes)) {
      if (!enabledSet.has(key as TextThinkingLevel)) return { ok: false, path: "thinking.options.suffixes" };
      if (typeof value !== "string" || value.length === 0 || /[\s/?#]/.test(value)) {
        return { ok: false, path: "thinking.options.suffixes" };
      }
      suffixes[key] = value;
    }
    if (Object.keys(suffixes).length !== enabledLevels.length) {
      return { ok: false, path: "thinking.options.suffixes" };
    }
    options = { suffixes };
  }

  return {
    ok: true,
    value: {
      ...(typeof raw.preset === "string" && raw.preset ? { preset: raw.preset } : {}),
      adapter,
      levels,
      default: raw.default,
      ...(options ? { options } : {}),
    },
  };
}

/** 严格解析文本模型能力；失败返回出错路径（供后台定位）。 */
export function parseTextCapabilities(
  raw: unknown,
  opts?: { protocol?: string },
): TextCapsParse<TextModelCapabilities> {
  if (!isRecord(raw)) return { ok: false, path: "textCapabilities" };
  const allowed = new Set(["version", "input", "limits", "thinking", "request"]);
  if (Object.keys(raw).some((key) => !allowed.has(key))) return { ok: false, path: "textCapabilities" };
  if (raw.version !== 1) return { ok: false, path: "version" };
  if (!isRecord(raw.input)) return { ok: false, path: "input" };
  if (Object.keys(raw.input).some((key) => key !== "images" && key !== "videos" && key !== "audios")) {
    return { ok: false, path: "input" };
  }
  const images = parseTextInputPair(
    raw.input.images,
    "maxImages",
    "maxImageBytes",
    TEXT_CAPABILITIES_LIMITS.maxImages,
    TEXT_CAPABILITIES_LIMITS.maxImageBytes,
    "input.images",
  );
  if (!images.ok) return images;
  const videos = parseTextInputPair(
    raw.input.videos,
    "maxVideos",
    "maxVideoBytes",
    TEXT_CAPABILITIES_LIMITS.maxVideos,
    TEXT_CAPABILITIES_LIMITS.maxVideoBytes,
    "input.videos",
  );
  if (!videos.ok) return videos;
  const audios = parseTextInputPair(
    raw.input.audios,
    "maxAudios",
    "maxAudioBytes",
    TEXT_CAPABILITIES_LIMITS.maxAudios,
    TEXT_CAPABILITIES_LIMITS.maxAudioBytes,
    "input.audios",
  );
  if (!audios.ok) return audios;

  if (!isRecord(raw.limits)) return { ok: false, path: "limits" };
  if (Object.keys(raw.limits).some((key) => key !== "contextWindowTokens" && key !== "maxOutputTokens")) {
    return { ok: false, path: "limits" };
  }
  const contextWindowTokens = raw.limits.contextWindowTokens;
  const maxOutputTokens = raw.limits.maxOutputTokens;
  if (
    typeof contextWindowTokens !== "number" ||
    !Number.isInteger(contextWindowTokens) ||
    contextWindowTokens < TEXT_CAPABILITIES_LIMITS.minContextWindowTokens ||
    contextWindowTokens > TEXT_CAPABILITIES_LIMITS.maxContextWindowTokens
  ) {
    return { ok: false, path: "limits.contextWindowTokens" };
  }
  if (
    typeof maxOutputTokens !== "number" ||
    !Number.isInteger(maxOutputTokens) ||
    maxOutputTokens < TEXT_CAPABILITIES_LIMITS.minMaxOutputTokens ||
    maxOutputTokens > TEXT_CAPABILITIES_LIMITS.maxMaxOutputTokens ||
    maxOutputTokens >= contextWindowTokens
  ) {
    return { ok: false, path: "limits.maxOutputTokens" };
  }
  if (textInputBudget({ contextWindowTokens, maxOutputTokens }) < TEXT_CAPABILITIES_LIMITS.minInputBudget) {
    return { ok: false, path: "limits.maxOutputTokens" };
  }

  const thinking = parseTextThinking(raw.thinking, maxOutputTokens);
  if (!thinking.ok) return thinking;
  if (opts?.protocol && opts.protocol !== "openai-chat" && thinking.value.adapter !== "none") {
    return { ok: false, path: "thinking.adapter" };
  }

  let audioInput: TextAudioInputKind = "input_audio";
  if (raw.request !== undefined) {
    if (!isRecord(raw.request)) return { ok: false, path: "request" };
    if (Object.keys(raw.request).some((key) => key !== "audioInput")) return { ok: false, path: "request" };
    if (!isTextAudioInputKind(raw.request.audioInput)) return { ok: false, path: "request.audioInput" };
    audioInput = raw.request.audioInput;
  }

  return {
    ok: true,
    value: {
      version: 1,
      input: {
        images: { maxImages: images.value.count, maxImageBytes: images.value.bytes },
        videos: { maxVideos: videos.value.count, maxVideoBytes: videos.value.bytes },
        audios: { maxAudios: audios.value.count, maxAudioBytes: audios.value.bytes },
      },
      limits: { contextWindowTokens, maxOutputTokens },
      thinking: thinking.value,
      request: { audioInput },
    },
  };
}

export function normalizeTextCapabilities(
  raw: unknown,
  opts?: { protocol?: string },
): TextModelCapabilities | null {
  const parsed = parseTextCapabilities(raw, opts);
  return parsed.ok ? parsed.value : null;
}

/** 存储读取兜底：缺失或损坏按保守默认值处理（fail-closed）。 */
export function parseStoredTextCapabilities(raw: unknown): TextModelCapabilities {
  return normalizeTextCapabilities(raw) ?? defaultTextCapabilities();
}

/** 选项级公开投影：逐模态取最小，limits 取最小，thinking 取档位交集。 */
export function intersectTextCapabilities(
  sources: readonly (TextModelCapabilities | null | undefined)[],
): PublicTextCapabilities {
  if (sources.length === 0) return defaultPublicTextCapabilities();
  const normalized = sources.map((source) => normalizeTextCapabilities(source) ?? defaultTextCapabilities());
  const minPair = (pickCount: (caps: TextModelCapabilities) => number, pickBytes: (caps: TextModelCapabilities) => number) => {
    const count = Math.min(...normalized.map(pickCount));
    if (count <= 0) return { count: 0, bytes: 0 };
    return { count, bytes: Math.min(...normalized.map(pickBytes)) };
  };
  const images = minPair((caps) => caps.input.images.maxImages, (caps) => caps.input.images.maxImageBytes);
  const videos = minPair((caps) => caps.input.videos.maxVideos, (caps) => caps.input.videos.maxVideoBytes);
  const audios = minPair((caps) => caps.input.audios.maxAudios, (caps) => caps.input.audios.maxAudioBytes);
  const contextWindowTokens = Math.min(...normalized.map((caps) => caps.limits.contextWindowTokens));
  const maxOutputTokens = Math.min(...normalized.map((caps) => caps.limits.maxOutputTokens));

  let levels: TextThinkingLevel[] = [...TEXT_THINKING_LEVELS];
  for (const caps of normalized) {
    const sourceLevels = caps.thinking.adapter === "none" ? [] : caps.thinking.levels;
    levels = levels.filter((level) => sourceLevels.includes(level));
  }
  levels.sort((a, b) => TEXT_THINKING_LEVELS.indexOf(a) - TEXT_THINKING_LEVELS.indexOf(b));
  if (!levels.some((level) => level !== "off")) {
    levels = [];
  }
  let defaultLevel = "";
  if (levels.length > 0) {
    const first = normalized[0]!.thinking.default;
    const allSame = normalized.every((caps) => caps.thinking.default === first);
    if (allSame && (first === "" || levels.includes(first as TextThinkingLevel))) defaultLevel = first;
  }
  return {
    input: {
      images: { maxImages: images.count, maxImageBytes: images.bytes },
      videos: { maxVideos: videos.count, maxVideoBytes: videos.bytes },
      audios: { maxAudios: audios.count, maxAudioBytes: audios.bytes },
    },
    limits: { contextWindowTokens, maxOutputTokens },
    thinking: { levels, default: defaultLevel },
  };
}

/** 多线路提交预检使用：各线路 inputBudget 的最小值（不能用交集 limits 直接套公式）。 */
export function minTextInputBudget(sources: readonly (TextModelCapabilities | null | undefined)[]): number {
  if (sources.length === 0) return textInputBudget(defaultTextCapabilities().limits);
  const budgets = sources.map((source) => {
    const caps = normalizeTextCapabilities(source) ?? defaultTextCapabilities();
    return textInputBudget(caps.limits);
  });
  return Math.min(...budgets);
}

export function publicTextCapabilitiesOf(caps: TextModelCapabilities): PublicTextCapabilities {
  return {
    input: cloneData(caps.input),
    limits: cloneData(caps.limits),
    thinking: {
      levels: caps.thinking.adapter === "none" ? [] : [...caps.thinking.levels],
      default: caps.thinking.adapter === "none" ? "" : caps.thinking.default,
    },
  };
}

/** 线路 / 选项是否满足所需三类素材数量：数量为 0 的模态不限制。 */
export function textCapabilitiesSatisfyInput(
  caps: PublicTextCapabilities | TextModelCapabilities | null | undefined,
  counts: Partial<TextMediaCounts>,
): boolean {
  const images = counts.images ?? 0;
  const videos = counts.videos ?? 0;
  const audios = counts.audios ?? 0;
  if (images <= 0 && videos <= 0 && audios <= 0) return true;
  if (!isRecord(caps) || !isRecord(caps.input)) return false;
  const input = caps.input;
  if (images > 0) {
    const max = isRecord(input.images) ? input.images.maxImages : 0;
    if (typeof max !== "number" || !Number.isFinite(max) || max < images) return false;
  }
  if (videos > 0) {
    const max = isRecord(input.videos) ? input.videos.maxVideos : 0;
    if (typeof max !== "number" || !Number.isFinite(max) || max < videos) return false;
  }
  if (audios > 0) {
    const max = isRecord(input.audios) ? input.audios.maxAudios : 0;
    if (typeof max !== "number" || !Number.isFinite(max) || max < audios) return false;
  }
  return true;
}

function fieldRoot(path: string): string {
  return path.split(".")[0] ?? path;
}

/** 当前思考适配器实际会写入的顶层字段根（用于保留键冲突与构建器跳过）。 */
export function textThinkingReservedRoots(thinking: TextThinkingConfig): string[] {
  if (thinking.adapter === "none") return [];
  const options = thinking.options ?? {};
  if (thinking.adapter === "openai-effort") {
    return [fieldRoot(String(options.field ?? "reasoning_effort"))];
  }
  if (thinking.adapter === "thinking-type") {
    const roots = ["thinking"];
    const effortField = typeof options.effortField === "string" ? options.effortField : "";
    if (effortField) roots.push(fieldRoot(effortField));
    return roots;
  }
  if (thinking.adapter === "enable-flag") {
    const roots = ["enable_thinking"];
    const budgetField = typeof options.budgetField === "string" ? options.budgetField : "";
    if (budgetField) roots.push(fieldRoot(budgetField));
    return roots;
  }
  return ["model"];
}

export function textReservedKeys(thinking: TextThinkingConfig): string[] {
  return [...TEXT_ALWAYS_RESERVED_KEYS, ...textThinkingReservedRoots(thinking)];
}

export function resolveTextThinkingLevel(
  thinking: TextThinkingConfig,
  request: unknown,
): TextThinkingLevel | "" {
  if (thinking.adapter === "none") return "";
  const levels = thinking.levels;
  const requested: TextThinkingRequest = isTextThinkingRequest(request) ? request : "auto";
  if (requested === "auto") return (thinking.default as TextThinkingLevel) || "";
  if (requested === "deep") {
    const nonMax = levels.filter((level) => level !== "off" && level !== "max");
    return nonMax[nonMax.length - 1] ?? levels.filter((level) => level !== "off").pop() ?? "";
  }
  if (levels.includes(requested)) return requested;
  if (requested === "off") {
    if (levels.includes("off")) return "off";
    return levels.find((level) => level !== "off") ?? "";
  }
  const targetRank = TEXT_THINKING_LEVELS.indexOf(requested);
  let best: TextThinkingLevel | "" = "";
  let bestDistance = Infinity;
  for (const level of levels) {
    if (level === "off") continue;
    const distance = Math.abs(TEXT_THINKING_LEVELS.indexOf(level) - targetRank);
    if (distance < bestDistance) {
      best = level;
      bestDistance = distance;
    }
  }
  return best;
}

const TEXT_THINKING_BUDGET_RATIOS: Record<Exclude<TextThinkingLevel, "off">, number> = {
  minimal: 0.1,
  low: 0.2,
  medium: 0.4,
  high: 0.6,
  max: 0.8,
};

function applyTextThinking(
  body: Record<string, unknown>,
  thinking: TextThinkingConfig,
  request: unknown,
  outputLimit: number,
): void {
  if (thinking.adapter === "none") return;
  const level = resolveTextThinkingLevel(thinking, request);
  if (level === "") return;
  const options = thinking.options ?? {};
  if (level === "off") {
    if (thinking.adapter === "openai-effort") {
      if (options.off === "none") {
        setNestedValue(body, String(options.field ?? "reasoning_effort"), "none");
      }
    } else if (thinking.adapter === "thinking-type") {
      setNestedValue(body, "thinking.type", "disabled");
    } else if (thinking.adapter === "enable-flag") {
      Object.defineProperty(body, "enable_thinking", {
        value: false,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return;
  }
  if (thinking.adapter === "openai-effort") {
    const values = isRecord(options.values) ? options.values : {};
    const mapped = values[level];
    const value = typeof mapped === "string" && mapped.length > 0 ? mapped : level;
    setNestedValue(body, String(options.field ?? "reasoning_effort"), value);
    return;
  }
  if (thinking.adapter === "thinking-type") {
    const onValue = typeof options.onValue === "string" && options.onValue ? options.onValue : "enabled";
    setNestedValue(body, "thinking.type", onValue);
    const effortField = typeof options.effortField === "string" ? options.effortField : "";
    if (effortField) {
      const effortValues = isRecord(options.effortValues) ? options.effortValues : {};
      const mapped = effortValues[level];
      const value = typeof mapped === "string" && mapped.length > 0 ? mapped : level;
      setNestedValue(body, effortField, value);
    }
    return;
  }
  if (thinking.adapter === "enable-flag") {
    Object.defineProperty(body, "enable_thinking", {
      value: true,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    const budgetField = typeof options.budgetField === "string" ? options.budgetField : "";
    if (budgetField) {
      const budgets = isRecord(options.budgets) ? options.budgets : {};
      const explicit = budgets[level];
      const rawBudget = typeof explicit === "number" && Number.isFinite(explicit)
        ? explicit
        : Math.floor(outputLimit * TEXT_THINKING_BUDGET_RATIOS[level]);
      const budget = Math.min(Math.max(rawBudget, 1024), outputLimit - 1);
      setNestedValue(body, budgetField, budget);
    }
    return;
  }
  // model-suffix
  const suffixes = isRecord(options.suffixes) ? options.suffixes : {};
  const suffix = suffixes[level];
  const model = typeof body.model === "string" ? body.model : "";
  if (typeof suffix === "string" && suffix && !model.endsWith(suffix)) {
    body.model = `${model}${suffix}`;
  }
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (const char of text) {
    if (char.codePointAt(0)! < 0x80) ascii += 1;
    else nonAscii += 1;
  }
  return Math.ceil(ascii / 4 + nonAscii * 1.5);
}

export interface ResolvedTextAudio {
  data: string;
  format: "wav" | "mp3";
}

export type ResolvedTextAudioRef = string | ResolvedTextAudio;

export interface ResolvedTextMedia {
  images?: string[];
  videos?: string[];
  audios?: ResolvedTextAudioRef[];
}

export interface TextAgentMessageInput {
  role: string;
  content: string;
  toolCalls?: Array<{ id: string; name: string; args?: Record<string, unknown> }>;
  toolCallId?: string;
  media?: ResolvedTextMedia;
}

export interface TextRequestBodyInput {
  textCapabilities?: TextModelCapabilities | null;
  executionConfig: ExecutionConfig;
  protocol: string;
  upstreamModelKey: string;
  paramSchema?: ParamSchema | null;
  values?: Record<string, unknown>;
  constants?: Record<string, unknown>;
  prompt?: string;
  refs?: ResolvedTextMedia;
  messages?: TextAgentMessageInput[];
  thinkingLevel?: string;
  outputLimit?: number;
  stream?: boolean;
  tools?: unknown;
  toolChoice?: unknown;
  parallelToolCalls?: boolean;
}

function textAudioSegment(audio: ResolvedTextAudioRef, kind: TextAudioInputKind): Record<string, unknown> {
  if (kind === "input_audio") {
    if (typeof audio === "object" && audio) {
      return { type: "input_audio", input_audio: { data: audio.data, format: audio.format } };
    }
    throw new Error("input_audio 需要已解析的 base64 数据与 wav/mp3 格式");
  }
  if (typeof audio === "string") {
    return { type: "audio_url", audio_url: { url: audio } };
  }
  return { type: "audio_url", audio_url: { url: `data:audio/${audio.format};base64,${audio.data}` } };
}

function buildTextContentParts(
  text: string,
  media: ResolvedTextMedia | undefined,
  caps: TextModelCapabilities,
): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [{ type: "text", text }];
  for (const image of media?.images ?? []) {
    if (typeof image === "string" && image) parts.push({ type: "image_url", image_url: { url: image } });
  }
  for (const video of media?.videos ?? []) {
    if (typeof video === "string" && video) parts.push({ type: "video_url", video_url: { url: video } });
  }
  for (const audio of media?.audios ?? []) {
    parts.push(textAudioSegment(audio, caps.request.audioInput));
  }
  return parts;
}

function hasTextMedia(media: ResolvedTextMedia | undefined): boolean {
  return Boolean(
    (media?.images && media.images.length > 0) ||
    (media?.videos && media.videos.length > 0) ||
    (media?.audios && media.audios.length > 0),
  );
}

function buildOpenAiTextMessage(message: TextAgentMessageInput, caps: TextModelCapabilities): Record<string, unknown> {
  if (message.role === "tool") {
    return {
      role: "tool",
      tool_call_id: message.toolCallId ?? "",
      content: message.content,
    };
  }
  if (message.role === "assistant" && message.toolCalls && message.toolCalls.length > 0) {
    return {
      role: "assistant",
      content: message.content || null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
      })),
    };
  }
  if (hasTextMedia(message.media)) {
    return {
      role: message.role,
      content: buildTextContentParts(message.content, message.media, caps),
    };
  }
  return { role: message.role, content: message.content };
}

/** 统一文本请求构建器（文本任务 / Agent / 管理端预览共用）。 */
export function buildTextRequestBody(input: TextRequestBodyInput): Record<string, unknown> {
  const caps = normalizeTextCapabilities(input.textCapabilities, { protocol: input.protocol }) ?? defaultTextCapabilities();
  const reserved = new Set(textReservedKeys(caps.thinking));
  const body: Record<string, unknown> = {};
  const schema = materializeParamSchema("text", input.paramSchema ?? defaultChannelSchema("text", input.upstreamModelKey));
  const fields = schema.fields ?? [];
  const values = input.values ?? {};
  for (const field of fields) {
    if (!field.labels) continue;
    const value = values[field.key];
    if (value === undefined) continue;
    if (UNSAFE_PATH_SEGMENTS.has(field.key) || reserved.has(field.key)) continue;
    Object.defineProperty(body, field.key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  const constants = input.constants ?? input.executionConfig.constants ?? {};
  if (isRecord(constants)) {
    for (const [key, value] of Object.entries(cloneData(constants) as Record<string, unknown>)) {
      if (UNSAFE_PATH_SEGMENTS.has(key) || reserved.has(key)) continue;
      Object.defineProperty(body, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  body.model = input.upstreamModelKey || "upstream-model";
  body.messages = input.messages
    ? input.messages.map((message) => buildOpenAiTextMessage(message, caps))
    : [
        hasTextMedia(input.refs)
          ? {
              role: "user",
              content: buildTextContentParts(input.prompt ?? "", input.refs, caps),
            }
          : { role: "user", content: input.prompt ?? "" },
      ];
  if (input.stream !== undefined) body.stream = input.stream;
  if (input.tools !== undefined) body.tools = input.tools;
  if (input.toolChoice !== undefined) body.tool_choice = input.toolChoice;
  if (input.parallelToolCalls !== undefined) body.parallel_tool_calls = input.parallelToolCalls;
  const outputLimit = Math.max(
    1,
    Math.min(input.outputLimit ?? caps.limits.maxOutputTokens, caps.limits.maxOutputTokens),
  );
  body.max_tokens = outputLimit;
  applyTextThinking(body, caps.thinking, input.thinkingLevel, outputLimit);
  return body;
}

function estimateTextContentTokens(content: unknown): number {
  if (typeof content === "string") return estimateTextTokens(content);
  if (!Array.isArray(content)) return content === undefined || content === null ? 0 : estimateTextTokens(JSON.stringify(content));
  let total = 0;
  for (const part of content) {
    if (!isRecord(part)) continue;
    if (part.type === "text" && typeof part.text === "string") total += estimateTextTokens(part.text);
    else if (part.type === "image_url") total += TEXT_MEDIA_TOKEN_RESERVES.images;
    else if (part.type === "video_url") total += TEXT_MEDIA_TOKEN_RESERVES.videos;
    else if (part.type === "audio_url" || part.type === "input_audio") total += TEXT_MEDIA_TOKEN_RESERVES.audios;
    else total += estimateTextTokens(JSON.stringify(part));
  }
  return total;
}

function estimateTextOpenAiMessageTokens(message: unknown): number {
  if (!isRecord(message)) return 0;
  let total = 16;
  const structured: Record<string, unknown> = {};
  for (const key of ["role", "name", "tool_call_id", "tool_calls"] as const) {
    if (message[key] !== undefined) structured[key] = message[key];
  }
  if (Object.keys(structured).length > 0) total += estimateTextTokens(JSON.stringify(structured));
  total += estimateTextContentTokens(message.content);
  return total;
}

export function estimateTextRequestBodyTokens(
  body: Record<string, unknown>,
  caps: TextModelCapabilities,
): number {
  let total = 0;
  if (Array.isArray(body.messages)) {
    for (const message of body.messages) total += estimateTextOpenAiMessageTokens(message);
  }
  if (body.tools !== undefined) total += estimateTextTokens(JSON.stringify(body.tools));
  const skip = new Set<string>([
    "model",
    "messages",
    "stream",
    "tools",
    "tool_choice",
    "parallel_tool_calls",
    ...textReservedKeys(caps.thinking),
  ]);
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (skip.has(key)) continue;
    extra[key] = value;
  }
  if (Object.keys(extra).length > 0) total += estimateTextTokens(JSON.stringify(extra));
  return total;
}

export function estimateTextInputTokens(input: {
  prompt: string;
  mediaCounts?: Partial<TextMediaCounts>;
  extra?: Record<string, unknown>;
}): number {
  // 与运行时单条 user 消息的估算口径一致：16 固定开销 + role 结构化字段 + 文本内容
  let total = estimateTextOpenAiMessageTokens({ role: "user", content: input.prompt });
  total += (input.mediaCounts?.images ?? 0) * TEXT_MEDIA_TOKEN_RESERVES.images;
  total += (input.mediaCounts?.videos ?? 0) * TEXT_MEDIA_TOKEN_RESERVES.videos;
  total += (input.mediaCounts?.audios ?? 0) * TEXT_MEDIA_TOKEN_RESERVES.audios;
  if (input.extra && Object.keys(input.extra).length > 0) {
    total += estimateTextTokens(JSON.stringify(input.extra));
  }
  return total;
}

export interface ChannelModelRecord {
  id: string;
  channelId: string;
  upstreamModelKey: string;
  capability: ChannelCapability;
  protocol: string;
  enabled: boolean;
  paramSchema: ParamSchema;
  videoModes: VideoModes | null;
  textCapabilities: TextModelCapabilities | null;
  executionConfig: ExecutionConfig;
  createdAt: string;
  updatedAt: string;
}

export interface PublicModelRecord {
  id: string;
  code: string;
  name: string;
  capability: ChannelCapability;
  enabled: boolean;
  sortOrder: number;
  description: string;
  options: ModelOptionRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface ChannelsSnapshot {
  /** 当前生效的系统参考素材发送方式（与执行快照同一来源） */
  systemRefDelivery: RefDeliveryKind;
  channels: ChannelRecord[];
  channelModels: ChannelModelRecord[];
  publicModels: PublicModelRecord[];
}

export type ChannelsGraph = Pick<ChannelsSnapshot, "channels" | "channelModels">;

// ── 字段与 schema ──

export type ParamFieldType =
  | "select"
  | "segmented"
  | "slider"
  | "switch"
  | "number"
  | "text"
  | "textarea"
  | "refImages"
  | "refVideos"
  | "refAudios";

export type ParamFieldValue = string | number | boolean;

/** 双语标签（zh / en） */
export interface BilingualLabel {
  zh: string;
  en: string;
}

export interface ParamField {
  key: string;
  label: string;
  type: ParamFieldType;
  options?: (string | number)[];
  default?: ParamFieldValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  maxLength?: number;
  /** 自定义字段的双语名称（内置字段不设置） */
  labels?: BilingualLabel;
  /** 自定义字段选项的双语名称，键为 String(option) */
  optionLabels?: Record<string, BilingualLabel>;
  /** 由视频模式统一管理，仅用于上游映射，不出现在前台参数字段勾选与预设中 */
  managedByModes?: boolean;
}

export interface ParamSchema {
  version: 1;
  fields: ParamField[];
  /** 模型本地的自定义参数完整定义，按数组顺序作为默认展示顺序 */
  customFields?: CustomParamField[];
  /** 前台字段统一展示顺序（内置规范字段与本地自定义字段混排）；缺失时按默认顺序 */
  fieldOrder?: string[];
}

// ── 自定义参数（模型本地完整定义） ──

export const CUSTOM_PARAM_TYPES = ["select", "segmented", "switch", "number", "slider", "text", "textarea"] as const;
export type CustomParamFieldType = (typeof CUSTOM_PARAM_TYPES)[number];

export interface CustomParamOption {
  value: string | number;
  labelZh?: string;
  labelEn?: string;
}

export interface CustomParamField {
  key: string;
  labelZh: string;
  labelEn: string;
  type: CustomParamFieldType;
  options?: CustomParamOption[];
  default: ParamFieldValue;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export function isCustomParamFieldType(value: unknown): value is CustomParamFieldType {
  return typeof value === "string" && (CUSTOM_PARAM_TYPES as readonly string[]).includes(value);
}

// ── 视频模式 ──

export type VideoSourceKey = "refImages" | "refVideos" | "refAudios";

export type VideoInputRoleKey =
  | "first_frame"
  | "last_frame"
  | "reference_image"
  | "reference_video"
  | "reference_audio"
  | "input_video";

export interface VideoInputRole {
  label: string;
  source: VideoSourceKey;
  required: boolean;
}

export const VIDEO_INPUT_ROLES: Record<VideoInputRoleKey, VideoInputRole> = {
  first_frame: { label: "首帧图", source: "refImages", required: true },
  last_frame: { label: "尾帧图", source: "refImages", required: true },
  reference_image: { label: "参考图", source: "refImages", required: false },
  reference_video: { label: "参考视频", source: "refVideos", required: false },
  reference_audio: { label: "参考音频", source: "refAudios", required: false },
  input_video: { label: "待处理视频", source: "refVideos", required: true },
};

export type VideoModeStatus = "live" | "planned";

export type VideoModeImageLimit =
  | { kind: "none" }
  | { kind: "fixed"; value: number }
  | { kind: "configurable"; default: number; min: number; max: number };

export interface VideoModeDefinition {
  key: string;
  label: string;
  description: string;
  status: VideoModeStatus;
  roles: readonly VideoInputRoleKey[];
  imageLimit: VideoModeImageLimit;
}

/** status: live = 前台已有入口；planned = 前台功能规划中，后台可预先声明并配置上游映射。 */
export const VIDEO_MODES: readonly VideoModeDefinition[] = [
  { key: "text_to_video", label: "文生视频", description: "仅用提示词生成视频", status: "live", roles: [], imageLimit: { kind: "none" } },
  { key: "image_to_video", label: "图生视频", description: "以一张图片作为首帧生成视频", status: "live", roles: ["first_frame"], imageLimit: { kind: "fixed", value: 1 } },
  { key: "first_last_frame", label: "首尾帧", description: "在首帧与尾帧之间过渡生成", status: "live", roles: ["first_frame", "last_frame"], imageLimit: { kind: "fixed", value: 2 } },
  { key: "omni_reference", label: "全能参考", description: "参考图片、视频与音频生成", status: "live", roles: ["reference_image", "reference_video", "reference_audio"], imageLimit: { kind: "configurable", default: 10, min: 1, max: 30 } },
  { key: "video_extend", label: "视频扩展", description: "在已有视频基础上续写", status: "planned", roles: ["input_video"], imageLimit: { kind: "none" } },
  { key: "video_edit", label: "视频编辑", description: "对已有视频进行局部修改", status: "planned", roles: ["input_video", "reference_image"], imageLimit: { kind: "configurable", default: 4, min: 1, max: 10 } },
  { key: "video_to_video", label: "视频转视频", description: "以已有视频为源视频重新生成", status: "planned", roles: ["input_video", "reference_image"], imageLimit: { kind: "configurable", default: 4, min: 1, max: 10 } },
];

export interface VideoModeLimit {
  maxImages: number;
}

export interface VideoModes {
  supported: string[];
  default: string;
  limits: Record<string, VideoModeLimit>;
}

export function videoModeByKey(key: string): VideoModeDefinition | null {
  return VIDEO_MODES.find((m) => m.key === key) ?? null;
}

export function videoModeLabel(key: string): string {
  const mode = videoModeByKey(key);
  return mode ? mode.label : String(key || "未知模式");
}

export interface ResolvedVideoRole extends VideoInputRole {
  key: VideoInputRoleKey;
}

export function videoModeRoles(modeKey: string): ResolvedVideoRole[] {
  const mode = videoModeByKey(modeKey);
  if (!mode) return [];
  return mode.roles
    .map((roleKey) => ({ key: roleKey, ...VIDEO_INPUT_ROLES[roleKey] }))
    .filter((r) => Boolean(r.label));
}

export function videoModeSources(modeKey: string): VideoSourceKey[] {
  return uniqueValues(videoModeRoles(modeKey).map((r) => r.source));
}

export function videoModeUsesSource(modeKey: string, sourceKey: string): boolean {
  return videoModeRoles(modeKey).some((r) => r.source === sourceKey);
}

export function videoSourceLabel(sourceKey: string): string {
  if (sourceKey === "refImages") return "参考图";
  if (sourceKey === "refVideos") return "参考视频";
  if (sourceKey === "refAudios") return "参考音频";
  return sourceKey;
}

export function defaultVideoModes(): VideoModes {
  return { supported: ["text_to_video", "image_to_video"], default: "image_to_video", limits: {} };
}

/** 按内置顺序过滤未知、去重；supported 为空回落默认；default 不在列表取首项；limits 仅保留可配置模式范围内的整数 */
export function normalizeVideoModes(config: unknown): VideoModes {
  const base = defaultVideoModes();
  if (!config || typeof config !== "object") return base;
  const raw = config as { supported?: unknown; default?: unknown; limits?: unknown };
  const order = VIDEO_MODES.map((m) => m.key);
  const supported = uniqueValues(
    (Array.isArray(raw.supported) ? raw.supported : []).filter(
      (k): k is string => typeof k === "string" && order.includes(k),
    ),
  ).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (!supported.length) return base;
  const list = supported;
  const def = typeof raw.default === "string" && list.includes(raw.default) ? raw.default : list[0]!;
  const limits: Record<string, VideoModeLimit> = {};
  const rawLimits = raw.limits && typeof raw.limits === "object" && !Array.isArray(raw.limits)
    ? (raw.limits as Record<string, unknown>)
    : {};
  for (const key of list) {
    const mode = videoModeByKey(key);
    if (!mode || mode.imageLimit.kind !== "configurable") continue;
    const entry = rawLimits[key];
    const value = entry && typeof entry === "object" ? (entry as { maxImages?: unknown }).maxImages : undefined;
    const n = Number(value);
    if (Number.isInteger(n) && n >= mode.imageLimit.min && n <= mode.imageLimit.max) {
      limits[key] = { maxImages: n };
    }
  }
  return { supported: list, default: def, limits };
}

export function videoModeMaxImages(videoModes: VideoModes | null | undefined, modeKey: string): number {
  const mode = videoModeByKey(modeKey);
  if (!mode || mode.imageLimit.kind === "none") return 0;
  if (mode.imageLimit.kind === "fixed") return mode.imageLimit.value;
  const configured = videoModes?.limits?.[modeKey]?.maxImages;
  return typeof configured === "number" && Number.isInteger(configured) ? configured : mode.imageLimit.default;
}

export function defaultVideoBranchKind(
  modeKey: string,
  sourceKey: string,
  format: RequestBodyFormat = "json",
): string {
  if (format === "multipart") {
    if (sourceKey === "refImages" && modeKey === "first_last_frame") return "file-pair";
    return "file[]";
  }
  if (sourceKey === "refImages") {
    if (modeKey === "image_to_video") return "slot:first";
    if (modeKey === "first_last_frame") return "pair";
    return "array";
  }
  if (sourceKey === "refVideos") return "array";
  return "array";
}

// ── 前台语义字段、预设与像素尺寸 ──

/** 视频分辨率候选池：每个渠道模型在「前台能力」中勾选自己支持的档位（480p–2k）。 */
const VIDEO_RESOLUTION_OPTIONS = ["480p", "720p", "1080p", "2k"];

/** 图片分辨率候选池：每个渠道模型在「前台能力」中勾选自己支持的档位（1k–4k）。 */
const IMAGE_RESOLUTION_OPTIONS = ["1k", "2k", "4k"];

/** 图片自动尺寸特殊值：仅用于图片 ratio，不参与数字比例 / 像素 / 画布计算，请求构建时原样透传。 */
export const IMAGE_AUTO_RATIO = "auto";

/** 是否为图片自动尺寸值（严格小写字面量）。 */
export function isImageAutoRatio(value: unknown): boolean {
  return value === IMAGE_AUTO_RATIO;
}

export const CANONICAL_FIELDS: Record<ChannelCapability, readonly ParamField[]> = {
  image: [
    { key: "quality", label: "质量", type: "segmented", options: ["auto", "high", "medium", "low"], default: "auto" },
    { key: "resolution", label: "清晰度", type: "select", options: [...IMAGE_RESOLUTION_OPTIONS], default: "1k" },
    { key: "ratio", label: "画幅比例", type: "select", options: [IMAGE_AUTO_RATIO, "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"], default: "9:16" },
    { key: "n", label: "生成数量", type: "segmented", options: [1, 2, 4], default: 1 },
    { key: "refImages", label: "参考图", type: "refImages" },
  ],
  video: [
    { key: "ratio", label: "画幅比例", type: "select", options: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"], default: "16:9" },
    { key: "resolution", label: "清晰度", type: "select", options: [...VIDEO_RESOLUTION_OPTIONS], default: "720p" },
    { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5, unit: "秒" },
    { key: "generateAudio", label: "生成音频", type: "switch", default: false },
    { key: "videoMode", label: "视频模式", type: "select", options: VIDEO_MODES.map((m) => m.key), default: "image_to_video", managedByModes: true },
    { key: "refImages", label: "参考图", type: "refImages", managedByModes: true },
    { key: "refVideos", label: "参考视频", type: "refVideos", managedByModes: true },
    { key: "refAudios", label: "参考音频", type: "refAudios", managedByModes: true },
  ],
  text: [],
};

/** 可供前台参数 schema 勾选的规范字段（不含由视频模式管理的字段） */
export function schemaCanonicalFields(capability: ChannelCapability): ParamField[] {
  return (CANONICAL_FIELDS[capability] ?? []).filter((f) => !f.managedByModes).map((f) => cloneData(f));
}

export function canonicalField(capability: ChannelCapability, key: string): ParamField | null {
  return (CANONICAL_FIELDS[capability] ?? []).find((f) => f.key === key) ?? null;
}

export interface SchemaPresetDefinition {
  label: string;
  capability: ChannelCapability;
  keys: readonly string[];
}

export const SCHEMA_PRESETS: Record<string, SchemaPresetDefinition> = {
  image_standard: { label: "图片 · 标准", capability: "image", keys: ["resolution", "ratio", "n", "refImages"] },
  image_gpt: { label: "图片 · GPT Image", capability: "image", keys: ["quality", "resolution", "ratio", "n", "refImages"] },
  video_standard: { label: "视频 · 标准", capability: "video", keys: ["ratio", "resolution", "seconds", "generateAudio"] },
};

const PIXEL_SIZE_TABLE: Record<string, string> = {
  "1:1|1k": "1024x1024", "1:1|2k": "2048x2048", "1:1|4k": "2880x2880",
  "3:2|1k": "1536x1024", "3:2|2k": "2048x1360", "3:2|4k": "3520x2336",
  "2:3|1k": "1024x1536", "2:3|2k": "1360x2048", "2:3|4k": "2336x3520",
  "4:3|1k": "1024x768", "4:3|2k": "2048x1536", "4:3|4k": "3312x2480",
  "3:4|1k": "768x1024", "3:4|2k": "1536x2048", "3:4|4k": "2480x3312",
  "5:4|1k": "1280x1024", "5:4|2k": "2560x2048", "5:4|4k": "3216x2576",
  "4:5|1k": "1024x1280", "4:5|2k": "2048x2560", "4:5|4k": "2576x3216",
  "16:9|1k": "1536x864", "16:9|2k": "2048x1152", "16:9|4k": "3840x2160",
  "9:16|1k": "864x1536", "9:16|2k": "1152x2048", "9:16|4k": "2160x3840",
  "2:1|1k": "2048x1024", "2:1|2k": "2688x1344", "2:1|4k": "3840x1920",
  "1:2|1k": "1024x2048", "1:2|2k": "1344x2688", "1:2|4k": "1920x3840",
  "3:1|1k": "1536x512", "3:1|2k": "3072x1024", "3:1|4k": "3840x1280",
  "1:3|1k": "512x1536", "1:3|2k": "1024x3072", "1:3|4k": "1280x3840",
  "21:9|1k": "2016x864", "21:9|2k": "2688x1152", "21:9|4k": "3840x1648",
  "9:21|1k": "864x2016", "9:21|2k": "1152x2688", "9:21|4k": "1648x3840",
};

const PIXEL_RATIO_ORDER: string[] = [...new Set(Object.keys(PIXEL_SIZE_TABLE).map((key) => key.split("|")[0]!))];

/** 视频默认前台能力选项：比例与分辨率候选池（管理员按上游模型实际支持取消勾选） */
const DEFAULT_VIDEO_SCHEMA_OPTIONS = {
  ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  resolutions: [...VIDEO_RESOLUTION_OPTIONS],
} as const;

export function uniqueValues<T>(list: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const value of list) {
    const key = `${typeof value}:${String(value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

export function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function sameOption(a: unknown, b: unknown): boolean {
  return String(a) === String(b);
}

function parsePixelSize(value: unknown): { width: number; height: number } | null {
  const m = String(value ?? "").match(/^(\d+)x(\d+)$/i);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

function greatestCommonDivisor(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** 行业惯用画幅名称：数值等价但名称并非数学最简比例，规范化统一保留惯用写法 */
const RATIO_DISPLAY_LABELS: Record<string, string> = {
  "7:3": "21:9",
  "3:7": "9:21",
};

/** 正数数字比例规范化为标准画幅名称（4:2 → 2:1、42:18 → 21:9）；auto 等特殊值返回空串。 */
export function normalizeRatioKey(value: unknown): string {
  const raw = String(value ?? "").trim().replace(/：/g, ":");
  const m = raw.match(/^(\d+):(\d+)$/);
  if (!m) return "";
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return "";
  const divisor = greatestCommonDivisor(width, height);
  const reduced = `${width / divisor}:${height / divisor}`;
  return RATIO_DISPLAY_LABELS[reduced] ?? reduced;
}

/** 是否为 normalizeRatioKey 产出的规范比例写法（拒绝空串、auto、带空白或未约分写法） */
function isCanonicalRatioKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const canonical = normalizeRatioKey(value);
  return canonical !== "" && canonical === value;
}

/** 像素表比例列 key：数字比例统一为最简形式，非数字值（auto 等）保持原样以参与完整性检查 */
function pixelRatioKey(ratio: unknown): string {
  return normalizeRatioKey(ratio) || String(ratio ?? "");
}

export function suggestPixelDimensions(resolution: unknown, ratio: unknown): { width: number; height: number } {
  const canonicalRatio = normalizeRatioKey(ratio);
  const key = `${canonicalRatio || String(ratio)}|${String(resolution ?? "").toLowerCase()}`;
  const known = parsePixelSize(PIXEL_SIZE_TABLE[key]);
  if (known) return known;
  const m = canonicalRatio.match(/^(\d+):(\d+)$/);
  if (!m) return { width: 0, height: 0 };
  const rw = Number(m[1]);
  const rh = Number(m[2]);
  const res = String(resolution ?? "").toLowerCase();
  const tierLongEdge: Record<string, number> = { "1k": 1536, "2k": 2048, "4k": 3840 };
  let longEdge = tierLongEdge[res];
  if (!longEdge) {
    const k = res.match(/^(\d+(?:\.\d+)?)k$/);
    if (k) longEdge = Math.round(Number(k[1]) * 1024);
    else if (/^\d+p$/.test(res)) longEdge = Math.round((Number(res.slice(0, -1)) * 16) / 9);
  }
  if (!longEdge || !Number.isFinite(longEdge)) longEdge = 1024;
  const round16 = (v: number) => Math.max(16, Math.round(v / 16) * 16);
  return rw >= rh
    ? { width: round16(longEdge), height: round16((longEdge * rh) / rw) }
    : { width: round16((longEdge * rw) / rh), height: round16(longEdge) };
}

/** 比例与分辨率由每个渠道模型自己勾选，预设只决定包含哪些字段，不预置固定选项。 */
const SCHEMA_OPTION_SELECTION_KEYS: ReadonlySet<string> = new Set(["ratio", "resolution"]);

export function schemaFieldSeed(capability: ChannelCapability, key: string): ParamField | null {
  const canonical = canonicalField(capability, key);
  if (!canonical) return null;
  const field = cloneData(canonical);
  if (SCHEMA_OPTION_SELECTION_KEYS.has(key) && (capability === "image" || capability === "video") && Array.isArray(field.options)) {
    field.options = [];
    delete field.default;
  }
  return field;
}

export function schemaFromPreset(presetKey: string, overrides: Record<string, Partial<ParamField>> = {}): ParamSchema {
  const preset = SCHEMA_PRESETS[presetKey] ?? SCHEMA_PRESETS.image_standard!;
  const fields: ParamField[] = [];
  for (const key of preset.keys) {
    const field = schemaFieldSeed(preset.capability, key);
    if (!field) continue;
    const override = overrides[key];
    if (override) Object.assign(field, cloneData(override));
    fields.push(field);
  }
  return { version: 1, fields };
}

export function schemaFieldByKey(schema: ParamSchema | null | undefined, key: string): ParamField | null {
  return (schema?.fields ?? []).find((f) => f.key === key) ?? null;
}

export function schemaOptionSuggestions(canonical: ParamField, capability: ChannelCapability): (string | number)[] {
  const base = Array.isArray(canonical.options) ? canonical.options.slice() : [];
  if (canonical.key === "ratio" && capability === "image") {
    const numeric = base.filter((o) => !isImageAutoRatio(o));
    const auto = base.filter((o) => isImageAutoRatio(o));
    return uniqueValues([...auto, ...numeric, ...PIXEL_RATIO_ORDER]);
  }
  return uniqueValues(base);
}

/** 勾选后的选项按候选池顺序排列（自定义值保持添加顺序），前台选项顺序不随点击先后变化 */
export function sortSchemaOptionValues(
  canonical: ParamField,
  selected: readonly (string | number)[],
  capability: ChannelCapability,
): (string | number)[] {
  const order = schemaOptionSuggestions(canonical, capability);
  const rank = (value: string | number) => {
    const index = order.findIndex((o) => sameOption(o, value));
    return index < 0 ? order.length : index;
  };
  return selected
    .map((value, index) => ({ value, index, rank: rank(value) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.value);
}

/** 图片默认前台能力：完整候选池（全部数字比例 × 1k/2k/4k；auto 需管理员按渠道模型显式勾选） */
function defaultImageSchemaOverrides(): Record<string, Partial<ParamField>> {
  const ratio = canonicalField("image", "ratio");
  return {
    ratio: {
      options: ratio ? schemaOptionSuggestions(ratio, "image").filter((o) => !isImageAutoRatio(o)) : [],
      default: "1:1",
    },
    resolution: { options: [...IMAGE_RESOLUTION_OPTIONS], default: "1k" },
  };
}

/** 新加入渠道模型的默认前台能力（之后可在渠道模型抽屉「前台能力 → 编辑参数」调整） */
export function defaultChannelSchema(capability: ChannelCapability, upstreamModelKey = ""): ParamSchema {
  if (capability === "text") return { version: 1, fields: [] };
  if (capability === "video") {
    return schemaFromPreset("video_standard", {
      ratio: { options: [...DEFAULT_VIDEO_SCHEMA_OPTIONS.ratios], default: "16:9" },
      resolution: { options: [...DEFAULT_VIDEO_SCHEMA_OPTIONS.resolutions], default: "720p" },
      seconds: { min: 4, max: 30, step: 1, default: 5 },
    });
  }
  const preset = /gpt-image/.test(String(upstreamModelKey || "").toLowerCase()) ? "image_gpt" : "image_standard";
  return schemaFromPreset(preset, defaultImageSchemaOverrides());
}

// ── 自定义参数（模型本地）校验、归一化与生效 schema 物化 ──

export const CUSTOM_PARAM_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]{0,39}$/;
const CUSTOM_PARAM_LABEL_MAX = 32;
const CUSTOM_PARAM_OPTION_COUNT_MAX = 50;
const CUSTOM_PARAM_OPTION_STRING_MAX = 64;
const CUSTOM_PARAM_OPTION_INT_MAX = 2147483647;
const CUSTOM_PARAM_TEXT_MAX_LENGTH = 8192;
const CUSTOM_PARAM_UNIT_MAX = 16;

const UNSAFE_PATH_SEGMENTS: ReadonlySet<string> = new Set(["__proto__", "prototype", "constructor"]);

const CUSTOM_PARAM_RESERVED_KEYS: ReadonlySet<string> = new Set([
  ...MODEL_CAPABILITIES.flatMap((capability) => (CANONICAL_FIELDS[capability] ?? []).map((field) => field.key)),
  "model",
  "prompt",
  "messages",
  "content",
  ...UNSAFE_PATH_SEGMENTS,
]);

export interface CustomParamFieldInputLike {
  key?: unknown;
  labelZh?: unknown;
  labelEn?: unknown;
  type?: unknown;
  options?: unknown;
  default?: unknown;
  maxLength?: unknown;
  min?: unknown;
  max?: unknown;
  step?: unknown;
  unit?: unknown;
}

type CustomParamFieldTypeConfig = Pick<CustomParamField, "default" | "options" | "maxLength" | "min" | "max" | "step" | "unit">;

interface ParsedCustomParamConfig {
  config?: CustomParamFieldTypeConfig;
  issues: ValidationIssue[];
}

function characterLength(value: string): number {
  return Array.from(value).length;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function customParamFieldDisplayName(input: CustomParamFieldInputLike): string {
  const labelZh = typeof input.labelZh === "string" ? input.labelZh.trim() : "";
  const labelEn = typeof input.labelEn === "string" ? input.labelEn.trim() : "";
  const key = typeof input.key === "string" ? input.key.trim() : "";
  return labelZh || labelEn || key || "?";
}

interface ParsedCustomParamField {
  definition?: CustomParamField;
  issues: ValidationIssue[];
}

/** 单次完成自定义字段的 key/标签校验、类型配置解析与归一化（校验、归一化与读取共用） */
function parseCustomParamFieldDefinition(input: CustomParamFieldInputLike): ParsedCustomParamField {
  const issues: ValidationIssue[] = [];
  const key = typeof input.key === "string" ? input.key.trim() : "";
  if (!key || !CUSTOM_PARAM_KEY_PATTERN.test(key)) issues.push(issue("custom_param.key_invalid"));
  else if (CUSTOM_PARAM_RESERVED_KEYS.has(key)) issues.push(issue("custom_param.key_reserved"));
  const labelZh = typeof input.labelZh === "string" ? input.labelZh.trim() : "";
  const labelEn = typeof input.labelEn === "string" ? input.labelEn.trim() : "";
  if (!labelZh || characterLength(labelZh) > CUSTOM_PARAM_LABEL_MAX) {
    issues.push(issue("custom_param.label_invalid", { field: "labelZh" }));
  }
  if (!labelEn || characterLength(labelEn) > CUSTOM_PARAM_LABEL_MAX) {
    issues.push(issue("custom_param.label_invalid", { field: "labelEn" }));
  }
  if (!isCustomParamFieldType(input.type)) {
    issues.push(issue("param.type_invalid", { field: customParamFieldDisplayName(input) }));
    return { issues };
  }
  const type = input.type;
  const parsed = parseCustomParamTypeConfig(type, input);
  issues.push(...parsed.issues);
  const config = parsed.config;
  if (issues.length || !config) return { issues };
  const base = { key, labelZh, labelEn };
  if (type === "select" || type === "segmented") {
    return { issues, definition: { ...base, type, options: config.options ?? [], default: config.default } };
  }
  if (type === "number" || type === "slider") {
    return {
      issues,
      definition: {
        ...base,
        type,
        default: config.default,
        min: config.min,
        max: config.max,
        step: config.step,
        ...(config.unit !== undefined ? { unit: config.unit } : {}),
      },
    };
  }
  if (type === "text" || type === "textarea") {
    return { issues, definition: { ...base, type, maxLength: config.maxLength, default: config.default } };
  }
  return { issues, definition: { ...base, type, default: config.default } };
}

/** 校验单个模型本地自定义字段；返回全部可定位问题（空数组表示通过）。 */
export function validateCustomParamField(input: CustomParamFieldInputLike): ValidationIssue[] {
  return parseCustomParamFieldDefinition(input).issues;
}

/** 在已通过校验的前提下归一化本地自定义字段（trim 文本、按类型仅保留适用属性、默认值对齐实际选项值）。 */
export function normalizeCustomParamField(input: CustomParamFieldInputLike): CustomParamField {
  const { definition, issues } = parseCustomParamFieldDefinition(input);
  if (!definition) throw new Error(`Invalid custom param field: ${issues[0]!.code}`);
  return definition;
}

/** 读取已存 JSON 中的本地自定义字段：合法则返回归一化结果，旧全局绑定格式或非法条目返回 null（读取时忽略）。 */
export function parseCustomParamField(raw: unknown): CustomParamField | null {
  if (!isRecord(raw)) return null;
  return parseCustomParamFieldDefinition(raw as CustomParamFieldInputLike).definition ?? null;
}

function parseCustomParamTypeConfig(
  type: CustomParamFieldType,
  input: CustomParamFieldInputLike,
): ParsedCustomParamConfig {
  const field = customParamFieldDisplayName(input);
  if (type === "select" || type === "segmented") {
    const rawOptions = input.options;
    if (!Array.isArray(rawOptions) || rawOptions.length === 0) {
      return { issues: [issue("param.options_empty", { field })] };
    }
    if (rawOptions.length > CUSTOM_PARAM_OPTION_COUNT_MAX) {
      return { issues: [issue("param.options_invalid", { field })] };
    }
    const options: CustomParamOption[] = [];
    let valueKind: "string" | "number" | null = null;
    for (let i = 0; i < rawOptions.length; i += 1) {
      const item = rawOptions[i];
      if (!isRecord(item)) return { issues: [issue("param.options_invalid", { field, index: i })] };
      const rawValue = item.value;
      let value: string | number;
      if (typeof rawValue === "string") {
        if (valueKind === "number") return { issues: [issue("param.options_invalid", { field, index: i })] };
        valueKind = "string";
        const trimmed = rawValue.trim();
        if (!trimmed || characterLength(trimmed) > CUSTOM_PARAM_OPTION_STRING_MAX || UNSAFE_PATH_SEGMENTS.has(trimmed)) {
          return { issues: [issue("param.options_invalid", { field, index: i })] };
        }
        value = trimmed;
      } else if (typeof rawValue === "number") {
        if (valueKind === "string") return { issues: [issue("param.options_invalid", { field, index: i })] };
        valueKind = "number";
        if (!Number.isSafeInteger(rawValue) || rawValue < 1 || rawValue > CUSTOM_PARAM_OPTION_INT_MAX) {
          return { issues: [issue("param.options_invalid", { field, index: i })] };
        }
        value = rawValue;
      } else {
        return { issues: [issue("param.options_invalid", { field, index: i })] };
      }
      const rawZh = item.labelZh;
      const rawEn = item.labelEn;
      if (rawZh !== undefined && rawZh !== null && typeof rawZh !== "string") {
        return { issues: [issue("custom_param.option_label_invalid", { position: i + 1, index: i, field: "labelZh" })] };
      }
      if (rawEn !== undefined && rawEn !== null && typeof rawEn !== "string") {
        return { issues: [issue("custom_param.option_label_invalid", { position: i + 1, index: i, field: "labelEn" })] };
      }
      const labelZh = typeof rawZh === "string" ? rawZh.trim() : "";
      const labelEn = typeof rawEn === "string" ? rawEn.trim() : "";
      if (labelZh || labelEn) {
        if (!labelZh || characterLength(labelZh) > CUSTOM_PARAM_LABEL_MAX) {
          return { issues: [issue("custom_param.option_label_invalid", { position: i + 1, index: i, field: "labelZh" })] };
        }
        if (!labelEn || characterLength(labelEn) > CUSTOM_PARAM_LABEL_MAX) {
          return { issues: [issue("custom_param.option_label_invalid", { position: i + 1, index: i, field: "labelEn" })] };
        }
        options.push({ value, labelZh, labelEn });
      } else {
        options.push({ value });
      }
    }
    const seen = new Set<string>();
    for (let i = 0; i < options.length; i += 1) {
      const key = String(options[i]!.value);
      if (seen.has(key)) return { issues: [issue("param.options_duplicate", { field, index: i })] };
      seen.add(key);
    }
    if (input.default === undefined || input.default === null) {
      return { issues: [issue("param.default_invalid", { field })] };
    }
    const wanted = typeof input.default === "string" ? input.default.trim() : input.default;
    const matched = options.find((option) => sameOption(option.value, wanted));
    if (!matched) return { issues: [issue("param.default_invalid", { field })] };
    return { config: { options, default: matched.value }, issues: [] };
  }
  if (type === "switch") {
    if (typeof input.default !== "boolean") return { issues: [issue("param.default_invalid", { field })] };
    return { config: { default: input.default }, issues: [] };
  }
  if (type === "number" || type === "slider") {
    const issues: ValidationIssue[] = [];
    if (
      !isFiniteNumber(input.min) ||
      !isFiniteNumber(input.max) ||
      !isFiniteNumber(input.default) ||
      input.min > input.max ||
      input.default < input.min ||
      input.default > input.max
    ) {
      issues.push(issue("param.range_invalid", { field }));
    }
    if (!isFiniteNumber(input.step) || input.step <= 0) issues.push(issue("param.step_invalid", { field }));
    let unit: string | undefined;
    if (input.unit !== undefined) {
      if (typeof input.unit !== "string") {
        issues.push(issue("param.schema_invalid", { field }));
      } else {
        const trimmed = input.unit.trim();
        if (!trimmed || characterLength(trimmed) > CUSTOM_PARAM_UNIT_MAX) {
          issues.push(issue("param.schema_invalid", { field }));
        } else {
          unit = trimmed;
        }
      }
    }
    if (issues.length) return { issues };
    return {
      config: {
        default: input.default as number,
        min: input.min as number,
        max: input.max as number,
        step: input.step as number,
        ...(unit !== undefined ? { unit } : {}),
      },
      issues,
    };
  }
  if (type === "text" || type === "textarea") {
    if (
      typeof input.maxLength !== "number" ||
      !Number.isInteger(input.maxLength) ||
      input.maxLength < 1 ||
      input.maxLength > CUSTOM_PARAM_TEXT_MAX_LENGTH
    ) {
      return { issues: [issue("custom_param.max_length_invalid", { field: "maxLength" })] };
    }
    if (typeof input.default !== "string" || characterLength(input.default) > input.maxLength) {
      return { issues: [issue("param.default_invalid", { field })] };
    }
    return { config: { maxLength: input.maxLength, default: input.default }, issues: [] };
  }
  return { issues: [issue("param.type_invalid", { field })] };
}

interface MaterializedSchemaParts {
  fallbackOrder: string[];
  byKey: Map<string, ParamField>;
}

/** 本地自定义字段 → 完整 ParamField（标签取双语定义，选项标签按实际选项值建立映射） */
function customParamFieldToParamField(definition: CustomParamField): ParamField {
  const field: ParamField = {
    key: definition.key,
    label: definition.labelZh,
    labels: { zh: definition.labelZh, en: definition.labelEn },
    type: definition.type,
    default: definition.default,
  };
  if (definition.type === "select" || definition.type === "segmented") {
    const options = definition.options ?? [];
    field.options = options.map((option) => option.value);
    const optionLabels: Record<string, BilingualLabel> = {};
    for (const option of options) {
      // 校验保证选项标签成对存在且非空，未配置标签时两者均为 undefined
      if (option.labelZh === undefined || option.labelEn === undefined) continue;
      optionLabels[String(option.value)] = { zh: option.labelZh, en: option.labelEn };
    }
    if (Object.keys(optionLabels).length > 0) field.optionLabels = optionLabels;
  } else if (definition.type === "number" || definition.type === "slider") {
    field.min = definition.min;
    field.max = definition.max;
    field.step = definition.step;
    if (definition.unit !== undefined) field.unit = definition.unit;
  } else if (definition.type === "text" || definition.type === "textarea") {
    field.maxLength = definition.maxLength;
  }
  return field;
}

function materializeSchemaParts(
  capability: ChannelCapability,
  schema: ParamSchema | null | undefined,
): MaterializedSchemaParts {
  const rawBaseFields = schema && Array.isArray(schema.fields)
    ? schema.fields
    : defaultChannelSchema(capability).fields;
  const byKey = new Map<string, ParamField>();
  const fallbackOrder: string[] = [];
  for (const raw of rawBaseFields) {
    if (!raw || typeof raw.key !== "string" || byKey.has(raw.key)) continue;
    byKey.set(raw.key, cloneData(raw));
    fallbackOrder.push(raw.key);
  }
  const rawCustomFields = Array.isArray(schema?.customFields) ? schema!.customFields! : [];
  for (const raw of rawCustomFields) {
    const definition = parseCustomParamField(raw);
    if (!definition || byKey.has(definition.key)) continue;
    byKey.set(definition.key, customParamFieldToParamField(definition));
    fallbackOrder.push(definition.key);
  }
  return { fallbackOrder, byKey };
}

/** 计算生效顺序：显式 fieldOrder 中仍启用的 key 在前（丢弃未知、未启用与重复项），未列出的按默认顺序补到末尾。 */
function applySchemaFieldOrder(fallbackOrder: readonly string[], explicit: unknown): string[] {
  const enabled = new Set(fallbackOrder);
  const out: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(explicit)) {
    for (const key of explicit) {
      if (typeof key !== "string" || !enabled.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
  }
  for (const key of fallbackOrder) {
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/** 当前 schema 的生效字段 key 顺序（与 materializeParamSchema 输出一致，受 fieldOrder 控制）。 */
export function effectiveParamSchemaFieldOrder(
  capability: ChannelCapability,
  schema: ParamSchema | null | undefined,
): string[] {
  const parts = materializeSchemaParts(capability, schema);
  return applySchemaFieldOrder(parts.fallbackOrder, schema?.fieldOrder);
}

/**
 * 生效 schema 物化：按 fieldOrder 输出有序 fields（仅在字段顺序与集合内生效，缺失时内置字段在前、本地自定义字段按 customFields 数组顺序在后）。
 * 结果不包含 customFields 定义、fieldOrder 与全局定义元数据。
 */
export function materializeParamSchema(
  capability: ChannelCapability,
  schema: ParamSchema | null | undefined,
): ParamSchema {
  const parts = materializeSchemaParts(capability, schema);
  const order = applySchemaFieldOrder(parts.fallbackOrder, schema?.fieldOrder);
  return {
    version: 1,
    fields: order.map((key) => parts.byKey.get(key)!).filter(Boolean),
  };
}

/** 按当前界面语言解析字段名称：自定义字段优先数据标签，缺失回落既有 i18n 约定 */
export function localizedFieldLabel(field: Pick<ParamField, "label" | "labels">, locale: string): string {
  const key = String(locale || "").toLowerCase().startsWith("en") ? "en" : "zh";
  return field.labels?.[key] || field.label;
}

/** 按当前界面语言解析选项标签；无自定义双语标签时返回 undefined，由调用方沿用既有回退 */
export function localizedOptionLabel(field: Pick<ParamField, "optionLabels">, option: unknown, locale: string): string | undefined {
  const key = String(locale || "").toLowerCase().startsWith("en") ? "en" : "zh";
  const labels = field.optionLabels;
  if (!labels) return undefined;
  const optionKey = String(option);
  if (!Object.prototype.hasOwnProperty.call(labels, optionKey)) return undefined;
  return labels[optionKey]?.[key] || undefined;
}

// ── 参考素材发送方式 ──

export type RefKind = "image" | "video" | "audio";
export type RefDeliveryChoice = "inherit" | "url" | "base64";
/** 实际发送方式（系统设置 storage.upstream_ref_delivery 的取值域） */
export type RefDeliveryKind = "signed-url" | "base64";
export type RefDelivery = Record<RefKind, RefDeliveryChoice>;
export const REF_KINDS: readonly RefKind[] = ["image", "video", "audio"];
export const REF_KIND_LABELS: Record<RefKind, string> = { image: "参考图片", video: "参考视频", audio: "参考音频" };
export const REF_DELIVERY_SHORT_LABELS: Record<RefDeliveryKind, string> = { "signed-url": "URL", base64: "Base64" };

export function defaultRefDelivery(): RefDelivery {
  return { image: "inherit", video: "inherit", audio: "inherit" };
}

export function normalizeRefDelivery(value: unknown): RefDelivery {
  const out = defaultRefDelivery();
  if (!value || typeof value !== "object") return out;
  const raw = value as Record<string, unknown>;
  for (const kind of REF_KINDS) {
    if (raw[kind] === "url" || raw[kind] === "base64") out[kind] = raw[kind];
  }
  return out;
}

function refDeliveryKind(
  value: RefDeliveryChoice | undefined,
  systemDefault: RefDeliveryKind,
): RefDeliveryKind {
  if (value === "url") return "signed-url";
  if (value === "base64") return "base64";
  return systemDefault;
}

export function refDeliveryKindsFor(capability: ChannelCapability): RefKind[] {
  return capability === "image" ? ["image"] : ["image", "video", "audio"];
}

// ── 内置协议目录（只读） ──

export type ProtocolStatus = "live" | "planned";
export type ProtocolExecution = "auto" | "async" | "sync";
export type ProtocolReferenceLayout = "field" | "content";

export interface ProtocolEndpointDefinition {
  key: string;
  label: string;
  default: string;
  fill: boolean;
  hint?: string;
  /** 该提交端点是否允许以 multipart/form-data 发送（缺省 false） */
  allowMultipart?: boolean;
}

export interface ProtocolDefinition {
  id: string;
  label: string;
  vendor: string;
  capability: ChannelCapability;
  status: ProtocolStatus;
  execution: ProtocolExecution;
  referenceLayout: ProtocolReferenceLayout;
  summary: string;
  endpoints: readonly ProtocolEndpointDefinition[];
}

/**
 * 内置请求协议目录（只读）：一个协议只对应一种能力，协议是端点、执行形态、素材布局与默认映射模板的单一来源。
 * 渠道模型按能力引用一个协议；status=planned 表示规划中（当前后端未接入），只能配置与预览，不执行。
 */
export const PROTOCOL_CATALOG: readonly ProtocolDefinition[] = [
  {
    id: "openai-image",
    label: "OpenAI 图片",
    vendor: "OpenAI 兼容",
    capability: "image",
    status: "live",
    execution: "auto",
    referenceLayout: "field",
    summary: "OpenAI Images 兼容接口：无参考图调用图片生成，有参考图调用图片编辑；上游直接返回产物即同步完成，返回任务 ID 时再按异步轮询地址查询。",
    endpoints: [
      { key: "image.generations", label: "图片生成", default: "/images/generations", fill: true, allowMultipart: true },
      { key: "image.edits", label: "图片编辑（带参考图）", default: "/images/edits", fill: true, allowMultipart: true },
      { key: "image.poll", label: "图片异步轮询（可选）", default: "/tasks/{task_id}", fill: false, hint: "仅当上游返回任务 ID 时调用；留空使用协议默认 /tasks/{task_id}。" },
    ],
  },
  {
    id: "openai-video",
    label: "OpenAI 视频",
    vendor: "OpenAI 兼容",
    capability: "video",
    status: "live",
    execution: "auto",
    referenceLayout: "field",
    summary: "OpenAI Videos 兼容接口：请求体走字段映射；上游直接返回产物即同步完成，返回任务 ID 时再按异步轮询地址查询。",
    endpoints: [
      { key: "video.generations", label: "视频生成", default: "/videos/generations", fill: true, allowMultipart: true },
      { key: "video.poll", label: "视频异步轮询（可选）", default: "/tasks/{task_id}", fill: false, hint: "仅当上游返回任务 ID 时调用；留空使用协议默认 /tasks/{task_id}。" },
    ],
  },
  {
    id: "openai-chat",
    label: "OpenAI 文本",
    vendor: "OpenAI 兼容",
    capability: "text",
    status: "live",
    execution: "sync",
    referenceLayout: "field",
    summary: "OpenAI Chat Completions 兼容接口：支持流式输出与工具调用。",
    endpoints: [
      { key: "text.completions", label: "文本对话", default: "/chat/completions", fill: true },
    ],
  },
  {
    id: "ark-image",
    label: "火山方舟图片",
    vendor: "火山方舟",
    capability: "image",
    status: "planned",
    execution: "sync",
    referenceLayout: "field",
    summary: "火山方舟原生图片接口（POST {baseUrl}/images/generations）：同步返回 data[] 产物；比例换算为像素尺寸写入 size，参考图写入 image 数组；quality 与 n 需按具体模型接口另行适配。",
    endpoints: [
      { key: "image.generations", label: "图片生成", default: "/images/generations", fill: true },
    ],
  },
  {
    id: "ark-video",
    label: "火山方舟视频",
    vendor: "火山方舟",
    capability: "video",
    status: "planned",
    execution: "async",
    referenceLayout: "content",
    summary: "火山方舟 Contents Generations Tasks 异步任务（POST {baseUrl}/contents/generations/tasks）：content[] 携带提示词与带 role 的参考素材（首帧 / 尾帧 / reference_image / reference_video / reference_audio），创建任务后轮询查询结果；generate_audio 仅在为 true 时发送。",
    endpoints: [
      { key: "video.generations", label: "创建视频任务", default: "/contents/generations/tasks", fill: true },
      { key: "video.poll", label: "查询视频任务", default: "/contents/generations/tasks/{task_id}", fill: true, hint: "创建任务后按返回的 task_id 轮询任务状态与产物；{task_id} 为占位符。" },
    ],
  },
];

export const PROTOCOL_EXECUTION_LABELS: Record<ProtocolExecution, string> = {
  auto: "同步 / 异步由响应决定",
  async: "异步任务（创建 + 轮询）",
  sync: "同步返回",
};

export function protocolById(id: string | null | undefined): ProtocolDefinition | null {
  return PROTOCOL_CATALOG.find((p) => p.id === id) ?? null;
}

export function protocolsForCapability(capability: ChannelCapability): ProtocolDefinition[] {
  return PROTOCOL_CATALOG.filter((p) => p.capability === capability).map((p) => p as ProtocolDefinition);
}

export function defaultProtocolForCapability(capability: ChannelCapability): string {
  const list = protocolsForCapability(capability);
  return (list.find((p) => p.status === "live") ?? list[0] ?? PROTOCOL_CATALOG[0]!).id;
}

/** 协议必须与能力匹配：缺失或不匹配时回落到该能力的默认协议 */
export function normalizeProtocolId(protocol: string | null | undefined, capability?: ChannelCapability | null): string {
  const found = protocolById(protocol);
  if (found && (!capability || found.capability === capability)) return found.id;
  return defaultProtocolForCapability(capability ?? "image");
}

function protocolName(protocol: string | null | undefined): string {
  const found = protocolById(protocol);
  return found ? found.label : String(protocol || "—");
}

export function protocolReferenceLayout(protocol: string | null | undefined): ProtocolReferenceLayout {
  const found = protocolById(protocol);
  return found ? found.referenceLayout : "field";
}

export function protocolEndpointDefaults(protocol: string | null | undefined): Record<string, string> {
  const found = protocolById(protocol);
  const out: Record<string, string> = {};
  for (const ep of found?.endpoints ?? []) {
    if (ep.fill) out[ep.key] = ep.default;
  }
  return out;
}

// ── 执行配置与模板 ──

export interface VideoModeBranch {
  target: string;
  kind?: string;
  pair?: string[];
  /** 仅 file[] 分支生效：单文件 Part 名（同 ExecutionMapping.singleTarget） */
  singleTarget?: string;
}

export interface SizeCell {
  width: number;
  height: number;
}

export type SizeTable = Record<string, Record<string, SizeCell>>;

export type RequestBodyFormat = "json" | "multipart";
/** multipart 文件 Part 的来源素材键 */
export type RefSourceKey = "refImages" | "refVideos" | "refAudios";

const FILE_MAPPING_KINDS = ["file[]", "file-pair"] as const;
export function isFileMappingKind(kind: string | null | undefined): boolean {
  return (FILE_MAPPING_KINDS as readonly string[]).includes(String(kind ?? ""));
}

const REF_SOURCE_KEYS: ReadonlySet<string> = new Set(["refImages", "refVideos", "refAudios"]);
function isRefSourceKey(value: string): value is RefSourceKey {
  return REF_SOURCE_KEYS.has(value);
}

export interface ExecutionMapping {
  source: string;
  target: string;
  kind: string;
  sizeMode?: "ratio" | "pixels";
  sizeTable?: SizeTable;
  valueMap?: Record<string, string>;
  omitFalse?: boolean;
  pair?: string[];
  byVideoMode?: Record<string, VideoModeBranch>;
  /** 仅 file[] 生效：当实际仅 1 项素材时使用的单文件 Part 名（如 image） */
  singleTarget?: string;
}

export interface ExecutionConfig {
  version: 1;
  endpoints: Record<string, string>;
  mappings: ExecutionMapping[];
  constants: Record<string, unknown>;
  refDelivery: RefDelivery;
  /** 端点级请求体格式覆盖：仅允许 multipart 的端点可设为 "multipart"，缺省 / "json" 为 JSON */
  requestFormats?: Record<string, RequestBodyFormat>;
}

function baseMapping(source: string, target: string, extra: Partial<ExecutionMapping> = {}): ExecutionMapping {
  return { source, target, kind: "single", ...extra };
}

type ReferenceMappingTemplate = Omit<ExecutionMapping, "source">;

interface ProtocolReferenceDefaults {
  json?: Partial<Record<RefSourceKey, ReferenceMappingTemplate>>;
  multipart?: Partial<Record<RefSourceKey, ReferenceMappingTemplate>>;
}

/** 协议默认参考素材映射（JSON / multipart 单一来源）；没有默认字段名的源 / 分支不在目录中声明。 */
const PROTOCOL_REFERENCE_DEFAULTS: Readonly<Record<string, ProtocolReferenceDefaults>> = {
  "openai-image": {
    json: {
      refImages: { target: "image_urls", kind: "array" },
    },
    multipart: {
      refImages: { target: "image[]", kind: "file[]", singleTarget: "image" },
    },
  },
  "ark-image": {
    json: {
      refImages: { target: "image", kind: "array" },
    },
  },
  "ark-video": {
    json: {
      refImages: { target: "image_url", kind: "content[]" },
      refVideos: { target: "video_url", kind: "content[]" },
      refAudios: { target: "audio_url", kind: "content[]" },
    },
  },
  "openai-video": {
    json: {
      refImages: {
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          image_to_video: { target: "first_frame_image", kind: "slot:first" },
          first_last_frame: { target: "", kind: "pair", pair: ["first_frame_image", "last_frame_image"] },
          omni_reference: { target: "image_urls", kind: "array" },
          video_edit: { target: "image_urls", kind: "array" },
          video_to_video: { target: "image_urls", kind: "array" },
        },
      },
      refVideos: {
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          omni_reference: { target: "video_urls", kind: "array" },
          video_extend: { target: "video_urls", kind: "array" },
          video_edit: { target: "video_urls", kind: "array" },
          video_to_video: { target: "video_urls", kind: "array" },
        },
      },
      refAudios: {
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          omni_reference: { target: "audio_urls", kind: "array" },
        },
      },
    },
    multipart: {
      refImages: {
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          image_to_video: { target: "first_frame", kind: "file[]" },
          first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
          omni_reference: { target: "image[]", kind: "file[]" },
          video_edit: { target: "image[]", kind: "file[]" },
          video_to_video: { target: "image[]", kind: "file[]" },
        },
      },
      refVideos: {
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          omni_reference: { target: "video[]", kind: "file[]" },
          video_extend: { target: "video[]", kind: "file[]" },
          video_edit: { target: "video[]", kind: "file[]" },
          video_to_video: { target: "video[]", kind: "file[]" },
        },
      },
      refAudios: {
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          omni_reference: { target: "audio[]", kind: "file[]" },
        },
      },
    },
  },
};

function blankVideoBranch(modeKey: string, source: RefSourceKey, format: RequestBodyFormat): VideoModeBranch {
  const kind = defaultVideoBranchKind(modeKey, source, format);
  return {
    target: "",
    kind,
    ...(kind === "pair" || kind === "file-pair" ? { pair: ["", ""] } : {}),
  };
}

function orderedVideoModesForSource(modes: readonly string[], source: RefSourceKey): string[] {
  const wanted = new Set(modes);
  return VIDEO_MODES
    .filter((mode) => wanted.has(mode.key) && videoModeUsesSource(mode.key, source))
    .map((mode) => mode.key);
}

/** 协议在指定请求体格式下的参考素材默认映射（返回新对象；可传入视频模式列表过滤并补齐 byVideoMode 分支）。 */
export function defaultReferenceMappingForFormat(
  protocol: string | null | undefined,
  capability: ChannelCapability,
  source: RefSourceKey,
  format: RequestBodyFormat = "json",
  videoModes?: readonly string[] | null,
): ExecutionMapping | null {
  const protocolId = normalizeProtocolId(protocol, capability);
  const defaults = PROTOCOL_REFERENCE_DEFAULTS[protocolId]?.[format]?.[source];
  if (!defaults) return null;
  const result: ExecutionMapping = { source, ...(cloneData(defaults) as ReferenceMappingTemplate) };
  if (result.kind === "byVideoMode" && Array.isArray(videoModes)) {
    const branches = result.byVideoMode ?? {};
    const filtered: Record<string, VideoModeBranch> = {};
    for (const modeKey of orderedVideoModesForSource(videoModes, source)) {
      const existing = branches[modeKey];
      filtered[modeKey] = existing ? cloneData(existing) : blankVideoBranch(modeKey, source, format);
    }
    result.byVideoMode = filtered;
  }
  return normalizeMapping(result);
}

function referenceMappingConflictsWithFormat(mapping: ExecutionMapping, format: RequestBodyFormat): boolean {
  if (mapping.kind === "byVideoMode" && mapping.byVideoMode && typeof mapping.byVideoMode === "object" && !Array.isArray(mapping.byVideoMode)) {
    const branchKinds = Object.values(mapping.byVideoMode as Record<string, unknown>).map((branch) => {
      if (!branch || typeof branch !== "object" || Array.isArray(branch)) return "array";
      return (branch as { kind?: string }).kind || "array";
    });
    return format === "json"
      ? branchKinds.some((kind) => isFileMappingKind(kind))
      : branchKinds.some((kind) => !isFileMappingKind(kind));
  }
  const kind = mapping.kind || "array";
  return format === "json" ? isFileMappingKind(kind) : !isFileMappingKind(kind);
}

/** 映射结构与指定引用端点格式冲突的参考素材源（按映射顺序去重）。 */
export function referenceMappingConflictSources(
  mappings: readonly ExecutionMapping[] | null | undefined,
  format: RequestBodyFormat,
): string[] {
  const sources: string[] = [];
  for (const mapping of mappings ?? []) {
    if (!isRefSourceKey(mapping.source)) continue;
    if (!referenceMappingConflictsWithFormat(mapping, format) || sources.includes(mapping.source)) continue;
    sources.push(mapping.source);
  }
  return sources;
}

export interface ReferenceMappingConversionInput {
  protocol: string | null | undefined;
  capability: ChannelCapability;
  mappings: readonly ExecutionMapping[];
  format: RequestBodyFormat;
  videoModes?: readonly string[] | null;
}

function fallbackReferenceMapping(
  input: ReferenceMappingConversionInput,
  mapping: ExecutionMapping,
  videoModes: readonly string[] | null | undefined,
): ExecutionMapping {
  const source = mapping.source as RefSourceKey;
  const format = input.format;
  const byVideoModeFallback = mapping.kind === "byVideoMode" || (input.capability === "video" && source === "refImages");
  if (byVideoModeFallback) {
    const oldBranches = mapping.kind === "byVideoMode"
      && mapping.byVideoMode && typeof mapping.byVideoMode === "object" && !Array.isArray(mapping.byVideoMode)
      ? (mapping.byVideoMode as Record<string, VideoModeBranch>)
      : null;
    const modes = Array.isArray(videoModes)
      ? orderedVideoModesForSource(videoModes, source)
      : oldBranches
        ? orderedVideoModesForSource(Object.keys(oldBranches), source)
        : videoModesUsingSource(source);
    const byVideoMode: Record<string, VideoModeBranch> = {};
    for (const modeKey of modes) byVideoMode[modeKey] = blankVideoBranch(modeKey, source, format);
    return normalizeMapping({ source, target: "", kind: "byVideoMode", byVideoMode });
  }
  return normalizeMapping({
    source,
    target: "",
    kind: format === "multipart" ? "file[]" : "array",
  });
}

/** 按目标请求体格式的协议默认模板重写草稿映射中的参考素材源；非参考映射与行顺序不变。 */
export function convertReferenceMappingsForFormat(
  input: ReferenceMappingConversionInput,
): ExecutionMapping[] {
  const mappings: ExecutionMapping[] = [];
  // JSON 目标始终恢复协议既有 JSON 默认模板（完整 byVideoMode 分支）；multipart 目标按当前开放视频模式生成分支。
  const videoModes = input.format === "multipart" ? input.videoModes : null;
  for (const mapping of input.mappings ?? []) {
    if (!isRefSourceKey(mapping.source)) {
      mappings.push(cloneData(mapping));
      continue;
    }
    mappings.push(
      defaultReferenceMappingForFormat(
        input.protocol,
        input.capability,
        mapping.source,
        input.format,
        videoModes,
      ) ?? fallbackReferenceMapping(input, mapping, videoModes),
    );
  }
  return mappings;
}

function templateReferenceMapping(
  protocolId: string,
  capability: ChannelCapability,
  source: RefSourceKey,
): ExecutionMapping {
  const mapping = defaultReferenceMappingForFormat(protocolId, capability, source, "json");
  if (!mapping) throw new Error(`missing reference template mapping: ${protocolId}/${source}`);
  return mapping;
}

export function buildExecutionTemplate(protocol: string | null | undefined, capability: ChannelCapability, upstreamModelKey: string): ExecutionConfig {
  const protocolId = normalizeProtocolId(protocol, capability);
  const endpoints = protocolEndpointDefaults(protocolId);
  const key = String(upstreamModelKey || "").toLowerCase();
  const base = { version: 1 as const, endpoints, constants: {}, refDelivery: defaultRefDelivery() };
  if (protocolId === "openai-image") {
    const refImages = templateReferenceMapping(protocolId, capability, "refImages");
    if (/gpt-image/.test(key)) {
      return {
        ...base,
        mappings: [
          baseMapping("ratio", "size", { sizeMode: "pixels", sizeTable: {} }),
          baseMapping("resolution", "resolution"),
          baseMapping("quality", "quality"),
          baseMapping("n", "n"),
          refImages,
        ],
      };
    }
    return {
      ...base,
      mappings: [
        baseMapping("ratio", "size", { sizeMode: "ratio" }),
        baseMapping("resolution", "resolution"),
        baseMapping("quality", "quality"),
        baseMapping("n", "n"),
        refImages,
      ],
    };
  }
  if (protocolId === "ark-image") {
    return {
      ...base,
      mappings: [
        baseMapping("ratio", "size", { sizeMode: "pixels", sizeTable: {} }),
        baseMapping("resolution", ""),
        baseMapping("quality", ""),
        baseMapping("n", ""),
        templateReferenceMapping(protocolId, capability, "refImages"),
      ],
    };
  }
  if (protocolId === "ark-video") {
    return {
      ...base,
      mappings: [
        baseMapping("ratio", "ratio"),
        baseMapping("resolution", "resolution"),
        baseMapping("seconds", "duration"),
        baseMapping("generateAudio", "generate_audio", { omitFalse: true }),
        baseMapping("videoMode", ""),
        templateReferenceMapping(protocolId, capability, "refImages"),
        templateReferenceMapping(protocolId, capability, "refVideos"),
        templateReferenceMapping(protocolId, capability, "refAudios"),
      ],
    };
  }
  if (protocolId === "openai-video") {
    return {
      ...base,
      mappings: [
        baseMapping("ratio", "size", { sizeMode: "ratio" }),
        baseMapping("resolution", "resolution"),
        baseMapping("seconds", "duration"),
        baseMapping("generateAudio", "generate_audio"),
        baseMapping("videoMode", "mode", { valueMap: { first_last_frame: "first_last" } }),
        templateReferenceMapping(protocolId, capability, "refImages"),
        templateReferenceMapping(protocolId, capability, "refVideos"),
        templateReferenceMapping(protocolId, capability, "refAudios"),
      ],
    };
  }
  return {
    ...base,
    mappings: [],
  };
}

export function normalizeMapping(mapping: ExecutionMapping): ExecutionMapping {
  const out = cloneData(mapping);
  if (out.source === "ratio" && !out.sizeMode) out.sizeMode = "ratio";
  if (out.sizeMode === "pixels" && (!out.sizeTable || typeof out.sizeTable !== "object" || Array.isArray(out.sizeTable))) out.sizeTable = {};
  if (out.valueMap && (typeof out.valueMap !== "object" || Array.isArray(out.valueMap))) delete out.valueMap;
  if (out.kind === "file[]") {
    if (typeof out.singleTarget === "string") {
      const trimmed = out.singleTarget.trim();
      if (trimmed) out.singleTarget = trimmed;
      else delete out.singleTarget;
    } else {
      delete out.singleTarget;
    }
  } else {
    delete out.singleTarget;
  }
  if (out.kind === "file-pair" && !Array.isArray(out.pair)) out.pair = ["", ""];
  if (out.kind === "byVideoMode" && out.byVideoMode && typeof out.byVideoMode === "object" && !Array.isArray(out.byVideoMode)) {
    for (const rawBranch of Object.values(out.byVideoMode as Record<string, unknown>)) {
      if (!rawBranch || typeof rawBranch !== "object" || Array.isArray(rawBranch)) continue;
      const branch = rawBranch as ExecutionMapping;
      if (branch.kind === "file[]") {
        if (typeof branch.singleTarget === "string") {
          const trimmed = branch.singleTarget.trim();
          if (trimmed) branch.singleTarget = trimmed;
          else delete branch.singleTarget;
        } else {
          delete branch.singleTarget;
        }
      } else {
        delete branch.singleTarget;
      }
      if (branch.kind === "file-pair" && !Array.isArray(branch.pair)) branch.pair = ["", ""];
    }
  }
  return out;
}

/** 仅保留当前协议允许 multipart 端点上的显式 multipart 覆盖；json 等于默认，归一化删除 */
export function normalizeRequestFormats(
  value: unknown,
  protocol: string,
): Record<string, RequestBodyFormat> | undefined {
  const allowed = new Set(
    (protocolById(protocol)?.endpoints ?? []).filter((ep) => ep.allowMultipart).map((ep) => ep.key),
  );
  const out: Record<string, RequestBodyFormat> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, format] of Object.entries(value as Record<string, unknown>)) {
      if (allowed.has(key) && format === "multipart") out[key] = "multipart";
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function endpointBodyFormat(
  executionConfig: Pick<ExecutionConfig, "requestFormats"> | null | undefined,
  endpointKey: string,
): RequestBodyFormat {
  return executionConfig?.requestFormats?.[endpointKey] === "multipart" ? "multipart" : "json";
}

export function normalizeExecutionConfig(
  config: unknown,
  capability: ChannelCapability,
  protocol: string,
  upstreamModelKey: string,
): ExecutionConfig {
  const base = buildExecutionTemplate(protocol, capability, upstreamModelKey);
  if (!config || typeof config !== "object") return base;
  const raw = config as Partial<ExecutionConfig>;
  const endpoints = raw.endpoints && typeof raw.endpoints === "object" && !Array.isArray(raw.endpoints) ? raw.endpoints : {};
  const requestFormats = normalizeRequestFormats(raw.requestFormats, protocol);
  return {
    version: 1,
    endpoints: { ...base.endpoints, ...endpoints },
    mappings: Array.isArray(raw.mappings) ? raw.mappings.map((m) => normalizeMapping(m)) : base.mappings,
    constants: raw.constants && typeof raw.constants === "object" && !Array.isArray(raw.constants) ? cloneData(raw.constants) : {},
    refDelivery: normalizeRefDelivery(raw.refDelivery),
    ...(requestFormats ? { requestFormats } : {}),
  };
}

// ── 上游目录能力启发式 ──

const VIDEO_MODEL_KEYWORDS = [
  "video", "sora", "veo", "kling", "seedance", "seaweed", "hailuo", "minimax-video", "runway", "gen-3", "gen-4",
  "pika", "luma-ray", "vidu", "pixverse", "cogvideo", "mochi", "ltx", "framepack", "skyreels",
  "hunyuan-video", "t2v", "i2v", "kf2v", "s2v", "vace", "grok-imagine-video", "jimeng-video", "marey",
] as const;

const IMAGE_MODEL_KEYWORDS = [
  "image", "dall-e", "dalle", "flux", "seedream", "seededit", "banana", "ideogram", "midjourney", "recraft",
  "stable-diffusion", "sdxl", "kolors", "hunyuan-image", "hunyuan-dit", "wanx", "t2i", "cogview",
  "qwen-image", "step-1x", "imagen", "luma-photon", "playground", "krea", "hidream", "auraflow",
  "z-image", "chroma", "lumina", "sana", "pixart", "grok-imagine-image",
] as const;

function normalizeModelKeyForMatch(key: string): string {
  return String(key || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * 上游目录条目能力启发式（小写并将分隔符归一为 `-`，先 video 再 image 否则 text）。
 * 仅用于选择器筛选与默认能力，不约束加入后可编辑的能力。
 */
export function inferCapabilityFromModelKey(key: string): ChannelCapability {
  const normalized = normalizeModelKeyForMatch(key);
  if (VIDEO_MODEL_KEYWORDS.some((kw) => normalized.includes(kw))) return "video";
  if (normalized.startsWith("sd-") || IMAGE_MODEL_KEYWORDS.some((kw) => normalized.includes(kw))) return "image";
  return "text";
}

// ── 规则：排序、生效判定、分档与交集 ──

export function optionsOfModel(model: Pick<PublicModelRecord, "options"> | null | undefined): ModelOptionRecord[] {
  return (model?.options ?? [])
    .slice()
    .sort((a, b) => ((Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)) || String(a.id).localeCompare(String(b.id)));
}

export function channelById(graph: Pick<ChannelsGraph, "channels">, id: string | null | undefined): ChannelRecord | null {
  return graph.channels.find((c) => c.id === id) ?? null;
}

export function channelModelById(graph: Pick<ChannelsGraph, "channelModels">, id: string | null | undefined): ChannelModelRecord | null {
  return graph.channelModels.find((m) => m.id === id) ?? null;
}

export interface RouteReference {
  route: ExecutionRouteRecord;
  option: ModelOptionRecord;
  model: PublicModelRecord;
}

/** 某渠道模型被哪些执行线路引用（跨对外模型与前台选项） */
export function routesOfChannelModel(snapshot: ChannelsSnapshot, channelModelId: string): RouteReference[] {
  const out: RouteReference[] = [];
  for (const model of snapshot.publicModels) {
    for (const option of model.options) {
      for (const route of option.routes) {
        if (route.channelModelId === channelModelId) out.push({ route, option, model });
      }
    }
  }
  return out;
}

/** 生效线路：route.enabled && option.enabled && channelModel.enabled && channel.enabled && 能力一致 */
export function routeEffective(
  route: ExecutionRouteRecord,
  capability: ChannelCapability,
  option: Pick<ModelOptionRecord, "enabled">,
  graph: ChannelsGraph,
): boolean {
  const cm = channelModelById(graph, route.channelModelId);
  if (!cm || cm.capability !== capability) return false;
  const channel = channelById(graph, cm.channelId);
  return Boolean(route.enabled && option.enabled && cm.enabled && channel?.enabled);
}

/** 用户可用线路（规则 12/D8）：生效线路且渠道模型协议 status === "live" */
function routeUserAvailable(
  route: ExecutionRouteRecord,
  capability: ChannelCapability,
  option: Pick<ModelOptionRecord, "enabled">,
  graph: ChannelsGraph,
): boolean {
  if (!routeEffective(route, capability, option, graph)) return false;
  const cm = channelModelById(graph, route.channelModelId);
  return protocolById(cm?.protocol)?.status === "live";
}

/** 选项内用户可用线路（进入用户目录与调度的候选集合） */
export function userAvailableRoutesOfOption(
  option: Pick<ModelOptionRecord, "enabled" | "routes">,
  capability: ChannelCapability,
  graph: ChannelsGraph,
): ExecutionRouteRecord[] {
  return (option.routes ?? []).filter((route) => routeUserAvailable(route, capability, option, graph));
}

export const OPTION_DESC_MAX = 80;
const OPTION_TAG_MAX_COUNT = 4;
const OPTION_TAG_MAX_LENGTH = 8;
export const CATALOG_BULK_CONFIRM_THRESHOLD = 20;
export const CHANNEL_CATALOG_MAX_ENTRIES = 2000;

export function normalizeTags(value: unknown): string[] {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[,，、]/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const tag = String(item ?? "").trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}

export function optionTagsOf(option: Pick<ModelOptionRecord, "tags"> | null | undefined): string[] {
  return normalizeTags(option?.tags);
}

export function optionDescriptionOf(option: Pick<ModelOptionRecord, "description"> | null | undefined): string {
  return String(option?.description ?? "").trim();
}

export function formatPercent(value: number): string {
  const n = Math.round(Number(value) * 10) / 10;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export interface OptionTierItem {
  route: ExecutionRouteRecord;
  percent: number;
}

export interface OptionTier {
  priority: number;
  totalWeight: number;
  items: OptionTierItem[];
}

/** 选项内按优先级分档（数值越大越优先），并计算同档权重占比 */
export function optionTiers(
  routes: readonly ExecutionRouteRecord[],
  capability: ChannelCapability,
  option: Pick<ModelOptionRecord, "enabled">,
  graph: ChannelsGraph,
): { effective: ExecutionRouteRecord[]; tiers: OptionTier[] } {
  const effective = routes
    .filter((r) => routeEffective(r, capability, option, graph))
    .slice()
    .sort((a, b) => (Number(b.priority) - Number(a.priority)) || String(a.id).localeCompare(String(b.id)));
  const groups = new Map<number, ExecutionRouteRecord[]>();
  for (const route of effective) {
    const priority = Number(route.priority) || 0;
    const bucket = groups.get(priority);
    if (bucket) bucket.push(route);
    else groups.set(priority, [route]);
  }
  const tiers: OptionTier[] = [...groups.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([priority, items]) => {
      const totalWeight = items.reduce((sum, r) => sum + Math.max(0, Number(r.weight) || 0), 0) || 1;
      return {
        priority,
        totalWeight,
        items: items.map((route) => ({
          route,
          percent: (Math.max(0, Number(route.weight) || 0) / totalWeight) * 100,
        })),
      };
    });
  return { effective, tiers };
}

/** 默认执行线路：选项内最高优先级档中权重最大的一条（展示与说明用） */
export function defaultRouteOf(effective: readonly ExecutionRouteRecord[]): ExecutionRouteRecord | null {
  if (!effective.length) return null;
  const topPriority = Math.max(...effective.map((r) => Number(r.priority) || 0));
  const top = effective.filter((r) => (Number(r.priority) || 0) === topPriority);
  return top
    .slice()
    .sort((a, b) => ((Number(b.weight) || 0) - (Number(a.weight) || 0)) || String(a.id).localeCompare(String(b.id)))[0] ?? null;
}

/** 模拟一次调度：只在当前选项内，最高优先级档按权重随机 */
export function simulateDefaultRoute(
  routes: readonly ExecutionRouteRecord[],
  capability: ChannelCapability,
  option: Pick<ModelOptionRecord, "enabled">,
  graph: ChannelsGraph,
  random: () => number = Math.random,
): { route: ExecutionRouteRecord; tier: OptionTier } | null {
  const { tiers } = optionTiers(routes, capability, option, graph);
  const top = tiers[0];
  if (!top || !top.items.length) return null;
  const total = top.items.reduce((sum, it) => sum + Math.max(0, Number(it.route.weight) || 0), 0);
  if (total <= 0) return { route: top.items[0]!.route, tier: top };
  let roll = random() * total;
  for (const item of top.items) {
    roll -= Math.max(0, Number(item.route.weight) || 0);
    if (roll < 0) return { route: item.route, tier: top };
  }
  return { route: top.items[top.items.length - 1]!.route, tier: top };
}

export interface EffectiveOptionEntry {
  option: ModelOptionRecord;
  routes: ExecutionRouteRecord[];
  effective: ExecutionRouteRecord[];
  tiers: OptionTier[];
}

/** 对外模型下可在前台展示的前台选项（选项启用且至少有一条生效执行线路） */
export function effectiveOptionsOfModel(model: PublicModelRecord | null | undefined, graph: ChannelsGraph): EffectiveOptionEntry[] {
  if (!model) return [];
  const out: EffectiveOptionEntry[] = [];
  for (const option of optionsOfModel(model)) {
    const routes = option.routes;
    const { effective, tiers } = optionTiers(routes, model.capability, option, graph);
    if (option.enabled && effective.length > 0) out.push({ option, routes, effective, tiers });
  }
  return out;
}

/** 渠道模型开放给前台的能力：字段 schema 与视频模式（缺省时回落到该能力默认配置） */
export function channelCapabilityOf(
  cm: Pick<ChannelModelRecord, "capability" | "paramSchema" | "videoModes" | "upstreamModelKey"> | null | undefined,
): { schema: ParamSchema; videoModes: VideoModes | null } {
  const capability = cm?.capability ?? "image";
  const rawSchema = cm && cm.paramSchema && Array.isArray(cm.paramSchema.fields)
    ? cm.paramSchema
    : defaultChannelSchema(capability, cm?.upstreamModelKey);
  // 返回实时物化的生效 schema（含本地自定义字段）；需要原始草稿时直接读取 cm.paramSchema
  const schema = materializeParamSchema(capability, rawSchema);
  const videoModes = capability === "video" ? normalizeVideoModes(cm?.videoModes) : null;
  return { schema, videoModes };
}

export interface CapabilitySource {
  schema: ParamSchema;
  videoModes: VideoModes | null;
}

/** 同一前台选项多条线路取交集：字段须每条线路都开放，选项取共同勾选，数值范围取窄侧，视频模式取共同支持 */
export function intersectCapabilitySchema(sources: readonly CapabilitySource[]): ParamSchema {
  if (!sources.length) return { version: 1, fields: [] };
  const firstFields = sources[0]!.schema?.fields ?? [];
  const fields: ParamField[] = [];
  for (const base of firstFields) {
    const parts = sources.map((s) => schemaFieldByKey(s.schema, base.key));
    if (parts.some((p) => !p)) continue;
    const resolved = parts as ParamField[];
    // 本地自定义字段不再保证同 key 同类型：跨来源类型不一致时弃用该字段
    if (resolved.some((p) => p.type !== base.type)) continue;
    if (base.type === "select" || base.type === "segmented") {
      const lists = resolved.map((p) => (Array.isArray(p.options) ? p.options : []));
      const common = lists[0]!.filter((value) => lists.every((arr) => arr.some((o) => sameOption(o, value))));
      if (!common.length) continue;
      const defaults = resolved.map((p) => p.default);
      const sameDefaults = defaults.every((d) => sameOption(d, defaults[0]));
      const fallback = (sameDefaults ? common.find((o) => sameOption(o, defaults[0])) : undefined)
        ?? common.find((o) => sameOption(o, base.default))
        ?? common[0]!;
      const next = { ...cloneData(base), options: cloneData(common), default: cloneData(fallback) };
      if (base.optionLabels) {
        const optionLabels: Record<string, BilingualLabel> = {};
        for (const option of common) {
          const optionKey = String(option);
          if (Object.prototype.hasOwnProperty.call(base.optionLabels, optionKey)) {
            optionLabels[optionKey] = cloneData(base.optionLabels[optionKey]!);
          }
        }
        if (Object.keys(optionLabels).length > 0) next.optionLabels = optionLabels;
        else delete next.optionLabels;
      } else {
        delete next.optionLabels;
      }
      fields.push(next);
    } else if (base.type === "slider" || base.type === "number") {
      const nums = resolved.map((p) => ({ min: Number(p.min), max: Number(p.max), step: Number(p.step), default: Number(p.default) }));
      if (nums.some((n) => ![n.min, n.max, n.step, n.default].every(Number.isFinite))) continue;
      const min = Math.max(...nums.map((n) => n.min));
      const max = Math.min(...nums.map((n) => n.max));
      const step = Math.max(...nums.map((n) => n.step));
      if (!(step > 0) || min > max) continue;
      const sameDefault = nums.every((n) => n.default === nums[0]!.default);
      const wanted = sameDefault ? nums[0]!.default : (nums.find((n) => n.default >= min && n.default <= max)?.default ?? min);
      const clamped = Math.min(Math.max(wanted, min), max);
      const aligned = min + Math.round((clamped - min) / step) * step;
      const value = aligned > max ? min + Math.floor((max - min) / step) * step : aligned;
      fields.push({ ...cloneData(base), min, max, step, default: Number(value.toFixed(6)) });
    } else if (base.type === "switch") {
      const sameDefault = resolved.every((p) => Boolean(p.default) === Boolean(resolved[0]!.default));
      fields.push({ ...cloneData(base), default: sameDefault ? Boolean(resolved[0]!.default) : false });
    } else if (base.type === "text" || base.type === "textarea") {
      // 文本类字段取各来源最小 maxLength；默认值优先首个来源，超出交集上限时按来源顺序取首个合法默认值，均超出则按字符截断
      const lengths = resolved
        .map((p) => p.maxLength)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      const maxLength = lengths.length ? Math.min(...lengths) : undefined;
      const next = cloneData(base);
      if (maxLength !== undefined) next.maxLength = maxLength;
      else delete next.maxLength;
      if (maxLength !== undefined && typeof next.default === "string" && characterLength(next.default) > maxLength) {
        const fit = resolved.find(
          (p) => typeof p.default === "string" && characterLength(p.default) <= maxLength,
        );
        next.default = fit ? fit.default : Array.from(next.default).slice(0, maxLength).join("");
      }
      fields.push(next);
    } else {
      fields.push(cloneData(base));
    }
  }
  return { version: 1, fields };
}

export function intersectVideoModes(sources: readonly CapabilitySource[]): VideoModes {
  if (!sources.length) return { supported: [], default: "", limits: {} };
  const lists = sources.map((s) => s.videoModes ?? normalizeVideoModes(null));
  const order = VIDEO_MODES.map((m) => m.key);
  const supported = order.filter((key) => lists.every((vm) => vm.supported.includes(key)));
  if (!supported.length) return { supported: [], default: "", limits: {} };
  const defaults = lists.map((vm) => vm.default);
  // 各来源默认一致且在交集内时沿用；否则取首个落在交集内的来源默认模式，否则取交集首项
  const defaultMode = defaults.find((mode) => supported.includes(mode)) ?? supported[0]!;
  const limits: Record<string, VideoModeLimit> = {};
  for (const key of supported) {
    const mode = videoModeByKey(key);
    if (!mode || mode.imageLimit.kind !== "configurable") continue;
    limits[key] = { maxImages: Math.min(...lists.map((vm) => videoModeMaxImages(vm, key))) };
  }
  return { supported, default: defaultMode, limits };
}

export interface OptionCapabilityDiff {
  cm: ChannelModelRecord;
  notes: string[];
}

export interface OptionCapabilityReport {
  schema: ParamSchema;
  videoModes: VideoModes | null;
  sources: Array<CapabilitySource & { cm: ChannelModelRecord }>;
  diffs: OptionCapabilityDiff[];
}

/** 前台选项线路能力报告：交集结果 + 各线路相对其他线路缺少的项（用于后台差异提示） */
export function optionCapabilityReport(
  capability: ChannelCapability,
  effectiveRoutes: readonly ExecutionRouteRecord[],
  graph: ChannelsGraph,
): OptionCapabilityReport {
  const sources: Array<CapabilitySource & { cm: ChannelModelRecord }> = [];
  for (const route of effectiveRoutes) {
    const cm = channelModelById(graph, route.channelModelId);
    if (!cm || cm.capability !== capability) continue;
    sources.push({ cm, ...channelCapabilityOf(cm) });
  }
  const schema = intersectCapabilitySchema(sources);
  const videoModes = capability === "video" ? intersectVideoModes(sources) : null;
  const diffs: OptionCapabilityDiff[] = [];
  if (sources.length > 1) {
    const unionFieldKeys = uniqueValues(sources.flatMap((s) => (s.schema.fields ?? []).map((f) => f.key)));
    for (const src of sources) {
      const notes: string[] = [];
      for (const key of unionFieldKeys) {
        const own = schemaFieldByKey(src.schema, key);
        const others = sources
          .filter((s) => s !== src)
          .map((s) => schemaFieldByKey(s.schema, key))
          .filter((f): f is ParamField => Boolean(f));
        const label = (own ?? others[0])?.label ?? key;
        if (!own) {
          notes.push(`未开放字段「${label}」`);
          continue;
        }
        if (own.type === "select" || own.type === "segmented") {
          const ownOptions = Array.isArray(own.options) ? own.options : [];
          const otherOptions = uniqueValues(others.flatMap((o) => (Array.isArray(o.options) ? o.options : [])));
          const missing = otherOptions.filter((v) => !ownOptions.some((o) => sameOption(o, v)));
          if (missing.length) notes.push(`${label}未勾选 ${missing.map(String).join(" / ")}`);
        } else if (own.type === "slider" || own.type === "number") {
          const otherMax = Math.max(...others.map((o) => Number(o.max)).filter(Number.isFinite));
          const otherMin = Math.min(...others.map((o) => Number(o.min)).filter(Number.isFinite));
          if (Number.isFinite(otherMax) && Number(own.max) < otherMax) notes.push(`${label}上限 ${own.max}（其他线路 ${otherMax}）`);
          if (Number.isFinite(otherMin) && Number(own.min) > otherMin) notes.push(`${label}下限 ${own.min}（其他线路 ${otherMin}）`);
        }
      }
      if (capability === "video") {
        const ownVm = src.videoModes ?? normalizeVideoModes(null);
        const otherModes = uniqueValues(
          sources.filter((s) => s !== src).flatMap((s) => (s.videoModes ?? normalizeVideoModes(null)).supported),
        );
        const missing = otherModes.filter((k) => !ownVm.supported.includes(k));
        if (missing.length) notes.push(`未开放视频模式 ${missing.map(videoModeLabel).join("、")}`);
      }
      if (notes.length) diffs.push({ cm: src.cm, notes });
    }
  }
  return { schema, videoModes, sources, diffs };
}

// ── 映射覆盖 ──

function branchHasTarget(branch: VideoModeBranch | null | undefined): boolean {
  if (!branch) return false;
  if (branch.kind === "pair" || branch.kind === "file-pair") {
    return Array.isArray(branch.pair) && branch.pair.some(Boolean);
  }
  if (branch.kind === "file[]") return Boolean(branch.target) || Boolean(branch.singleTarget?.trim());
  return Boolean(branch.target);
}

export function mappingHasTarget(m: ExecutionMapping | null | undefined): boolean {
  if (!m) return false;
  if (m.kind === "content[]") return Boolean(m.target);
  if (m.kind === "byVideoMode") {
    return Object.values(m.byVideoMode ?? {}).some((b) => branchHasTarget(b));
  }
  if (m.kind === "pair" || m.kind === "file-pair") return Array.isArray(m.pair) && m.pair.some(Boolean);
  if (m.kind === "file[]") return Boolean(m.target) || Boolean(m.singleTarget?.trim());
  return Boolean(m.target);
}

function mappingHasTargetForMode(m: ExecutionMapping | null | undefined, modeKey: string): boolean {
  if (!m) return false;
  if (m.kind === "byVideoMode") return branchHasTarget(m.byVideoMode?.[modeKey]);
  return mappingHasTarget(m);
}

function consumedSourcesOf(cm: Pick<ChannelModelRecord, "executionConfig"> | null | undefined): Set<string> {
  const set = new Set<string>();
  for (const m of cm?.executionConfig?.mappings ?? []) {
    if (mappingHasTarget(m)) set.add(m.source);
    if (m.source === "ratio" && m.sizeMode === "pixels" && m.target) set.add("resolution");
  }
  return set;
}

export interface MappingCoverageItem {
  key: string;
  label: string;
}

export interface MappingCoverage {
  missing: MappingCoverageItem[];
  complete: boolean;
}

/** 参数映射覆盖检查：基础字段 + 视频模型已声明模式各自所需的素材映射分支 */
export function mappingCoverage(
  cm: Pick<ChannelModelRecord, "capability" | "executionConfig"> | null | undefined,
  schemaFields: readonly Pick<ParamField, "key" | "label" | "labels">[] | null | undefined,
  videoModeKeys?: readonly string[],
  locale = "zh",
): MappingCoverage {
  const consumed = consumedSourcesOf(cm);
  const missing: MappingCoverageItem[] = [];
  // 映射覆盖只统计内置规范字段；本地自定义字段按 key 顶层原样透传，不产生映射缺项
  const canonicalKeys = cm
    ? new Set((CANONICAL_FIELDS[cm.capability] ?? []).map((f) => f.key))
    : new Set(MODEL_CAPABILITIES.flatMap((cap) => (CANONICAL_FIELDS[cap] ?? []).map((f) => f.key)));
  for (const f of schemaFields ?? []) {
    if (!canonicalKeys.has(f.key)) continue;
    if (consumed.has(f.key)) continue;
    const label = localizedFieldLabel(f, locale);
    missing.push({ key: f.key, label: `${label || f.key} (${f.key})` });
  }
  if (cm && cm.capability === "video" && Array.isArray(videoModeKeys)) {
    const mappings = cm.executionConfig?.mappings ?? [];
    for (const modeKey of uniqueValues(videoModeKeys)) {
      const mode = videoModeByKey(modeKey);
      if (!mode) continue;
      for (const sourceKey of videoModeSources(modeKey)) {
        const m = mappings.find((x) => x.source === sourceKey);
        if (mappingHasTargetForMode(m, modeKey)) continue;
        missing.push({ key: `${modeKey}:${sourceKey}`, label: `${mode.label} · ${videoSourceLabel(sourceKey)}` });
      }
    }
  }
  return { missing, complete: missing.length === 0 };
}

/** 渠道模型映射覆盖：按其自身开放的前台字段与视频模式检查，不依赖绑定的对外模型 */
export function coverageForChannelModel(
  cm: Pick<ChannelModelRecord, "capability" | "executionConfig" | "paramSchema" | "videoModes" | "upstreamModelKey"> | null | undefined,
  locale = "zh",
): MappingCoverage {
  const cap = channelCapabilityOf(cm);
  const fields = cap.schema?.fields ?? [];
  const videoModeKeys = cm?.capability === "video" ? (cap.videoModes?.supported ?? []) : undefined;
  return mappingCoverage(cm, fields, videoModeKeys, locale);
}

export function executionTemplateLabel(protocol: string | null | undefined, capability: ChannelCapability, upstreamModelKey: string): string {
  const id = normalizeProtocolId(protocol, capability);
  const name = protocolName(id);
  if (id === "openai-chat") return `${name} · 对话模板`;
  if (id === "ark-video") return `${name} · content[] 模式分派模板`;
  if (id === "ark-image") return `${name} · 像素尺寸模板`;
  if (id === "openai-video") return `${name} · 模式分派模板`;
  if (/gpt-image/.test(String(upstreamModelKey || "").toLowerCase())) return `${name} · 像素尺寸模板`;
  return `${name} · 标准参数模板`;
}

// ── 请求预览 ──

export function contentRoleToken(roleKey: string): string {
  return roleKey === "input_video" ? "reference_video" : roleKey;
}

/** content[] 项式布局下该素材源涉及的上游 role 令牌（输入视频按 reference_video 发送）；只统计当前渠道模型开放的视频模式 */
export function contentRoleTokensFor(
  sourceKey: string,
  draft: { capability?: ChannelCapability | null; videoModes?: VideoModes | null } | null = null,
): string[] {
  const supported = draft && draft.capability === "video" ? normalizeVideoModes(draft.videoModes).supported : null;
  const tokens: string[] = [];
  for (const mode of VIDEO_MODES) {
    if (supported && !supported.includes(mode.key)) continue;
    for (const role of videoModeRoles(mode.key)) {
      if (role.source !== sourceKey) continue;
      const token = contentRoleToken(role.key);
      if (!tokens.includes(token)) tokens.push(token);
    }
  }
  return tokens;
}

export function draftVideoModes(draft: { capability?: ChannelCapability | null; videoModes?: VideoModes | null } | null | undefined): VideoModes | null {
  if (!draft || draft.capability !== "video") return null;
  const vm = normalizeVideoModes(draft.videoModes);
  for (const key of vm.supported) {
    const mode = videoModeByKey(key);
    if (mode && mode.imageLimit.kind === "configurable" && !vm.limits[key]) {
      vm.limits[key] = { maxImages: mode.imageLimit.default };
    }
  }
  return vm;
}

function draftSchemaField(
  draft: { paramSchema?: ParamSchema | null },
  key: string,
): ParamField | null {
  return schemaFieldByKey(draft?.paramSchema, key);
}

/** 渠道模型草稿自身开放的字段选项；视频模式字段只列自身启用的模式 */
export function draftFieldOptions(
  draft: { capability?: ChannelCapability | null; videoModes?: VideoModes | null; paramSchema?: ParamSchema | null },
  key: string,
): (string | number)[] {
  if (key === "videoMode") {
    return draft.capability === "video" ? normalizeVideoModes(draft.videoModes).supported : [];
  }
  const field = draftSchemaField(draft, key);
  return field && Array.isArray(field.options) ? field.options : [];
}

/** 自定义选项值归一：比例归一为最简 a:b、分辨率转小写、数值字段转数字，其余去首尾空白 */
export function optionValueForSchema(
  canonical: Pick<ParamField, "key" | "options">,
  field: Pick<ParamField, "options"> | null | undefined,
  raw: unknown,
): string | number {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (canonical.key === "ratio") return normalizeRatioKey(text);
  if (canonical.key === "resolution" && (/^\d+(?:\.\d+)?k$/i.test(text) || /^\d+p$/i.test(text))) return text.toLowerCase();
  const fieldOptions = (field?.options ?? []).filter((o) => typeof o === "number");
  const canonicalOptions = canonical.options ?? [];
  const numeric = fieldOptions.length > 0 || (canonicalOptions.length > 0 && canonicalOptions.every((o) => typeof o === "number"));
  if (numeric) {
    const n = Number(text);
    return Number.isFinite(n) ? n : "";
  }
  return text;
}

export function isRefField(field: Pick<ParamField, "key"> | null | undefined): boolean {
  return Boolean(field) && REF_SOURCE_KEYS.has(field!.key);
}

export function videoModesUsingSource(sourceKey: string): string[] {
  return VIDEO_MODES.filter((m) => videoModeUsesSource(m.key, sourceKey)).map((m) => m.key);
}

export function mappingFor(draft: { executionConfig: ExecutionConfig }, source: string): ExecutionMapping | null {
  return (draft.executionConfig.mappings ?? []).find((m) => m.source === source) ?? null;
}

/** 取或补建某字段的映射行（缺失时按字段类型补默认结构） */
export function ensureMapping(
  draft: { executionConfig: ExecutionConfig },
  source: string,
  field: Pick<ParamField, "key"> | null | undefined,
): ExecutionMapping {
  let m = mappingFor(draft, source);
  if (!m) {
    m = { source, target: "", kind: isRefField(field) ? "array" : "single" };
    if (source === "ratio") m.sizeMode = "ratio";
    draft.executionConfig.mappings.push(m);
  }
  return m;
}

/** 取或补建 byVideoMode 的某个模式分支（按模式与素材源给出默认结构） */
export function ensureByVideoModeBranch(
  mapping: ExecutionMapping,
  sourceKey: string,
  modeKey: string,
  format: RequestBodyFormat = "json",
): VideoModeBranch {
  if (!mapping.byVideoMode) mapping.byVideoMode = {};
  if (!mapping.byVideoMode[modeKey]) {
    const kind = defaultVideoBranchKind(modeKey, sourceKey || mapping.source, format);
    mapping.byVideoMode[modeKey] = {
      target: "",
      kind,
      ...(kind === "pair" || kind === "file-pair" ? { pair: ["", ""] } : {}),
    };
  }
  return mapping.byVideoMode[modeKey]!;
}

function mappedValueFor(mapping: { valueMap?: Record<string, string> } | null | undefined, value: unknown): unknown {
  const map = mapping?.valueMap;
  if (!map) return value;
  const key = String(value);
  if (Object.prototype.hasOwnProperty.call(map, key) && String(map[key]).trim() !== "") return map[key];
  return value;
}

export function pixelSizeFor(mapping: ExecutionMapping | null | undefined, resolution: unknown, ratio: unknown): SizeCell | null {
  return mapping?.sizeTable?.[String(resolution)]?.[pixelRatioKey(ratio)] ?? null;
}

export function hasPixelCell(mapping: ExecutionMapping | null | undefined, resolution: unknown, ratio: unknown): boolean {
  const row = mapping?.sizeTable?.[String(resolution)];
  return Boolean(row && typeof row === "object" && Object.prototype.hasOwnProperty.call(row, pixelRatioKey(ratio)));
}

export function ensurePixelTable(mapping: ExecutionMapping): SizeTable {
  if (!mapping.sizeTable || typeof mapping.sizeTable !== "object" || Array.isArray(mapping.sizeTable)) mapping.sizeTable = {};
  return mapping.sizeTable;
}

export function setPixelCell(mapping: ExecutionMapping, resolution: unknown, ratio: unknown, width: number, height: number): void {
  const table = ensurePixelTable(mapping);
  const res = String(resolution);
  const key = pixelRatioKey(ratio);
  if (!table[res] || typeof table[res] !== "object") table[res] = {};
  table[res]![key] = { width, height };
}

export function removePixelCell(mapping: ExecutionMapping, resolution: unknown, ratio: unknown): void {
  const table = ensurePixelTable(mapping);
  const res = String(resolution);
  const key = pixelRatioKey(ratio);
  if (!table[res] || typeof table[res] !== "object") return;
  delete table[res]![key];
  if (!Object.keys(table[res]!).length) delete table[res];
}

export function ensurePixelCell(mapping: ExecutionMapping, resolution: unknown, ratio: unknown): SizeCell | null {
  if (!hasPixelCell(mapping, resolution, ratio)) {
    const dims = suggestPixelDimensions(resolution, ratio);
    setPixelCell(mapping, resolution, ratio, dims.width, dims.height);
  }
  return pixelSizeFor(mapping, resolution, ratio);
}

/** 像素尺寸对照：当前渠道模型开放的数字比例（规范化后的 key；auto 等非数字比例不参与） */
export function pixelTableModelRatios(draft: { paramSchema?: ParamSchema | null }): string[] {
  const field = draftSchemaField(draft, "ratio");
  const options = field && Array.isArray(field.options) ? field.options : [];
  return uniqueValues(options.map((o) => normalizeRatioKey(o)).filter(Boolean));
}

/** 像素尺寸对照：当前渠道模型开放的分辨率档位（未开放清晰度时为空） */
export function pixelTableResolutions(draft: { paramSchema?: ParamSchema | null }): string[] {
  const field = draftSchemaField(draft, "resolution");
  const options = field && Array.isArray(field.options) ? field.options.map(String).filter(Boolean) : [];
  return uniqueValues(options);
}

/**
 * 按当前前台能力裁剪像素尺寸对照：移除未开放分辨率行与未开放数字比例列（保存时清理历史残留）。
 * 仅处理 pixels 模式的 ratio 映射；sizeTable 原地修改。
 */
export function prunePixelTableForSchema(
  mapping: ExecutionMapping,
  draft: { paramSchema?: ParamSchema | null },
): void {
  if (mapping.source !== "ratio" || mapping.sizeMode !== "pixels" || !mapping.sizeTable) return;
  const resolutions = new Set(pixelTableResolutions(draft));
  const ratios = new Set(pixelTableModelRatios(draft));
  for (const [resolution, row] of Object.entries(mapping.sizeTable)) {
    if (!isRecord(row) || !resolutions.has(resolution)) {
      delete mapping.sizeTable[resolution];
      continue;
    }
    for (const key of Object.keys(row)) {
      if (!ratios.has(normalizeRatioKey(key))) delete row[key];
    }
    if (Object.keys(row).length === 0) delete mapping.sizeTable[resolution];
  }
}

/**
 * 保存前按当前前台能力裁剪执行配置中的像素尺寸对照（不修改入参）。
 * schema 或 mappings 非法时原样返回，由字段校验报错。
 */
export function pruneExecutionConfigForSchema(
  config: ExecutionConfig,
  schema: ParamSchema | null | undefined,
): ExecutionConfig {
  if (!config || typeof config !== "object" || !Array.isArray(config.mappings)) return config;
  if (!isRecord(schema) || !Array.isArray(schema.fields)) return config;
  const draft = { paramSchema: schema };
  return {
    ...config,
    mappings: config.mappings.map((mapping) => {
      if (!mapping || mapping.source !== "ratio" || mapping.sizeMode !== "pixels" || !mapping.sizeTable) {
        return mapping;
      }
      const next = cloneData(mapping);
      prunePixelTableForSchema(next, draft);
      return next;
    }),
  };
}

/** content[] 项式素材布局：按当前视频模式的素材角色把参考素材追加到 content 数组 */
export function appendContentItems(
  body: Record<string, unknown>,
  mapping: ExecutionMapping,
  value: unknown,
  modeKey: string,
): void {
  const roles = videoModeRoles(modeKey).filter((r) => r.source === mapping.source);
  const itemKey = String(mapping.target ?? "").trim();
  if (!roles.length || !itemKey) return;
  const arr = Array.isArray(value) ? value : [value];
  if (!Array.isArray(body.content)) body.content = [];
  const content = body.content as unknown[];
  arr.forEach((item, index) => {
    if (item === undefined || item === null || item === "") return;
    const role = roles[Math.min(index, roles.length - 1)]!;
    const roleToken = contentRoleToken(role.key);
    const roleValue = mappedValueFor({ valueMap: mapping.valueMap }, roleToken);
    content.push({ type: itemKey, [itemKey]: { url: item }, role: roleValue });
  });
}

function mappingPathParts(path: string): string[] {
  return path.split(".").map((segment) => segment.trim()).filter(Boolean);
}

function isSafeMappingPath(path: string): boolean {
  return mappingPathParts(path).every((segment) => !UNSAFE_PATH_SEGMENTS.has(segment));
}

function setNestedValue(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = mappingPathParts(String(path ?? ""));
  if (!parts.length || parts.some((part) => UNSAFE_PATH_SEGMENTS.has(part))) return;
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    const own = Object.prototype.hasOwnProperty.call(cur, key);
    const next = own ? cur[key] : undefined;
    if (!next || typeof next !== "object" || Array.isArray(next)) cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  Object.defineProperty(cur, parts[parts.length - 1]!, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function applyKindToBody(
  body: Record<string, unknown>,
  target: string | null | undefined,
  kind: string,
  pair: readonly string[] | undefined,
  value: unknown,
): void {
  const path = String(target ?? "");
  if (kind === "single") {
    if (path) setNestedValue(body, path, value);
    return;
  }
  if (kind === "array") {
    if (path) setNestedValue(body, path, Array.isArray(value) ? value.slice() : [value]);
    return;
  }
  if (kind.startsWith("array[].")) {
    const key = kind.slice("array[].".length);
    if (!path) return;
    const arr = Array.isArray(value) ? value : [value];
    setNestedValue(body, path, arr.map((item) => (item && typeof item === "object" ? item : { [key]: item })));
    return;
  }
  if (kind === "slot:first") {
    const arr = Array.isArray(value) ? value : [value];
    if (path && arr.length) setNestedValue(body, path, arr[0]);
    return;
  }
  if (kind === "pair") {
    const arr = Array.isArray(value) ? value : [value];
    const paths = Array.isArray(pair) ? pair : [];
    if (paths[0] && arr[0] !== undefined) setNestedValue(body, paths[0], arr[0]);
    if (paths[1] && arr[1] !== undefined) setNestedValue(body, paths[1], arr[1]);
    return;
  }
}

function sampleValueForField(field: ParamField): unknown {
  if (field.type === "refImages") return ["https://cdn.example.com/ref-1.png", "https://cdn.example.com/ref-2.png"];
  if (field.type === "refVideos") return ["https://cdn.example.com/ref-1.mp4"];
  if (field.type === "refAudios") return ["https://cdn.example.com/ref-1.mp3"];
  return field.default;
}

export function resolvePreviewVideoMode(videoModes: VideoModes | null | undefined, wanted?: string | null): string {
  if (!videoModes) return "";
  const keys = videoModes.supported;
  if (wanted && keys.includes(wanted)) return wanted;
  if (keys.includes(videoModes.default)) return videoModes.default;
  return keys[0] ?? "";
}

function sampleRefValueForSource(sourceKey: string, count: number): string[] {
  const n = Math.max(1, count);
  if (sourceKey === "refImages") return Array.from({ length: n }, (_, i) => `https://cdn.example.com/ref-${i + 1}.png`);
  if (sourceKey === "refVideos") return Array.from({ length: n }, (_, i) => `https://cdn.example.com/ref-${i + 1}.mp4`);
  return Array.from({ length: n }, (_, i) => `https://cdn.example.com/ref-${i + 1}.mp3`);
}

function videoModeSampleCount(videoModes: VideoModes | null | undefined, modeKey: string, sourceKey: string): number {
  const roles = videoModeRoles(modeKey).filter((r) => r.source === sourceKey);
  if (!roles.length) return 0;
  if (sourceKey !== "refImages") return 1;
  const max = videoModeMaxImages(videoModes, modeKey);
  if (roles.length > 1) return roles.length;
  if (max <= 1) return 1;
  return Math.min(max, 2);
}

export interface ChannelModelPreviewInput {
  channelId: string;
  /** 渠道 Base URL（用于拼接预览 URL） */
  baseUrl: string;
  upstreamModelKey: string;
  capability: ChannelCapability;
  protocol: string;
  paramSchema: ParamSchema;
  videoModes?: VideoModes | null;
  textCapabilities?: TextModelCapabilities | null;
  executionConfig: ExecutionConfig;
  /** 固定上游字段 JSON 文本框的当前内容；缺省时用 executionConfig.constants */
  constantsText?: string;
  /** 预览选中的视频模式（仅当在渠道模型开放的模式内时生效） */
  previewVideoMode?: string | null;
  /** 当前生效的系统参考素材发送方式（快照中的 systemRefDelivery） */
  systemRefDelivery: RefDeliveryKind;
}

export type MultipartPartPlan =
  | { type: "text"; name: string; value: string }
  | { type: "file"; name: string; source: RefSourceKey; index: number };

export interface ChannelModelPreview {
  url: string;
  method: "POST";
  endpointKey: string;
  format: RequestBodyFormat;
  body: Record<string, unknown>;
  parts: MultipartPartPlan[];
  warnings: string[];
  sampleSummary: string;
  refDeliverySummary: string;
  videoMode: string | null;
  modelName: string;
}

export interface ChannelModelRequestBodyInput {
  capability: ChannelCapability;
  protocol: string;
  upstreamModelKey: string;
  paramSchema?: ParamSchema | null;
  videoModes?: VideoModes | null;
  textCapabilities?: TextModelCapabilities | null;
  executionConfig: ExecutionConfig;
  /** 视频模式（仅 video；调用方传入已选定的有效模式） */
  videoMode?: string | null;
  /** 提示词 */
  prompt: string;
  /** 字段与素材源取值：字段 key → 值（素材源值为 URL 数组） */
  values: Record<string, unknown>;
  /** 固定字段对象；缺省取 executionConfig.constants */
  constants?: Record<string, unknown>;
  /** 文本任务 / 预览已解析参考素材 */
  refs?: ResolvedTextMedia;
  /** 文本任务 / Agent 思考档位意图 */
  thinkingLevel?: string;
  /** 文本请求输出上限（缺省取模型 maxOutputTokens） */
  outputLimit?: number;
  /** Agent 中性消息列表 */
  messages?: TextAgentMessageInput[];
  stream?: boolean;
  tools?: unknown;
  toolChoice?: unknown;
  parallelToolCalls?: boolean;
  /** 显式指定本次请求使用的端点键（缺省按能力与 hasRefImages 选择） */
  endpointKey?: string;
  /** 本次是否带参考图（image 且有参考图时优先选择 image.edits） */
  hasRefImages?: boolean;
}

export interface ChannelModelRequestBody {
  body: Record<string, unknown>;
  parts: MultipartPartPlan[];
  format: RequestBodyFormat;
  warnings: string[];
  /** 实际生效的视频模式（仅 video） */
  videoMode: string | null;
}

/** 承载参考素材的引用端点 key（图片按是否配置 image.edits 选择，视频固定 video.generations）。 */
export function referenceEndpointKey(
  capability: ChannelCapability,
  executionConfig: Pick<ExecutionConfig, "endpoints">,
): string {
  const referenceEndpoint = (executionConfig.endpoints ?? {})["image.edits"];
  return capability === "image"
    ? (String(referenceEndpoint ?? "").trim() ? "image.edits" : "image.generations")
    : capability === "video" ? "video.generations" : "text.completions";
}

/** 引用端点（承载参考素材的提交端点）及其有效请求体格式 */
export function resolveReferenceEndpoint(
  capability: ChannelCapability,
  executionConfig: Pick<ExecutionConfig, "endpoints" | "requestFormats">,
  hasRefImages = false,
): { endpointKey: string; format: RequestBodyFormat; referenceFormat: RequestBodyFormat } {
  const endpointKey = resolveChannelModelEndpoint({
    capability,
    executionConfig,
    baseUrl: "",
    hasRefImages,
  }).endpointKey;
  const referenceKey = referenceEndpointKey(capability, executionConfig);
  return {
    endpointKey,
    format: endpointBodyFormat(executionConfig, endpointKey),
    referenceFormat: endpointBodyFormat(executionConfig, referenceKey),
  };
}

function textPartValue(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value) ?? null;
}

const MULTIPART_FILE_META: Record<RefSourceKey, { filename: string; contentType: string; sizeLabel: string }> = {
  refImages: { filename: "ref.png", contentType: "image/png", sizeLabel: "24 KB" },
  refVideos: { filename: "ref.mp4", contentType: "video/mp4", sizeLabel: "1.2 MB" },
  refAudios: { filename: "ref.mp3", contentType: "audio/mpeg", sizeLabel: "320 KB" },
};

export function multipartSampleFileMeta(source: RefSourceKey): { filename: string; contentType: string; sizeLabel: string } {
  return MULTIPART_FILE_META[source];
}

/** 当前执行配置与视频模式下，哪些参考素材源以 multipart 文件 Part 发送（运行时按此分流解析） */
export function multipartFileSources(
  protocol: string,
  capability: ChannelCapability,
  executionConfig: Pick<ExecutionConfig, "endpoints" | "requestFormats" | "mappings">,
  hasRefImages = false,
  videoMode: string | null = null,
): Set<RefSourceKey> {
  const { endpointKey, format } = resolveReferenceEndpoint(capability, executionConfig, hasRefImages);
  const out = new Set<RefSourceKey>();
  const allowMultipart = protocolById(protocol)?.endpoints.some(
    (endpoint) => endpoint.key === endpointKey && endpoint.allowMultipart,
  ) === true;
  if (format !== "multipart" || !allowMultipart) return out;
  for (const m of executionConfig.mappings ?? []) {
    if (m.source !== "refImages" && m.source !== "refVideos" && m.source !== "refAudios") continue;
    if (m.kind === "byVideoMode") {
      const branch = videoMode ? m.byVideoMode?.[videoMode] : undefined;
      if (branch && isFileMappingKind(branch.kind ?? "")) out.add(m.source);
    } else if (isFileMappingKind(m.kind)) {
      out.add(m.source);
    }
  }
  return out;
}

/** 按执行配置把参数与素材源值编译为上游请求体（管理端预览与平台运行时共用） */
export function buildChannelModelRequestBody(input: ChannelModelRequestBodyInput): ChannelModelRequestBody {
  if (input.capability === "text") {
    const values = input.values ?? {};
    const refs: ResolvedTextMedia | undefined = input.refs ?? {
      images: Array.isArray(values.refImages) ? (values.refImages as unknown[]).filter((v): v is string => typeof v === "string") : undefined,
      videos: Array.isArray(values.refVideos) ? (values.refVideos as unknown[]).filter((v): v is string => typeof v === "string") : undefined,
      audios: Array.isArray(values.refAudios) ? (values.refAudios as ResolvedTextAudioRef[]) : undefined,
    };
    const body = buildTextRequestBody({
      textCapabilities: input.textCapabilities,
      executionConfig: input.executionConfig,
      protocol: input.protocol,
      upstreamModelKey: input.upstreamModelKey,
      paramSchema: input.paramSchema,
      values,
      constants: input.constants,
      prompt: input.prompt,
      refs,
      messages: input.messages,
      thinkingLevel: input.thinkingLevel,
      outputLimit: input.outputLimit,
      stream: input.stream,
      tools: input.tools,
      toolChoice: input.toolChoice,
      parallelToolCalls: input.parallelToolCalls,
    });
    return { body, parts: [], format: "json", warnings: [], videoMode: null };
  }
  const schema = input.paramSchema || defaultChannelSchema(input.capability, input.upstreamModelKey);
  const canonicalAll = CANONICAL_FIELDS[input.capability] ?? [];
  const managedKeys = new Set(canonicalAll.filter((c) => c.managedByModes).map((c) => c.key));
  const fields = (schema.fields ?? []).filter((f) => !managedKeys.has(f.key));
  const videoModes = input.capability === "video" ? draftVideoModes(input) : null;
  const modeKey = videoModes ? resolvePreviewVideoMode(videoModes, input.videoMode) : "";
  const values: Record<string, unknown> = { ...input.values };
  if (videoModes && modeKey) values.videoMode = modeKey;
  const warnings: string[] = [];
  const body: Record<string, unknown> = {};
  const parts: MultipartPartPlan[] = [];
  const endpointKey = input.endpointKey
    ?? resolveChannelModelEndpoint({
      capability: input.capability,
      executionConfig: input.executionConfig,
      baseUrl: "",
      hasRefImages: input.hasRefImages ?? (Array.isArray(values.refImages) && values.refImages.length > 0),
    }).endpointKey;
  const format = endpointBodyFormat(input.executionConfig, endpointKey);
  const multipart = format === "multipart"
    && protocolById(input.protocol)?.endpoints.some((ep) => ep.key === endpointKey && ep.allowMultipart) === true;
  const effectiveFormat: RequestBodyFormat = multipart ? "multipart" : "json";
  // 后写权威字段按 JSON 覆盖语义抑制 constants 中的同名文本 Part
  const authoritativeTextNames = new Set<string>(["model", "prompt"]);
  const partName = (name: unknown): string => {
    if (typeof name !== "string") return "";
    const trimmed = name.trim();
    return /[\r\n]/.test(trimmed) ? "" : trimmed;
  };
  // 与 JSON 后写覆盖先写同名字段一致：写入前移除已有同名 Part（同一映射内的 array / file[] 重复属显式重复）
  const removePartsByName = (name: string): void => {
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      if (parts[i]!.name === name) parts.splice(i, 1);
    }
  };
  const appendText = (name: string, value: unknown, replace = false): void => {
    const text = textPartValue(value);
    const trimmed = partName(name);
    if (text === null || !trimmed) return;
    if (replace) removePartsByName(trimmed);
    parts.push({ type: "text", name: trimmed, value: text });
  };
  const appendFile = (name: string, source: RefSourceKey, index: number): void => {
    const trimmed = partName(name);
    if (trimmed) parts.push({ type: "file", name: trimmed, source, index });
  };
  const appendFieldText = (name: string, value: unknown): void => {
    const text = textPartValue(value);
    if (text === null || /[\r\n]/.test(name) || UNSAFE_PATH_SEGMENTS.has(name) || authoritativeTextNames.has(name)) return;
    removePartsByName(name);
    parts.push({ type: "text", name, value: text });
  };
  const appendJsonKindText = (target: string, kind: string, pair: readonly string[] | undefined, value: unknown): void => {
    const arr = Array.isArray(value) ? value : [value];
    if (kind === "single") {
      appendText(target, value, true);
    } else if (kind === "array") {
      const name = partName(target);
      if (!name) return;
      removePartsByName(name);
      for (const item of arr) appendText(target, item);
    } else if (kind.startsWith("array[].")) {
      const key = kind.slice("array[].".length);
      appendText(target, arr.map((item) => (item && typeof item === "object" ? item : { [key]: item })), true);
    } else if (kind === "slot:first") {
      if (arr.length) appendText(target, arr[0], true);
    } else if (kind === "pair") {
      const paths = Array.isArray(pair) ? pair : [];
      if (paths[0] && arr[0] !== undefined) appendText(paths[0], arr[0], true);
      if (paths[1] && arr[1] !== undefined) appendText(paths[1], arr[1], true);
    }
  };
  const refFieldLabel = (source: RefSourceKey): string =>
    REF_KIND_LABELS[source === "refImages" ? "image" : source === "refVideos" ? "video" : "audio"];
  const appendFileKind = (source: RefSourceKey, kind: string, target: string, pair: readonly string[] | undefined, singleTarget: string | undefined, value: unknown): void => {
    const arr = Array.isArray(value) ? value : value === undefined ? [] : [value];
    const fieldLabel = refFieldLabel(source);
    if (kind === "file[]") {
      if (arr.length === 0) return;
      const singleName = arr.length === 1 && typeof singleTarget === "string" && singleTarget.trim() ? partName(singleTarget) : "";
      const name = singleName || partName(target);
      if (!name) {
        warnings.push(`「${fieldLabel}」的多文件字段名未填写，不会下发。`);
        return;
      }
      removePartsByName(name);
      for (let i = 0; i < arr.length; i += 1) {
        if (arr[i] !== undefined) appendFile(name, source, i);
      }
    } else if (kind === "file-pair") {
      const paths = Array.isArray(pair) ? pair : [];
      const first = partName(paths[0]);
      const second = partName(paths[1]);
      if (!first || !second) {
        warnings.push(`「${fieldLabel}」的首尾帧文件字段名未填写完整，不会完整下发。`);
      }
      if (first && arr[0] !== undefined) {
        removePartsByName(first);
        appendFile(first, source, 0);
      }
      if (second && arr[1] !== undefined) {
        removePartsByName(second);
        appendFile(second, source, 1);
      }
    }
  };
  const appendMappingText = (target: string, kind: string, pair: readonly string[] | undefined, value: unknown): void => {
    if (multipart) appendJsonKindText(target, kind, pair, value);
    else applyKindToBody(body, target, kind, pair, value);
  };

  // 本地自定义参数：key 即上游请求体顶层字段名，原样透传；先写，后续 constants / 结构字段 / 内置映射可覆盖
  for (const f of fields) {
    if (!f.labels) continue;
    const value = values[f.key];
    if (value === undefined) continue;
    if (UNSAFE_PATH_SEGMENTS.has(f.key)) continue;
    if (multipart) appendFieldText(f.key, value);
    else Object.defineProperty(body, f.key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  const constants = input.constants ?? input.executionConfig.constants ?? {};
  if (constants && typeof constants === "object" && !Array.isArray(constants)) {
    for (const [key, value] of Object.entries(cloneData(constants) as Record<string, unknown>)) {
      if (UNSAFE_PATH_SEGMENTS.has(key)) continue;
      if (multipart) appendFieldText(key, value);
      else Object.defineProperty(body, key, { value, writable: true, enumerable: true, configurable: true });
    }
  }
  if (multipart) {
    parts.push({ type: "text", name: "model", value: input.upstreamModelKey || "upstream-model" });
    const promptText = textPartValue(input.prompt);
    if (promptText !== null) parts.push({ type: "text", name: "prompt", value: promptText });
  } else {
    body.model = input.upstreamModelKey || "upstream-model";
    if (input.capability === "video" && protocolReferenceLayout(input.protocol) === "content") {
      body.content = [{ type: "text", text: input.prompt }];
    } else {
      body.prompt = input.prompt;
    }
  }
  const mappings = input.executionConfig.mappings ?? [];
  const consumed = consumedSourcesOf({ executionConfig: input.executionConfig });
  for (const m of mappings) {
    // 映射只服务内置规范字段；本地自定义参数不进入 mappings（顶层原样透传），其他非内置 source 直接忽略
    const canonical = canonicalAll.find((c) => c.key === m.source) ?? null;
    if (!canonical) continue;
    const field = fields.find((f) => f.key === m.source) ?? null;
    const isRefSource = m.source === "refImages" || m.source === "refVideos" || m.source === "refAudios";
    if (m.kind === "byVideoMode") {
      if (!videoModes || !modeKey) continue;
      if (!videoModeUsesSource(modeKey, m.source)) continue;
      const branch = m.byVideoMode?.[modeKey];
      if (!branch || !branchHasTarget(branch)) continue;
      const branchKind = branch.kind ?? "array";
      if (multipart && !isFileMappingKind(branchKind)) {
        warnings.push(`「${refFieldLabel(m.source as RefSourceKey)}」的映射结构不适用于 multipart，不会下发。`);
        continue;
      }
      const sourceValue = values[m.source];
      // 本次未提供该素材源（如无参考图 / 无参考视频）：不下发任何映射字段
      if (sourceValue === undefined) continue;
      if (isFileMappingKind(branchKind)) {
        if (multipart) appendFileKind(m.source as RefSourceKey, branchKind, branch.target, branch.pair, branch.singleTarget, sourceValue);
      } else if (branchKind === "pair") {
        const arr = Array.isArray(sourceValue) ? sourceValue : [];
        const pair = branch.pair ?? [];
        if (!pair[0] || !pair[1]) warnings.push(`视频模式「${videoModeLabel(modeKey)}」的首尾帧字段名未填写完整，${m.source} 不会完整下发。`);
        if (pair[0] && arr[0] !== undefined) setNestedValue(body, pair[0], arr[0]);
        if (pair[1] && arr[1] !== undefined) setNestedValue(body, pair[1], arr[1]);
      } else if (branch.target) {
        appendMappingText(branch.target, branchKind, branch.pair, sourceValue);
      }
      continue;
    }
    if (input.capability === "video" && isRefSource && videoModes && modeKey && !videoModeUsesSource(modeKey, m.source)) continue;
    if (m.kind === "content[]") {
      if (input.capability === "video" && protocolReferenceLayout(input.protocol) === "content" && isRefSource && videoModes && modeKey) {
        appendContentItems(body, m, values[m.source], modeKey);
      }
      continue;
    }
    if (isFileMappingKind(m.kind)) {
      if (isRefSource && multipart) appendFileKind(m.source as RefSourceKey, m.kind, m.target, m.pair, m.singleTarget, values[m.source]);
      continue;
    }
    if (multipart && isRefSource) {
      warnings.push(`「${refFieldLabel(m.source as RefSourceKey)}」的映射结构不适用于 multipart，不会下发。`);
      continue;
    }
    if (m.kind !== "pair" && !m.target) continue;
    if (m.kind === "pair" && (!Array.isArray(m.pair) || !m.pair[0] || !m.pair[1])) {
      warnings.push(`「${m.source}」的首尾帧字段名未填写完整，不会完整下发。`);
    }
    const ratioValue = m.source === "ratio" ? values.ratio : undefined;
    const autoRatio = input.capability === "image" && m.source === "ratio" && isImageAutoRatio(ratioValue);
    // 图片自动尺寸原样透传到映射目标字段，跳过像素表与 valueMap（规则 19）
    let outValue = autoRatio ? IMAGE_AUTO_RATIO : mappedValueFor(m, values[m.source]);
    if (m.omitFalse && outValue === false) continue;
    if (m.source === "ratio" && m.sizeMode === "pixels" && !autoRatio) {
      const ratio = ratioValue;
      const resolution = values.resolution;
      // 像素尺寸只能由实际提交的比例 / 分辨率换算；字段未开放或未提供时不下发，也不回落到规范默认值
      if (ratio === undefined || resolution === undefined) continue;
      const cell = pixelSizeFor(m, resolution, ratio);
      if (!cell || !cell.width || !cell.height) {
        const ratioOptions = ((field?.options as unknown[] | undefined) ?? []).map(normalizeRatioKey).filter(Boolean);
        if (!ratioOptions.length) warnings.push(`「比例」换算像素尺寸缺少 ${String(resolution).toUpperCase()} / ${String(ratio)} 的宽高，${m.target} 不会下发。`);
        continue;
      }
      outValue = `${cell.width}x${cell.height}`;
    }
    // 未提供的字段（例如未开放或本次为空的素材源）不写入上游请求体
    if (outValue === undefined) continue;
    appendMappingText(m.target, m.kind || "single", m.pair, outValue);
  }
  const pixelMapping = mappings.find((m) => m.source === "ratio" && m.sizeMode === "pixels" && mappingHasTarget(m));
  if (pixelMapping) {
    const ratioField = fields.find((f) => f.key === "ratio");
    const resField = fields.find((f) => f.key === "resolution");
    const modelRatios = ((ratioField?.options as unknown[] | undefined) ?? []).map(normalizeRatioKey).filter(Boolean);
    const resOptions = resField && Array.isArray(resField.options) ? resField.options.map(String).filter(Boolean) : [];
    const incomplete: string[] = [];
    const invalidKeys = new Set<string>();
    // 仅检查当前前台能力内的「分辨率 × 数字比例」组合；未开放档位的历史单元格不参与警告
    for (const res of resOptions) {
      for (const ratio of modelRatios) {
        if (!hasPixelCell(pixelMapping, res, ratio)) continue;
        const cell = pixelSizeFor(pixelMapping, res, ratio);
        if (!cell || !(cell.width > 0) || !(cell.height > 0)) {
          incomplete.push(`${String(res).toUpperCase()} ${ratio}`);
          invalidKeys.add(`${res}|${ratio}`);
        }
      }
    }
    if (incomplete.length) {
      warnings.push(`像素尺寸对照宽高未填写完整：${incomplete.slice(0, 4).join("、")}${incomplete.length > 4 ? " 等" : ""}。`);
    }
    const missing: string[] = [];
    for (const res of resOptions) {
      for (const ratio of modelRatios) {
        if (hasPixelCell(pixelMapping, res, ratio) || invalidKeys.has(`${res}|${ratio}`)) continue;
        missing.push(`${String(res).toUpperCase()} ${ratio}`);
      }
    }
    if (missing.length) {
      warnings.push(`像素尺寸对照未覆盖当前模型配置的 ${missing.length} 个「分辨率 × 比例」组合：${missing.slice(0, 4).join("、")}${missing.length > 4 ? " 等" : ""}。`);
    }
  }
  for (const f of fields) {
    if (f.labels) continue;
    if (!consumed.has(f.key)) warnings.push(`前台字段「${f.label || f.key} (${f.key})」未配置映射，不会下发到上游。`);
  }
  if (videoModes && modeKey) {
    for (const sourceKey of videoModeSources(modeKey)) {
      const m = mappings.find((x) => x.source === sourceKey);
      const sourceLabel = videoSourceLabel(sourceKey);
      if (!m) {
        warnings.push(`视频模式「${videoModeLabel(modeKey)}」需要「${sourceLabel}」，但该字段未配置映射，不会下发。`);
      } else if (m.kind === "byVideoMode") {
        if (!mappingHasTargetForMode(m, modeKey)) warnings.push(`视频模式「${videoModeLabel(modeKey)}」未配置「${sourceLabel}」的分派分支（或上游字段为空），不会下发。`);
      } else if (!mappingHasTarget(m)) {
        warnings.push(`「${sourceLabel}」未配置上游字段映射，视频模式「${videoModeLabel(modeKey)}」不会下发该素材。`);
      }
    }
  }
  return { body, parts, format: effectiveFormat, warnings, videoMode: videoModes && modeKey ? modeKey : null };
}

export interface ChannelModelEndpointInput {
  capability: ChannelCapability;
  executionConfig: Pick<ExecutionConfig, "endpoints">;
  baseUrl: string;
  /** 本次是否带参考图（image 且有参考图时优先选择 image.edits） */
  hasRefImages?: boolean;
}

export interface ChannelModelEndpointResolution {
  endpointKey: string;
  /** 配置的原始端点值（未配置时为空串） */
  endpointPath: string;
  /** 拼接后的完整请求地址（未配置时为空串） */
  url: string;
}

/** 按规则 15 选择本次生成端点并拼出完整地址 */
export function resolveChannelModelEndpoint(input: ChannelModelEndpointInput): ChannelModelEndpointResolution {
  const endpoints = input.executionConfig.endpoints ?? {};
  let endpointKey: string;
  if (input.capability === "image") {
    const editsPath = String(endpoints["image.edits"] ?? "").trim();
    endpointKey = input.hasRefImages && editsPath ? "image.edits" : "image.generations";
  } else if (input.capability === "video") {
    endpointKey = "video.generations";
  } else {
    endpointKey = "text.completions";
  }
  const endpointPath = String(endpoints[endpointKey] ?? "").trim();
  if (!endpointPath) return { endpointKey, endpointPath: "", url: "" };
  const baseUrl = String(input.baseUrl || "").replace(/\/+$/, "");
  const url = /^https?:\/\//i.test(endpointPath)
    ? endpointPath
    : `${baseUrl}${endpointPath.startsWith("/") ? "" : "/"}${endpointPath}`;
  return { endpointKey, endpointPath, url };
}

export interface ChannelModelPollUrlInput {
  baseUrl: string;
  upstreamTaskId: string;
  upstreamModelKey?: string;
  protocol: string;
  /** 渠道模型 executionConfig.endpoints 中对应的 *.poll 配置值 */
  endpointValue?: string | null;
}

/** 轮询地址解析：配置值支持绝对地址（替换占位符）、含占位符路径、纯路径段；为空回落协议默认轮询端点 */
export function resolveChannelModelPollUrl(input: ChannelModelPollUrlInput): string {
  const base = String(input.baseUrl || "").replace(/\/+$/, "");
  const fill = (path: string) =>
    path.replace(/\{([^}]+)\}/g, (_, name: string) =>
      name === "model" ? (input.upstreamModelKey ?? "") : input.upstreamTaskId,
    );
  const custom = String(input.endpointValue ?? "").trim();
  if (custom) {
    if (/^https?:\/\//i.test(custom)) return fill(custom);
    if (/\{[^}]+\}/.test(custom)) return `${base}${custom.startsWith("/") ? "" : "/"}${fill(custom)}`;
    return `${base}${custom.startsWith("/") ? "" : "/"}${custom}/${input.upstreamTaskId}`;
  }
  const protocol = protocolById(input.protocol);
  const pollKey = protocol?.capability === "video" ? "video.poll" : protocol?.capability === "image" ? "image.poll" : "";
  const fallback = protocol?.endpoints.find((ep) => ep.key === pollKey)?.default ?? "/tasks/{task_id}";
  return fill(`${base}${fallback.startsWith("/") ? "" : "/"}${fallback}`);
}

export function buildChannelModelPreview(draft: ChannelModelPreviewInput): ChannelModelPreview {
  const rawSchema = draft.paramSchema || defaultChannelSchema(draft.capability, draft.upstreamModelKey);
  const schema = materializeParamSchema(draft.capability, rawSchema);
  const canonicalAll = CANONICAL_FIELDS[draft.capability] ?? [];
  const managedKeys = new Set(canonicalAll.filter((c) => c.managedByModes).map((c) => c.key));
  const fields = (schema.fields ?? []).filter((f) => !managedKeys.has(f.key));
  const values: Record<string, unknown> = {};
  for (const f of fields) values[f.key] = sampleValueForField(f);
  const videoModes = draft.capability === "video" ? draftVideoModes(draft) : null;
  const modeKey = videoModes ? resolvePreviewVideoMode(videoModes, draft.previewVideoMode) : "";
  if (videoModes && modeKey) {
    for (const sourceKey of videoModeSources(modeKey)) {
      const count = videoModeSampleCount(videoModes, modeKey, sourceKey);
      if (count > 0) values[sourceKey] = sampleRefValueForSource(sourceKey, count);
    }
  }
  const prompt = draft.capability === "text" ? "用三句话介绍杭州的秋天。" : "一只在窗边打盹的橘猫，电影感光线";
  const constantsWarnings: string[] = [];
  let constants: Record<string, unknown> = {};
  const constantsText = draft.constantsText ?? JSON.stringify(draft.executionConfig.constants ?? {}, null, 2);
  if (constantsText.trim()) {
    try {
      const parsed: unknown = JSON.parse(constantsText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) constants = parsed as Record<string, unknown>;
      else constantsWarnings.push("固定字段必须是 JSON 对象。");
    } catch {
      constantsWarnings.push("固定字段 JSON 无法解析，预览已忽略。");
    }
  }
  const hasRefImages = fields.some((f) => f.key === "refImages");
  const textCapabilities =
    draft.capability === "text"
      ? normalizeTextCapabilities(draft.textCapabilities, { protocol: draft.protocol }) ?? defaultTextCapabilities()
      : null;
  const textRefs: ResolvedTextMedia | undefined = textCapabilities
    ? {
        ...(textCapabilities.input.images.maxImages > 0 ? { images: ["https://example.test/ref.png"] } : {}),
        ...(textCapabilities.input.videos.maxVideos > 0 ? { videos: ["https://example.test/ref.mp4"] } : {}),
        ...(textCapabilities.input.audios.maxAudios > 0
          ? {
              audios: [
                textCapabilities.request.audioInput === "input_audio"
                  ? { data: "<base64>", format: "wav" as const }
                  : "https://example.test/ref.wav",
              ],
            }
          : {}),
      }
    : undefined;
  const resolvedEndpoint = resolveReferenceEndpoint(draft.capability, draft.executionConfig, hasRefImages);
  const built = buildChannelModelRequestBody({
    capability: draft.capability,
    protocol: draft.protocol,
    upstreamModelKey: draft.upstreamModelKey,
    paramSchema: schema,
    videoModes: draft.videoModes,
    textCapabilities,
    executionConfig: draft.executionConfig,
    videoMode: modeKey || null,
    prompt,
    values,
    constants,
    refs: textRefs,
    thinkingLevel: "auto",
    endpointKey: resolvedEndpoint.endpointKey,
    hasRefImages,
  });
  const resolved = resolveChannelModelEndpoint({
    capability: draft.capability,
    executionConfig: draft.executionConfig,
    baseUrl: draft.baseUrl,
    hasRefImages,
  });
  const summaryParts: string[] = [];
  if (videoModes && modeKey) summaryParts.push(`videoMode=${modeKey}（${videoModeLabel(modeKey)}）`);
  for (const f of fields) {
    const v = values[f.key];
    summaryParts.push(`${f.key}=${Array.isArray(v) ? `[${v.length} 项]` : String(v)}`);
  }
  if (videoModes && modeKey) {
    for (const sourceKey of videoModeSources(modeKey)) {
      const arr = (values[sourceKey] as unknown[] | undefined) ?? [];
      summaryParts.push(`${sourceKey}=[${arr.length} 项]`);
    }
  }
  const sampleSummary = summaryParts.join(" · ");
  const refDelivery = normalizeRefDelivery(draft.executionConfig.refDelivery);
  const textAudioEnabled = draft.capability === "text" && (textCapabilities?.input.audios.maxAudios ?? 0) > 0;
  const audioDeliveryInactive =
    draft.capability === "text" && (!textAudioEnabled || textCapabilities?.request.audioInput === "input_audio");
  const refDeliverySummary = resolvedEndpoint.referenceFormat === "multipart"
    ? "文件类参考素材：multipart/form-data 文件 Part（存储后端流式直传，不使用 URL / Base64）"
    : refDeliveryKindsFor(draft.capability).map((kind) => {
      if (audioDeliveryInactive && kind === "audio") {
        const reason = textAudioEnabled ? "input_audio 始终读取原始字节" : "音频理解未开启";
        return `${REF_KIND_LABELS[kind]}：不生效（${reason}）`;
      }
      const configured = refDelivery[kind];
      const effective = REF_DELIVERY_SHORT_LABELS[refDeliveryKind(configured, draft.systemRefDelivery)];
      return `${REF_KIND_LABELS[kind]}：${configured === "inherit" ? `跟随系统（${effective}）` : `覆盖为 ${effective}`}`;
    }).join(" · ");
  return {
    url: resolved.url || "（未配置端点）",
    method: "POST",
    endpointKey: resolved.endpointKey,
    format: built.format,
    body: built.body,
    parts: built.parts,
    warnings: [...constantsWarnings, ...built.warnings],
    sampleSummary,
    refDeliverySummary,
    videoMode: built.videoMode,
    modelName: draft.upstreamModelKey || "未命名渠道模型",
  };
}

// ── 用户模型目录 DTO 与提交校验（规则 13、17） ──

export interface CatalogOption {
  id: string;
  name: string;
  description: string;
  tags: string[];
  schema: ParamSchema;
  videoModes: VideoModes | null;
  textCapabilities: PublicTextCapabilities | null;
}

export interface PublicModelCatalogEntry {
  code: string;
  name: string;
  capability: ChannelCapability;
  description: string;
  options: CatalogOption[];
}

export interface VideoMaterialCounts {
  images: number;
  videos: number;
  audios: number;
}

export function videoMaterialCounts(refs: {
  refImages?: readonly unknown[] | null;
  refVideos?: readonly unknown[] | null;
  refAudios?: readonly unknown[] | null;
}): VideoMaterialCounts {
  return {
    images: refs.refImages?.length ?? 0,
    videos: refs.refVideos?.length ?? 0,
    audios: refs.refAudios?.length ?? 0,
  };
}

/** 交集 videoModes 中前台已有入口（status=live）的模式，保持 supported 顺序 */
export function liveVideoModeKeys(videoModes: VideoModes | null | undefined): string[] {
  return (videoModes?.supported ?? []).filter((key) => videoModeByKey(key)?.status === "live");
}

/** 按规则 13 校验给定视频模式与素材数量是否匹配（omni_reference 不强制至少一项素材） */
export function videoModeMatchesMaterials(
  modeKey: string,
  videoModes: VideoModes | null | undefined,
  counts: VideoMaterialCounts,
): boolean {
  const mode = videoModeByKey(modeKey);
  if (!mode || mode.status !== "live") return false;
  if (modeKey === "text_to_video") return counts.images === 0 && counts.videos === 0 && counts.audios === 0;
  if (modeKey === "image_to_video") return counts.images === 1 && counts.videos === 0 && counts.audios === 0;
  if (modeKey === "first_last_frame") return counts.images === 2 && counts.videos === 0 && counts.audios === 0;
  if (modeKey === "omni_reference") {
    const max = videoModeMaxImages(videoModes, modeKey);
    return counts.images <= max;
  }
  const sources = videoModeSources(modeKey);
  if (counts.images > 0 && !sources.includes("refImages")) return false;
  if (counts.videos > 0 && !sources.includes("refVideos")) return false;
  if (counts.audios > 0 && !sources.includes("refAudios")) return false;
  for (const role of videoModeRoles(modeKey)) {
    if (!role.required) continue;
    const count = role.source === "refImages" ? counts.images : role.source === "refVideos" ? counts.videos : counts.audios;
    if (count <= 0) return false;
  }
  return true;
}

/** 前台选择器可用性：无素材时仅文生视频可选，全能参考需至少一项素材 */
export function videoModeSelectableForMaterials(
  modeKey: string,
  videoModes: VideoModes | null | undefined,
  counts: VideoMaterialCounts,
): boolean {
  if (modeKey === "omni_reference" && counts.images + counts.videos + counts.audios === 0) return false;
  return videoModeMatchesMaterials(modeKey, videoModes, counts);
}

/**
 * 前台视频模式回退（规则 17）：期望值可用则保留；否则按 交集 default（可用时）→ 当前素材可用模式 → 文生视频 顺序解析。
 * 无可选模式时返回 null（界面应提示无可用视频模式并禁用生成）。
 */
export function resolveDisplayVideoMode(
  videoModes: VideoModes | null | undefined,
  desired: string | null | undefined,
  counts: VideoMaterialCounts,
): string | null {
  const live = liveVideoModeKeys(videoModes);
  if (!live.length) return null;
  const selectable = live.filter((key) => videoModeSelectableForMaterials(key, videoModes, counts));
  if (desired && selectable.includes(desired)) return desired;
  const def = videoModes?.default ?? "";
  if (selectable.includes(def)) return def;
  if (selectable.includes("text_to_video")) return "text_to_video";
  return selectable[0] ?? null;
}

export type VideoSubmissionResolution =
  | { ok: true; videoMode: string }
  | { ok: false; reason: "modes_empty" | "invalid_mode" | "materials" };

/** 按规则 13 校验提交的视频模式（省略取交集 default，且必须是 live 模式并匹配素材数量） */
export function resolveVideoSubmissionMode(
  videoModes: VideoModes | null | undefined,
  requested: string | null | undefined,
  counts: VideoMaterialCounts,
): VideoSubmissionResolution {
  const live = liveVideoModeKeys(videoModes);
  if (!live.length) return { ok: false, reason: "modes_empty" };
  let mode: string;
  if (requested !== undefined && requested !== null) {
    if (!live.includes(requested)) return { ok: false, reason: "invalid_mode" };
    mode = requested;
  } else {
    const def = videoModes?.default ?? "";
    if (!live.includes(def)) return { ok: false, reason: "modes_empty" };
    mode = def;
  }
  if (!videoModeMatchesMaterials(mode, videoModes, counts)) return { ok: false, reason: "materials" };
  return { ok: true, videoMode: mode };
}

/** 可作为前台参数提交的字段（排除由视频模式管理的字段与素材字段） */
export function parameterFieldsOf(schema: ParamSchema | null | undefined): ParamField[] {
  return (schema?.fields ?? []).filter((field) => !field.managedByModes && !isRefField(field));
}

export function schemaAllowsRefImages(schema: ParamSchema | null | undefined): boolean {
  return schemaFieldByKey(schema, "refImages") !== null;
}

function validParamValue(field: ParamField, value: unknown): boolean {
  if (field.type === "switch") return typeof value === "boolean";
  if (field.type === "number" || field.type === "slider") {
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
    if (field.min !== undefined && value < field.min) return false;
    if (field.max !== undefined && value > field.max) return false;
    return true;
  }
  if (field.type === "text" || field.type === "textarea") {
    if (typeof value !== "string") return false;
    if (typeof field.maxLength === "number" && characterLength(value) > field.maxLength) return false;
    return true;
  }
  if (field.type === "refImages" || field.type === "refVideos" || field.type === "refAudios") {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
  }
  const options = Array.isArray(field.options) ? field.options : [];
  if (options.length > 0) return options.some((option) => option === value);
  return typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

export interface ParamNormalizationResult {
  ok: boolean;
  /** 规范化后的字段值（缺失字段已应用 schema 默认值） */
  values: Record<string, unknown>;
  /** 校验失败时的字段 key */
  field?: string;
}

/** 按选项交集 schema 严格校验并规范化参数（规则 13：未知键、类型不符、越界、非法选项/布尔一律拒绝） */
export function normalizeSchemaParams(
  schema: ParamSchema | null | undefined,
  raw: Record<string, unknown>,
): ParamNormalizationResult {
  const fields = parameterFieldsOf(schema);
  const byKey = new Map(fields.map((field) => [field.key, field]));
  for (const key of Object.keys(raw)) {
    if (!byKey.has(key)) return { ok: false, values: {}, field: key };
  }
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    const has = Object.prototype.hasOwnProperty.call(raw, field.key);
    const value = has ? raw[field.key] : field.default;
    if (value === undefined) continue;
    if (!validParamValue(field, value)) return { ok: false, values: {}, field: field.key };
    values[field.key] = value;
  }
  return { ok: true, values };
}

// ── 校验（服务端与界面共用；返回第一个问题，界面本地化为提示文案） ──

export interface ValidationIssue {
  code: string;
  params?: Record<string, string | number>;
}

const CHANNEL_NAME_MAX = 64;
const CHANNEL_BASE_URL_MAX = 512;
const CHANNEL_API_KEY_MAX = 4096;
const CHANNEL_PROXY_URL_MAX = 512;
const CHANNEL_HEADERS_MAX = 32;
const CHANNEL_HEADER_NAME_MAX = 64;
const CHANNEL_HEADER_VALUE_MAX = 2048;
const FORBIDDEN_CHANNEL_HEADERS: ReadonlySet<string> = new Set(["host", "content-length", "transfer-encoding"]);
const HTTP_TOKEN_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const UPSTREAM_MODEL_KEY_MAX = 128;
const MAPPING_TARGET_MAX = 256;
const ENDPOINT_VALUE_MAX = 512;
const SIZE_CELL_MAX = 16384;
export const PUBLIC_MODEL_CODE_MAX = 64;
const PUBLIC_MODEL_CODE_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const PUBLIC_MODEL_NAME_MAX = 64;
export const PUBLIC_MODEL_DESCRIPTION_MAX = 200;
const OPTION_NAME_MAX = 40;
export const OPTION_SORT_MIN = 1;
export const OPTION_SORT_MAX = 9999;
export const ROUTE_PRIORITY_MIN = 1;
export const ROUTE_PRIORITY_MAX = 9999;
export const ROUTE_WEIGHT_MIN = 1;
export const ROUTE_WEIGHT_MAX = 1000000;

function isHttpUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function issue(code: string, params?: Record<string, string | number>): ValidationIssue {
  return params ? { code, params } : { code };
}

export interface ChannelFieldsInput {
  name: string;
  baseUrl: string;
  apiKey?: string;
  proxyUrl?: string;
  headers?: ChannelHeader[];
}

/** 渠道字段校验（规则 5）；不检查数据库唯一性（渠道名不唯一）。 */
export function validateChannelFields(input: ChannelFieldsInput, mode: "create" | "update"): ValidationIssue | null {
  const name = String(input.name ?? "").trim();
  if (!name) return issue("name.required");
  if (name.length > CHANNEL_NAME_MAX) return issue("name.too_long", { max: CHANNEL_NAME_MAX });
  const baseUrl = String(input.baseUrl ?? "").trim();
  if (baseUrl.length > CHANNEL_BASE_URL_MAX) return issue("base_url.too_long", { max: CHANNEL_BASE_URL_MAX });
  if (!isHttpUrl(baseUrl)) return issue("base_url.invalid");
  const apiKey = String(input.apiKey ?? "").trim();
  if (mode === "create" && !apiKey) return issue("api_key.required");
  if (apiKey.length > CHANNEL_API_KEY_MAX) return issue("api_key.too_long");
  const proxyUrl = String(input.proxyUrl ?? "").trim();
  if (proxyUrl.length > CHANNEL_PROXY_URL_MAX) return issue("proxy_url.too_long", { max: CHANNEL_PROXY_URL_MAX });
  if (proxyUrl && !isHttpUrl(proxyUrl)) return issue("proxy_url.invalid");
  const headers = input.headers ?? [];
  if (!Array.isArray(headers)) return issue("headers.format");
  if (headers.length > CHANNEL_HEADERS_MAX) return issue("headers.too_many", { max: CHANNEL_HEADERS_MAX });
  for (const header of headers) {
    if (!header || typeof header !== "object") return issue("headers.format");
    const headerName = typeof header.name === "string" ? header.name.trim() : "";
    const headerValue = typeof header.value === "string" ? header.value : "";
    if (!headerName || headerName.length > CHANNEL_HEADER_NAME_MAX || !HTTP_TOKEN_PATTERN.test(headerName)) {
      return issue("headers.name_invalid", { name: headerName || "?" });
    }
    if (FORBIDDEN_CHANNEL_HEADERS.has(headerName.toLowerCase())) {
      return issue("headers.name_forbidden", { name: headerName });
    }
    if (headerValue.length > CHANNEL_HEADER_VALUE_MAX || /[\r\n]/.test(headerValue)) {
      return issue("headers.value_invalid", { name: headerName });
    }
  }
  return null;
}

/** 「自定义请求头（JSON）」文本框：解析后须为 { name, value }[] */
export function parseChannelHeadersText(text: string): { headers: ChannelHeader[] } | { error: ValidationIssue } {
  const raw = text.trim();
  if (!raw) return { headers: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: issue("headers.format") };
  }
  if (!Array.isArray(parsed)) return { error: issue("headers.format") };
  const headers: ChannelHeader[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: issue("headers.format") };
    const record = item as Record<string, unknown>;
    if (typeof record.name !== "string" || typeof record.value !== "string") return { error: issue("headers.format") };
    headers.push({ name: record.name, value: record.value });
  }
  return { headers };
}

export interface ChannelCatalogPick {
  key: string;
  capability: ChannelCapability;
}

/** 选择上游模型批量应用的入参（规则 6） */
export interface CatalogSelectionInput {
  add: ChannelCatalogPick[];
  remove: string[];
}

export interface ChannelModelWriteInput {
  upstreamModelKey: string;
  capability: ChannelCapability;
  protocol: string;
  enabled: boolean;
  paramSchema: ParamSchema;
  videoModes?: VideoModes | null;
  textCapabilities?: TextModelCapabilities | null;
  executionConfig: ExecutionConfig;
}

function validateParamSchema(
  capability: ChannelCapability,
  schema: unknown,
): ValidationIssue | null {
  if (!isRecord(schema) || schema.version !== 1 || !Array.isArray(schema.fields)) return issue("param.schema_invalid");
  const canonicalByKey = new Map(schemaCanonicalFields(capability).map((f) => [f.key, f]));
  const seen = new Set<string>();
  for (const raw of schema.fields) {
    if (!isRecord(raw)) return issue("param.schema_invalid");
    const field = raw as unknown as ParamField;
    const key = typeof field.key === "string" ? field.key : "";
    const label = typeof field.label === "string" && field.label ? field.label : key;
    const canonical = canonicalByKey.get(key);
    if (!canonical) return issue("param.field_invalid", { key: key || "?" });
    if (seen.has(key)) return issue("param.field_duplicate", { key });
    seen.add(key);
    if (field.type !== canonical.type) return issue("param.type_invalid", { field: label });
    if (field.type === "select" || field.type === "segmented") {
      const options = Array.isArray(field.options) ? field.options : [];
      if (!options.length) return issue("param.options_empty", { field: label });
      const validOption = (o: unknown) =>
        (typeof o === "string" && o.trim().length > 0) || (typeof o === "number" && Number.isInteger(o) && o > 0);
      if (capability === "image" && key === "ratio") {
        const validImageRatio = (o: unknown) => isImageAutoRatio(o) || isCanonicalRatioKey(o);
        if (!options.every(validImageRatio)) return issue("param.options_invalid", { field: label });
      } else if (!options.every(validOption)) {
        return issue("param.options_invalid", { field: label });
      }
      for (let i = 0; i < options.length; i += 1) {
        for (let j = i + 1; j < options.length; j += 1) {
          if (sameOption(options[i], options[j])) return issue("param.options_duplicate", { field: label });
        }
      }
      if (!options.some((o) => sameOption(o, field.default))) return issue("param.default_invalid", { field: label });
    } else if (field.type === "slider" || field.type === "number") {
      const nums = [field.min, field.max, field.default];
      if (!nums.every((v) => typeof v === "number" && Number.isFinite(v))) return issue("param.range_invalid", { field: label });
      if ((field.min as number) > (field.max as number)) return issue("param.range_invalid", { field: label });
      if ((field.default as number) < (field.min as number) || (field.default as number) > (field.max as number)) {
        return issue("param.range_invalid", { field: label });
      }
      if (!(typeof field.step === "number" && Number.isFinite(field.step) && field.step > 0)) {
        return issue("param.step_invalid", { field: label });
      }
      if (field.unit !== undefined && typeof field.unit !== "string") {
        return issue("param.schema_invalid");
      }
    } else if (field.type === "switch") {
      if (typeof field.default !== "boolean") return issue("param.default_invalid", { field: label });
    } else if (field.type === "refImages" || field.type === "refVideos" || field.type === "refAudios") {
      // 参考素材字段无额外参数约束
    } else {
      return issue("param.schema_invalid");
    }
  }
  if (schema.customFields !== undefined) {
    if (!Array.isArray(schema.customFields)) return issue("param.schema_invalid");
    for (const raw of schema.customFields) {
      if (!isRecord(raw)) return issue("param.schema_invalid");
      const fieldIssues = validateCustomParamField(raw as CustomParamFieldInputLike);
      if (fieldIssues.length > 0) return fieldIssues[0]!;
      const key = typeof raw.key === "string" ? raw.key.trim() : "";
      if (seen.has(key)) return issue("param.field_duplicate", { key });
      seen.add(key);
    }
  }
  if (schema.fieldOrder !== undefined) {
    if (!Array.isArray(schema.fieldOrder)) return issue("param.field_order_invalid");
    const orderSeen = new Set<string>();
    for (const rawKey of schema.fieldOrder) {
      if (
        typeof rawKey !== "string" ||
        !seen.has(rawKey) ||
        orderSeen.has(rawKey)
      ) {
        return issue("param.field_order_invalid");
      }
      orderSeen.add(rawKey);
    }
    if (orderSeen.size !== seen.size) return issue("param.field_order_invalid");
  }
  return null;
}

/** 视频模式校验（规则 6）：video 必填；supported 非空；default ∈ supported；可配置上限为范围内的整数（缺省取声明默认） */
export function validateVideoModesInput(capability: ChannelCapability, raw: unknown): ValidationIssue | null {
  if (capability !== "video") {
    if (raw !== undefined && raw !== null) return issue("video.modes_not_allowed");
    return null;
  }
  if (!isRecord(raw)) return issue("video.modes_required");
  const supportedRaw = Array.isArray(raw.supported) ? raw.supported : [];
  const supported = supportedRaw.filter((k): k is string => typeof k === "string" && Boolean(videoModeByKey(k)));
  if (!supported.length) return issue("video.modes_required");
  if (typeof raw.default !== "string" || !supported.includes(raw.default)) return issue("video.default_invalid");
  const limits = isRecord(raw.limits) ? raw.limits : {};
  for (const key of uniqueValues(supported)) {
    const mode = videoModeByKey(key);
    if (!mode || mode.imageLimit.kind !== "configurable") continue;
    const entry = limits[key];
    const current = entry !== undefined ? Number(isRecord(entry) ? entry.maxImages : undefined) : mode.imageLimit.default;
    if (!Number.isInteger(current) || current < mode.imageLimit.min || current > mode.imageLimit.max) {
      return issue("video.limit_invalid", { mode: mode.label, min: mode.imageLimit.min, max: mode.imageLimit.max });
    }
  }
  return null;
}

/** 按能力、字段与协议素材布局约束映射行可选结构（规则 6）；referenceFormat 为引用端点有效请求体格式 */
export function mappingKindOptionsFor(
  capability: ChannelCapability,
  fieldKey: string,
  referenceLayout: ProtocolReferenceLayout = "field",
  referenceFormat: RequestBodyFormat = "json",
): string[] {
  if (referenceFormat === "multipart" && referenceLayout === "field") {
    if (fieldKey === "refImages") {
      if (capability === "image") return ["file[]"];
      if (capability === "video") return ["byVideoMode", "file[]", "file-pair"];
    }
    if (fieldKey === "refVideos" && capability === "video") return ["byVideoMode", "file[]"];
    if (fieldKey === "refAudios" && capability === "video") return ["byVideoMode", "file[]"];
  }
  if (fieldKey === "refImages") {
    if (capability === "image") return ["array", "array[].image_url", "slot:first"];
    if (referenceLayout === "content") return ["content[]"];
    return ["array", "array[].image_url", "slot:first", "pair", "byVideoMode"];
  }
  if (fieldKey === "refVideos" && capability === "video") {
    if (referenceLayout === "content") return ["content[]"];
    return ["byVideoMode", "array"];
  }
  if (fieldKey === "refAudios" && capability === "video") {
    if (referenceLayout === "content") return ["content[]"];
    return ["byVideoMode", "array"];
  }
  return ["single"];
}

function isSafePartName(name: string): boolean {
  return isSafeMappingPath(name) && !/[\r\n]/.test(name) && name.length <= MAPPING_TARGET_MAX;
}

function validateMapping(
  raw: unknown,
  capability: ChannelCapability,
  capabilityFields: ReadonlySet<string>,
  referenceLayout: ProtocolReferenceLayout,
  referenceFormat: RequestBodyFormat = "json",
): ValidationIssue | null {
  if (!isRecord(raw)) return issue("exec.mappings_invalid");
  const m = raw as unknown as ExecutionMapping;
  const source = typeof m.source === "string" ? m.source : "";
  if (!capabilityFields.has(source)) return issue("exec.mapping_source_invalid", { source: source || "?" });
  const allowed = mappingKindOptionsFor(capability, source, referenceLayout, referenceFormat);
  const kind = typeof m.kind === "string" ? m.kind : "";
  if (!allowed.includes(kind)) {
    if (kind === "content[]" && REF_SOURCE_KEYS.has(source)) return issue("exec.content_layout_invalid", { source });
    return issue("exec.mapping_kind_invalid", { source });
  }
  if (m.target !== undefined && typeof m.target !== "string") return issue("exec.mapping_target_invalid", { source });
  const target = typeof m.target === "string" ? m.target.trim() : "";
  if (target.length > MAPPING_TARGET_MAX) return issue("exec.mapping_target_too_long", { source });
  if (target && !isSafePartName(target)) return issue("exec.mapping_target_invalid", { source });
  if (kind === "pair" || kind === "file-pair") {
    const pair = m.pair;
    if (!Array.isArray(pair) || pair.length !== 2 || pair.some((p) => typeof p !== "string")) {
      return issue("exec.mapping_pair_invalid", { source });
    }
    if (kind === "pair") {
      if (pair.some((p) => !isSafePartName(p.trim()))) {
        return issue("exec.mapping_target_invalid", { source });
      }
    } else if (pair.some((p) => p.trim() && !isSafePartName(p.trim()))) {
      return issue("exec.mapping_target_invalid", { source });
    }
  }
  if (kind === "file[]" && m.singleTarget !== undefined) {
    if (typeof m.singleTarget !== "string" || (m.singleTarget.trim() && !isSafePartName(m.singleTarget.trim()))) {
      return issue("exec.mapping_target_invalid", { source });
    }
  }
  if (kind === "byVideoMode") {
    if (!isRecord(m.byVideoMode)) return issue("exec.mapping_branch_invalid", { source });
    const branchKinds = allowed.filter((k) => k !== "byVideoMode");
    for (const [modeKey, branch] of Object.entries(m.byVideoMode as Record<string, unknown>)) {
      if (!modeKey || !videoModeByKey(modeKey) || !isRecord(branch)) return issue("exec.mapping_branch_invalid", { source });
      const b = branch as Record<string, unknown>;
      const branchKind = b.kind === undefined || b.kind === "" ? "array" : b.kind;
      if (typeof branchKind !== "string" || !branchKinds.includes(branchKind)) {
        return issue("exec.mapping_branch_invalid", { source });
      }
      if (typeof b.target !== "string") return issue("exec.mapping_branch_invalid", { source });
      const branchTarget = b.target.trim();
      if (branchTarget.length > MAPPING_TARGET_MAX) return issue("exec.mapping_branch_invalid", { source });
      if (branchTarget && !isSafePartName(branchTarget)) return issue("exec.mapping_target_invalid", { source });
      if (branchKind === "pair" || branchKind === "file-pair") {
        if (!Array.isArray(b.pair) || b.pair.length !== 2 || b.pair.some((p) => typeof p !== "string")) {
          return issue("exec.mapping_branch_invalid", { source });
        }
        if (branchKind === "pair") {
          if (b.pair.some((p) => !isSafePartName((p as string).trim()))) {
            return issue("exec.mapping_target_invalid", { source });
          }
        } else if (b.pair.some((p) => (p as string).trim() && !isSafePartName((p as string).trim()))) {
          return issue("exec.mapping_target_invalid", { source });
        }
      }
      if (branchKind === "file[]" && b.singleTarget !== undefined) {
        if (typeof b.singleTarget !== "string" || (b.singleTarget.trim() && !isSafePartName(b.singleTarget.trim()))) {
          return issue("exec.mapping_branch_invalid", { source });
        }
      }
    }
  }
  if (m.valueMap !== undefined) {
    if (
      !isRecord(m.valueMap) ||
      Object.entries(m.valueMap as Record<string, unknown>).some(
        ([key, value]) => typeof value !== "string" || UNSAFE_PATH_SEGMENTS.has(key),
      )
    ) {
      return issue("exec.mapping_value_map_invalid", { source });
    }
  }
  if (m.omitFalse !== undefined && typeof m.omitFalse !== "boolean") return issue("exec.mappings_invalid");
  if (source === "ratio") {
    const sizeMode = m.sizeMode;
    if (sizeMode !== undefined && sizeMode !== "ratio" && sizeMode !== "pixels") return issue("exec.mappings_invalid");
    if (sizeMode === "pixels") {
      if (m.sizeTable !== undefined && !isRecord(m.sizeTable)) return issue("exec.size_table_empty");
      if (mappingHasTarget(m)) {
        const table = isRecord(m.sizeTable) ? (m.sizeTable as Record<string, unknown>) : {};
        let cells = 0;
        for (const [res, row] of Object.entries(table)) {
          if (!isRecord(row)) return issue("exec.size_cell_invalid", { cell: `${res}` });
          for (const [ratio, cell] of Object.entries(row)) {
            if (!isCanonicalRatioKey(ratio)) {
              return issue("exec.size_cell_invalid", { cell: `${res.toUpperCase()} ${ratio}` });
            }
            if (!isRecord(cell)) return issue("exec.size_cell_invalid", { cell: `${res.toUpperCase()} ${ratio}` });
            const width = (cell as Record<string, unknown>).width;
            const height = (cell as Record<string, unknown>).height;
            if (
              typeof width !== "number" || typeof height !== "number" ||
              !Number.isInteger(width) || !Number.isInteger(height) ||
              width < 1 || width > SIZE_CELL_MAX || height < 1 || height > SIZE_CELL_MAX
            ) {
              return issue("exec.size_cell_invalid", { cell: `${res.toUpperCase()} ${ratio}` });
            }
            cells += 1;
          }
        }
        if (cells === 0) return issue("exec.size_table_empty");
      }
    }
  }
  return null;
}

function validateExecutionConfigInput(
  capability: ChannelCapability,
  protocolId: string,
  config: unknown,
): ValidationIssue | null {
  if (!isRecord(config) || config.version !== 1) return issue("exec.config_invalid");
  const protocol = protocolById(protocolId);
  const endpointKeys = new Set((protocol?.endpoints ?? []).map((e) => e.key));
  const endpoints = config.endpoints;
  if (!isRecord(endpoints)) return issue("exec.endpoints_invalid");
  for (const [key, value] of Object.entries(endpoints)) {
    if (!endpointKeys.has(key)) return issue("exec.endpoint_key_invalid", { key });
    if (typeof value !== "string") return issue("exec.endpoint_value_invalid", { key });
    const trimmed = value.trim();
    if (trimmed.length > ENDPOINT_VALUE_MAX) return issue("exec.endpoint_value_invalid", { key });
    if (trimmed && !/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("/")) {
      return issue("exec.endpoint_value_invalid", { key });
    }
  }
  const requestFormats = config.requestFormats;
  if (requestFormats !== undefined) {
    if (!isRecord(requestFormats)) return issue("exec.request_formats_invalid");
    const allowedFormats = new Set(
      (protocol?.endpoints ?? []).filter((ep) => ep.allowMultipart).map((ep) => ep.key),
    );
    for (const [key, format] of Object.entries(requestFormats)) {
      if (!allowedFormats.has(key) || (format !== "json" && format !== "multipart")) {
        return issue("exec.request_formats_invalid");
      }
    }
  }
  const constants = config.constants;
  if (!isRecord(constants)) return issue("exec.constants_invalid");
  const refDelivery = config.refDelivery;
  if (refDelivery !== undefined && !isRecord(refDelivery)) return issue("exec.ref_delivery_invalid");
  const mappings = config.mappings;
  if (!Array.isArray(mappings)) return issue("exec.mappings_invalid");
  const capabilityFields = new Set((CANONICAL_FIELDS[capability] ?? []).map((f) => f.key));
  const seenSources = new Set<string>();
  const referenceLayout: ProtocolReferenceLayout = protocol?.referenceLayout ?? "field";
  const { referenceFormat } = resolveReferenceEndpoint(capability, {
    endpoints: endpoints as Record<string, string>,
    requestFormats: requestFormats as Record<string, RequestBodyFormat> | undefined,
  });
  for (const raw of mappings) {
    const result = validateMapping(raw, capability, capabilityFields, referenceLayout, referenceFormat);
    if (result) return result;
    const source = (raw as ExecutionMapping).source;
    if (seenSources.has(source)) return issue("exec.mapping_source_duplicate", { source });
    seenSources.add(source);
  }
  return null;
}

/** 内置映射写入的请求体顶层字段名（取路径首段；pair 取两个目标；byVideoMode 取每个分支；content[] 项内 target 不占顶层） */
function builtinMappingTopLevelNames(mappings: readonly ExecutionMapping[] | null | undefined): string[] {
  const names: string[] = [];
  const addPath = (path: unknown) => {
    if (typeof path !== "string") return;
    const first = mappingPathParts(path)[0];
    if (first && !UNSAFE_PATH_SEGMENTS.has(first)) names.push(first);
  };
  for (const m of mappings ?? []) {
    if (!m || typeof m !== "object") continue;
    if (m.kind === "content[]") continue;
    if (m.kind === "byVideoMode") {
      for (const branch of Object.values(m.byVideoMode ?? {})) {
        if (!branch || typeof branch !== "object") continue;
        if (branch.kind === "pair" || branch.kind === "file-pair") {
          if (Array.isArray(branch.pair)) branch.pair.forEach(addPath);
        } else {
          if (branch.kind === "file[]" && typeof branch.singleTarget === "string" && branch.singleTarget.trim()) {
            addPath(branch.singleTarget);
          }
          addPath(branch.target);
        }
      }
      continue;
    }
    if (m.kind === "pair" || m.kind === "file-pair") {
      if (Array.isArray(m.pair)) m.pair.forEach(addPath);
      continue;
    }
    if (m.kind === "file[]" && typeof m.singleTarget === "string" && m.singleTarget.trim()) {
      addPath(m.singleTarget);
    }
    addPath(m.target);
  }
  return names;
}

/** 自定义参数 key 与固定字段 / 内置映射顶层目标 / 文本保留键的冲突校验（规则 3 / 文本能力 Spec 5.2） */
function validateCustomParamKeyConflicts(
  schema: ParamSchema,
  executionConfig: ExecutionConfig,
  capability: ChannelCapability,
  textCapabilities: TextModelCapabilities | null,
): ValidationIssue | null {
  const customKeys = new Set<string>();
  for (const raw of Array.isArray(schema?.customFields) ? schema.customFields : []) {
    if (raw && typeof raw.key === "string" && raw.key.trim()) customKeys.add(raw.key.trim());
  }
  const reserved = capability === "text" && textCapabilities
    ? new Set(textReservedKeys(textCapabilities.thinking))
    : new Set<string>();
  for (const key of customKeys) {
    if (reserved.has(key)) return issue("custom_param.key_reserved", { key });
  }
  const constants = isRecord(executionConfig.constants) ? executionConfig.constants : {};
  for (const key of Object.keys(constants)) {
    if (key && reserved.has(key)) return issue("exec.constants_reserved", { key });
  }
  if (!customKeys.size) return null;
  for (const key of Object.keys(constants)) {
    if (key && customKeys.has(key)) return issue("custom_param.key_conflict", { key });
  }
  for (const name of builtinMappingTopLevelNames(executionConfig.mappings)) {
    if (customKeys.has(name)) return issue("custom_param.key_conflict", { key: name });
  }
  return null;
}

/** 渠道模型整对象保存校验（规则 6）；数据库相关的唯一性与引用锁定由服务层判定。 */
function validateTextCapabilitiesInput(
  capability: ChannelCapability,
  raw: unknown,
  protocol: string,
): ValidationIssue | null {
  if (capability === "text") {
    const parsed = parseTextCapabilities(raw, { protocol });
    return parsed.ok ? null : issue("text_capabilities.invalid", { path: parsed.path });
  }
  if (raw === undefined || raw === null) return null;
  return issue("text_capabilities.invalid", { path: "textCapabilities" });
}

export function validateChannelModelFields(input: ChannelModelWriteInput): ValidationIssue | null {
  const key = String(input.upstreamModelKey ?? "").trim();
  if (!key) return issue("channel_model.key_required");
  if (key.length > UPSTREAM_MODEL_KEY_MAX) return issue("channel_model.key_too_long", { max: UPSTREAM_MODEL_KEY_MAX });
  if (!isChannelCapability(input.capability)) return issue("channel_model.capability_invalid");
  const protocol = protocolById(input.protocol);
  if (!protocol || protocol.capability !== input.capability) return issue("channel_model.protocol_invalid");
  const textIssue = validateTextCapabilitiesInput(input.capability, input.textCapabilities, protocol.id);
  if (textIssue) return textIssue;
  const schemaIssue = validateParamSchema(input.capability, input.paramSchema);
  if (schemaIssue) return schemaIssue;
  const videoIssue = validateVideoModesInput(input.capability, input.videoModes ?? null);
  if (videoIssue) return videoIssue;
  const execIssue = validateExecutionConfigInput(input.capability, protocol.id, input.executionConfig);
  if (execIssue) return execIssue;
  const textCapabilities =
    input.capability === "text" ? normalizeTextCapabilities(input.textCapabilities, { protocol: protocol.id }) : null;
  return validateCustomParamKeyConflicts(input.paramSchema, input.executionConfig, input.capability, textCapabilities);
}

export interface PublicRouteInput {
  id?: string;
  channelModelId: string;
  priority: number;
  weight: number;
  enabled: boolean;
}

export interface PublicOptionInput {
  id?: string;
  name: string;
  description: string;
  tags: string[];
  sortOrder: number;
  enabled: boolean;
  routes: PublicRouteInput[];
}

export interface PublicModelWriteInput {
  name: string;
  capability: ChannelCapability;
  enabled: boolean;
  description: string;
  options: PublicOptionInput[];
}

export interface PublicModelValidationLocation {
  issue: ValidationIssue;
  optionIndex: number | null;
  routeIndex: number | null;
}

/** 对外模型聚合保存的字段校验（规则 7），同时返回首个问题所在的选项/线路下标。 */
export function validatePublicModelFieldsWithLocation(
  input: PublicModelWriteInput,
): PublicModelValidationLocation | null {
  const atModel = (found: ValidationIssue): PublicModelValidationLocation => ({
    issue: found,
    optionIndex: null,
    routeIndex: null,
  });
  const name = String(input.name ?? "").trim();
  if (!name) return atModel(issue("public.name_required"));
  if (name.length > PUBLIC_MODEL_NAME_MAX) return atModel(issue("public.name_too_long", { max: PUBLIC_MODEL_NAME_MAX }));
  if (!isChannelCapability(input.capability)) return atModel(issue("public.capability_invalid"));
  if (String(input.description ?? "").trim().length > PUBLIC_MODEL_DESCRIPTION_MAX) {
    return atModel(issue("public.description_too_long", { max: PUBLIC_MODEL_DESCRIPTION_MAX }));
  }
  const optionNames = new Set<string>();
  const usedModels = new Set<string>();
  const options = input.options ?? [];
  for (let optionIndex = 0; optionIndex < options.length; optionIndex += 1) {
    const option = options[optionIndex];
    const atOption = (found: ValidationIssue): PublicModelValidationLocation => ({
      issue: found,
      optionIndex,
      routeIndex: null,
    });
    const optionName = String(option.name ?? "").trim();
    if (!optionName) return atOption(issue("option.name_required"));
    if (optionName.length > OPTION_NAME_MAX) return atOption(issue("option.name_too_long", { max: OPTION_NAME_MAX }));
    const nameKey = optionName.toLowerCase();
    if (optionNames.has(nameKey)) return atOption(issue("option.name_duplicate", { name: optionName }));
    optionNames.add(nameKey);
    if (String(option.description ?? "").trim().length > OPTION_DESC_MAX) {
      return atOption(issue("option.description_too_long", { max: OPTION_DESC_MAX }));
    }
    const tags = normalizeTags(option.tags);
    if (tags.length > OPTION_TAG_MAX_COUNT) return atOption(issue("option.tags_too_many", { max: OPTION_TAG_MAX_COUNT }));
    const longTag = tags.find((tag) => tag.length > OPTION_TAG_MAX_LENGTH);
    if (longTag) return atOption(issue("option.tag_too_long", { tag: longTag, max: OPTION_TAG_MAX_LENGTH }));
    if (!Number.isInteger(option.sortOrder) || option.sortOrder < OPTION_SORT_MIN || option.sortOrder > OPTION_SORT_MAX) {
      return atOption(issue("option.sort_invalid"));
    }
    const routes = option.routes ?? [];
    if (!routes.length) return atOption(issue("route.required", { option: optionName }));
    for (let routeIndex = 0; routeIndex < routes.length; routeIndex += 1) {
      const route = routes[routeIndex];
      const atRoute = (found: ValidationIssue): PublicModelValidationLocation => ({
        issue: found,
        optionIndex,
        routeIndex,
      });
      if (usedModels.has(route.channelModelId)) return atRoute(issue("route.duplicate_model"));
      usedModels.add(route.channelModelId);
      if (!Number.isInteger(route.priority) || route.priority < ROUTE_PRIORITY_MIN || route.priority > ROUTE_PRIORITY_MAX) {
        return atRoute(issue("route.priority_invalid"));
      }
      if (!Number.isInteger(route.weight) || route.weight < ROUTE_WEIGHT_MIN || route.weight > ROUTE_WEIGHT_MAX) {
        return atRoute(issue("route.weight_invalid"));
      }
    }
  }
  return null;
}

/** 对外模型聚合保存的请求内校验（规则 7）；编码唯一、渠道模型存在性与能力匹配等由服务层判定。 */
export function validatePublicModelFields(input: PublicModelWriteInput): ValidationIssue | null {
  return validatePublicModelFieldsWithLocation(input)?.issue ?? null;
}

/** 对外模型编码规范化：去空白并转小写 */
export function normalizePublicModelCode(code: string): string {
  return String(code ?? "").trim().toLowerCase();
}

/** 对外模型编码校验（规则 7） */
export function validatePublicModelCode(code: string): ValidationIssue | null {
  const normalized = normalizePublicModelCode(code);
  if (!normalized || normalized.length > PUBLIC_MODEL_CODE_MAX || !PUBLIC_MODEL_CODE_PATTERN.test(normalized)) {
    return issue("public.code_invalid");
  }
  return null;
}

/**
 * 由对外模型名称推导建议编码（新建抽屉预填用）：仅处理纯 ASCII 名称，非 ASCII（如中文）返回 null 不自动生成；
 * 转小写、把连续非法字符折叠为 "-"、去掉开头非字母数字与末尾分隔符，截断到最大长度后按编码规则校验。
 */
export function suggestPublicModelCodeFromName(name: string): string | null {
  const trimmed = String(name ?? "").trim();
  if (!trimmed || /[^\x20-\x7E]/.test(trimmed)) return null;
  const candidate = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, PUBLIC_MODEL_CODE_MAX)
    .replace(/[-._]+$/, "");
  if (!candidate || validatePublicModelCode(candidate)) return null;
  return candidate;
}
