/**
 * HTTP 应用装配。
 * 聚合各业务路由、中间件与全局错误处理，构建 Hono 应用实例。
 */
import { Hono } from "hono";
import { failCode } from "@server/core/response";
import { logger } from "@server/core/logger";
import { requestId } from "./middleware/request-id";
import { observability } from "./middleware/observability";
import { jsonBodyLimit } from "./middleware/body-limit";
import { router as authRouter } from "./routes/auth";
import { router as modelConfigRouter } from "./routes/model-config";
import { router as canvasRouter } from "./routes/canvas";
import { router as assetsRouter } from "./routes/assets";
import { router as generateRouter } from "./routes/generate";
import { router as agentRouter } from "./routes/agent";
import { router as modelsRouter } from "./routes/models";
import { router as modelParamsRouter } from "./routes/model-params";
import { router as captureFrameRouter } from "./routes/capture-frame";
import { router as videoPreviewsRouter } from "./routes/video-previews";
import { router as detachAudioRouter } from "./routes/detach-audio";
import { router as extractClipRouter } from "./routes/extract-video-clip";
import { extractAudioClipRouter } from "./routes/extract-audio-clip";
import { applyAudioSpeedRouter } from "./routes/apply-audio-speed";
import { router as cropVideoRouter } from "./routes/crop-video";
import { router as uploadRouter } from "./routes/upload";
import { router as healthRouter } from "./routes/health";
import { router as metricsRouter } from "./routes/metrics";
import { router as uploadDirectRouter } from "./routes/upload-direct";
import { router as filesRouter } from "./routes/files";
import { router as adminRouter } from "./routes/admin";

// Hono 应用实例
const app = new Hono();

// 请求 ID：先于所有路由执行，使日志与错误响应都能带上同一标识
app.use("*", requestId());
// 访问日志 + HTTP 指标：紧跟 requestId（异步上下文已就绪），在路由之后读状态码与路由模板
app.use("*", observability());

// JSON 请求体分级上限：画布与 Agent 携带整份画布快照（10MB），资产批量次之（2MB），
// 模型配置/生成任务最小（1MB），认证与文件描述请求体很小（64KB）。
// /api/files/* 字节路径不设全局上限：上传走 multipart 且有 upload.max_file_mb 专用校验。
app.use("/api/canvas/*", jsonBodyLimit(10 * 1024 * 1024));
app.use("/api/agent/*", jsonBodyLimit(10 * 1024 * 1024));
app.use("/api/assets/*", jsonBodyLimit(2 * 1024 * 1024));
app.use("/api/generate/*", jsonBodyLimit(1024 * 1024));
app.use("/api/model-config/*", jsonBodyLimit(1024 * 1024));
app.use("/api/models/*", jsonBodyLimit(1024 * 1024));
app.use("/api/auth/*", jsonBodyLimit(64 * 1024));
// 管理后台：设置批量保存等写请求体较小，256KB 足够
app.use("/api/admin/*", jsonBodyLimit(256 * 1024));
app.use("/api/files/access", jsonBodyLimit(64 * 1024));
app.use("/api/files/video-previews", jsonBodyLimit(64 * 1024));
// 文件域其余 JSON 端点（直传票据/完成、媒体编辑）请求体同样很小：统一 64KB 上限，
// 避免绕过全局 JSON 分级上限直接读入任意大请求体；multipart 上传不在此列（有专用流式限流）
for (const path of [
  "/api/files/upload-ticket",
  "/api/files/upload-complete",
  "/api/files/capture-frame",
  "/api/files/crop-video",
  "/api/files/detach-audio",
  "/api/files/extract-clip",
  "/api/files/extract-audio-clip",
  "/api/files/apply-audio-speed",
]) {
  app.use(path, jsonBodyLimit(64 * 1024));
}

// 健康检查（specs/platform/observability-baseline.md 规则 1）：存活与就绪分离，旧 /api/health 已删除
app.route("/", healthRouter);
// 指标端点（规则 2）：默认 404，开启后要求 Bearer token
app.route("/", metricsRouter);

// 路由注册（具体路径优先于通配符 /api/files/*）
app.route("/", authRouter);
app.route("/", modelConfigRouter);
app.route("/", canvasRouter);
app.route("/", assetsRouter);
app.route("/", generateRouter);
app.route("/", agentRouter);
app.route("/", modelsRouter);
app.route("/", modelParamsRouter);
app.route("/", captureFrameRouter);
app.route("/", videoPreviewsRouter);
app.route("/", detachAudioRouter);
app.route("/", extractClipRouter);
app.route("/", extractAudioClipRouter);
app.route("/", applyAudioSpeedRouter);
app.route("/", cropVideoRouter);
app.route("/", uploadRouter);
app.route("/", uploadDirectRouter);
// 文件路由：GET /api/files/* 返回字节，POST /api/files/access 返回访问描述（同一 router，靠方法区分）
app.route("/", filesRouter);
// 管理后台路由（specs/platform/admin-console.md）：/api/admin/* 在路由内逐接口执行 admin 鉴权
app.route("/", adminRouter);

// 404
app.notFound(() => failCode(404, "common.not_found"));

// 全局错误处理：异常详情只进日志，避免内部信息随响应下发。
// 非 2xx 一律禁止缓存（specs/storage/storage-signed-direct-delivery.md 规则 6.2）：
// `failCode` 在错误响应上单点输出 no-store，此处不再逐个补头
app.onError((err) => {
  logger.error({ err }, "Unhandled error");
  return failCode(500, "common.internal_error");
});

export { app };
