import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  createSession: vi.fn(),
  getSession: vi.fn(),
  listMessages: vi.fn(),
  createMessage: vi.fn(),
  touchSession: vi.fn(),
  renameSession: vi.fn(),
  runCompletionStream: vi.fn(),
  resolveAgentSelection: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@server/crud/agent", () => ({
  createSession: mocks.createSession,
  listSessions: vi.fn(),
  getSession: mocks.getSession,
  renameSession: mocks.renameSession,
  deleteSession: vi.fn(),
  createMessage: mocks.createMessage,
  listMessages: mocks.listMessages,
  touchSession: mocks.touchSession,
}));
vi.mock("@server/services/agent/completion", () => ({
  runCompletionStream: mocks.runCompletionStream,
}));
vi.mock("@server/services/platform/catalog", () => ({
  resolveAgentSelection: mocks.resolveAgentSelection,
}));

import { router } from "@server/http/routes/agent";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticateRequest.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
  mocks.resolveAgentSelection.mockResolvedValue({ model: "text-public", optionId: "opt-1" });
});

describe("Agent 请求校验", () => {
  it("无效创建会话载荷返回 422，而不是把 ZodError 当 500", async () => {
    const response = await router.request("/api/agent/sessions", {
      method: "POST",
      body: JSON.stringify({ title: 123 }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "common.invalid_request" });
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("无效流式载荷返回 422，不创建 SSE 响应", async () => {
    mocks.getSession.mockResolvedValue({ id: 1, userId: "01900000-0000-7000-8000-000000000001" });
    const response = await router.request("/api/agent/sessions/1/stream", {
      method: "POST",
      body: JSON.stringify({ refImages: "not-an-array" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "common.invalid_request" });
    expect(mocks.runCompletionStream).not.toHaveBeenCalled();
  });


  it("项目缺失或不归属当前用户时返回 404", async () => {
    mocks.createSession.mockResolvedValue(null);
    const response = await router.request("/api/agent/sessions", {
      method: "POST",
      body: JSON.stringify({ projectId: "missing" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "canvas.project_not_found" });
  });
});

describe("Agent 响应契约", () => {
  it("成功响应统一使用 { code, data, msg } envelope，不再返回裸 JSON", async () => {
    mocks.createSession.mockResolvedValue({ id: 1, title: "New Chat" });
    const response = await router.request("/api/agent/sessions", {
      method: "POST",
      body: JSON.stringify({ title: "New Chat" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ code: 200, data: { id: 1, title: "New Chat" }, msg: "success" });
  });
});

describe("Agent 项目绑定（R-AGENT-01 第二道防线）", () => {
  /** createSession 已绑定 pA 的项目级会话 */
  const BOUND = { id: 1, userId: "01900000-0000-7000-8000-000000000001", projectId: "pA" };

  beforeEach(() => {
    // 流式端点放行路径的最小闭环依赖
    mocks.listMessages.mockResolvedValue([]);
    mocks.createMessage.mockResolvedValue({ id: 1 });
    mocks.runCompletionStream.mockResolvedValue({ ok: true, text: "done" });
  });

  it("跨项目使用项目级会话读历史：403，不返回消息", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1/messages?projectId=pB");

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "agent.session_project_mismatch" });
    expect(mocks.listMessages).not.toHaveBeenCalled();
  });

  it("项目一致读历史：放行", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1/messages?projectId=pA");

    expect(response.status).toBe(200);
    expect(mocks.listMessages).toHaveBeenCalledTimes(1);
  });

  it("未绑定项目的会话（projectId null）不受约束：无参数放行", async () => {
    mocks.getSession.mockResolvedValue({ id: 2, userId: "01900000-0000-7000-8000-000000000001", projectId: null });

    const response = await router.request("/api/agent/sessions/2/messages");

    expect(response.status).toBe(200);
  });

  it("跨项目使用项目级会话发起流式对话：403，不建 SSE、不落任何消息", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1/stream", {
      method: "POST",
      body: JSON.stringify({ content: "hi", projectId: "pB" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(403);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(await response.json()).toMatchObject({ error: "agent.session_project_mismatch" });
    expect(mocks.createMessage).not.toHaveBeenCalled();
    expect(mocks.runCompletionStream).not.toHaveBeenCalled();
  });

  it("项目一致发起流式对话：放行建流", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1/stream", {
      method: "POST",
      body: JSON.stringify({ content: "hi", projectId: "pA" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    // 绑定校验通过后正常进入补全链路
    expect(mocks.runCompletionStream).toHaveBeenCalledTimes(1);
  });

  it("跨项目回传工具结果：403，工具结果不落库", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1/tool-result", {
      method: "POST",
      body: JSON.stringify({ results: [{ toolCallId: "c1", result: "ok" }], projectId: "pB" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "agent.session_project_mismatch" });
    expect(mocks.createMessage).not.toHaveBeenCalled();
  });

  it("项目一致回传工具结果：放行建流", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1/tool-result", {
      method: "POST",
      body: JSON.stringify({ results: [{ toolCallId: "c1", result: "ok" }], projectId: "pA" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    expect(mocks.runCompletionStream).toHaveBeenCalledTimes(1);
  });

  it("跨项目重命名会话（PATCH /:id）：403，不落改名", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1?projectId=pB", {
      method: "PATCH",
      body: JSON.stringify({ title: "renamed" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "agent.session_project_mismatch" });
    expect(mocks.renameSession).not.toHaveBeenCalled();
  });

  it("项目一致重命名会话：放行", async () => {
    mocks.getSession.mockResolvedValue(BOUND);
    mocks.renameSession.mockResolvedValue(true);

    const response = await router.request("/api/agent/sessions/1?projectId=pA", {
      method: "PATCH",
      body: JSON.stringify({ title: "renamed" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    expect(mocks.renameSession).toHaveBeenCalledTimes(1);
  });

  it("跨项目删除会话（DELETE /:id）：403，不落删除", async () => {
    mocks.getSession.mockResolvedValue(BOUND);
    const deleteSession = await import("@server/crud/agent");

    const response = await router.request("/api/agent/sessions/1?projectId=pB", {
      method: "DELETE",
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "agent.session_project_mismatch" });
    expect(vi.mocked(deleteSession.deleteSession)).not.toHaveBeenCalled();
  });

  it("项目一致删除会话：放行", async () => {
    mocks.getSession.mockResolvedValue(BOUND);
    const deleteSession = await import("@server/crud/agent");
    vi.mocked(deleteSession.deleteSession).mockResolvedValue({ count: 1 });

    const response = await router.request("/api/agent/sessions/1?projectId=pA", {
      method: "DELETE",
    });

    expect(response.status).toBe(200);
    expect(vi.mocked(deleteSession.deleteSession)).toHaveBeenCalledTimes(1);
  });

  it("会话不存在（PATCH/DELETE）：统一 404，且不做项目绑定判定", async () => {
    mocks.getSession.mockResolvedValue(null);

    const patched = await router.request("/api/agent/sessions/404?projectId=pA", {
      method: "PATCH",
      body: JSON.stringify({ title: "x" }),
      headers: { "Content-Type": "application/json" },
    });
    const deleted = await router.request("/api/agent/sessions/404?projectId=pA", {
      method: "DELETE",
    });

    expect(patched.status).toBe(404);
    expect(deleted.status).toBe(404);
  });

  it("会话详情读取端点已移除（GET /:id 返回 404）", async () => {
    mocks.getSession.mockResolvedValue(BOUND);

    const response = await router.request("/api/agent/sessions/1?projectId=pA");

    expect(response.status).toBe(404);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });
});

describe("Agent 路径参数严格解析", () => {
  const invalidIds = ["12abc", "0", "-1", "1.5", "%20"];
  const BOUND = { id: 1, userId: "01900000-0000-7000-8000-000000000001", projectId: "pA" };

  beforeEach(() => {
    mocks.listMessages.mockResolvedValue([]);
    mocks.createMessage.mockResolvedValue({ id: 1 });
    mocks.runCompletionStream.mockResolvedValue({ ok: true, text: "done" });
  });

  it.each(invalidIds)("PATCH /api/agent/sessions/%s 返回 400，不查询会话", async (raw) => {
    const response = await router.request(`/api/agent/sessions/${raw}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "x" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "agent.session_id_required" });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("DELETE /api/agent/sessions/%s 返回 400，不查询会话", async (raw) => {
    const response = await router.request(`/api/agent/sessions/${raw}`, { method: "DELETE" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "agent.session_id_required" });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("GET messages 非法会话 id %s 返回 400，不查询会话", async (raw) => {
    const response = await router.request(`/api/agent/sessions/${raw}/messages`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "agent.session_id_required" });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("POST stream 非法会话 id %s 返回 400，不建流", async (raw) => {
    const response = await router.request(`/api/agent/sessions/${raw}/stream`, {
      method: "POST",
      body: JSON.stringify({ content: "hi", projectId: "pA" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(400);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(await response.json()).toMatchObject({ error: "agent.session_id_required" });
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.runCompletionStream).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("POST tool-result 非法会话 id %s 返回 400，不建流", async (raw) => {
    const response = await router.request(`/api/agent/sessions/${raw}/tool-result`, {
      method: "POST",
      body: JSON.stringify({ results: [{ toolCallId: "c1", result: "ok" }], projectId: "pA" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "agent.session_id_required" });
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.runCompletionStream).not.toHaveBeenCalled();
  });

  it.each(["only-model", "only-optionId", "invalid-pair"])(
    "stream 模型选择非法（%s → 解析 null）返回 400 agent.model_unavailable，不建流不落消息",
    async () => {
      mocks.getSession.mockResolvedValue(BOUND);
      mocks.resolveAgentSelection.mockResolvedValueOnce(null);
      const response = await router.request(
        "/api/agent/sessions/1/stream?model=text-public&optionId=opt-x",
        {
          method: "POST",
          body: JSON.stringify({ content: "hi", projectId: "pA" }),
          headers: { "Content-Type": "application/json" },
        },
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("Content-Type")).toContain("application/json");
      expect(await response.json()).toMatchObject({ error: "agent.model_unavailable" });
      expect(mocks.createMessage).not.toHaveBeenCalled();
      expect(mocks.runCompletionStream).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["?model=text-public", { model: "text-public" }],
    ["?optionId=opt-2", { optionId: "opt-2" }],
    ["?model=text-public&optionId=opt-2", { model: "text-public", optionId: "opt-2" }],
    ["", {}],
  ])("stream 查询 %s 原样（trim 后）交给目录解析，成对由解析器裁决", async (query, expected) => {
    mocks.getSession.mockResolvedValue(BOUND);
    mocks.resolveAgentSelection.mockResolvedValueOnce(null);
    const response = await router.request(`/api/agent/sessions/1/stream${query}`, {
      method: "POST",
      body: JSON.stringify({ content: "hi", projectId: "pA" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(400);
    expect(mocks.resolveAgentSelection).toHaveBeenCalledWith(expected);
  });

  it("stream 携带 model+optionId（前后空白被 trim）时把解析结果透传给补全链路", async () => {
    mocks.getSession.mockResolvedValue(BOUND);
    mocks.resolveAgentSelection.mockResolvedValueOnce({ model: "text-public", optionId: "opt-2" });
    const response = await router.request(
      "/api/agent/sessions/1/stream?model=%20text-public%20&optionId=%20opt-2%20",
      {
        method: "POST",
        body: JSON.stringify({ content: "hi", projectId: "pA" }),
        headers: { "Content-Type": "application/json" },
      },
    );
    expect(response.status).toBe(200);
    expect(mocks.resolveAgentSelection).toHaveBeenCalledWith({
      model: "text-public",
      optionId: "opt-2",
    });
    await vi.waitFor(() => expect(mocks.runCompletionStream).toHaveBeenCalledTimes(1));
    expect(mocks.runCompletionStream).toHaveBeenCalledWith(expect.objectContaining({
      model: "text-public",
      optionId: "opt-2",
      agent: true,
    }));
    const callArg = mocks.runCompletionStream.mock.calls[0]![0];
    expect(callArg).not.toHaveProperty("providerId");
  });

  it("stream 省略 model 与 optionId 时使用目录解析出的首项默认选项", async () => {
    mocks.getSession.mockResolvedValue(BOUND);
    const response = await router.request("/api/agent/sessions/1/stream", {
      method: "POST",
      body: JSON.stringify({ content: "hi", projectId: "pA" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(200);
    expect(mocks.resolveAgentSelection).toHaveBeenCalledWith({});
    await vi.waitFor(() => expect(mocks.runCompletionStream).toHaveBeenCalledTimes(1));
    expect(mocks.runCompletionStream).toHaveBeenCalledWith(expect.objectContaining({
      model: "text-public",
      optionId: "opt-1",
    }));
  });

  it("tool-result 同样校验并透传 model+optionId；解析失败返回 400 不建流", async () => {
    mocks.getSession.mockResolvedValue(BOUND);
    mocks.resolveAgentSelection.mockResolvedValueOnce(null);
    const rejected = await router.request(
      "/api/agent/sessions/1/tool-result?model=text-public",
      {
        method: "POST",
        body: JSON.stringify({
          results: [{ toolCallId: "c1", result: "ok" }],
          projectId: "pA",
        }),
        headers: { "Content-Type": "application/json" },
      },
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ error: "agent.model_unavailable" });
    expect(mocks.createMessage).not.toHaveBeenCalled();
    expect(mocks.runCompletionStream).not.toHaveBeenCalled();

    mocks.resolveAgentSelection.mockResolvedValueOnce({ model: "text-public", optionId: "opt-2" });
    const accepted = await router.request(
      "/api/agent/sessions/1/tool-result?model=%20text-public%20&optionId=%20opt-2%20",
      {
        method: "POST",
        body: JSON.stringify({
          results: [{ toolCallId: "c1", result: "ok" }],
          projectId: "pA",
        }),
        headers: { "Content-Type": "application/json" },
      },
    );
    expect(accepted.status).toBe(200);
    expect(mocks.resolveAgentSelection).toHaveBeenLastCalledWith({
      model: "text-public",
      optionId: "opt-2",
    });
    await vi.waitFor(() => expect(mocks.runCompletionStream).toHaveBeenCalledTimes(1));
    expect(mocks.runCompletionStream).toHaveBeenCalledWith(expect.objectContaining({
      model: "text-public",
      optionId: "opt-2",
      agent: true,
    }));
  });
});

describe("Agent 会话标题契约", () => {
  it.each([101])("创建会话标题超过 100 码元返回 422", async (length) => {
    const response = await router.request("/api/agent/sessions", {
      method: "POST",
      body: JSON.stringify({ title: "x".repeat(length) }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(422);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("创建会话标题恰为 100 码元通过", async () => {
    mocks.createSession.mockResolvedValue({ id: 1, title: "x".repeat(100) });
    const response = await router.request("/api/agent/sessions", {
      method: "POST",
      body: JSON.stringify({ title: "x".repeat(100) }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(201);
  });

  it("重命名会话标题超过 100 码元返回 422，不落改名", async () => {
    mocks.getSession.mockResolvedValue({ id: 1, userId: "01900000-0000-7000-8000-000000000001", projectId: null });
    const response = await router.request("/api/agent/sessions/1", {
      method: "PATCH",
      body: JSON.stringify({ title: "x".repeat(101) }),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(422);
    expect(mocks.renameSession).not.toHaveBeenCalled();
  });

  it("首条消息自动标题与前端共用 derive 规则（trim + 30 码元 + 不拆代理对）", async () => {
    mocks.getSession.mockResolvedValue({ id: 1, userId: "01900000-0000-7000-8000-000000000001", projectId: null });
    mocks.listMessages.mockResolvedValue([]);
    mocks.createMessage.mockResolvedValue({ id: 1 });
    mocks.touchSession.mockResolvedValue(undefined);
    mocks.renameSession.mockResolvedValue(true);
    mocks.runCompletionStream.mockResolvedValue({ ok: true, text: "done" });
    const content = `  ${"a".repeat(29)}😀  `;

    const response = await router.request("/api/agent/sessions/1/stream", {
      method: "POST",
      body: JSON.stringify({ content }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    await vi.waitFor(() =>
      expect(mocks.renameSession).toHaveBeenCalledWith(1, "01900000-0000-7000-8000-000000000001", "a".repeat(29)),
    );
  });

  it("非首条消息（已有历史）不自动改标题", async () => {
    mocks.getSession.mockResolvedValue({ id: 1, userId: "01900000-0000-7000-8000-000000000001", projectId: null });
    mocks.listMessages.mockResolvedValue([{ role: "user", content: "old" }]);
    mocks.createMessage.mockResolvedValue({ id: 1 });
    mocks.touchSession.mockResolvedValue(undefined);
    mocks.runCompletionStream.mockResolvedValue({ ok: true, text: "done" });

    const response = await router.request("/api/agent/sessions/1/stream", {
      method: "POST",
      body: JSON.stringify({ content: "new message" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(mocks.runCompletionStream).toHaveBeenCalledTimes(1));
    expect(mocks.renameSession).not.toHaveBeenCalled();
  });
});
