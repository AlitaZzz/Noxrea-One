/**
 * 导出产物（derived）上传授权单点。
 *
 * 客户端声称 `source=derived` 不构成放宽限制的依据：授权由服务端签发，
 * 存 Redis 并绑定用户、画布项目/节点、导出意图与用途策略。
 * 中转与直传两条路径共用本模块，complete 按票据记录判定 derived。
 *
 * 授权在有效期内是可重试的短期能力，而不是一次性 nonce：上传/票据在授权后
 * 仍可能因网络、排队或请求体校验失败而重试，消费即失效会让合法导出无法恢复。
 * 放宽范围仅限固定单文件大小上限；用户配额、MIME、哈希和落库复检始终执行。
 */
import { randomUUID } from "crypto";

import { prisma } from "@server/core/database/client";
import { getRequestPathRedis } from "@server/core/redis/client";
import type { ErrorCode } from "@server/core/errors/codes";
import { parseJsonObject } from "@server/crud/json-column";

export const DERIVED_UPLOAD_PURPOSE = "timeline-export" as const;
/** 授权有效期：覆盖一次大文件上传 + complete，过期即失效 */
export const DERIVED_AUTH_TTL_SECONDS = 15 * 60;
const KEY_PREFIX = "noxrea:upload-derived:auth:";

/** 授权分派结果：derived 授权只豁免固定大小上限，其余校验全部保留 */
export interface DerivedUploadAuthorization {
  purpose: typeof DERIVED_UPLOAD_PURPOSE;
  projectId: string;
  intentId: string;
  timelineNodeId: string;
}

export class DerivedAuthorizationError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
  ) {
    super(code);
    this.name = "DerivedAuthorizationError";
  }
}

export interface IssueDerivedAuthorizationInput {
  userId: number;
  projectId: string;
  timelineNodeId: string;
  intentId: string;
  /** 服务端校验用途与大小策略：前端不可自报 derived */
  purpose: typeof DERIVED_UPLOAD_PURPOSE;
}

/**
 * 签发短期授权：校验画布归属与节点存在、用途标识、请求指纹，再写入 Redis。
 * 失败一律不产生授权；Redis 未初始化时明确失败，不降级成普通上传提权。
 */
export async function issueDerivedAuthorization(input: IssueDerivedAuthorizationInput): Promise<string> {
  if (input.purpose !== DERIVED_UPLOAD_PURPOSE) {
    throw new DerivedAuthorizationError(422, "common.invalid_request");
  }
  if (!isValidIntentId(input.intentId) || !isValidNodeId(input.timelineNodeId) || !isValidProjectId(input.projectId)) {
    throw new DerivedAuthorizationError(422, "common.invalid_request");
  }

  const project = await prisma.canvasProject.findFirst({
    where: { id: input.projectId, userId: input.userId },
    select: { canvasData: true },
  });
  if (!project) throw new DerivedAuthorizationError(404, "canvas.project_not_found");
  if (!hasTimelineNode(project.canvasData, input.timelineNodeId)) {
    throw new DerivedAuthorizationError(404, "canvas.node_not_found");
  }

  const redis = getRequestPathRedis();
  if (!redis) throw new DerivedAuthorizationError(503, "upload.authorization_unavailable");
  const token = randomUUID();
  await redis.set(KEY_PREFIX + token, JSON.stringify({
    userId: input.userId,
    purpose: input.purpose,
    projectId: input.projectId,
    intentId: input.intentId,
    timelineNodeId: input.timelineNodeId,
  }), "EX", DERIVED_AUTH_TTL_SECONDS);
  return token;
}

/**
 * 读取并校验授权：有效期内允许同一导出意图重试，不删除记录。
 * 失效只由有效期控制；调用方不得因为一次失败就要求用户重新导出。
 */
export async function resolveDerivedAuthorization(
  userId: number,
  token: string,
): Promise<DerivedUploadAuthorization> {
  const redis = getRequestPathRedis();
  if (!redis) throw new DerivedAuthorizationError(503, "upload.authorization_unavailable");
  const raw = await redis.get(KEY_PREFIX + token);
  if (!raw) throw new DerivedAuthorizationError(403, "upload.authorization_invalid");
  try {
    const record = JSON.parse(raw) as Record<string, unknown>;
    if (
      record.userId !== userId ||
      record.purpose !== DERIVED_UPLOAD_PURPOSE ||
      typeof record.projectId !== "string" ||
      typeof record.intentId !== "string" ||
      typeof record.timelineNodeId !== "string"
    ) {
      throw new DerivedAuthorizationError(403, "upload.authorization_invalid");
    }
    return {
      purpose: DERIVED_UPLOAD_PURPOSE,
      projectId: record.projectId,
      intentId: record.intentId,
      timelineNodeId: record.timelineNodeId,
    };
  } catch (error) {
    if (error instanceof DerivedAuthorizationError) throw error;
    throw new DerivedAuthorizationError(403, "upload.authorization_invalid");
  }
}

function isValidIntentId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function isValidNodeId(value: string): boolean {
  return value.length > 0 && value.length <= 200;
}

function isValidProjectId(value: string): boolean {
  return value.length > 0 && value.length <= 100;
}

/**
 * 画布内容在数据库中按 TEXT 存储，必须先解析 JSON 文本再读取 nodes。
 * 解析失败或结构不符按不存在处理（授权端点不猜测损坏数据）。
 */
function hasTimelineNode(canvasData: unknown, nodeId: string): boolean {
  const nodes = parseJsonObject(canvasData).nodes;
  if (!Array.isArray(nodes)) return false;
  return nodes.some((node) => {
    if (!node || typeof node !== "object") return false;
    const value = node as { id?: unknown; type?: unknown };
    return value.id === nodeId && value.type === "timeline-node";
  });
}
