/**
 * 全局控制工具组（control）：ask_user / message_user / load_tool_group。
 */
import { z } from "zod/v4";

import type { AgentToolDefinition } from "../registry";
import { LOADABLE_AGENT_TOOL_GROUPS, LOAD_TOOL_GROUP_NAME } from "../tool-groups";
import { intentSchema } from "./shared";

const ASK_USER_TOOL: AgentToolDefinition = {
  name: "ask_user",
  group: "control",
  description:
    "缺少必要信息或需要用户选择时，向用户提出结构化问题（单选 / 多选 / 自由输入 / 可跳过）。" +
    "答案会作为工具结果回传。不修改画布，也不能替代 message_user 的终态回复。",
  zodSchema: z.object({
    intent: intentSchema,
    question: z.string().min(1).describe("要询问用户的问题"),
    options: z
      .array(
        z.object({
          id: z.string().min(1).describe("选项 id"),
          label: z.string().min(1).describe("选项文案"),
          description: z.string().optional().describe("选项说明"),
        })
      )
      .optional()
      .describe("选项列表；为空且允许自由输入时等价于文本提问"),
    multiple: z.boolean().optional().describe("是否允许多选"),
    allowFreeText: z.boolean().optional().describe("是否允许自由输入"),
    skippable: z.boolean().optional().describe("是否允许跳过"),
  }),
  kind: "control",
  requiresCanvas: false,
  execute: "client",
  label: "询问用户",
};

const MESSAGE_USER_TOOL: AgentToolDefinition = {
  name: "message_user",
  group: "control",
  description:
    "把一段总结消息展示给用户。每次完成画布操作后，必须调用本工具简要说明做了什么。\n" +
    "本工具的内容就是给用户的最终回复：不超过 3 句。调用后本轮任务即视为完成。",
  zodSchema: z.object({
    intent: intentSchema,
    text: z.string().min(1).describe("要展示给用户的消息（markdown）"),
  }),
  kind: "control",
  execute: "client",
  label: "回复用户",
  terminal: true,
  promoteTextToContent: true,
};

const LOAD_TOOL_GROUP_TOOL: AgentToolDefinition = {
  name: LOAD_TOOL_GROUP_NAME,
  group: "control",
  description:
    "按需加载工具组到后续模型调用中。默认不发送删除 / 删除连线 / 复制 / 移动 / 整理 / 视口聚焦 / 选中 / 节点动作等高级画布工具（canvas_ops 组）；" +
    "需要这些操作时先调用本工具传入 groups:[\"canvas_ops\"]，下一轮即可使用对应工具。已默认激活的组（media）加载时返回 alreadyLoaded，无需重复加载；" +
    "一次可加载多个组，全部可加载才成功，任一不可加载则整次失败且不激活任何组。",
  zodSchema: z.object({
    intent: intentSchema,
    groups: z
      .array(z.enum(LOADABLE_AGENT_TOOL_GROUPS))
      .min(1)
      .max(LOADABLE_AGENT_TOOL_GROUPS.length)
      .describe("要加载的工具组：canvas_ops=删除/复制/移动/整理/视口/选中/节点动作；media=媒体工具组（默认已激活）"),
  }),
  kind: "control",
  requiresCanvas: false,
  execute: "server",
  label: "加载工具组",
};

export const CONTROL_TOOLS: readonly AgentToolDefinition[] = [ASK_USER_TOOL, MESSAGE_USER_TOOL];
export const LOAD_TOOL_GROUP_TOOL_DEFINITION = LOAD_TOOL_GROUP_TOOL;
