/**
 * 工具 Scope 历史推导（Spec 规则 2.7）：从持久化历史恢复已加载组与读取收敛。
 */
import { beforeEach, describe, expect, it } from "vitest";

import "@server/services/agent/tools/definitions/index";
import { resolveAgentToolScope, resolveLoadedToolGroups } from "@server/services/agent/tools/tool-scope";

beforeEach(async () => {
  await import("@server/services/agent/tools/definitions/index");
});

describe("resolveLoadedToolGroups", () => {
  it("只采纳带成功 loaded 结果的 load_tool_group 调用", () => {
    const history = [
      { role: "user", content: "删除节点" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "c1", name: "load_tool_group", args: { intent: "加载", groups: ["canvas_ops"] } }],
      },
      { role: "tool", content: JSON.stringify({ loaded: ["canvas_ops"], alreadyLoaded: [] }), toolCallId: "c1" },
    ];
    expect(resolveLoadedToolGroups(history)).toEqual(["canvas_ops"]);
  });

  it("失败的加载结果、未知组或伪造的非可加载组不生效", () => {
    const history = [
      { role: "user", content: "x" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "c1", name: "load_tool_group", args: { groups: ["canvas_ops"] } },
          { id: "c2", name: "load_tool_group", args: { groups: ["media"] } },
        ],
      },
      { role: "tool", content: JSON.stringify({ error: "tool_group_unavailable", unavailable: ["canvas_ops"] }), toolCallId: "c1" },
      { role: "tool", content: JSON.stringify({ loaded: ["control", "unknown"] }), toolCallId: "c2" },
    ];
    expect(resolveLoadedToolGroups(history)).toEqual([]);
  });
});

describe("resolveAgentToolScope", () => {
  it("组合历史已加载组与当前回合读取收敛", () => {
    const history = [
      { role: "user", content: "读取" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "c1", name: "load_tool_group", args: { groups: ["canvas_ops"] } }],
      },
      { role: "tool", content: JSON.stringify({ loaded: ["canvas_ops"] }), toolCallId: "c1" },
      ...Array.from({ length: 6 }, (_, i) => ({
        role: "assistant",
        content: "",
        toolCalls: [{ id: `r${i}`, name: "canvas_get_state", args: {} }],
      })),
      ...Array.from({ length: 6 }, (_, i) => ({ role: "tool", content: "{}", toolCallId: `r${i}` })),
    ];
    const scope = resolveAgentToolScope({ canvas: true, generationMode: "auto" }, history);
    expect(scope.loadedGroups).toEqual(["canvas_ops"]);
    expect(scope.hideReadTools).toBe(true);
  });

  it("新用户消息不会继承上一回合的读取收敛状态", () => {
    const history = [
      { role: "user", content: "旧回合" },
      ...Array.from({ length: 6 }, (_, i) => ({
        role: "assistant",
        content: "",
        toolCalls: [{ id: `r${i}`, name: "canvas_get_state", args: {} }],
      })),
      ...Array.from({ length: 6 }, (_, i) => ({ role: "tool", content: "{}", toolCallId: `r${i}` })),
      { role: "user", content: "新回合" },
    ];
    const scope = resolveAgentToolScope({ canvas: true, generationMode: "auto" }, history);
    expect(scope.hideReadTools).toBe(false);
  });
});
