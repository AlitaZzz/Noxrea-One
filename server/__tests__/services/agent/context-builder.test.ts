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

  it("当前回合内多轮工具调用与结果全部保留，不因续轮丢失", () => {
    const messages = buildAgentMessages({
      history: [
        { role: "user", content: "读取节点并创建图片" },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "canvas_get_node_detail", args: { nodeIds: ["n1"] } }] },
        { role: "tool", content: "节点内容 A", toolCallId: "c1" },
        { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "canvas_list_capabilities", args: {} }] },
        { role: "tool", content: "能力卡 B", toolCallId: "c2" },
      ],
      incoming: [{ role: "tool", content: "创建结果 C", toolCallId: "c3" }],
      canvasSystem: "CANVAS",
    });
    const toolContents = messages.filter((m) => m.role === "tool").map((m) => m.content);
    expect(toolContents).toEqual(["节点内容 A", "能力卡 B", "创建结果 C"]);
    expect(messages.filter((m) => m.role === "assistant").flatMap((m) => m.toolCalls ?? []).map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("旧回合工具轮仍被瘦身，只回放文本", () => {
    const messages = buildAgentMessages({
      history: [
        { role: "user", content: "旧问题" },
        { role: "assistant", content: "", toolCalls: [{ id: "old", name: "canvas_get_state", args: {} }] },
        { role: "tool", content: "旧结果", toolCallId: "old" },
        { role: "assistant", content: "旧回答" },
        { role: "user", content: "新问题" },
      ],
      incoming: [{ role: "user", content: "新问题" }],
    });
    expect(messages.some((m) => m.role === "tool" && m.content === "旧结果")).toBe(false);
    expect(messages.some((m) => m.content === "旧回答")).toBe(true);
  });

  it("当前回合媒体引用保留，旧回合媒体不回放", () => {
    const messages = buildAgentMessages({
      history: [
        {
          role: "user",
          content: "旧图",
          refImages: ["old.png"],
          refVideos: ["old.mp4"],
          refAudios: ["old.mp3"],
        },
        { role: "assistant", content: "旧回答" },
        {
          role: "user",
          content: "当前图",
          refImages: ["cur.png"],
          refVideos: ["cur.mp4"],
          refAudios: ["cur.mp3"],
        },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "canvas_get_state", args: {} }] },
      ],
      incoming: [{ role: "tool", content: "ok", toolCallId: "c1" }],
    });
    const old = messages.find((m) => m.content === "旧图")!;
    expect(old).toEqual({ role: "user", content: "旧图" });
    const current = messages.find((m) => m.content === "当前图")!;
    expect(current).toMatchObject({
      role: "user",
      content: "当前图",
      images: ["cur.png"],
      videos: ["cur.mp4"],
      audios: ["cur.mp3"],
    });
  });

  it("系统提示包含自动生成模式的默认提交规则与例外", () => {
    const messages = buildAgentMessages({ history: [], incoming: [{ role: "user", content: "创建一个 cosplayer" }] });
    const guidance = messages.map((m) => m.content).join("\n");
    expect(guidance).toContain("必须继续调用 media_generate 提交生成任务");
    expect(guidance).toContain("只创建节点");
    expect(guidance).toContain("只改提示词");
    expect(guidance).toContain("节点正在生成中时也不要重复提交");
    expect(guidance).toContain("referenceNodeIds");
    expect(guidance).toContain("fromNodeId");
    expect(guidance).toContain("load_tool_group");
    expect(guidance).toContain("canvas_ops");
    expect(guidance).not.toContain("connectTo");
  });
});
