import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getTask: vi.fn() }));
vi.mock("@server/crud/task", () => ({ getTask: mocks.getTask }));

import { executeServerTool, isServerTool } from "@server/services/agent/tools/server-executor";
import "@server/services/agent/tools/definitions/index";

beforeEach(() => vi.clearAllMocks());

describe("服务端工具执行", () => {
  it("按策略识别 server 工具", () => {
    expect(isServerTool("media_get_task")).toBe(true);
    expect(isServerTool("canvas_get_state")).toBe(false);
  });

  it("只返回属于当前用户的任务", async () => {
    mocks.getTask.mockResolvedValue({
      id: "task-1", userId: "u1", status: "completed", type: "image", model: "m", prompt: "p",
      resultUrls: ["k"], resultText: null, error: null, errorCode: null,
    });
    const ok = await executeServerTool("media_get_task", { taskId: "task-1" }, { userId: "u1" });
    expect(ok.failed).toBeUndefined();
    expect(JSON.parse(ok.content)).toMatchObject({ taskId: "task-1", status: "completed" });

    const denied = await executeServerTool("media_get_task", { taskId: "task-1" }, { userId: "u2" });
    expect(denied.failed).toBe(true);
    expect(JSON.parse(denied.content)).toMatchObject({ error: "task_not_found" });
  });

  it("load_tool_group：全有或全无加载，默认激活组归入 alreadyLoaded", async () => {
    const loaded = await executeServerTool(
      "load_tool_group",
      { intent: "加载高级画布工具", groups: ["canvas_ops"] },
      { userId: "u1", toolScope: { canvas: true, generationMode: "auto" } },
    );
    expect(loaded.failed).toBeUndefined();
    expect(JSON.parse(loaded.content)).toEqual({ loaded: ["canvas_ops"], alreadyLoaded: [] });

    const repeated = await executeServerTool(
      "load_tool_group",
      { intent: "重复加载", groups: ["canvas_ops", "media"] },
      { userId: "u1", toolScope: { canvas: true, generationMode: "auto", loadedGroups: ["canvas_ops"] } },
    );
    expect(JSON.parse(repeated.content)).toEqual({ loaded: [], alreadyLoaded: ["canvas_ops", "media"] });

    const unavailable = await executeServerTool(
      "load_tool_group",
      { intent: "无画布加载画布组", groups: ["canvas_ops"] },
      { userId: "u1", toolScope: { canvas: false, generationMode: "auto" } },
    );
    expect(unavailable.failed).toBe(true);
    expect(JSON.parse(unavailable.content)).toEqual({
      error: "tool_group_unavailable",
      unavailable: ["canvas_ops"],
    });
  });
});
