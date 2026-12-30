/**
 * 画布基础纯类型（视口 / 任务绑定 / 上传状态）。
 *
 * 为何放在 lib 层：`lib/constants.ts` 中大量运行时常量（DEFAULT_VIEWPORT、
 * isGenerating 等）依赖这些类型，而架构分层约定 lib 只能
 * 依赖 lib。若类型留在 features/canvas/types，就会形成 lib → features 的反向依赖。
 *
 * 这里是这些类型的唯一定义处与导入路径；feature 内部与测试直接从这里导入。
 */
import type { TaskStatus } from "@leosa/shared";

import type { UploadErrorInfo } from "@/lib/utils/upload";

export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
}

export interface TaskBinding {
  /** 后端任务 ID：绑定只在拿到真实 taskId 后才写入，不存在空串形态 */
  taskId: string;
  status: TaskStatus;
  /** 异步任务的语义动作 */
  pendingAction?: string;
  /** 任务开始时间戳（ms），用于生成中遮罩显示实时耗时；重试下载时重置 */
  startedAt?: number;
  /** 失败原因（下载失败保留失败态遮罩时展示） */
  errorCode?: string;
  error?: string;
  /** 下载失败且可重试时为 true，节点显示「重试」按钮 */
  retryable?: boolean;
}

export interface UploadState {
  uploading: boolean;
  /** 防竞态版本号：每次重新上传自增，回调按版本号丢弃过期结果 */
  version: number;
  /** 上传期间的本地预览 URL（blob:或 data:），用于模糊背景渲染 */
  previewUrl?: string;
  /** 上传期间预览尺寸（仅替换上传的运行时覆盖，不写入文档 / 历史） */
  previewSize?: { width: number; height: number };
  /**
   * 失败态信息：存在且 uploading 为 false 时，节点渲染失败遮罩与重试 / 移除入口。
   * 失败节点会留在画布上（不自动删除），避免裁剪 / 标注等加工产物白做。
   */
  error?: UploadErrorInfo;
}
