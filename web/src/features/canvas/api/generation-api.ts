/**
 * 生成任务（视频 / 文本 / 图片）相关 API 封装。
 * 提交、取消与流式监听共用 /api/generate/task 端点，按 type 区分业务。
 * 提交请求体遵循 specs/platform/admin-channels-models.md 规则 13：
 * model 为对外模型 code，optionId 为前台选项 id，params 仅包含 schema 参数。
 */
import type { TaskStatus } from "@leosa/shared";

import { api, apiRaw, apiStream } from "@/lib/api/client";

export interface SubmitGenerationTaskBody {
  type: "video" | "image" | "llm";
  /** 对外模型 code */
  model: string;
  /** 前台选项 id */
  optionId: string;
  prompt?: string;
  /** 用户参数（仅交集 schema 的非素材、非视频模式管理字段） */
  params?: Record<string, unknown>;
  /** 视频模式（仅 video，live 且匹配参考素材） */
  videoMode?: string;
  /** 文本思考档位请求意图 */
  thinkingLevel?: string;
  refImages?: string[];
  refAudios?: string[];
  refVideos?: string[];
  nodeId?: string;
}

/** 提交生成任务，返回原始 Response（调用方解析 data.id）。 */
export async function submitGenerationTask(body: SubmitGenerationTaskBody): Promise<Response> {
  return apiRaw("/api/generate/task", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** 取消生成任务（DELETE /api/generate/task/:taskId/cancel）。 */
export async function cancelGenerationTask(taskId: string): Promise<Response> {
  return apiRaw(`/api/generate/task/${taskId}/cancel`, { method: "DELETE" });
}

/** 重试下载：仅重新下载已保存的上游结果链接，不重新提交上游。 */
export async function retryGenerationDownload(taskId: string): Promise<null> {
  return api<null>(`/api/generate/task/${taskId}/retry-download`, { method: "POST" });
}

/** 流式监听生成任务进度（SSE / 分块流）。 */
export async function streamGenerationTask(taskId: string, signal?: AbortSignal): Promise<Response> {
  return apiStream(`/api/generate/task/${taskId}/stream`, { signal });
}

/**
 * 任务终态事件（SSE 推送与批量对账共用同一结构，字段由服务端
 * toTaskPayload 统一映射，见 server/http/routes/generate.ts）。
 */
export interface TaskStatusEvent {
  taskId: string;
  status: TaskStatus;
  /** 产物存储 key（落库值域：写入节点 src / multiResultKeys 的就是它） */
  resultKeys?: string[];
  /** 与 resultKeys 逐位对齐的展示 URL（服务端派生 /api/files/{key}），仅用于即时预览 */
  resultUrls?: string[];
  /** 与 resultUrls 逐位对齐的产物大小（字节），服务端 stat 落盘文件得出，缺失为 null */
  resultSizes?: Array<number | null>;
  resultText?: string;
  error?: string;
  errorCode?: string;
  /** 下载失败且保存了上游结果链接时为 true（前台显示「重试」；不暴露链接原文） */
  canRetryDownload?: boolean;
  prompt?: string;
  config?: unknown;
}

/** 批量查询任务状态（对账兜底：页面重新可见 / 网络恢复时调用）。失败时抛 ApiError。 */
export async function fetchTasksStatus(taskIds: string[]): Promise<TaskStatusEvent[]> {
  return api<TaskStatusEvent[]>("/api/generate/tasks/batch-status", {
    method: "POST",
    body: JSON.stringify({ ids: taskIds }),
  });
}

/** 生成任务接口命名空间，按业务聚合上述函数。 */
export const generationApi = {
  submitGenerationTask,
  cancelGenerationTask,
  retryGenerationDownload,
  streamGenerationTask,
  fetchTasksStatus,
};
