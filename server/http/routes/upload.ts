/** 文件上传路由：认证、请求体预检、并发租约、multipart 解析和批次约束。 */
import { Hono } from "hono";

import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { getSetting } from "@server/core/settings";
import { failCode, ok } from "@server/core/response";
import {
  requireUploadUser,
  uploadConcurrencyLease,
  verifyDerivedAuthorization,
  type UploadEnv,
} from "@server/http/middleware/upload";
import {
  jsonBodyLimit,
  uploadBodyLimit,
  uploadBodyStreamLimit,
  UploadBodyTooLargeError,
} from "@server/http/middleware/body-limit";
import { DerivedAuthorizationError, issueDerivedAuthorization } from "@server/services/storage/upload-authorization";
import { derivedPurposeSchema } from "@server/schemas/storage";
import {
  failBatchTooLarge,
  getDerivedUploadLimits,
  getUploadBatchLimits,
} from "@server/services/storage/upload-limits";
import { getStorageBackend } from "@server/services/storage/service";
import { supportsDirectUpload } from "@server/services/storage/backend";
import { UPLOAD_FORMATS } from "@leosa/shared/upload";
import { processUploadBatch } from "@server/services/storage/upload";

const router = new Hono<UploadEnv>();

/** 上传约束：供前端批次调度和格式提示共用，避免两端漂移。 */
router.get("/api/files/upload-limits", requireUploadUser, async (c) => {
  const limits = getUploadBatchLimits();
  return c.json(ok({
    maxSizeMb: getSetting("upload.max_file_mb"),
    maxBatchFiles: limits.maxFiles,
    maxBatchBytes: limits.maxBytes,
    formats: UPLOAD_FORMATS,
    // 直传能力统一判定（与 ticket/complete 同口径）：前端据此选择直传或中转路径
    mode: supportsDirectUpload(getStorageBackend()) ? "direct" : "relay",
  }));
});

/**
 * 签发 derived 中转授权：校验画布归属与节点存在后签发短期凭据。
 * 此端点只发送授权，不接收文件字节；没有授权的任何 ?source=derived 请求都不提权。
 */
router.post(
  "/api/files/upload-derived-authorization",
  requireUploadUser,
  jsonBodyLimit(64 * 1024),
  // 与上传/票据共用按用户闸门：签发要做画布查询与 Redis 写入，不能成为无成本放大点
  uploadConcurrencyLease(),
  async (c) => {
    const body = await readJsonBody(c);
    if (body === INVALID_JSON) return failCode(400, "common.invalid_json");
    const parsed = derivedPurposeSchema.safeParse(body);
    if (!parsed.success) return failCode(422, "common.invalid_request");
    try {
      const token = await issueDerivedAuthorization({
        userId: c.get("uploadUser").id,
        projectId: parsed.data.project_id,
        timelineNodeId: parsed.data.timeline_node_id,
        intentId: parsed.data.intent_id,
        purpose: parsed.data.purpose,
      });
      return c.json(ok({ authorization: token }));
    } catch (err) {
      if (err instanceof DerivedAuthorizationError) return failCode(err.status, err.code);
      throw err;
    }
  },
);

router.post(
  "/api/files/upload",
  requireUploadUser,
  // 先核验授权，再按已核验类型做请求体预检；无效凭据不会获得更大的 body 预算
  verifyDerivedAuthorization,
  uploadBodyLimit(),
  uploadConcurrencyLease(),
  uploadBodyStreamLimit(),
  async (c) => {
    const user = c.get("uploadUser");
    const derived = c.get("derivedAuthorization") !== null;
    const activeLimits = derived ? getDerivedUploadLimits() : getUploadBatchLimits();

    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch (err) {
      if (err instanceof UploadBodyTooLargeError) return failBatchTooLarge(activeLimits);
      return failCode(400, "upload.invalid_form_data");
    }

    const entries = formData.getAll("file");
    const files = entries.filter((entry): entry is File => entry instanceof File);
    if (entries.length !== files.length) return failCode(400, "upload.invalid_form_data");
    if (files.length === 0) return failCode(400, "upload.no_file");

    if (files.length > activeLimits.maxFiles) return failBatchTooLarge(activeLimits);

    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (!derived && totalBytes > activeLimits.maxBytes) return failBatchTooLarge(activeLimits);

    // source 始终只是来源标记；只有服务端授权决定是否豁免固定单文件上限。
    const source = c.req.query("source") === "derived" ? "derived" : "upload";
    const result = await processUploadBatch(files, user.id, source, { derived });
    return c.json(ok(result));
  },
);

export { router };
