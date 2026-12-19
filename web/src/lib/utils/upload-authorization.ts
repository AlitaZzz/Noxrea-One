/**
 * derived 上传授权的前端请求层。
 *
 * 只负责把「服务端已验证的用途标识」换成短期授权凭据；凭据本身由服务端签发，
 * 客户端不能通过声称 source=derived 获得任何限制放宽。
 */
import {
  DERIVED_UPLOAD_PURPOSE,
  type DerivedUploadPurpose,
} from "@leosa/shared/upload";

import { api } from "@/lib/api/client";
import i18n from "@/lib/i18n/config";
import { UploadBusinessError } from "@/lib/utils/upload";

/**
 * 生成一次导出会话的 intentId。
 * 服务端授权契约只接受 `[A-Za-z0-9_-]{1,128}`（server/schemas/storage.ts），
 * 节点 ID、分辨率等可能含 `:` 的值不得拼入。
 */
export function createDerivedIntentId(): string {
  return `${DERIVED_UPLOAD_PURPOSE}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface DerivedUploadAuthorizationRequest {
  projectId: string;
  timelineNodeId: string;
  intentId: string;
  purpose: DerivedUploadPurpose;
}

export interface DerivedUploadAuthorization {
  token: string;
}

/** 申请 derived 专用通道授权；无有效画布编辑权时服务端拒绝，调用方不得回退普通上传。 */
export async function requestDerivedAuthorization(
  request: DerivedUploadAuthorizationRequest,
): Promise<DerivedUploadAuthorization> {
  const data = await api<{ authorization: string }>("/api/files/upload-derived-authorization", {
    method: "POST",
    body: JSON.stringify({
      project_id: request.projectId,
      timeline_node_id: request.timelineNodeId,
      intent_id: request.intentId,
      purpose: request.purpose,
    }),
  });
  if (!data || typeof data.authorization !== "string" || data.authorization.length === 0) {
    throw new UploadBusinessError(i18n.t("error.parse_failed"));
  }
  return { token: data.authorization };
}
