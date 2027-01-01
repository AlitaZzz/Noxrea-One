/**
 * 任务执行快照（specs/platform/admin-channels-models.md 规则 14）。
 *
 * 快照把一次提交/线路选择的全部执行依据（渠道连接含凭据、协议、执行配置、
 * 已解析参考素材发送方式、尝试记录）固化为任务内部数据；只允许服务端执行 /
 * 轮询 / 取消读取，任何接口、日志与错误都不得返回其原文。
 */
import {
  cloneData,
  channelById,
  channelModelById,
  materializeParamSchema,
  parseStoredTextCapabilities,
  type ChannelCapability,
  type ChannelHeader,
  type ExecutionConfig,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type ParamSchema,
  type PublicModelRecord,
  type TextModelCapabilities,
} from "@leosa/shared/channels";
import { isRecord } from "@leosa/shared/object";
import { getSetting } from "@server/core/settings";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";

export type ResolvedRefDeliveryKind = "url" | "base64";

export interface SnapshotRefDelivery {
  image: ResolvedRefDeliveryKind;
  video: ResolvedRefDeliveryKind;
  audio: ResolvedRefDeliveryKind;
}

export type SnapshotAttemptOutcome = "pending" | "rejected" | "accepted" | "uncertain" | "failed";

export const SNAPSHOT_INVALID_MESSAGE = "任务执行快照缺失或损坏，无法继续执行";
export const SNAPSHOT_INVALID_POLL_MESSAGE = "任务执行快照缺失或损坏，无法继续轮询";

export interface SnapshotAttempt {
  index: number;
  routeId: string;
  channelModelId: string;
  channelId: string;
  outcome: SnapshotAttemptOutcome;
}

export interface ExecutionSnapshot {
  version: 1;
  publicModel: { id: string; code: string; name: string };
  option: { id: string; name: string };
  capability: ChannelCapability;
  protocol: string;
  upstreamModelKey: string;
  videoMode: string | null;
  executionConfig: ExecutionConfig;
  /** 提交时冻结的生效 schema（含内置与本地自定义字段完整定义） */
  paramSchema: ParamSchema;
  /** 提交时冻结的所选线路文本模型能力（仅 text 非空） */
  textCapabilities: TextModelCapabilities | null;
  route: { id: string; priority: number; weight: number };
  channelModelId: string;
  channelId: string;
  channel: {
    /** 提交时冻结的渠道名；旧快照可能缺少该字段 */
    name?: string;
    baseUrl: string;
    apiKey: string;
    headers: ChannelHeader[];
    proxyUrl: string;
  };
  refDelivery: SnapshotRefDelivery;
  attempts: SnapshotAttempt[];
}

export function resolveRefDeliveryForSnapshot(
  executionConfig: Pick<ExecutionConfig, "refDelivery">,
  systemSetting: string,
): SnapshotRefDelivery {
  const systemMode: ResolvedRefDeliveryKind = systemSetting === "base64" ? "base64" : "url";
  const pick = (choice: string | undefined): ResolvedRefDeliveryKind => {
    if (choice === "url" || choice === "base64") return choice;
    return systemMode;
  };
  return {
    image: pick(executionConfig.refDelivery?.image),
    video: pick(executionConfig.refDelivery?.video),
    audio: pick(executionConfig.refDelivery?.audio),
  };
}

export interface BuildSnapshotInput {
  graph: RuntimeCatalogGraph;
  model: PublicModelRecord;
  option: ModelOptionRecord;
  route: ExecutionRouteRecord;
  capability: ChannelCapability;
  videoMode: string | null;
  attempts: SnapshotAttempt[];
}

export function buildExecutionSnapshot(input: BuildSnapshotInput): ExecutionSnapshot | null {
  const cm = channelModelById(input.graph, input.route.channelModelId);
  if (!cm) return null;
  const channel = channelById(input.graph, cm.channelId);
  const connection = input.graph.connections[cm.channelId];
  if (!channel || !connection) return null;
  const executionConfig = cloneData(cm.executionConfig);
  return {
    version: 1,
    publicModel: { id: input.model.id, code: input.model.code, name: input.model.name },
    option: { id: input.option.id, name: input.option.name },
    capability: input.capability,
    protocol: cm.protocol,
    upstreamModelKey: cm.upstreamModelKey,
    videoMode: input.capability === "video" ? input.videoMode : null,
    executionConfig,
    paramSchema: cloneData(materializeParamSchema(cm.capability, cm.paramSchema)),
    textCapabilities:
      input.capability === "text" && cm.capability === "text"
        ? cloneData(parseStoredTextCapabilities(cm.textCapabilities))
        : null,
    route: { id: input.route.id, priority: input.route.priority, weight: input.route.weight },
    channelModelId: cm.id,
    channelId: channel.id,
    channel: {
      name: channel.name,
      baseUrl: connection.baseUrl,
      apiKey: connection.apiKey,
      headers: connection.headers.map((header) => ({ ...header })),
      proxyUrl: connection.proxyUrl,
    },
    refDelivery: resolveRefDeliveryForSnapshot(
      executionConfig,
      getSetting("storage.upstream_ref_delivery"),
    ),
    attempts: input.attempts.map((attempt) => ({ ...attempt })),
  };
}

export function serializeExecutionSnapshot(snapshot: ExecutionSnapshot): string {
  return JSON.stringify(snapshot);
}

const SNAPSHOT_CAPABILITIES = new Set(["image", "video", "text"]);
const ATTEMPT_OUTCOMES = new Set(["pending", "rejected", "accepted", "uncertain", "failed"]);
const EXECUTION_REF_DELIVERY = new Set(["inherit", "url", "base64"]);
const RESOLVED_REF_DELIVERY = new Set(["url", "base64"]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isValidExecutionConfig(value: unknown): value is ExecutionConfig {
  if (!isRecord(value) || value.version !== 1) return false;
  if (!isRecord(value.endpoints)) return false;
  if (!Object.values(value.endpoints).every((item) => typeof item === "string")) return false;
  if (!Array.isArray(value.mappings) || !isRecord(value.constants)) return false;
  const refDelivery = value.refDelivery;
  if (!isRecord(refDelivery)) return false;
  return ["image", "video", "audio"].every((key) => {
    const choice = refDelivery[key];
    return typeof choice === "string" && EXECUTION_REF_DELIVERY.has(choice);
  });
}

function isValidChannelHeader(value: unknown): value is ChannelHeader {
  return (
    isRecord(value) && typeof value.name === "string" && typeof value.value === "string"
  );
}

function isValidParamFieldValue(value: unknown): boolean {
  return typeof value === "string" || isFiniteNumber(value) || typeof value === "boolean";
}

function isValidBilingualLabel(value: unknown): boolean {
  return isRecord(value) && typeof value.zh === "string" && typeof value.en === "string";
}

function isValidSnapshotParamField(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.key !== "string" || value.key.length === 0) return false;
  if (typeof value.label !== "string" || typeof value.type !== "string") return false;
  if (value.default !== undefined && !isValidParamFieldValue(value.default)) return false;
  if (
    value.options !== undefined &&
    (!Array.isArray(value.options) ||
      !value.options.every((option) => typeof option === "string" || isFiniteNumber(option)))
  ) {
    return false;
  }
  if (value.labels !== undefined && !isValidBilingualLabel(value.labels)) return false;
  if (
    value.optionLabels !== undefined &&
    (!isRecord(value.optionLabels) || !Object.values(value.optionLabels).every(isValidBilingualLabel))
  ) {
    return false;
  }
  for (const key of ["min", "max", "step", "maxLength"] as const) {
    if (value[key] !== undefined && !isFiniteNumber(value[key])) return false;
  }
  if (value.unit !== undefined && typeof value.unit !== "string") return false;
  if (value.managedByModes !== undefined && typeof value.managedByModes !== "boolean") return false;
  return true;
}

function isValidSnapshotParamSchema(value: unknown): value is ParamSchema {
  return (
    isRecord(value) &&
    value.version === 1 &&
    Array.isArray(value.fields) &&
    value.fields.every(isValidSnapshotParamField)
  );
}

function isValidAttempt(value: unknown): value is SnapshotAttempt {
  if (!isRecord(value)) return false;
  return (
    typeof value.index === "number" &&
    Number.isInteger(value.index) &&
    value.index >= 0 &&
    typeof value.routeId === "string" &&
    typeof value.channelModelId === "string" &&
    typeof value.channelId === "string" &&
    typeof value.outcome === "string" &&
    ATTEMPT_OUTCOMES.has(value.outcome)
  );
}

export type ExecutionSnapshotParseResult =
  | { ok: true; snapshot: ExecutionSnapshot }
  | { ok: false; reason: "invalid" | "legacy_missing_param_schema" };

function isValidSnapshotBody(raw: Record<string, unknown>): boolean {
  const publicModel = raw.publicModel;
  const option = raw.option;
  const route = raw.route;
  const channel = raw.channel;
  const refDelivery = raw.refDelivery;
  return (
    isRecord(publicModel) &&
    typeof publicModel.id === "string" &&
    typeof publicModel.code === "string" &&
    typeof publicModel.name === "string" &&
    isRecord(option) &&
    typeof option.id === "string" &&
    typeof option.name === "string" &&
    typeof raw.capability === "string" &&
    SNAPSHOT_CAPABILITIES.has(raw.capability) &&
    typeof raw.protocol === "string" &&
    raw.protocol.length > 0 &&
    typeof raw.upstreamModelKey === "string" &&
    raw.upstreamModelKey.length > 0 &&
    (raw.videoMode === null ||
      (raw.capability === "video" && typeof raw.videoMode === "string" && raw.videoMode.length > 0)) &&
    isValidExecutionConfig(raw.executionConfig) &&
    isRecord(route) &&
    typeof route.id === "string" &&
    isFiniteNumber(route.priority) &&
    isFiniteNumber(route.weight) &&
    typeof raw.channelModelId === "string" &&
    typeof raw.channelId === "string" &&
    isRecord(channel) &&
    (channel.name === undefined ||
      (typeof channel.name === "string" && channel.name.length > 0)) &&
    typeof channel.baseUrl === "string" &&
    typeof channel.apiKey === "string" &&
    Array.isArray(channel.headers) &&
    channel.headers.every(isValidChannelHeader) &&
    typeof channel.proxyUrl === "string" &&
    isRecord(refDelivery) &&
    ["image", "video", "audio"].every((key) => {
      const kind = refDelivery[key];
      return typeof kind === "string" && RESOLVED_REF_DELIVERY.has(kind);
    }) &&
    Array.isArray(raw.attempts) &&
    raw.attempts.every(isValidAttempt)
  );
}

/** 解析任务行上的快照文本：区分普通损坏与缺少 paramSchema 的旧快照（无兼容执行路径） */
export function parseExecutionSnapshotResult(
  text: string | null | undefined,
): ExecutionSnapshotParseResult {
  if (!text) return { ok: false, reason: "invalid" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!isRecord(raw) || raw.version !== 1) return { ok: false, reason: "invalid" };
  if (!isValidSnapshotBody(raw)) return { ok: false, reason: "invalid" };
  if (!isValidSnapshotParamSchema(raw.paramSchema)) {
    return raw.paramSchema === undefined
      ? { ok: false, reason: "legacy_missing_param_schema" }
      : { ok: false, reason: "invalid" };
  }
  const textCapabilities =
    raw.capability === "text" ? parseStoredTextCapabilities(raw.textCapabilities) : null;
  const rest = { ...raw };
  delete rest.inputCapabilities;
  return {
    ok: true,
    snapshot: { ...rest, textCapabilities } as unknown as ExecutionSnapshot,
  };
}

/** 解析任务行上的快照文本；结构不合法返回 null（调用方按快照缺失处置） */
export function parseExecutionSnapshot(text: string | null | undefined): ExecutionSnapshot | null {
  const result = parseExecutionSnapshotResult(text);
  return result.ok ? result.snapshot : null;
}

export interface ExecutionSnapshotChannelRef {
  channelId: string | null;
  channelName: string | null;
}

/**
 * 管理后台展示用：仅从快照文本投影渠道标识与冻结渠道名。
 * 不校验完整快照结构（旧快照缺少 paramSchema / channel.name 仍需投影），不返回快照原文。
 */
export function projectExecutionSnapshotChannel(
  text: string | null | undefined,
): ExecutionSnapshotChannelRef {
  if (!text) return { channelId: null, channelName: null };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { channelId: null, channelName: null };
  }
  if (!isRecord(raw) || raw.version !== 1) return { channelId: null, channelName: null };
  const channelId =
    typeof raw.channelId === "string" && raw.channelId.length > 0 ? raw.channelId : null;
  const channel = isRecord(raw.channel) ? raw.channel : null;
  const channelName =
    channel && typeof channel.name === "string" && channel.name.length > 0
      ? channel.name
      : null;
  return { channelId, channelName };
}

export function withAttemptOutcome(
  snapshot: ExecutionSnapshot,
  index: number,
  outcome: SnapshotAttemptOutcome,
): ExecutionSnapshot {
  return {
    ...snapshot,
    attempts: snapshot.attempts.map((attempt) =>
      attempt.index === index ? { ...attempt, outcome } : attempt,
    ),
  };
}
