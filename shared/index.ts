/**
 * 前后端共享契约（单一数据源）。
 *
 * internal package 模式：直接发布 TS 源码（exports 指向 .ts），server 由 tsx/
 * esbuild 原生加载，web 由 Next transpilePackages 处理，无独立构建产物。
 * 两侧类型一律从这里派生（z.infer），不再各自维护字面量联合——契约漂移在
 * 类型检查阶段即报错，而不是等运行时才发现。
 */
import { z } from "zod";

export const frameSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("last") }).strict(),
  z.object({ kind: z.literal("time"), seconds: z.number().finite().min(0) }).strict(),
]);
export type FrameSelection = z.infer<typeof frameSelectionSchema>;

/** 结构化错误响应 ctx 的插值值：字符串 / 数值 / 字符串数组（如 keys 列表） */
export type ErrorCtxValue = string | number | string[];
/** 结构化错误响应 ctx：i18n 文案插值参数 */
export type ErrorCtx = Record<string, ErrorCtxValue>;

// ── 生成任务状态 ──
// zod schema 为唯一来源，状态全集与类型均由它派生

/** 任务状态校验模式 */
export const taskStatusSchema = z.enum([
  "pending",
  "processing",
  "completed",
  "failed",
  "cancelled",
]);

/** 任务状态全集 */
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/** 任务状态全集（运行时常量） */
export const TASK_STATUSES = taskStatusSchema.options;

/** 任务状态守卫：未知字符串收敛为 false */
export function isTaskStatus(value: string): value is TaskStatus {
  return taskStatusSchema.safeParse(value).success;
}

/** 终态子集：终态判断、事件广播与对账接口的共同契约 */
export const TASK_TERMINAL_STATUSES = ["completed", "failed", "cancelled"] as const;

/** 终态类型：由终态子集派生；crud 与 services 共用，避免任一侧自行维护字面量 */
export type TerminalTaskStatus = (typeof TASK_TERMINAL_STATUSES)[number];

/** 终态判断的单一谓词：server 路由 / worker 与 web SSE 共用同一实现 */
export function isTerminalTaskStatus(status: string): status is TerminalTaskStatus {
  return (TASK_TERMINAL_STATUSES as readonly string[]).includes(status);
}

/** 批量查询任务状态（POST /api/generate/tasks/batch-status）单次请求的 taskId 数量上限；前端按此分批 */
export const TASK_STATUS_BATCH_LIMIT = 100;

/** 生成数量参数 n 的取值范围（请求 schema 与服务端收窄共用同一契约） */
export const GENERATION_COUNT_MIN = 1;
export const GENERATION_COUNT_MAX = 4;
