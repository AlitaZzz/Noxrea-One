/**
 * 视频预览（代理 / 雪碧图）状态轮询契约。
 *
 * 服务端按待定任务的 notBefore 给出 retry_after_ms；前端轮询间隔夹取到
 * [MIN, MAX] 区间，并以服务端建议值为起点做指数退避 + 抖动。
 */

export const MEDIA_PREVIEW_POLL_DEFAULT_MS = 1_500;
export const MEDIA_PREVIEW_POLL_MIN_MS = 1_000;
export const MEDIA_PREVIEW_POLL_MAX_MS = 5_000;

/** 将轮询间隔夹取到契约区间 */
export function clampMediaPreviewPollMs(ms: number): number {
  return Math.min(MEDIA_PREVIEW_POLL_MAX_MS, Math.max(MEDIA_PREVIEW_POLL_MIN_MS, ms));
}

/** 服务端建议间隔归一化：非法值回落默认间隔，合法值夹取到区间 */
export function normalizeMediaPreviewRetryAfterMs(retryAfterMs: number): number {
  return Number.isFinite(retryAfterMs) && retryAfterMs > 0
    ? clampMediaPreviewPollMs(retryAfterMs)
    : MEDIA_PREVIEW_POLL_DEFAULT_MS;
}

/** 指数退避 + ±15% 抖动；服务端建议值是起点，不以其为固定节奏 */
export function mediaPreviewPollDelay(baseMs: number, attempt: number): number {
  const exponential = baseMs * 1.5 ** Math.min(attempt, 4);
  const jittered = exponential * (0.85 + Math.random() * 0.3);
  return Math.round(clampMediaPreviewPollMs(jittered));
}
