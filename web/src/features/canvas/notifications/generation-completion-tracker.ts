/**
 * 本标签页的生成任务完成跟踪。
 *
 * 只有本标签页实际见过处于运行中（pending / processing）的任务，在进入成功终态
 * 且产出了结果时才发出一次完成提醒；打开页面时已经结束的任务不会补发。任务
 * 观察来源包括提交成功（useGenerationSubmit）、画布任务监控扫描/终态
 * （useSseTaskMonitor）以及离开画布后的全局低频轮询（GenerationSuccessNotifier）。
 *
 * 标签页级 module 状态，按账号 scope 隔离；账号切换时全部清空。
 */
import type { TaskStatusEvent } from "@/features/canvas/api/generation-api";
import { currentAccountKey, onSessionChange } from "@/lib/session-lifecycle";

export type GenerationNoticeKind = "image" | "video" | "text";

export interface ActiveGenerationTaskInput {
  taskId: string;
  kind: GenerationNoticeKind;
  projectId: string | null;
  prompt?: string;
}

export interface GenerationNoticeTask {
  taskId: string;
  kind: GenerationNoticeKind;
  projectId: string | null;
  prompt: string;
  /** 产物首张的存储 key（文本任务为空），通知内据此渲染缩略图/视频海报 */
  thumbnailKey: string | null;
}

interface ActiveTaskEntry {
  kind: GenerationNoticeKind;
  projectId: string | null;
  prompt: string;
  scope: string;
  firstSeenAt: number;
  seenAt: number;
}

const activeTasks = new Map<string, ActiveTaskEntry>();
const announcedTaskIds = new Set<string>();
const listeners = new Set<(task: GenerationNoticeTask) => void>();
const MAX_ANNOUNCED_TASK_IDS = 500;

function activeScope(): string {
  return currentAccountKey() ?? "";
}

/** 记录本标签页观察到的运行中任务；重复观察只刷新 seenAt 并补全元数据。 */
export function observeActiveGenerationTask(input: ActiveGenerationTaskInput): void {
  if (!input.taskId || announcedTaskIds.has(input.taskId)) return;
  const scope = activeScope();
  const now = Date.now();
  const existing = activeTasks.get(input.taskId);
  if (existing && existing.scope === scope) {
    existing.seenAt = now;
    existing.kind = input.kind;
    existing.projectId = input.projectId ?? existing.projectId;
    if (input.prompt?.trim()) existing.prompt = input.prompt.trim();
    return;
  }
  activeTasks.set(input.taskId, {
    kind: input.kind,
    projectId: input.projectId,
    prompt: input.prompt?.trim() ?? "",
    scope,
    firstSeenAt: now,
    seenAt: now,
  });
}

/**
 * 终态观察：先移除运行中记录；仅本标签页见过、同账号、completed 且确有产出的任务
 * 触发一次完成提醒。failed / cancelled / completed 无产出只静默结束跟踪。
 */
export function observeTerminalGenerationTask(evt: TaskStatusEvent): void {
  const entry = activeTasks.get(evt.taskId);
  if (!entry) return;
  activeTasks.delete(evt.taskId);
  if (evt.status !== "completed") return;
  const hasResult = Boolean(evt.resultText) || (evt.resultKeys?.length ?? 0) > 0;
  if (!hasResult) return;
  if (entry.scope !== activeScope() || announcedTaskIds.has(evt.taskId)) return;

  announcedTaskIds.add(evt.taskId);
  if (announcedTaskIds.size > MAX_ANNOUNCED_TASK_IDS) {
    const oldest = announcedTaskIds.values().next().value;
    if (oldest !== undefined) announcedTaskIds.delete(oldest);
  }

  const notice: GenerationNoticeTask = {
    taskId: evt.taskId,
    kind: entry.kind,
    projectId: entry.projectId,
    prompt: evt.prompt?.trim() || entry.prompt,
    thumbnailKey: entry.kind === "text" ? null : (evt.resultKeys?.[0] ?? null),
  };
  for (const listener of [...listeners]) {
    try {
      listener(notice);
    } catch (error) {
      // 通知订阅方异常不能反向破坏任务终态处理（节点回填、快照清理等）
      console.error("generation notice listener failed", error);
    }
  }
}

/**
 * 离开画布等页面后，页面自己的监控停止刷新 seenAt；返回一段时间没人观察过的
 * 运行中任务，由全局提醒低频查询终态。超过最长等待时间的任务不再跟踪。
 */
export function staleActiveGenerationTaskIds(staleMs: number, maxAgeMs: number, limit: number): string[] {
  const now = Date.now();
  const scope = activeScope();
  const ids: string[] = [];
  for (const [taskId, entry] of activeTasks) {
    if (entry.scope !== scope || now - entry.firstSeenAt > maxAgeMs) {
      activeTasks.delete(taskId);
      continue;
    }
    if (now - entry.seenAt >= staleMs) ids.push(taskId);
    if (ids.length >= limit) break;
  }
  return ids;
}

/** 轮询后推进观察时间：未返回终态的任务下一轮才再次查询。 */
export function touchActiveGenerationTasks(taskIds: readonly string[]): void {
  const now = Date.now();
  for (const taskId of taskIds) {
    const entry = activeTasks.get(taskId);
    if (entry) entry.seenAt = now;
  }
}

export function subscribeGenerationTaskSuccess(listener: (task: GenerationNoticeTask) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function generationNoticeKindForNodeType(type: string | undefined): GenerationNoticeKind | null {
  if (type === "image-node") return "image";
  if (type === "video-node") return "video";
  if (type === "text-node") return "text";
  return null;
}

/** 节点 data 内的提示词兜底（终态事件带服务端保存的完整 prompt 时优先使用事件值）。 */
export function generationPromptFromNodeData(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const record = data as { genSettings?: { prompt?: unknown }; plainText?: unknown };
  if (typeof record.genSettings?.prompt === "string" && record.genSettings.prompt.trim()) {
    return record.genSettings.prompt.trim();
  }
  return typeof record.plainText === "string" ? record.plainText.trim() : "";
}

onSessionChange(() => {
  activeTasks.clear();
  announcedTaskIds.clear();
});
