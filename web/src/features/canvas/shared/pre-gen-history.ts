/**
 * 预生成历史条目注册表：taskId → 提交时开启的活动事务 token。
 * 提交收尾（写 taskBinding）与任务终态回填共用；生成面板与 Agent 生成提交共用。
 */
import { cancelHistoryTransaction, commitHistoryTransaction, type HistoryOrigin } from "@/features/canvas/stores/history-recorder";

interface PreGenEntry {
  token: object;
  /** 重试下载事务：基线已是可重试失败态，再次可重试失败不应压入无意义撤销步 */
  retry: boolean;
}
const preGenTokens = new Map<string, PreGenEntry>();

export function registerPreGenEntry(
  taskId: string,
  token: object,
  options: { retry?: boolean } = {},
): void {
  preGenTokens.set(taskId, { token, retry: options.retry === true });
}

/** 预生成事务的显式历史来源（未登记任务按 skip）。 */
export function preGenHistoryOrigin(taskId: string): HistoryOrigin {
  const entry = preGenTokens.get(taskId);
  return entry ? { kind: "transaction", token: entry.token } : { kind: "skip" };
}

/** 任务到达失败 / 取消终态：取消对应预生成事务（占位条目无净变化自动移除） */
export function popPreGenSnapshot(taskId: string): void {
  const entry = preGenTokens.get(taskId);
  if (!entry) return;
  preGenTokens.delete(taskId);
  cancelHistoryTransaction(entry.token, { force: true });
}

/** 任务到达成功终态：定稿并保留该撤销步，仅丢弃注册表条目 */
export function discardPreGenSnapshot(taskId: string): void {
  const entry = preGenTokens.get(taskId);
  if (!entry) return;
  preGenTokens.delete(taskId);
  commitHistoryTransaction(entry.token);
}

/**
 * 可重试下载失败终态：首次生成保留失败步；重试下载再次可重试失败时取消重试事务，
 * 不把「同一失败态换了 startedAt / 错误文案」压成额外撤销步。
 */
export function finishRetryableFailurePreGenSnapshot(taskId: string): void {
  const entry = preGenTokens.get(taskId);
  if (!entry) return;
  preGenTokens.delete(taskId);
  if (entry.retry) cancelHistoryTransaction(entry.token, { force: true });
  else commitHistoryTransaction(entry.token);
}

/** 项目采纳（撤销历史归零）时清空注册表，避免跨项目残留 */
export function clearPreGenSnapshots(): void {
  preGenTokens.clear();
}
