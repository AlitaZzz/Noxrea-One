/**
 * 管理后台「渠道与模型」前后端共享契约（specs/platform/admin-channels-models.md 规则 3、4、8）。
 * 只包含常量、类型、规范化、校验、能力交集、映射覆盖与请求预览等纯函数，不依赖任何运行环境。
 */
import type { ModelCapability } from "./model-config";

// ── 能力与界面元数据 ──

/** 能力值域（界面展示顺序：图片 / 视频 / 文本） */
export const MODEL_CAPABILITIES = ["image", "video", "text"] as const;
export type ChannelCapability = ModelCapability;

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

export interface ChannelModelRecord {
  id: string;
  channelId: string;
  upstreamModelKey: string;
  capability: ChannelCapability;
  protocol: string;
  enabled: boolean;
  paramSchema: ParamSchema;
  videoModes: VideoModes | null;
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
  | "refImages"
  | "refVideos"
  | "refAudios";

export type ParamFieldValue = string | number | boolean;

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
  /** 由视频模式统一管理，仅用于上游映射，不出现在前台参数字段勾选与预设中 */
  managedByModes?: boolean;
}

export interface ParamSchema {
  version: 1;
  fields: ParamField[];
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

export function defaultVideoBranchKind(modeKey: string, sourceKey: string): string {
  if (sourceKey === "refImages") {
    if (modeKey === "image_to_video") return "slot:first";
    if (modeKey === "first_last_frame") return "pair";
    return "array";
  }
  if (sourceKey === "refVideos") {
    return modeKey === "omni_reference" ? "array" : "slot:first";
  }
  return "array";
}

// ── 前台语义字段、预设与像素尺寸 ──

/** 视频分辨率候选池：每个渠道模型在「前台能力」中勾选自己支持的档位（480p–2k）。 */
export const VIDEO_RESOLUTION_OPTIONS = ["480p", "720p", "1080p", "2k"];

/** 图片分辨率候选池：每个渠道模型在「前台能力」中勾选自己支持的档位（1k–4k）。 */
export const IMAGE_RESOLUTION_OPTIONS = ["1k", "2k", "4k"];

export const CANONICAL_FIELDS: Record<ChannelCapability, readonly ParamField[]> = {
  image: [
    { key: "quality", label: "质量", type: "segmented", options: ["auto", "high", "medium", "low"], default: "auto" },
    { key: "resolution", label: "清晰度", type: "select", options: [...IMAGE_RESOLUTION_OPTIONS], default: "1k" },
    { key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"], default: "9:16" },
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
  text: [
    { key: "temperature", label: "温度", type: "slider", min: 0, max: 2, step: 0.1, default: 0.7 },
    { key: "maxTokens", label: "最大输出", type: "number", min: 1, max: 32768, step: 1, default: 4096, unit: "tokens" },
    { key: "stream", label: "流式输出", type: "switch", default: true },
  ],
};

/** 可供前台参数 schema 勾选的规范字段（不含由视频模式管理的字段） */
export function schemaCanonicalFields(capability: ChannelCapability): ParamField[] {
  return (CANONICAL_FIELDS[capability] ?? []).filter((f) => !f.managedByModes).map((f) => cloneData(f));
}

export function canonicalField(capability: ChannelCapability, key: string): ParamField | null {
  return (CANONICAL_FIELDS[capability] ?? []).find((f) => f.key === key) ?? null;
}

export function canonicalFieldDefault(capability: ChannelCapability, key: string): ParamFieldValue | undefined {
  return canonicalField(capability, key)?.default;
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
  text_chat: { label: "文本 · 对话", capability: "text", keys: ["temperature", "maxTokens", "stream"] },
};

export const PIXEL_SIZE_TABLE: Record<string, string> = {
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

export const PIXEL_RATIO_ORDER: string[] = [...new Set(Object.keys(PIXEL_SIZE_TABLE).map((key) => key.split("|")[0]!))];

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

export function parsePixelSize(value: unknown): { width: number; height: number } | null {
  const m = String(value ?? "").match(/^(\d+)x(\d+)$/i);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

export function normalizeRatioKey(value: unknown): string {
  const raw = String(value ?? "").trim().replace(/：/g, ":");
  const m = raw.match(/^(\d+):(\d+)$/);
  if (!m || Number(m[1]) <= 0 || Number(m[2]) <= 0) return "";
  return `${Number(m[1])}:${Number(m[2])}`;
}

export function suggestPixelDimensions(resolution: unknown, ratio: unknown): { width: number; height: number } {
  const key = `${String(ratio)}|${String(resolution ?? "").toLowerCase()}`;
  const known = parsePixelSize(PIXEL_SIZE_TABLE[key]);
  if (known) return known;
  const m = String(ratio ?? "").match(/^(\d+):(\d+)$/);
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
export const SCHEMA_OPTION_SELECTION_KEYS: ReadonlySet<string> = new Set(["ratio", "resolution"]);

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

export function schemaPresetKeyFor(schema: ParamSchema | null | undefined, capability: ChannelCapability): string {
  const current = JSON.stringify(schema?.fields ?? []);
  for (const [key, preset] of Object.entries(SCHEMA_PRESETS)) {
    if (preset.capability !== capability) continue;
    if (JSON.stringify(schemaFromPreset(key).fields) === current) return key;
  }
  return "custom";
}

export function schemaFieldByKey(schema: ParamSchema | null | undefined, key: string): ParamField | null {
  return (schema?.fields ?? []).find((f) => f.key === key) ?? null;
}

export function withPreservedSchemaSelections(nextSchema: ParamSchema, previousSchema: ParamSchema | null | undefined): ParamSchema {
  for (const key of SCHEMA_OPTION_SELECTION_KEYS) {
    const previous = schemaFieldByKey(previousSchema, key);
    const next = schemaFieldByKey(nextSchema, key);
    if (!previous || !next || !Array.isArray(previous.options) || !previous.options.length) continue;
    next.options = cloneData(previous.options);
    if (previous.default !== undefined && previous.options.some((o) => sameOption(o, previous.default))) next.default = previous.default;
  }
  return nextSchema;
}

export function schemaOptionSuggestions(canonical: ParamField): (string | number)[] {
  const base = Array.isArray(canonical.options) ? canonical.options.slice() : [];
  if (canonical.key === "ratio") return uniqueValues([...base, ...PIXEL_RATIO_ORDER]);
  return uniqueValues(base);
}

/** 勾选后的选项按候选池顺序排列（自定义值保持添加顺序），前台选项顺序不随点击先后变化 */
export function sortSchemaOptionValues(canonical: ParamField, selected: readonly (string | number)[]): (string | number)[] {
  const order = schemaOptionSuggestions(canonical);
  const rank = (value: string | number) => {
    const index = order.findIndex((o) => sameOption(o, value));
    return index < 0 ? order.length : index;
  };
  return selected
    .map((value, index) => ({ value, index, rank: rank(value) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.value);
}

/** 图片默认前台能力：完整候选池（全部比例 × 1k/2k/4k），管理员按上游模型实际支持取消勾选 */
function defaultImageSchemaOverrides(): Record<string, Partial<ParamField>> {
  const ratio = canonicalField("image", "ratio");
  return {
    ratio: { options: ratio ? schemaOptionSuggestions(ratio) : [], default: "1:1" },
    resolution: { options: [...IMAGE_RESOLUTION_OPTIONS], default: "1k" },
  };
}

/** 新加入渠道模型的默认前台能力（之后可在渠道模型抽屉「前台能力 → 编辑参数」调整） */
export function defaultChannelSchema(capability: ChannelCapability, upstreamModelKey = ""): ParamSchema {
  if (capability === "text") return schemaFromPreset("text_chat");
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

// ── 参考素材发送方式 ──

/** 演示系统设置为「签名 URL」；模型可逐类覆盖 */
export const SYSTEM_REF_DELIVERY = "signed-url";
export type RefKind = "image" | "video" | "audio";
export type RefDeliveryChoice = "inherit" | "url" | "base64";
export type RefDelivery = Record<RefKind, RefDeliveryChoice>;
export const REF_KINDS: readonly RefKind[] = ["image", "video", "audio"];
export const REF_KIND_LABELS: Record<RefKind, string> = { image: "参考图片", video: "参考视频", audio: "参考音频" };
export const REF_DELIVERY_SHORT_LABELS: Record<string, string> = { "signed-url": "URL", base64: "Base64" };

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

export function refDeliveryKind(value: RefDeliveryChoice | undefined): string {
  if (value === "url") return "signed-url";
  if (value === "base64") return "base64";
  return SYSTEM_REF_DELIVERY;
}

export function refDeliveryKindsFor(capability: ChannelCapability): RefKind[] {
  if (capability === "image") return ["image"];
  if (capability === "video") return ["image", "video", "audio"];
  return [];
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
      { key: "image.generations", label: "图片生成", default: "/images/generations", fill: true },
      { key: "image.edits", label: "图片编辑（带参考图）", default: "/images/edits", fill: true },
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
      { key: "video.generations", label: "视频生成", default: "/videos", fill: true },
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

export function defaultCatalogProtocols(): Record<ChannelCapability, string> {
  return {
    image: defaultProtocolForCapability("image"),
    video: defaultProtocolForCapability("video"),
    text: defaultProtocolForCapability("text"),
  };
}

export function protocolName(protocol: string | null | undefined): string {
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

export function protocolExecutionHint(protocol: string | null | undefined): string {
  const found = protocolById(protocol);
  if (!found) return "";
  if (found.execution === "async") return "当前协议为异步任务：创建任务后返回任务 ID，系统按「任务查询」地址轮询直到完成或失败。";
  if (found.execution === "sync") return "当前协议为同步返回：上游直接返回结果，不需要配置轮询地址。";
  return "同步 / 异步由上游响应决定，不是这里的开关。响应直接返回结果即同步完成；返回任务 ID 时才会自动调用「异步轮询」地址查询直到完成。轮询地址留空时使用协议默认 /tasks/{task_id}。";
}

// ── 执行配置与模板 ──

export interface VideoModeBranch {
  target: string;
  kind?: string;
  pair?: string[];
}

export interface SizeCell {
  width: number;
  height: number;
}

export type SizeTable = Record<string, Record<string, SizeCell>>;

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
}

export interface ExecutionConfig {
  version: 1;
  endpoints: Record<string, string>;
  mappings: ExecutionMapping[];
  constants: Record<string, unknown>;
  refDelivery: RefDelivery;
}

function baseMapping(source: string, target: string, extra: Partial<ExecutionMapping> = {}): ExecutionMapping {
  return { source, target, kind: "single", ...extra };
}

export function buildExecutionTemplate(protocol: string | null | undefined, capability: ChannelCapability, upstreamModelKey: string): ExecutionConfig {
  const protocolId = normalizeProtocolId(protocol, capability);
  const endpoints = protocolEndpointDefaults(protocolId);
  const key = String(upstreamModelKey || "").toLowerCase();
  const base = { version: 1 as const, endpoints, constants: {}, refDelivery: defaultRefDelivery() };
  if (protocolId === "openai-image") {
    if (/gpt-image/.test(key)) {
      return {
        ...base,
        mappings: [
          baseMapping("ratio", "size", { sizeMode: "pixels", sizeTable: {} }),
          baseMapping("resolution", ""),
          baseMapping("quality", "quality"),
          baseMapping("n", "n"),
          baseMapping("refImages", "image_urls", { kind: "array" }),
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
        baseMapping("refImages", "image_urls", { kind: "array" }),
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
        baseMapping("refImages", "image", { kind: "array" }),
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
        baseMapping("refImages", "image_url", { kind: "content[]" }),
        baseMapping("refVideos", "video_url", { kind: "content[]" }),
        baseMapping("refAudios", "audio_url", { kind: "content[]" }),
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
        baseMapping("refImages", "", {
          kind: "byVideoMode",
          byVideoMode: {
            image_to_video: { target: "first_frame_image", kind: "slot:first" },
            first_last_frame: { target: "", kind: "pair", pair: ["first_frame_image", "last_frame_image"] },
            omni_reference: { target: "image_urls", kind: "array" },
            video_edit: { target: "image_urls", kind: "array" },
            video_to_video: { target: "image_urls", kind: "array" },
          },
        }),
        baseMapping("refVideos", "", {
          kind: "byVideoMode",
          byVideoMode: {
            omni_reference: { target: "video_urls", kind: "array" },
            video_extend: { target: "video_url", kind: "slot:first" },
            video_edit: { target: "video_url", kind: "slot:first" },
            video_to_video: { target: "video_url", kind: "slot:first" },
          },
        }),
        baseMapping("refAudios", "", {
          kind: "byVideoMode",
          byVideoMode: {
            omni_reference: { target: "audio_urls", kind: "array" },
          },
        }),
      ],
    };
  }
  return {
    ...base,
    mappings: [
      baseMapping("temperature", "temperature"),
      baseMapping("maxTokens", "max_tokens"),
      baseMapping("stream", "stream"),
    ],
  };
}

export function normalizeMapping(mapping: ExecutionMapping): ExecutionMapping {
  const out = cloneData(mapping);
  if (out.source === "ratio" && !out.sizeMode) out.sizeMode = "ratio";
  if (out.sizeMode === "pixels" && (!out.sizeTable || typeof out.sizeTable !== "object" || Array.isArray(out.sizeTable))) out.sizeTable = {};
  if (out.valueMap && (typeof out.valueMap !== "object" || Array.isArray(out.valueMap))) delete out.valueMap;
  return out;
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
  return {
    version: 1,
    endpoints: { ...base.endpoints, ...endpoints },
    mappings: Array.isArray(raw.mappings) ? raw.mappings.map((m) => normalizeMapping(m)) : base.mappings,
    constants: raw.constants && typeof raw.constants === "object" && !Array.isArray(raw.constants) ? cloneData(raw.constants) : {},
    refDelivery: normalizeRefDelivery(raw.refDelivery),
  };
}

// ── 上游目录能力启发式 ──

const VIDEO_MODEL_KEYWORDS = [
  "sora", "veo", "kling", "seedance", "seaweed", "hailuo", "minimax-video", "runway", "gen-3", "gen-4",
  "pika", "luma-ray", "vidu", "pixverse", "cogvideo", "mochi", "ltx", "framepack", "skyreels",
  "hunyuan-video", "t2v", "i2v", "kf2v", "s2v", "vace", "grok-imagine-video", "jimeng-video", "marey",
] as const;

const IMAGE_MODEL_KEYWORDS = [
  "image", "dall-e", "flux", "seedream", "seededit", "nano-banana", "ideogram", "midjourney", "recraft",
  "stable-diffusion", "sdxl", "kolors", "hunyuan-image", "hunyuan-dit", "wanx", "t2i", "cogview",
  "qwen-image", "step-1x", "imagen", "luma-photon", "playground", "krea", "hidream", "auraflow",
  "z-image", "chroma", "lumina", "sana", "pixart", "grok-imagine-image",
] as const;

/**
 * 上游目录条目能力启发式（小写匹配，先 video 再 image 否则 text）。
 * 仅用于选择器筛选与默认能力，不约束加入后可编辑的能力。
 */
export function inferCapabilityFromModelKey(key: string): ChannelCapability {
  const lower = String(key || "").toLowerCase();
  if (VIDEO_MODEL_KEYWORDS.some((kw) => lower.includes(kw))) return "video";
  if (lower.startsWith("sd-") || IMAGE_MODEL_KEYWORDS.some((kw) => lower.includes(kw))) return "image";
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

export const OPTION_DESC_MAX = 80;
export const OPTION_TAG_MAX_COUNT = 4;
export const OPTION_TAG_MAX_LENGTH = 8;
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
  const schema = cm && cm.paramSchema && Array.isArray(cm.paramSchema.fields)
    ? cm.paramSchema
    : defaultChannelSchema(capability, cm?.upstreamModelKey);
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
    if (base.type === "select" || base.type === "segmented") {
      const lists = resolved.map((p) => (Array.isArray(p.options) ? p.options : []));
      const common = lists[0]!.filter((value) => lists.every((arr) => arr.some((o) => sameOption(o, value))));
      if (!common.length) continue;
      const defaults = resolved.map((p) => p.default);
      const fallback = defaults.every((d) => sameOption(d, defaults[0])) && common.some((o) => sameOption(o, defaults[0]))
        ? defaults[0]!
        : (common.some((o) => sameOption(o, base.default)) ? base.default! : common[0]!);
      fields.push({ ...cloneData(base), options: cloneData(common), default: cloneData(fallback) });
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

export function branchHasTarget(branch: VideoModeBranch | null | undefined): boolean {
  if (!branch) return false;
  if (branch.kind === "pair") return Array.isArray(branch.pair) && branch.pair.some(Boolean);
  return Boolean(branch.target);
}

export function mappingHasTarget(m: ExecutionMapping | null | undefined): boolean {
  if (!m) return false;
  if (m.kind === "content[]") return Boolean(m.target);
  if (m.kind === "byVideoMode") {
    return Object.values(m.byVideoMode ?? {}).some((b) => branchHasTarget(b));
  }
  if (m.kind === "pair") return Array.isArray(m.pair) && m.pair.some(Boolean);
  return Boolean(m.target);
}

export function mappingHasTargetForMode(m: ExecutionMapping | null | undefined, modeKey: string): boolean {
  if (!m) return false;
  if (m.kind === "byVideoMode") return branchHasTarget(m.byVideoMode?.[modeKey]);
  return mappingHasTarget(m);
}

export function consumedSourcesOf(cm: Pick<ChannelModelRecord, "executionConfig"> | null | undefined): Set<string> {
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
  schemaFields: readonly Pick<ParamField, "key" | "label">[] | null | undefined,
  videoModeKeys?: readonly string[],
): MappingCoverage {
  const consumed = consumedSourcesOf(cm);
  const missing: MappingCoverageItem[] = [];
  for (const f of schemaFields ?? []) {
    if (consumed.has(f.key)) continue;
    missing.push({ key: f.key, label: `${f.label || f.key} (${f.key})` });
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
export function coverageForChannelModel(cm: Pick<ChannelModelRecord, "capability" | "executionConfig" | "paramSchema" | "videoModes" | "upstreamModelKey"> | null | undefined): MappingCoverage {
  const cap = channelCapabilityOf(cm);
  const fields = cap.schema?.fields ?? [];
  const videoModeKeys = cm?.capability === "video" ? (cap.videoModes?.supported ?? []) : undefined;
  return mappingCoverage(cm, fields, videoModeKeys);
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

export function draftSchemaField(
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
export function ensureByVideoModeBranch(mapping: ExecutionMapping, sourceKey: string, modeKey: string): VideoModeBranch {
  if (!mapping.byVideoMode) mapping.byVideoMode = {};
  if (!mapping.byVideoMode[modeKey]) {
    const kind = defaultVideoBranchKind(modeKey, sourceKey || mapping.source);
    mapping.byVideoMode[modeKey] = {
      target: "",
      kind,
      ...(kind === "pair" ? { pair: ["", ""] } : {}),
    };
  }
  return mapping.byVideoMode[modeKey]!;
}

export function mappedValueFor(mapping: { valueMap?: Record<string, string> } | null | undefined, value: unknown): unknown {
  const map = mapping?.valueMap;
  if (!map) return value;
  const key = String(value);
  if (Object.prototype.hasOwnProperty.call(map, key) && String(map[key]).trim() !== "") return map[key];
  return value;
}

export function pixelSizeFor(mapping: ExecutionMapping | null | undefined, resolution: unknown, ratio: unknown): SizeCell | null {
  return mapping?.sizeTable?.[String(resolution)]?.[String(ratio)] ?? null;
}

export function hasPixelCell(mapping: ExecutionMapping | null | undefined, resolution: unknown, ratio: unknown): boolean {
  const row = mapping?.sizeTable?.[String(resolution)];
  return Boolean(row && typeof row === "object" && Object.prototype.hasOwnProperty.call(row, String(ratio)));
}

export function ensurePixelTable(mapping: ExecutionMapping): SizeTable {
  if (!mapping.sizeTable || typeof mapping.sizeTable !== "object" || Array.isArray(mapping.sizeTable)) mapping.sizeTable = {};
  return mapping.sizeTable;
}

export function setPixelCell(mapping: ExecutionMapping, resolution: unknown, ratio: unknown, width: number, height: number): void {
  const table = ensurePixelTable(mapping);
  const res = String(resolution);
  const key = String(ratio);
  if (!table[res] || typeof table[res] !== "object") table[res] = {};
  table[res]![key] = { width, height };
}

export function removePixelCell(mapping: ExecutionMapping, resolution: unknown, ratio: unknown): void {
  const table = ensurePixelTable(mapping);
  const res = String(resolution);
  const key = String(ratio);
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

/** 像素尺寸对照：当前渠道模型开放的比例（规范化后的 key） */
export function pixelTableModelRatios(draft: { paramSchema?: ParamSchema | null }): string[] {
  const field = draftSchemaField(draft, "ratio");
  const options = field && Array.isArray(field.options) ? field.options : [];
  return uniqueValues(options.map((o) => normalizeRatioKey(o)).filter(Boolean));
}

/** 像素尺寸对照：可选分辨率列 = 当前模型开放的分辨率 + 表中已有列 */
export function pixelTableResolutions(
  draft: { paramSchema?: ParamSchema | null },
  mapping: ExecutionMapping | null | undefined,
): string[] {
  const field = draftSchemaField(draft, "resolution");
  const schemaOptions = field && Array.isArray(field.options) ? field.options.map(String).filter(Boolean) : [];
  const existing: string[] = [];
  for (const [res, row] of Object.entries(mapping?.sizeTable ?? {})) {
    if (row && typeof row === "object" && Object.keys(row).length) existing.push(String(res));
  }
  const list = uniqueValues([...schemaOptions, ...existing]);
  if (list.length) return list;
  const fallback = field && field.default != null && String(field.default).trim()
    ? String(field.default)
    : String(canonicalFieldDefault("image", "resolution") ?? "1k");
  return [fallback];
}

/** 像素尺寸对照：可选比例列 = 当前模型开放的比例 + 表中已有比例 */
export function pixelTableRatiosFor(
  draft: { paramSchema?: ParamSchema | null },
  mapping: ExecutionMapping | null | undefined,
): string[] {
  const existing: string[] = [];
  for (const row of Object.values(mapping?.sizeTable ?? {})) {
    if (row && typeof row === "object") existing.push(...Object.keys(row).map(normalizeRatioKey).filter(Boolean));
  }
  return uniqueValues([...pixelTableModelRatios(draft), ...existing]);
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

export function setNestedValue(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = String(path ?? "").split(".").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return;
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    const next = cur[key];
    if (!next || typeof next !== "object" || Array.isArray(next)) cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

export function applyKindToBody(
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
  if (kind === "slot:last") {
    const arr = Array.isArray(value) ? value : [value];
    if (path && arr.length) setNestedValue(body, path, arr[arr.length - 1]);
    return;
  }
  if (kind === "pair") {
    const arr = Array.isArray(value) ? value : [value];
    const paths = Array.isArray(pair) ? pair : [];
    if (paths[0] && arr[0] !== undefined) setNestedValue(body, paths[0], arr[0]);
    if (paths[1] && arr[1] !== undefined) setNestedValue(body, paths[1], arr[1]);
    return;
  }
  if (kind === "role:first-last") {
    if (!path) return;
    const arr = Array.isArray(value) ? value : [value];
    const out: Array<{ role: string; url: unknown }> = [];
    if (arr[0] !== undefined) out.push({ role: "first_frame", url: arr[0] });
    if (arr[1] !== undefined) out.push({ role: "last_frame", url: arr[1] });
    setNestedValue(body, path, out);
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

export function videoModeSampleCount(videoModes: VideoModes | null | undefined, modeKey: string, sourceKey: string): number {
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
  executionConfig: ExecutionConfig;
  /** 固定上游字段 JSON 文本框的当前内容；缺省时用 executionConfig.constants */
  constantsText?: string;
  /** 预览选中的视频模式（仅当在渠道模型开放的模式内时生效） */
  previewVideoMode?: string | null;
}

export interface ChannelModelPreview {
  url: string;
  method: "POST";
  endpointKey: string;
  body: Record<string, unknown>;
  warnings: string[];
  sampleSummary: string;
  refDeliverySummary: string;
  videoMode: string | null;
  modelName: string;
}

export function buildChannelModelPreview(draft: ChannelModelPreviewInput): ChannelModelPreview {
  const schema = draft.paramSchema || defaultChannelSchema(draft.capability, draft.upstreamModelKey);
  const canonicalAll = CANONICAL_FIELDS[draft.capability] ?? [];
  const managedKeys = new Set(canonicalAll.filter((c) => c.managedByModes).map((c) => c.key));
  const fields = (schema.fields ?? []).filter((f) => !managedKeys.has(f.key));
  const values: Record<string, unknown> = {};
  for (const f of fields) values[f.key] = sampleValueForField(f);
  const videoModes = draft.capability === "video" ? draftVideoModes(draft) : null;
  const modeKey = videoModes ? resolvePreviewVideoMode(videoModes, draft.previewVideoMode) : "";
  if (videoModes && modeKey) {
    values.videoMode = modeKey;
    for (const sourceKey of videoModeSources(modeKey)) {
      const count = videoModeSampleCount(videoModes, modeKey, sourceKey);
      if (count > 0) values[sourceKey] = sampleRefValueForSource(sourceKey, count);
    }
  }
  const prompt = draft.capability === "text" ? "用三句话介绍杭州的秋天。" : "一只在窗边打盹的橘猫，电影感光线";
  const contentLayout = draft.capability === "video" && protocolReferenceLayout(draft.protocol) === "content";
  const warnings: string[] = [];
  const body: Record<string, unknown> = {};
  const constantsText = draft.constantsText ?? JSON.stringify(draft.executionConfig.constants ?? {}, null, 2);
  if (constantsText.trim()) {
    try {
      const parsed: unknown = JSON.parse(constantsText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) Object.assign(body, cloneData(parsed));
      else warnings.push("固定字段必须是 JSON 对象。");
    } catch {
      warnings.push("固定字段 JSON 无法解析，预览已忽略。");
    }
  }
  body.model = draft.upstreamModelKey || "upstream-model";
  if (draft.capability === "text") body.messages = [{ role: "user", content: prompt }];
  else if (contentLayout) body.content = [{ type: "text", text: prompt }];
  else body.prompt = prompt;
  const mappings = draft.executionConfig.mappings ?? [];
  const consumed = consumedSourcesOf({ executionConfig: draft.executionConfig });
  for (const m of mappings) {
    const field = fields.find((f) => f.key === m.source) ?? null;
    const canonical = field ?? canonicalAll.find((c) => c.key === m.source) ?? null;
    if (!canonical) continue;
    const isRefSource = m.source === "refImages" || m.source === "refVideos" || m.source === "refAudios";
    if (m.kind === "byVideoMode") {
      if (!videoModes || !modeKey) continue;
      if (!videoModeUsesSource(modeKey, m.source)) continue;
      const branch = m.byVideoMode?.[modeKey];
      if (!branch || !branchHasTarget(branch)) continue;
      const branchKind = branch.kind ?? "array";
      const sourceValue = values[m.source];
      if (branchKind === "pair") {
        const arr = Array.isArray(sourceValue) ? sourceValue : [];
        const pair = branch.pair ?? [];
        if (!pair[0] || !pair[1]) warnings.push(`视频模式「${videoModeLabel(modeKey)}」的首尾帧字段名未填写完整，${m.source} 不会完整下发。`);
        if (pair[0] && arr[0] !== undefined) setNestedValue(body, pair[0], arr[0]);
        if (pair[1] && arr[1] !== undefined) setNestedValue(body, pair[1], arr[1]);
      } else if (branch.target) {
        applyKindToBody(body, branch.target, branchKind, branch.pair, sourceValue);
      }
      continue;
    }
    if (draft.capability === "video" && isRefSource && videoModes && modeKey && !videoModeUsesSource(modeKey, m.source)) continue;
    if (m.kind === "content[]") {
      if (contentLayout && isRefSource && videoModes && modeKey) appendContentItems(body, m, values[m.source], modeKey);
      continue;
    }
    if (m.kind !== "pair" && !m.target) continue;
    if (m.kind === "pair" && (!Array.isArray(m.pair) || !m.pair[0] || !m.pair[1])) {
      warnings.push(`「${m.source}」的首尾帧字段名未填写完整，不会完整下发。`);
    }
    let outValue = mappedValueFor(m, values[m.source]);
    if (m.omitFalse && outValue === false) continue;
    if (m.source === "ratio" && m.sizeMode === "pixels") {
      const ratio = values.ratio ?? canonicalFieldDefault(draft.capability, "ratio");
      const resolution = values.resolution ?? canonicalFieldDefault(draft.capability, "resolution");
      const cell = pixelSizeFor(m, resolution, ratio);
      if (!cell || !cell.width || !cell.height) {
        const ratioOptions = ((field?.options as unknown[] | undefined) ?? []).map(normalizeRatioKey).filter(Boolean);
        if (!ratioOptions.length) warnings.push(`「比例」换算像素尺寸缺少 ${String(resolution).toUpperCase()} / ${String(ratio)} 的宽高，${m.target} 不会下发。`);
        continue;
      }
      outValue = `${cell.width}x${cell.height}`;
    }
    applyKindToBody(body, m.target, m.kind || "single", m.pair, outValue);
  }
  const pixelMapping = mappings.find((m) => m.source === "ratio" && m.sizeMode === "pixels" && mappingHasTarget(m));
  if (pixelMapping) {
    const ratioField = fields.find((f) => f.key === "ratio");
    const resField = fields.find((f) => f.key === "resolution");
    const modelRatios = ((ratioField?.options as unknown[] | undefined) ?? []).map(normalizeRatioKey).filter(Boolean);
    const resOptions = resField && Array.isArray(resField.options) && resField.options.length
      ? resField.options.map(String)
      : [String(resField?.default ?? canonicalFieldDefault(draft.capability, "resolution") ?? "1k")];
    const incomplete: string[] = [];
    const invalidKeys = new Set<string>();
    for (const [res, row] of Object.entries(pixelMapping.sizeTable ?? {})) {
      if (!row || typeof row !== "object") continue;
      for (const [ratio, cell] of Object.entries(row)) {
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
  const endpoints = draft.executionConfig.endpoints ?? {};
  let endpointKey: string;
  if (draft.capability === "image") endpointKey = fields.some((f) => f.key === "refImages") && endpoints["image.edits"] ? "image.edits" : "image.generations";
  else if (draft.capability === "video") endpointKey = "video.generations";
  else endpointKey = "text.completions";
  const endpointPath = endpoints[endpointKey] || "";
  const baseUrl = String(draft.baseUrl || "").replace(/\/+$/, "");
  const url = endpointPath
    ? (/^https?:\/\//i.test(endpointPath) ? endpointPath : `${baseUrl}${endpointPath.startsWith("/") ? "" : "/"}${endpointPath}`)
    : "（未配置端点）";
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
  const refDeliverySummary = refDeliveryKindsFor(draft.capability).map((kind) => {
    const configured = refDelivery[kind];
    const effective = REF_DELIVERY_SHORT_LABELS[refDeliveryKind(configured)] ?? "";
    return `${REF_KIND_LABELS[kind]}：${configured === "inherit" ? `跟随系统（${effective}）` : `覆盖为 ${effective}`}`;
  }).join(" · ");
  return {
    url,
    method: "POST",
    endpointKey,
    body,
    warnings,
    sampleSummary,
    refDeliverySummary,
    videoMode: videoModes && modeKey ? modeKey : null,
    modelName: draft.upstreamModelKey || "未命名渠道模型",
  };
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
export const PUBLIC_MODEL_CODE_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
export const PUBLIC_MODEL_NAME_MAX = 64;
export const PUBLIC_MODEL_DESCRIPTION_MAX = 200;
export const OPTION_NAME_MAX = 40;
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

function plainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
  protocols?: Partial<Record<ChannelCapability, string>>;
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
  executionConfig: ExecutionConfig;
}

function validateParamSchema(capability: ChannelCapability, schema: unknown): ValidationIssue | null {
  if (!plainObject(schema) || schema.version !== 1 || !Array.isArray(schema.fields)) return issue("param.schema_invalid");
  const canonicalByKey = new Map(schemaCanonicalFields(capability).map((f) => [f.key, f]));
  const seen = new Set<string>();
  for (const raw of schema.fields) {
    if (!plainObject(raw)) return issue("param.schema_invalid");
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
      if (!options.every(validOption)) return issue("param.options_invalid", { field: label });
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
  return null;
}

/** 视频模式校验（规则 6）：video 必填；supported 非空；default ∈ supported；可配置上限为范围内的整数（缺省取声明默认） */
export function validateVideoModesInput(capability: ChannelCapability, raw: unknown): ValidationIssue | null {
  if (capability !== "video") {
    if (raw !== undefined && raw !== null) return issue("video.modes_not_allowed");
    return null;
  }
  if (!plainObject(raw)) return issue("video.modes_required");
  const supportedRaw = Array.isArray(raw.supported) ? raw.supported : [];
  const supported = supportedRaw.filter((k): k is string => typeof k === "string" && Boolean(videoModeByKey(k)));
  if (!supported.length) return issue("video.modes_required");
  if (typeof raw.default !== "string" || !supported.includes(raw.default)) return issue("video.default_invalid");
  const limits = plainObject(raw.limits) ? raw.limits : {};
  for (const key of uniqueValues(supported)) {
    const mode = videoModeByKey(key);
    if (!mode || mode.imageLimit.kind !== "configurable") continue;
    const entry = limits[key];
    const current = entry !== undefined ? Number(plainObject(entry) ? entry.maxImages : undefined) : mode.imageLimit.default;
    if (!Number.isInteger(current) || current < mode.imageLimit.min || current > mode.imageLimit.max) {
      return issue("video.limit_invalid", { mode: mode.label, min: mode.imageLimit.min, max: mode.imageLimit.max });
    }
  }
  return null;
}

/** 按能力、字段与协议素材布局约束映射行可选结构（规则 6） */
export function mappingKindOptionsFor(capability: ChannelCapability, fieldKey: string, referenceLayout: ProtocolReferenceLayout = "field"): string[] {
  if (fieldKey === "refImages") {
    if (capability === "image") return ["array", "array[].image_url", "slot:first"];
    const base = ["array", "array[].image_url", "slot:first", "slot:last", "pair", "role:first-last", "byVideoMode"];
    return referenceLayout === "content" ? ["content[]"] : base;
  }
  if (fieldKey === "refVideos" && capability === "video") {
    const base = ["byVideoMode", "array", "array[].video_url", "slot:first", "single"];
    return referenceLayout === "content" ? ["content[]"] : base;
  }
  if (fieldKey === "refAudios" && capability === "video") {
    const base = ["byVideoMode", "array", "array[].audio_url", "single"];
    return referenceLayout === "content" ? ["content[]"] : base;
  }
  return ["single"];
}

const REF_SOURCE_KEYS: ReadonlySet<string> = new Set(["refImages", "refVideos", "refAudios"]);

function validateMapping(raw: unknown, capability: ChannelCapability, capabilityFields: ReadonlySet<string>, referenceLayout: ProtocolReferenceLayout): ValidationIssue | null {
  if (!plainObject(raw)) return issue("exec.mappings_invalid");
  const m = raw as unknown as ExecutionMapping;
  const source = typeof m.source === "string" ? m.source : "";
  if (!capabilityFields.has(source)) return issue("exec.mapping_source_invalid", { source: source || "?" });
  const allowed = mappingKindOptionsFor(capability, source, referenceLayout);
  const kind = typeof m.kind === "string" ? m.kind : "";
  if (!allowed.includes(kind)) {
    if (kind === "content[]" && REF_SOURCE_KEYS.has(source)) return issue("exec.content_layout_invalid", { source });
    return issue("exec.mapping_kind_invalid", { source });
  }
  const target = typeof m.target === "string" ? m.target.trim() : "";
  if (target.length > MAPPING_TARGET_MAX) return issue("exec.mapping_target_too_long", { source });
  if (kind === "pair") {
    const pair = m.pair;
    if (!Array.isArray(pair) || pair.length !== 2 || pair.some((p) => typeof p !== "string")) {
      return issue("exec.mapping_pair_invalid", { source });
    }
  }
  if (kind === "byVideoMode") {
    if (!plainObject(m.byVideoMode)) return issue("exec.mapping_branch_invalid", { source });
    const branchKinds = allowed.filter((k) => k !== "byVideoMode");
    for (const [modeKey, branch] of Object.entries(m.byVideoMode as Record<string, unknown>)) {
      if (!modeKey || modeKey.length > 64 || !plainObject(branch)) return issue("exec.mapping_branch_invalid", { source });
      const b = branch as Record<string, unknown>;
      const branchKind = b.kind === undefined || b.kind === "" ? "array" : b.kind;
      if (typeof branchKind !== "string" || !branchKinds.includes(branchKind)) {
        return issue("exec.mapping_branch_invalid", { source });
      }
      if (typeof b.target !== "string" || b.target.trim().length > MAPPING_TARGET_MAX) return issue("exec.mapping_branch_invalid", { source });
      if (branchKind === "pair") {
        if (!Array.isArray(b.pair) || b.pair.length !== 2 || b.pair.some((p) => typeof p !== "string")) {
          return issue("exec.mapping_branch_invalid", { source });
        }
      }
    }
  }
  if (m.valueMap !== undefined) {
    if (!plainObject(m.valueMap) || Object.values(m.valueMap as Record<string, unknown>).some((v) => typeof v !== "string")) {
      return issue("exec.mapping_value_map_invalid", { source });
    }
  }
  if (m.omitFalse !== undefined && typeof m.omitFalse !== "boolean") return issue("exec.mappings_invalid");
  if (source === "ratio") {
    const sizeMode = m.sizeMode;
    if (sizeMode !== undefined && sizeMode !== "ratio" && sizeMode !== "pixels") return issue("exec.mappings_invalid");
    if (sizeMode === "pixels") {
      if (m.sizeTable !== undefined && !plainObject(m.sizeTable)) return issue("exec.size_table_empty");
      if (mappingHasTarget(m)) {
        const table = plainObject(m.sizeTable) ? (m.sizeTable as Record<string, unknown>) : {};
        let cells = 0;
        for (const [res, row] of Object.entries(table)) {
          if (!plainObject(row)) return issue("exec.size_cell_invalid", { cell: `${res}` });
          for (const [ratio, cell] of Object.entries(row)) {
            if (!plainObject(cell)) return issue("exec.size_cell_invalid", { cell: `${res.toUpperCase()} ${ratio}` });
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
  if (!plainObject(config) || config.version !== 1) return issue("exec.config_invalid");
  const protocol = protocolById(protocolId);
  const endpointKeys = new Set((protocol?.endpoints ?? []).map((e) => e.key));
  const endpoints = config.endpoints;
  if (!plainObject(endpoints)) return issue("exec.endpoints_invalid");
  for (const [key, value] of Object.entries(endpoints)) {
    if (!endpointKeys.has(key)) return issue("exec.endpoint_key_invalid", { key });
    if (typeof value !== "string") return issue("exec.endpoint_value_invalid", { key });
    const trimmed = value.trim();
    if (trimmed.length > ENDPOINT_VALUE_MAX) return issue("exec.endpoint_value_invalid", { key });
    if (trimmed && !/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("/")) {
      return issue("exec.endpoint_value_invalid", { key });
    }
  }
  const constants = config.constants;
  if (!plainObject(constants)) return issue("exec.constants_invalid");
  const refDelivery = config.refDelivery;
  if (refDelivery !== undefined && !plainObject(refDelivery)) return issue("exec.ref_delivery_invalid");
  const mappings = config.mappings;
  if (!Array.isArray(mappings)) return issue("exec.mappings_invalid");
  const capabilityFields = new Set((CANONICAL_FIELDS[capability] ?? []).map((f) => f.key));
  const seenSources = new Set<string>();
  const referenceLayout: ProtocolReferenceLayout = protocol?.referenceLayout ?? "field";
  for (const raw of mappings) {
    const result = validateMapping(raw, capability, capabilityFields, referenceLayout);
    if (result) return result;
    const source = (raw as ExecutionMapping).source;
    if (seenSources.has(source)) return issue("exec.mapping_source_duplicate", { source });
    seenSources.add(source);
  }
  return null;
}

/** 渠道模型整对象保存校验（规则 6）；数据库相关的唯一性与引用锁定由服务层判定。 */
export function validateChannelModelFields(input: ChannelModelWriteInput): ValidationIssue | null {
  const key = String(input.upstreamModelKey ?? "").trim();
  if (!key) return issue("channel_model.key_required");
  if (key.length > UPSTREAM_MODEL_KEY_MAX) return issue("channel_model.key_too_long", { max: UPSTREAM_MODEL_KEY_MAX });
  if (!isChannelCapability(input.capability)) return issue("channel_model.capability_invalid");
  const protocol = protocolById(input.protocol);
  if (!protocol || protocol.capability !== input.capability) return issue("channel_model.protocol_invalid");
  const schemaIssue = validateParamSchema(input.capability, input.paramSchema);
  if (schemaIssue) return schemaIssue;
  const videoIssue = validateVideoModesInput(input.capability, input.videoModes ?? null);
  if (videoIssue) return videoIssue;
  return validateExecutionConfigInput(input.capability, protocol.id, input.executionConfig);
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

/** 对外模型聚合保存的请求内校验（规则 7）；编码唯一、渠道模型存在性与能力匹配等由服务层判定。 */
export function validatePublicModelFields(input: PublicModelWriteInput): ValidationIssue | null {
  const name = String(input.name ?? "").trim();
  if (!name) return issue("public.name_required");
  if (name.length > PUBLIC_MODEL_NAME_MAX) return issue("public.name_too_long", { max: PUBLIC_MODEL_NAME_MAX });
  if (!isChannelCapability(input.capability)) return issue("public.capability_invalid");
  if (String(input.description ?? "").trim().length > PUBLIC_MODEL_DESCRIPTION_MAX) {
    return issue("public.description_too_long", { max: PUBLIC_MODEL_DESCRIPTION_MAX });
  }
  const optionNames = new Set<string>();
  const usedModels = new Set<string>();
  for (const option of input.options ?? []) {
    const optionName = String(option.name ?? "").trim();
    if (!optionName) return issue("option.name_required");
    if (optionName.length > OPTION_NAME_MAX) return issue("option.name_too_long", { max: OPTION_NAME_MAX });
    const nameKey = optionName.toLowerCase();
    if (optionNames.has(nameKey)) return issue("option.name_duplicate", { name: optionName });
    optionNames.add(nameKey);
    if (String(option.description ?? "").trim().length > OPTION_DESC_MAX) {
      return issue("option.description_too_long", { max: OPTION_DESC_MAX });
    }
    const tags = normalizeTags(option.tags);
    if (tags.length > OPTION_TAG_MAX_COUNT) return issue("option.tags_too_many", { max: OPTION_TAG_MAX_COUNT });
    const longTag = tags.find((tag) => tag.length > OPTION_TAG_MAX_LENGTH);
    if (longTag) return issue("option.tag_too_long", { tag: longTag, max: OPTION_TAG_MAX_LENGTH });
    if (!Number.isInteger(option.sortOrder) || option.sortOrder < OPTION_SORT_MIN || option.sortOrder > OPTION_SORT_MAX) {
      return issue("option.sort_invalid");
    }
    const routes = option.routes ?? [];
    if (!routes.length) return issue("route.required", { option: optionName });
    for (const route of routes) {
      if (usedModels.has(route.channelModelId)) return issue("route.duplicate_model");
      usedModels.add(route.channelModelId);
      if (!Number.isInteger(route.priority) || route.priority < ROUTE_PRIORITY_MIN || route.priority > ROUTE_PRIORITY_MAX) {
        return issue("route.priority_invalid");
      }
      if (!Number.isInteger(route.weight) || route.weight < ROUTE_WEIGHT_MIN || route.weight > ROUTE_WEIGHT_MAX) {
        return issue("route.weight_invalid");
      }
    }
  }
  return null;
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
