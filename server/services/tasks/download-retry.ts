/**
 * 前台重试下载用例（specs/platform/generation-download-recovery.md 规则 5）。
 * 原子切换 failed → processing（仅下载路径标记）后重新入队；入队失败由对账清扫自愈。
 */
import { retryTaskDownload as switchTaskToDownloadRetry } from "@server/crud/task";
import { reactivateBestEffort } from "@server/services/worker/queue";

export async function retryDownloadTask(taskId: string): Promise<boolean> {
  const switched = await switchTaskToDownloadRetry(taskId);
  if (!switched) return false;
  await reactivateBestEffort(taskId, {
    channel: "http.generate",
    stage: "retry_download_enqueue_failed",
  });
  return true;
}
