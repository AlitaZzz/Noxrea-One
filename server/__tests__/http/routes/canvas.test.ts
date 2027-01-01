import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  listPublicPromptTemplateCatalog: vi.fn(),
  getCanvasPromptTemplateText: vi.fn(),
  readFeaturePromptTemplate: vi.fn(),
  getProjects: vi.fn(),
  createProject: vi.fn(),
  getProject: vi.fn(),
  updateProject: vi.fn(),
  applyCanvasProjectOperations: vi.fn(),
  deleteProject: vi.fn(),
  projectExists: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({ authenticateRequest: mocks.authenticateRequest }));
vi.mock("@server/services/canvas/prompt-catalog", () => ({
  listPublicPromptTemplateCatalog: mocks.listPublicPromptTemplateCatalog,
  getCanvasPromptTemplateText: mocks.getCanvasPromptTemplateText,
}));
vi.mock("@server/services/canvas/feature-prompts", () => ({
  readFeaturePromptTemplate: mocks.readFeaturePromptTemplate,
}));
vi.mock("@server/core/database/client", () => ({ prisma: {} }));
// 读写函数替换为 mock；错误类保持真实实现（路由按 instanceof 分支映射状态码）
vi.mock("@server/crud/canvas", () => ({
  getProjects: mocks.getProjects,
  createProject: mocks.createProject,
  getProject: mocks.getProject,
  deleteProject: mocks.deleteProject,
  projectExists: mocks.projectExists,
}));
vi.mock("@server/services/canvas/project-write", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/canvas/project-write")>();
  return {
    ...actual,
    updateProject: mocks.updateProject,
    applyCanvasProjectOperations: mocks.applyCanvasProjectOperations,
  };
});

import { router } from "@server/http/routes/canvas";
import { connectionCount, resetCanvasPresence } from "@server/services/canvas/editor-lease";
import {
  CanvasCoverKeyError,
  CanvasFieldConflictError,
  CanvasLeaseLostError,
  CanvasMutationIdReusedError,
  CanvasSnapshotStaleError,
} from "@server/services/canvas/project-write";
import { CanvasOperationRejectedError } from "@leosa/shared/canvas-document-ops";

interface CatalogEntryResponse {
  id: string;
  outputType: "image" | "text" | "video";
  group: string;
  label: { zh: string; en: string };
  description: { zh: string; en: string };
  order: number;
  template: string;
  iconKey: string;
  placements: Array<
    "image-preset-menu" | "image-node-toolbar" | "video-preset-menu" | "video-node-toolbar"
  >;
}

interface CatalogResponse {
  groups: { id: string; label: { zh: string; en: string }; column: number; order: number }[];
  entries: CatalogEntryResponse[];
}

interface TemplateResponse {
  type: string;
  template: string;
}

const catalogFixture: CatalogResponse = {
  groups: [
    { id: "view", label: { zh: "多视图", en: "Multi-View" }, column: 1, order: 1 },
    { id: "prompt", label: { zh: "提示词", en: "Prompt" }, column: 1, order: 5 },
  ],
  entries: [
    {
      id: "characterFourView",
      outputType: "image",
      group: "view",
      label: { zh: "角色四视图", en: "Character Four-View" },
      description: { zh: "四视图", en: "Four views" },
      order: 3,
      template: "FOUR VIEW TEMPLATE",
      iconKey: "character-four-view",
      placements: ["image-preset-menu"],
    },
    {
      id: "reverse",
      outputType: "text",
      group: "prompt",
      label: { zh: "反推提示词", en: "Reverse Prompt" },
      description: { zh: "反推", en: "Reverse" },
      order: 11,
      template: "REVERSE TEMPLATE",
      iconKey: "reverse-prompt",
      placements: ["image-node-toolbar", "video-node-toolbar"],
    },
  ],
};

const featurePromptTemplates: Record<string, string> = {
  lighting: "Light {{direction}} {{elevation}} {{color}} {{strength}}.",
  angle: "Angle {{viewpoint}} {{pitch}} {{distance}} {{note}}.",
};

function mockCatalogTexts() {
  const texts = new Map(catalogFixture.entries.map((entry) => [entry.id, entry.template]));
  mocks.getCanvasPromptTemplateText.mockImplementation(
    async (id: string) => texts.get(id) ?? null,
  );
  mocks.readFeaturePromptTemplate.mockImplementation(
    async (id: keyof typeof featurePromptTemplates) => featurePromptTemplates[id],
  );
}

const project = {
  id: "p1234567890123",
  userId: "01900000-0000-7000-8000-000000000001",
  name: "Demo",
  revision: 3,
  canvasData: { nodes: [] },
  nodeCount: 0,
  thumbnailSrc: null,
  coverKey: null,
};

async function request<T = unknown>(path: string) {
  const response = await router.request(path);
  return { status: response.status, body: await response.json() as { data: T; error?: string } };
}

async function put(path: string, body: unknown) {
  return router.request(path, {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

interface SseFrame {
  event: string;
  data: Record<string, unknown>;
}

interface OpenSse {
  readFrames(count: number): Promise<SseFrame[]>;
  expectNoMoreFrames(): Promise<void>;
  close(): Promise<void>;
}

/** 打开 SSE 连接并按帧读取；close 取消 reader 以触发服务端断连清理 */
async function openSse(path: string): Promise<OpenSse> {
  const response = await router.request(path);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const readFrames = async (count: number): Promise<SseFrame[]> => {
    const frames: SseFrame[] = [];
    while (frames.length < count) {
      const { done, value } = await reader.read();
      if (done) throw new Error(`SSE stream ended early: got ${frames.length}/${count} frames`);
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      let event = "";
      for (const line of lines) {
        if (line.startsWith(":")) continue;
        if (line.startsWith("event: ")) {
          event = line.slice(7).trim();
          continue;
        }
        if (!line.startsWith("data: ")) continue;
        frames.push({ event: event || "message", data: JSON.parse(line.slice(6)) });
        event = "";
      }
    }
    return frames;
  };

  return {
    readFrames,
    // 所有事件帧都在连接建立时同步 emit（此后路由进入 waitUntilAbort），
    // 短暂静默即证明不会再有后续帧（如 superseded 分支不补发 handshake）
    async expectNoMoreFrames() {
      const result = await Promise.race([
        reader.read(),
        new Promise<"quiet">((resolve) => setTimeout(() => resolve("quiet"), 50)),
      ]);
      expect(result).toBe("quiet");
    },
    async close() {
      await reader.cancel().catch(() => {});
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetCanvasPresence();
  mocks.authenticateRequest.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
  mocks.listPublicPromptTemplateCatalog.mockResolvedValue(catalogFixture);
  mockCatalogTexts();
  mocks.projectExists.mockResolvedValue(true);
  mocks.getProject.mockResolvedValue(project);
});

describe("canvas prompt template routes", () => {
  it("returns the database catalog as-is through the ok envelope", async () => {
    const { status, body } = await request<CatalogResponse>("/api/canvas/prompt-templates");
    expect(status).toBe(200);
    expect(body.data).toEqual(catalogFixture);
    expect(mocks.listPublicPromptTemplateCatalog).toHaveBeenCalledTimes(1);
  });

  it("reads the catalog on every request without route-level caching", async () => {
    await request<CatalogResponse>("/api/canvas/prompt-templates");
    const updated: CatalogResponse = structuredClone(catalogFixture);
    updated.entries[0].template = "Updated four-view prompt";
    mocks.listPublicPromptTemplateCatalog.mockResolvedValue(updated);
    const { body } = await request<CatalogResponse>("/api/canvas/prompt-templates");
    expect(body.data.entries.find((entry) => entry.id === "characterFourView")?.template)
      .toBe("Updated four-view prompt");
    expect(mocks.listPublicPromptTemplateCatalog).toHaveBeenCalledTimes(2);
  });

  it("returns a stored template by id and interpolates feature prompts from the database", async () => {
    const reverse = await request<TemplateResponse>("/api/canvas/prompt-template?type=reverse");
    expect(reverse.body.data).toEqual({ type: "reverse", template: "REVERSE TEMPLATE" });
    expect(mocks.getCanvasPromptTemplateText).toHaveBeenLastCalledWith("reverse");

    const fourView = await request<TemplateResponse>("/api/canvas/prompt-template?type=characterFourView");
    expect(fourView.body.data).toEqual({ type: "characterFourView", template: "FOUR VIEW TEMPLATE" });

    const lighting = await request<TemplateResponse>(
      "/api/canvas/prompt-template?type=lighting&azimuth=90&elevation=16&kelvin=3500&intensity=40",
    );
    expect(lighting.body.data.type).toBe("lighting");
    expect(lighting.body.data.template).toBe(
      "Light above and to the right of the scene shining diagonally downward warm yellow light (approximately 3500K) soft (approximately 40%).",
    );
    expect(mocks.readFeaturePromptTemplate).toHaveBeenLastCalledWith("lighting");

    const angle = await request<TemplateResponse>(
      "/api/canvas/prompt-template?type=angle&azimuth=180&elevation=0&zoom=2",
    );
    expect(angle.body.data.type).toBe("angle");
    expect(angle.body.data.template).toContain("directly behind the subject (azimuth approximately 180°)");
    expect(angle.body.data.template).toContain("wide shot");
    expect(angle.body.data.template).not.toMatch(/\{\{/);
    expect(mocks.readFeaturePromptTemplate).toHaveBeenLastCalledWith("angle");
  });

  it("rejects absent and unknown types", async () => {
    expect(await request("/api/canvas/prompt-template"))
      .toMatchObject({ status: 400, body: { error: "canvas.missing_type_param" } });
    expect(await request("/api/canvas/prompt-template?type=nonexistent"))
      .toMatchObject({ status: 404, body: { error: "canvas.template_not_found" } });
    expect(mocks.getCanvasPromptTemplateText).toHaveBeenLastCalledWith("nonexistent");
  });

  it("maps database read failures to 500 internal_error without fallback", async () => {
    mocks.listPublicPromptTemplateCatalog.mockRejectedValueOnce(new Error("db down"));
    const catalogFailure = await request("/api/canvas/prompt-templates");
    expect(catalogFailure.status).toBe(500);
    expect(catalogFailure.body).toMatchObject({ error: "common.internal_error" });

    mocks.getCanvasPromptTemplateText.mockRejectedValueOnce(new Error("db down"));
    const templateFailure = await request("/api/canvas/prompt-template?type=reverse");
    expect(templateFailure.status).toBe(500);
    expect(templateFailure.body).toMatchObject({ error: "common.internal_error" });

    mocks.readFeaturePromptTemplate.mockRejectedValueOnce(new Error("feature row missing"));
    const featureFailure = await request("/api/canvas/prompt-template?type=lighting");
    expect(featureFailure.status).toBe(500);
    expect(featureFailure.body).toMatchObject({ error: "common.internal_error" });
  });

  it("requires authentication for all endpoints", async () => {
    mocks.authenticateRequest.mockImplementation(async () => ({
      error: Response.json({ error: "auth.not_authenticated" }, { status: 401 }),
    }));
    expect((await request<CatalogResponse>("/api/canvas/prompt-templates")).status).toBe(401);
    expect((await request("/api/canvas/prompt-template?type=reverse")).status).toBe(401);
    expect((await request("/api/canvas/projects/p1234567890123/events?sid=A")).status).toBe(401);
    expect((await put("/api/canvas/projects/p1234567890123", { name: "x" })).status).toBe(401);
    expect(mocks.listPublicPromptTemplateCatalog).not.toHaveBeenCalled();
    expect(mocks.getCanvasPromptTemplateText).not.toHaveBeenCalled();
    expect(mocks.readFeaturePromptTemplate).not.toHaveBeenCalled();
    expect(mocks.projectExists).not.toHaveBeenCalled();
    expect(mocks.updateProject).not.toHaveBeenCalled();
  });
});

describe("POST /api/canvas/projects（空画布创建契约）", () => {
  const post = (body: unknown) => router.request("/api/canvas/projects", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

  it("只传名称：服务端创建空画布，客户端不提交内容", async () => {
    mocks.createProject.mockResolvedValue(project);

    const response = await post({ name: "New" });

    expect(response.status).toBe(200);
    expect(mocks.createProject).toHaveBeenCalledWith("01900000-0000-7000-8000-000000000001", { name: "New" });
  });

  it("携带 canvasData：422，且不进入创建用例", async () => {
    const response = await post({ name: "New", canvasData: { nodes: [] } });

    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.createProject).not.toHaveBeenCalled();
  });
});

describe("GET /api/canvas/projects/:id/events（原子握手）", () => {
  it("首帧下发 handshake：全量项目快照 + 租约令牌（sync 事件已删除）", async () => {
    const sse = await openSse("/api/canvas/projects/p1234567890123/events?sid=A");
    const frames = await sse.readFrames(1);

    expect(frames).toHaveLength(1);
    expect(frames[0]!.event).toBe("handshake");
    expect(frames[0]!.data.project).toEqual(project);
    expect(frames[0]!.data.lease).toEqual(expect.any(Number));
    expect(frames[0]!.data.lease as number).toBeGreaterThan(0);
    // 权威快照在写临界区内读取（租约轮换之后）
    expect(mocks.getProject).toHaveBeenCalledWith("p1234567890123", "01900000-0000-7000-8000-000000000001");
    await sse.expectNoMoreFrames();
    await sse.close();
  });

  it("全新页面实例完成握手后才驱逐他人：先连者收到 evict", async () => {
    const a = await openSse("/api/canvas/projects/p1234567890123/events?sid=A");
    expect((await a.readFrames(1)).map((frame) => frame.event)).toEqual(["handshake"]);

    // B 全新进入：B 收到 handshake，A 收到 evict（revision 来自同一快照读）
    const b = await openSse("/api/canvas/projects/p1234567890123/events?sid=B");
    expect((await b.readFrames(1)).map((frame) => frame.event)).toEqual(["handshake"]);

    const evict = await a.readFrames(1);
    expect(evict).toEqual([{ event: "evict", data: { revision: project.revision } }]);

    await a.close();
    await b.close();
  });

  it("同 sid 重连：握手令牌不变（回归不轮换租约）", async () => {
    const first = await openSse("/api/canvas/projects/p1234567890123/events?sid=A");
    const firstLease = (await first.readFrames(1))[0]!.data.lease as number;
    await first.close();

    const second = await openSse("/api/canvas/projects/p1234567890123/events?sid=A");
    const secondLease = (await second.readFrames(1))[0]!.data.lease as number;
    expect(secondLease).toBe(firstLease);
    await second.close();
  });

  it("superseded 重连：只补发 evict，不补发 handshake", async () => {
    const a = await openSse("/api/canvas/projects/p1234567890123/events?sid=A");
    await a.readFrames(1);

    // B 抢占，A 断线
    const b = await openSse("/api/canvas/projects/p1234567890123/events?sid=B");
    await b.readFrames(1);
    await a.close();

    // A 同 sid 重连：断线期间已被抢占，只补发 evict 引导其进入过期态
    const rejoin = await openSse("/api/canvas/projects/p1234567890123/events?sid=A");
    const frames = await rejoin.readFrames(1);
    expect(frames).toEqual([{ event: "evict", data: { revision: project.revision } }]);
    await rejoin.expectNoMoreFrames();
    await rejoin.close();
    await b.close();
  });

  it("项目不存在：连接前 404，不建立 SSE 流也不读快照", async () => {
    mocks.projectExists.mockResolvedValue(false);
    const response = await router.request("/api/canvas/projects/p1234567890123/events?sid=A");
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "canvas.project_not_found" });
    expect(mocks.projectExists).toHaveBeenCalledWith("p1234567890123", "01900000-0000-7000-8000-000000000001");
    expect(mocks.getProject).not.toHaveBeenCalled();
  });

  it("缺失 sid：422", async () => {
    const response = await router.request("/api/canvas/projects/p1234567890123/events");
    expect(response.status).toBe(422);
    expect(mocks.projectExists).not.toHaveBeenCalled();
  });

  it("握手中读取快照失败：释放已加入的房间连接，不泄漏连接", async () => {
    mocks.getProject.mockRejectedValueOnce(new Error("db unavailable"));
    const response = await router.request("/api/canvas/projects/p1234567890123/events?sid=A");
    expect(response.status).toBe(200);
    // createSseResponse 捕获异常后发 error 帧并关流；读取到结束确保 finally 已执行
    await response.text();

    expect(connectionCount("p1234567890123")).toBe(0);
  });
});

function patchOperations(body: unknown) {
  return router.request("/api/canvas/projects/p1234567890123/operations", {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const operationsBody = {
  mutationId: "mutation-0001",
  lease: 42,
  baseRevision: 3,
  snapshotHash: "snap-abc",
  operations: [
    { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "x" }] },
  ],
};

describe("PUT /api/canvas/projects/:id（元数据契约）", () => {
  it("携带 canvasData 的旧整快照保存：422 且不进入写用例", async () => {
    const response = await put("/api/canvas/projects/p1234567890123", { canvasData: { nodes: [] } });
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.updateProject).not.toHaveBeenCalled();
  });

  it("携带 baseRevision / lease 的旧内容字段：严格 schema 拒绝 422", async () => {
    expect((await put("/api/canvas/projects/p1234567890123", { canvasData: { nodes: [] }, baseRevision: 3, lease: 42 })).status).toBe(422);
    expect((await put("/api/canvas/projects/p1234567890123", { name: "x", lease: 42 })).status).toBe(422);
    expect(mocks.updateProject).not.toHaveBeenCalled();
  });

  it("纯改名：进入元数据写用例（不携带内容字段）", async () => {
    mocks.updateProject.mockResolvedValue(project);
    const response = await put("/api/canvas/projects/p1234567890123", { name: "renamed" });
    expect(response.status).toBe(200);
    expect(mocks.updateProject).toHaveBeenCalledWith(
      "p1234567890123",
      "01900000-0000-7000-8000-000000000001",
      { name: "renamed", coverKey: undefined },
    );
  });

  it("封面引用无法登记账本：映射 422，不透传为 500", async () => {
    mocks.updateProject.mockRejectedValueOnce(new CanvasCoverKeyError());
    const response = await put("/api/canvas/projects/p1234567890123", { coverKey: `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}.png` });

    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toBe("common.invalid_request");
  });
});

describe("PATCH /api/canvas/projects/:id/operations（operations 保存契约）", () => {
  it("合法请求原样传入写用例并返回 revision / mutationId", async () => {
    mocks.applyCanvasProjectOperations.mockResolvedValue({ revision: 4, mutationId: "mutation-0001" });
    const response = await patchOperations(operationsBody);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { revision: 4, mutationId: "mutation-0001" },
    });
    expect(mocks.applyCanvasProjectOperations).toHaveBeenCalledWith(
      "p1234567890123",
      "01900000-0000-7000-8000-000000000001",
      {
        mutationId: "mutation-0001",
        lease: 42,
        baseRevision: 3,
        snapshotHash: "snap-abc",
        operations: operationsBody.operations,
      },
    );
  });

  it("请求信封非法（缺 lease / 含旧 baseRevision / mutationId 非法 / operations 为空或超 500）：422 common.invalid_request", async () => {
    const envelopeCases = [
      { ...operationsBody, operations: [] },
      { ...operationsBody, operations: Array.from({ length: 501 }, () => operationsBody.operations[0]) },
      { mutationId: "mutation-0001", operations: operationsBody.operations },
      { ...operationsBody, mutationId: "short" },
      { ...operationsBody, baseRevision: undefined },
      { ...operationsBody, snapshotHash: "" },
      { ...operationsBody, extra: 1 },
    ];
    for (const body of envelopeCases) {
      const response = await patchOperations(body);
      expect(response.status).toBe(422);
      expect(((await response.json()) as { error: string }).error).toBe("common.invalid_request");
    }
    expect(mocks.applyCanvasProjectOperations).not.toHaveBeenCalled();
  });

  it("操作结构非法（未知类型 / 空路径 / 缺 value / 未知顶层字段）：422 canvas.invalid_operation", async () => {
    const operationCases = [
      { ...operationsBody, operations: [{ type: "unknown_op" }] },
      { ...operationsBody, operations: [{ type: "patch_node", id: "n1", set: [{ path: [], value: 1 }] }] },
      { ...operationsBody, operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data"] }] }] },
      { ...operationsBody, operations: [{ type: "set_field", field: "title", value: 1 }] },
    ];
    for (const body of operationCases) {
      const response = await patchOperations(body);
      expect(response.status).toBe(422);
      expect(((await response.json()) as { error: string }).error).toBe("canvas.invalid_operation");
    }
    expect(mocks.applyCanvasProjectOperations).not.toHaveBeenCalled();
  });

  it("项目不存在：404 canvas.project_not_found", async () => {
    mocks.applyCanvasProjectOperations.mockResolvedValue(null);
    const response = await patchOperations(operationsBody);
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: string }).error).toBe("canvas.project_not_found");
  });

  it("租约失效：409 canvas.editor_lease_lost 并携带当前版本", async () => {
    mocks.applyCanvasProjectOperations.mockRejectedValueOnce(new CanvasLeaseLostError(7));
    const response = await patchOperations(operationsBody);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "canvas.editor_lease_lost",
      ctx: { revision: 7 },
    });
  });

  it("字段冲突：409 canvas.field_conflict 并携带当前版本与 id / path / field", async () => {
    mocks.applyCanvasProjectOperations.mockRejectedValueOnce(
      new CanvasFieldConflictError(9, { id: "n1", path: ["data", "label"] }),
    );
    const response = await patchOperations(operationsBody);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "canvas.field_conflict",
      ctx: { revision: 9, id: "n1", path: ["data", "label"] },
    });
  });

  it("快照过期：409 canvas.snapshot_stale 并携带当前版本与哈希", async () => {
    mocks.applyCanvasProjectOperations.mockRejectedValueOnce(
      new CanvasSnapshotStaleError(9, "current-hash"),
    );
    const response = await patchOperations(operationsBody);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "canvas.snapshot_stale",
      ctx: { revision: 9, snapshotHash: "current-hash" },
    });
  });

  it("同 mutationId 不同内容：409 canvas.mutation_id_reused", async () => {
    mocks.applyCanvasProjectOperations.mockRejectedValueOnce(new CanvasMutationIdReusedError());
    const response = await patchOperations(operationsBody);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toBe("canvas.mutation_id_reused");
  });

  it("对象不存在 / 已存在：409 + 对应原因；非法操作：422 canvas.invalid_operation", async () => {
    mocks.applyCanvasProjectOperations.mockRejectedValueOnce(new CanvasOperationRejectedError("canvas.object_missing", "missing"));
    const missing = await patchOperations(operationsBody);
    expect(missing.status).toBe(409);
    expect(((await missing.json()) as { error: string }).error).toBe("canvas.object_missing");

    mocks.applyCanvasProjectOperations.mockRejectedValueOnce(new CanvasOperationRejectedError("canvas.object_conflict", "exists"));
    const conflict = await patchOperations(operationsBody);
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toBe("canvas.object_conflict");

    mocks.applyCanvasProjectOperations.mockRejectedValueOnce(new CanvasOperationRejectedError("canvas.invalid_operation", "bad"));
    const invalid = await patchOperations(operationsBody);
    expect(invalid.status).toBe(422);
    expect(((await invalid.json()) as { error: string }).error).toBe("canvas.invalid_operation");
  });

  it("旧整快照 PATCH 路由已下线（404）", async () => {
    const response = await router.request("/api/canvas/projects/p1234567890123", {
      method: "PATCH",
      body: JSON.stringify({ nodes: { upsert: [], delete: [] }, baseRevision: 3, lease: 42 }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(404);
    expect(mocks.applyCanvasProjectOperations).not.toHaveBeenCalled();
  });
});
