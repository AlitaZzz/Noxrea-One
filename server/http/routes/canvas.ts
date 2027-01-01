/**
 * 画布工程路由。
 * 处理画布工程的查询、创建、更新与删除等接口。
 */
import { Hono } from "hono";
import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { authenticateRequest } from "@server/http/middleware/auth";
import {
  canvasCreateSchema,
  canvasOperationsEnvelopeSchema,
  canvasOperationsListSchema,
  canvasUpdateSchema,
} from "@server/schemas/canvas";
import {
  getProjects,
  createProject,
  getProject,
  deleteProject,
  projectExists,
} from "@server/crud/canvas";
import {
  updateProject,
  applyCanvasProjectOperations,
  CanvasFieldConflictError,
  CanvasLeaseLostError,
  CanvasCoverKeyError,
  CanvasMutationIdReusedError,
  CanvasSnapshotStaleError,
} from "@server/services/canvas/project-write";
import {
  CanvasOperationRejectedError,
  type CanvasOperationsRequest,
} from "@leosa/shared/canvas-document-ops";
import { ok, failCode } from "@server/core/response";
import type { ErrorCtx } from "@leosa/shared";
import { logEvent } from "@server/core/logger/utils";
import { isValidId } from "@server/utils/id";
import { isFeaturePromptId } from "@leosa/shared/prompt-catalog";
import { renderAngleTemplate } from "@server/services/canvas/angle-prompt";
import { renderLightingTemplate } from "@server/services/canvas/lighting-prompt";
import { readFeaturePromptTemplate } from "@server/services/canvas/feature-prompts";
import {
  getCanvasPromptTemplateText,
  listPublicPromptTemplateCatalog,
} from "@server/services/canvas/prompt-catalog";
import { createSseResponse } from "../sse";
import {
  broadcastToOthers,
  destroyRoom,
  joinCanvasRoom,
  leaveCanvasRoom,
  withProjectGate,
  type JoinResult,
} from "@server/services/canvas/editor-lease";

const router = new Hono();

// 生成面板 / 工具条共用完整目录（含未投放模板，供令牌按 ID 展开）；
// 菜单/快捷按钮投影在前端只按 placements 过滤，outputType 仅决定派生节点类型。label / description 为内联双语。
// 每次请求直接读库，不设进程内缓存；数据库不可用时记录日志并返回 500，不回退文件。
router.get("/api/canvas/prompt-templates", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  try {
    const catalog = await listPublicPromptTemplateCatalog();
    return c.json(ok(catalog));
  } catch (err) {
    logEvent("canvas", {
      level: "error",
      stage: "prompt_catalog_load_failed",
      err: err instanceof Error ? err.message : String(err),
    });
    return failCode(500, "common.internal_error");
  }
});

router.get("/api/canvas/prompt-template", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const type = c.req.query("type");
  if (!type) return failCode(400, "canvas.missing_type_param");

  try {
    if (isFeaturePromptId(type)) {
      const template = await readFeaturePromptTemplate(type);
      const rendered = type === "lighting"
        ? renderLightingTemplate(template, c.req.query())
        : renderAngleTemplate(template, c.req.query());
      return c.json(ok({ type, template: rendered }));
    }

    const template = await getCanvasPromptTemplateText(type);
    if (template === null) return failCode(404, "canvas.template_not_found", { type });
    return c.json(ok({ type, template }));
  } catch (err) {
    logEvent("canvas", {
      level: "error",
      stage: "prompt_template_load_failed",
      type,
      err: err instanceof Error ? err.message : String(err),
    });
    return failCode(500, "common.internal_error");
  }
});

router.get("/api/canvas/projects", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const projects = await getProjects(auth.user.id);
  return c.json(ok(projects));
});

// POST /api/canvas/projects
router.post("/api/canvas/projects", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  const parsed = canvasCreateSchema.safeParse(body);
  if (!parsed.success) {
    return failCode(422, "common.invalid_request");
  }

  const project = await createProject(auth.user.id, { name: parsed.data.name });

  return c.json(ok(project));
});

// PUT /api/canvas/projects/:id：项目元数据（改名 / 封面）；画布内容只走 operations 接口。
// 严格 schema 拒绝携带 canvasData / lease 的请求（422 common.invalid_request）。
router.put("/api/canvas/projects/:id", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const id = c.req.param("id");
  if (!isValidId(id)) return failCode(400, "canvas.invalid_project_id");

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  const parsed = canvasUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return failCode(422, "common.invalid_request");
  }

  try {
    const project = await updateProject(id, auth.user.id, {
      name: parsed.data.name,
      coverKey: parsed.data.coverKey,
    });
    if (!project) return failCode(404, "canvas.project_not_found");
    return c.json(ok(project));
  } catch (error) {
    // 封面引用不是存储 key 严格形态：无法登记引用账本（GC 会回收），直接拒绝
    if (error instanceof CanvasCoverKeyError) {
      return failCode(422, "common.invalid_request");
    }
    throw error;
  }
});

// PATCH /api/canvas/projects/:id/operations：画布内容保存唯一接口
// （specs/canvas/canvas-save-operations-sync.md 规则 1、3–6）。
router.patch("/api/canvas/projects/:id/operations", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const id = c.req.param("id");
  if (!isValidId(id)) return failCode(400, "canvas.invalid_project_id");

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  // 两级校验：信封（mutationId / lease / operations 数组与上限）失败
  // 属请求契约错误 → common.invalid_request；逐条操作结构 / 路径 / 字段值非法 → canvas.invalid_operation
  const envelope = canvasOperationsEnvelopeSchema.safeParse(body);
  if (!envelope.success) return failCode(422, "common.invalid_request");
  const parsedOperations = canvasOperationsListSchema.safeParse(envelope.data.operations);
  if (!parsedOperations.success) return failCode(422, "canvas.invalid_operation");

  try {
    const result = await applyCanvasProjectOperations(id, auth.user.id, {
      mutationId: envelope.data.mutationId,
      lease: envelope.data.lease,
      baseRevision: envelope.data.baseRevision,
      snapshotHash: envelope.data.snapshotHash,
      operations: parsedOperations.data,
    } satisfies CanvasOperationsRequest);
    if (!result) return failCode(404, "canvas.project_not_found");
    return c.json(ok(result));
  } catch (error) {
    if (error instanceof CanvasLeaseLostError) {
      return failCode(
        409,
        "canvas.editor_lease_lost",
        error.currentRevision !== null ? { revision: error.currentRevision } : undefined,
      );
    }
    if (error instanceof CanvasFieldConflictError) {
      const ctx: ErrorCtx = { revision: error.currentRevision };
      if (error.detail.id !== undefined) ctx.id = error.detail.id;
      if (error.detail.path !== undefined) ctx.path = error.detail.path;
      if (error.detail.field !== undefined) ctx.field = error.detail.field;
      return failCode(409, "canvas.field_conflict", ctx);
    }
    if (error instanceof CanvasSnapshotStaleError) {
      return failCode(409, "canvas.snapshot_stale", {
        revision: error.currentRevision,
        snapshotHash: error.currentSnapshotHash,
      } as ErrorCtx);
    }
    if (error instanceof CanvasMutationIdReusedError) {
      return failCode(409, "canvas.mutation_id_reused");
    }
    if (error instanceof CanvasOperationRejectedError) {
      const status = error.reason === "canvas.invalid_operation" ? 422 : 409;
      return failCode(status, error.reason, error.detail as ErrorCtx | undefined);
    }
    throw error;
  }
});

/**
 * 等待连接终止：SSE 任务体返回即关流，这里把连接挂起到客户端断开。
 * 心跳由 createSseResponse 每 15s 发出，用于防止代理掐断空闲长连接。
 */
function waitUntilAbort(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/**
 * GET /api/canvas/projects/:id/events
 * 画布编辑权事件流：每个页面实例持有一条。首帧 handshake 原子下发
 * 「全量项目快照 + 编辑权租约令牌」——租约轮换与快照读取在同一写临界区内
 * 完成，编辑权与内容从结构上绑定；此后接收 evict（被抢占）。
 * 租约与抢占判定详见 services/canvas/editor-lease。
 */
router.get("/api/canvas/projects/:id/events", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const id = c.req.param("id");
  if (!isValidId(id)) return failCode(400, "canvas.invalid_project_id");

  const sid = c.req.query("sid")?.trim();
  if (!sid || sid.length > 64) return failCode(422, "common.invalid_request");

  // 连接前只做存在性探测（404 语义）：不重复读全量 canvasData，
  // 权威快照以临界区内那次读为准
  if (!(await projectExists(id, auth.user.id))) {
    return failCode(404, "canvas.project_not_found");
  }

  return createSseResponse(request, async ({ emit, signal }) => {
    // 连接一旦加入房间就必须由本连接的 finally 摘除：包括 join 之后快照读取抛错的路径。
    // joined 在临界区内先行留存，避免 getProject 抛错时外层拿不到 connId 而泄漏房间连接。
    let joined: JoinResult | undefined;
    try {
      // 握手临界区：「轮换租约 + 权威快照读」整体原子完成，与内容写互斥——
      // 下发的快照必然是该租约签发时刻的最新版本，迟到写入不可能插在其间落库
      const { joined: activeJoin, project } = await withProjectGate(id, async () => {
        const active = joinCanvasRoom(id, sid, emit); // fresh → 轮换租约令牌
        joined = active;
        const project = await getProject(id, auth.user.id);
        return { joined: active, project };
      });
      // 连接前已探测存在；删除竞态下快照可能已不可读：释放房间并结束流，
      // 客户端按断线重连收敛（重连探测 404 → missing 终态）
      if (!project) return;

      const payload = { revision: project.revision };
      if (activeJoin.fresh) {
        // 快照读取成功才算完成握手：此刻才广播 evict，其余页面立即失效
        // （未完成握手的页面不产生任何驱逐）
        broadcastToOthers(id, sid, "evict", payload);
      } else if (activeJoin.superseded) {
        // 断线期间被他人抢占：只补发 evict（不补发 handshake，页面已死），
        // 避免只靠版本号比对发现不了自己已失效
        emit("evict", payload);
        await waitUntilAbort(signal);
        return;
      }
      emit("handshake", { project, lease: activeJoin.leaseToken });
      await waitUntilAbort(signal);
    } finally {
      if (joined) leaveCanvasRoom(id, sid, joined.connId);
    }
  });
});

// DELETE /api/canvas/projects/:id
router.delete("/api/canvas/projects/:id", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const id = c.req.param("id");
  if (!isValidId(id)) return failCode(400, "canvas.invalid_project_id");

  const result = await deleteProject(id, auth.user.id);
  if (result.count === 0) return failCode(404, "canvas.project_not_found");

  // 房间生命周期与项目对齐：项目删除即释放编辑权房间，
  // 在室连接的后续断开回调因房间不存在而幂等跳过
  destroyRoom(id);

  return c.json(ok(null));
});

export { router };
