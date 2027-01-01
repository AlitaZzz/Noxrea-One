/**
 * Agent 工具定义公共 schema（specs/canvas/canvas-agent-architecture.md 规则 2、3、9）。
 * 参数 schema 单一来源：字段用 .describe() 写参数说明，上游 JSON Schema 由 registry 派生。
 */
import { z } from "zod/v4";
import { canvasCapabilityKinds } from "@leosa/shared/canvas-capabilities";

export const NODE_KINDS = canvasCapabilityKinds() as [string, ...string[]];

export const INTENT_DESC =
  "本次操作的一句话说明（10~30 字中文，动词开头，如「创建三个文本节点并连线」），将原样展示给用户";
export const intentSchema = z.string().min(1).describe(INTENT_DESC);

export const snapshotHashSchema = z
  .string()
  .min(1)
  .describe("最近一次 canvas_get_state / 工具结果返回的 snapshotHash；画布变化后旧值会返回 canvas.snapshot_stale");

/** canvas_delete_edges 使用的边定位（source → target 方向） */
export const edgeItemSchema = z.object({
  source: z.string().min(1).describe("起点节点 id"),
  target: z.string().min(1).describe("终点节点 id"),
});
