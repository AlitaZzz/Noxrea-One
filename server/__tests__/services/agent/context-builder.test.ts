/**
 * Agent 上下文消息顺序回归：
 * 工具续轮保留的 assistant(tool_calls) 之后必须紧跟 tool 结果，
 * 画布/操作 system 快照必须插在 assistant 之前。
 */
import { describe, expect, it } from "vitest";

import { buildAgentMessages } from "@server/services/agent/context-builder";

describe("buildAgentMessages 工具续轮消息顺序", () => {
  it("工具续轮：system 快照插在 assistant tool_calls 之前，tool 结果紧跟其后", () => {
    const messages = buildAgentMessages({
      history: [
        { role: "user", content: "把节点改成红色" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "update_node", args: { id: "n1" } }],
        },
      ],
      incoming: [{ role: "tool", content: "ok", toolCallId: "call_1" }],
      canvasSystem: "CANVAS",
      userActionSystem: "ACTIONS",
    });

    expect(messages.map((m) => m.role)).toEqual([
      "system",
      "system",
      "user",
      "system",
      "system",
      "assistant",
      "tool",
    ]);
    const assistantIndex = messages.findIndex(
      (m) => m.role === "assistant" && m.toolCalls?.length,
    );
    expect(assistantIndex).toBeGreaterThan(0);
    expect(messages[assistantIndex - 1]).toEqual({ role: "system", content: "ACTIONS" });
    expect(messages[assistantIndex - 2]).toEqual({ role: "system", content: "CANVAS" });
    expect(messages[assistantIndex + 1]).toEqual({
      role: "tool",
      content: "ok",
      toolCallId: "call_1",
    });
    expect(messages.slice(assistantIndex + 1).some((m) => m.role === "system")).toBe(false);
  });

  it("普通用户轮：system 快照仍位于历史之后、当前消息之前", () => {
    const messages = buildAgentMessages({
      history: [
        { role: "user", content: "旧问题" },
        { role: "assistant", content: "旧回答" },
      ],
      incoming: [{ role: "user", content: "新问题" }],
      canvasSystem: "CANVAS",
      userActionSystem: "ACTIONS",
    });

    expect(messages.map((m) => m.role)).toEqual([
      "system",
      "system",
      "user",
      "assistant",
      "system",
      "system",
      "user",
    ]);
    expect(messages.at(-3)).toEqual({ role: "system", content: "CANVAS" });
    expect(messages.at(-2)).toEqual({ role: "system", content: "ACTIONS" });
    expect(messages.at(-1)).toEqual({ role: "user", content: "新问题" });
  });
});
