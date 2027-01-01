/**
 * 媒体工具组（media）：默认激活；generate 受自动生成模式过滤，查询任务始终可用。
 */
import { z } from "zod/v4";

import type { AgentToolDefinition } from "../registry";
import { intentSchema, snapshotHashSchema } from "./shared";

const MEDIA_GENERATE_TOOL: AgentToolDefinition = {
  name: "media_generate",
  group: "media",
  description:
    "为画布上的图片 / 视频节点提交生成任务（仅自动生成方式下可用）。\n" +
    "自动生成方式下，用户提出创建 / 生成 / 画一张图片或视频时，创建或更新对应节点后应立即调用本工具提交生成，" +
    "不要停在预填提示词让用户手动点击生成；用户明确说「只创建节点 / 先不要生成 / 只改提示词」时除外。\n" +
    "以画布已有图片节点作为参考图时，直接把参考图片节点 id 按引用顺序传入 referenceNodeIds，不要用 canvas_apply_ops 的 connect_nodes 手动连参考边：" +
    "执行层会自动建立「参考节点 → 当前生成节点」方向连线并写入参考顺序。不传 referenceNodeIds 时沿用当前节点已有的上游图片引用。\n" +
    "节点正在生成中时不要重复提交。必须携带 snapshotHash；模型 / 参数按节点当前生成设置与平台目录校验；" +
    "提交成功后返回异步任务 id 与最新 snapshotHash，可用 media_get_task 查询结果。" +
    "手动生成方式下本工具不可见，只能预填提示词。",
  zodSchema: z.object({
    intent: intentSchema,
    snapshotHash: snapshotHashSchema,
    nodeId: z.string().min(1).describe("要生成内容的图片 / 视频节点 id"),
    prompt: z.string().optional().describe("可选，覆盖节点提示词"),
    params: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('可选，覆盖生成参数（键名：image quality/resolution/ratio/n；video resolution/ratio/seconds/generateAudio/videoMode）'),
    count: z.number().int().min(1).max(4).optional().describe("生成数量（默认 1）"),
    referenceNodeIds: z
      .array(z.string().min(1))
      .max(16)
      .optional()
      .describe("可选：作为参考图的已有图片节点 id 列表（按引用顺序，[] 表示无参考图）；执行层会自动建立参考节点 → 当前生成节点的连线"),
  }),
  kind: "media",
  requiresCanvas: true,
  requiresAutoGeneration: true,
  execute: "client",
  label: "生成媒体",
};

const MEDIA_GET_TASK_TOOL: AgentToolDefinition = {
  name: "media_get_task",
  group: "media",
  description: "按任务 id 查询当前用户有权访问的媒体生成任务状态、结果或失败原因。只读，不修改画布。",
  zodSchema: z.object({
    intent: intentSchema,
    taskId: z.string().min(1).describe("media_generate 返回的任务 id"),
  }),
  kind: "read",
  execute: "server",
  label: "查询生成任务",
};

export const MEDIA_TOOLS: readonly AgentToolDefinition[] = [
  MEDIA_GENERATE_TOOL,
  MEDIA_GET_TASK_TOOL,
];
