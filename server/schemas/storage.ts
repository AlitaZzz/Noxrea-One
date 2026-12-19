/**
 * 存储直传请求校验模式（specs/storage/storage-s3-backend.md 业务规则 6）。
 * 哈希一律 64 位小写十六进制（SHA256），与 file_objects.hash 同一命名空间。
 */
import { z } from "zod";

import {
  DERIVED_INTENT_ID_PATTERN,
  DERIVED_PROJECT_ID_MAX_LENGTH,
  DERIVED_TIMELINE_NODE_ID_MAX_LENGTH,
  DERIVED_UPLOAD_PURPOSE,
} from "@leosa/shared/upload";

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

const purpose = z.literal(DERIVED_UPLOAD_PURPOSE);
const intentId = z.string().regex(DERIVED_INTENT_ID_PATTERN);
const nodeId = z.string().min(1).max(DERIVED_TIMELINE_NODE_ID_MAX_LENGTH);
const token = z.string().min(1).max(200);

/** derived 用途标识由服务端校验；它只是「申请使用专用通道」的请求，不构成提权凭据。 */
export const derivedPurposeSchema = z.object({
  purpose,
  intent_id: intentId,
  timeline_node_id: nodeId,
  project_id: z.string().min(1).max(DERIVED_PROJECT_ID_MAX_LENGTH),
});

export const uploadTicketSchema = z.object({
  hash: sha256Hex,
  size: z.number().int().positive(),
  name: z.string().min(1).max(255),
  content_type: z.string().max(100).optional(),
  /** 来源标记：只写入 file_object.source，不参与限制分派 */
  source: z.enum(["upload", "derived"]).optional(),
  derived: derivedPurposeSchema.optional(),
  /** 服务端签发的 derived 授权凭据：与用途标识一起构成授权请求 */
  derived_authorization: token.optional(),
});

export const uploadCompleteSchema = z.object({
  staging_key: z.string().min(1).max(200),
  hash: sha256Hex,
  name: z.string().min(1).max(255),
  content_type: z.string().max(100).optional(),
  /** 来源与提权标记只由票据签发的 staging key 记录；complete body 不接收 source/授权 */
});
